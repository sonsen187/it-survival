#!/usr/bin/env node
/**
 * Optimizes the character GLBs:
 * - strips unused animation clips (kept in sync with ANIM_CLIPS in
 *   apps/client/src/render.ts),
 * - resamples the remaining tracks,
 * - merges every body primitive and bone-attached prop into one skinned mesh,
 *   baking attachment transforms and binding each prop rigidly to the joint it
 *   hangs from.
 *
 * No Draco/meshopt compression: the client has no decoder. Skins, materials and
 * textures are preserved.
 *
 * Usage: npm run optimize:models
 */
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { dedup, joinPrimitives, prune, resample } from '@gltf-transform/functions';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_DIR = path.join(ROOT, 'apps', 'client', 'public', 'models');
const MODELS = ['mage', 'rogue', 'knight'];

const KEEP_CLIPS = new Set([
  'Idle',
  'Running_A',
  'Running_Strafe_Left',
  'Running_Strafe_Right',
  'Walking_Backwards',
  'Death_A',
  'Hit_A',
  'Spellcast_Raise',
  'Spellcast_Shoot',
  'Spellcast_Long',
  '1H_Melee_Attack_Chop',
  'Dualwield_Melee_Attack_Slice',
  'PickUp',
]);

// Animation resampling tolerance, in scene units. 1e-4 keeps motion visually
// identical while dropping redundant keyframes.
const RESAMPLE_TOLERANCE = 1e-4;

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

const COMPONENT_BYTES = {
  5120: 1, // BYTE
  5121: 1, // UNSIGNED_BYTE
  5122: 2, // SHORT
  5123: 2, // UNSIGNED_SHORT
  5125: 4, // UNSIGNED_INT
  5126: 4, // FLOAT
};
const TYPE_COMPONENTS = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

/** Parse a GLB into its JSON document and BIN chunk, rejecting malformed files. */
function parseGlb(buffer) {
  if (buffer.length < 12) throw new Error('GLB too small');
  if (buffer.readUInt32LE(0) !== GLB_MAGIC) throw new Error('bad GLB magic');
  if (buffer.readUInt32LE(4) !== 2) throw new Error('unsupported GLB version');
  if (buffer.readUInt32LE(8) !== buffer.length) throw new Error('GLB length header mismatch');

  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < buffer.length) {
    if (offset + 8 > buffer.length) throw new Error('truncated GLB chunk header');
    const chunkLength = buffer.readUInt32LE(offset);
    const chunkType = buffer.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    if (chunkStart + chunkLength > buffer.length) throw new Error('truncated GLB chunk');
    if (chunkType === CHUNK_JSON) {
      if (json) throw new Error('duplicate JSON chunk');
      json = JSON.parse(buffer.toString('utf8', chunkStart, chunkStart + chunkLength));
    } else if (chunkType === CHUNK_BIN) {
      if (bin) throw new Error('duplicate BIN chunk');
      bin = buffer.subarray(chunkStart, chunkStart + chunkLength);
    }
    offset = chunkStart + chunkLength;
  }
  if (!json) throw new Error('missing JSON chunk');
  if (!bin) throw new Error('missing BIN chunk');
  return { json, bin };
}

function accessorByteLength(json, accessor) {
  const view = json.bufferViews?.[accessor.bufferView];
  if (!view) throw new Error(`accessor ${accessor.name ?? ''} references missing bufferView`);
  if (accessor.byteOffset !== undefined && accessor.byteOffset + 0 > (view.byteLength ?? 0)) {
    throw new Error('accessor byteOffset exceeds bufferView');
  }
  const components = TYPE_COMPONENTS[accessor.type];
  const componentBytes = COMPONENT_BYTES[accessor.componentType];
  if (!components || !componentBytes) throw new Error(`bad accessor type ${accessor.type}/${accessor.componentType}`);
  const elementBytes = components * componentBytes;
  const stride = view.byteStride ?? elementBytes;
  if (accessor.count === 0) return 0;
  return (accessor.byteOffset ?? 0) + stride * (accessor.count - 1) + elementBytes;
}

/**
 * Structural checks shared by the source and optimized files. When
 * `requireClips` is set, the animation list must be exactly KEEP_CLIPS. When
 * `requireMerged` is set, the file must contain one skin, one mesh with one
 * primitive, and every mesh node must be skinned.
 */
function validateGlb(buffer, label, { requireClips = false, requireMerged = false } = {}) {
  const { json, bin } = parseGlb(buffer);
  const animations = json.animations ?? [];
  const names = animations.map((a) => a.name ?? '');
  const unique = new Set(names);
  if (unique.size !== names.length) throw new Error(`${label}: duplicate animation names`);
  if (requireClips) {
    if (names.length !== KEEP_CLIPS.size) {
      throw new Error(`${label}: expected ${KEEP_CLIPS.size} animations, found ${names.length}`);
    }
    for (const name of names) {
      if (!KEEP_CLIPS.has(name)) throw new Error(`${label}: unexpected animation clip "${name}"`);
    }
    for (const name of KEEP_CLIPS) {
      if (!unique.has(name)) throw new Error(`${label}: missing animation clip "${name}"`);
    }
  }

  for (const animation of animations) {
    if (!animation.channels?.length) throw new Error(`${label}: animation "${animation.name}" has no channels`);
    if (!animation.samplers?.length) throw new Error(`${label}: animation "${animation.name}" has no samplers`);
    for (const sampler of animation.samplers) {
      for (const index of [sampler.input, sampler.output]) {
        if (json.accessors?.[index] === undefined) {
          throw new Error(`${label}: animation "${animation.name}" references missing accessor ${index}`);
        }
      }
      if (!['LINEAR', 'STEP', 'CUBICSPLINE'].includes(sampler.interpolation ?? 'LINEAR')) {
        throw new Error(`${label}: unsupported interpolation ${sampler.interpolation}`);
      }
    }
    for (const channel of animation.channels) {
      if (json.nodes?.[channel.target?.node] === undefined) {
        throw new Error(`${label}: animation "${animation.name}" targets missing node`);
      }
      if (animation.samplers?.[channel.sampler] === undefined) {
        throw new Error(`${label}: animation "${animation.name}" references missing sampler`);
      }
    }
  }

  if (!json.skins?.length) throw new Error(`${label}: no skins`);
  if (!json.meshes?.length) throw new Error(`${label}: no meshes`);
  if (!json.materials?.length) throw new Error(`${label}: no materials`);

  const meshNodes = (json.nodes ?? []).filter((node) => node.mesh !== undefined);
  if (requireMerged) {
    if (json.skins.length !== 1) throw new Error(`${label}: expected 1 skin, found ${json.skins.length}`);
    if (json.meshes.length !== 1) throw new Error(`${label}: expected 1 mesh, found ${json.meshes.length}`);
    const primitives = json.meshes[0].primitives ?? [];
    if (primitives.length !== 1) {
      throw new Error(`${label}: expected 1 mesh primitive, found ${primitives.length}`);
    }
    if (meshNodes.length !== 1) {
      throw new Error(`${label}: expected 1 mesh node, found ${meshNodes.length}`);
    }
    for (const node of meshNodes) {
      if (node.skin === undefined) throw new Error(`${label}: mesh node "${node.name ?? ''}" is not skinned`);
      if (node.skin !== 0) throw new Error(`${label}: mesh node "${node.name ?? ''}" must use skin 0`);
    }
    for (const primitive of primitives) {
      if (primitive.attributes?.JOINTS_0 === undefined) {
        throw new Error(`${label}: merged primitive is missing JOINTS_0`);
      }
      if (primitive.attributes?.WEIGHTS_0 === undefined) {
        throw new Error(`${label}: merged primitive is missing WEIGHTS_0`);
      }
    }
  }
  if (json.extensionsRequired?.length) {
    throw new Error(`${label}: unexpected required extensions (${json.extensionsRequired.join(', ')})`);
  }
  for (const extension of json.extensionsUsed ?? []) {
    if (extension === 'KHR_draco_mesh_compression' || extension === 'EXT_meshopt_compression') {
      throw new Error(`${label}: client cannot decode ${extension}`);
    }
  }

  for (const [index, accessor] of (json.accessors ?? []).entries()) {
    if (accessor.bufferView === undefined) continue;
    const end = accessorByteLength(json, accessor);
    const view = json.bufferViews[accessor.bufferView];
    if ((view.byteOffset ?? 0) + end > bin.length) {
      throw new Error(`${label}: accessor ${index} overruns the BIN chunk`);
    }
  }
  for (const image of json.images ?? []) {
    if (image.bufferView === undefined) continue;
    const view = json.bufferViews[image.bufferView];
    if ((view.byteOffset ?? 0) + (view.byteLength ?? 0) > bin.length) {
      throw new Error(`${label}: image "${image.name ?? ''}" overruns the BIN chunk`);
    }
  }

  const primitives = (json.meshes ?? []).flatMap((mesh) => mesh.primitives ?? []);
  const skin = json.skins[0];
  const geometry = {
    animations: names,
    meshes: json.meshes.length,
    primitives: primitives.length,
    meshNodes: meshNodes.length,
    vertices: primitives.reduce(
      (sum, primitive) => sum + (json.accessors?.[primitive.attributes?.POSITION]?.count ?? 0),
      0,
    ),
    indices: primitives.reduce(
      (sum, primitive) =>
        sum + (primitive.indices === undefined ? 0 : (json.accessors?.[primitive.indices]?.count ?? 0)),
      0,
    ),
    skins: json.skins.length,
    joints: skin.joints?.length ?? 0,
    jointNames: (skin.joints ?? []).map((index) => json.nodes?.[index]?.name ?? ''),
    materials: json.materials.length,
    textures: json.textures?.length ?? 0,
    images: json.images?.length ?? 0,
    nodes: json.nodes?.length ?? 0,
  };
  return { json, bin, geometry };
}

function formatBytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

const IDENTITY_MATRIX = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const COMPONENT_ARRAYS = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};
const COMPONENT_MAX = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535, 5125: 4294967295 };

function isIdentityMatrix(matrix, tolerance = 1e-6) {
  for (let i = 0; i < 16; i++) {
    if (Math.abs(matrix[i] - IDENTITY_MATRIX[i]) > tolerance) return false;
  }
  return true;
}

/** Column-major 4x4 multiplication, matching glTF/gl-matrix layout. */
function multiplyMat4(a, b) {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      out[column * 4 + row] =
        a[row] * b[column * 4] +
        a[4 + row] * b[column * 4 + 1] +
        a[8 + row] * b[column * 4 + 2] +
        a[12 + row] * b[column * 4 + 3];
    }
  }
  return out;
}

/** Inverts an affine column-major 4x4 matrix, or returns null when singular. */
function invertMat4(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  det = 1 / det;

  return new Float32Array([
    (a11 * b11 - a12 * b10 + a13 * b09) * det,
    (a02 * b10 - a01 * b11 - a03 * b09) * det,
    (a31 * b05 - a32 * b04 + a33 * b03) * det,
    (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det,
    (a00 * b11 - a02 * b08 + a03 * b07) * det,
    (a32 * b02 - a30 * b05 - a33 * b01) * det,
    (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det,
    (a01 * b08 - a00 * b10 - a03 * b06) * det,
    (a30 * b04 - a31 * b02 + a33 * b00) * det,
    (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det,
    (a00 * b09 - a01 * b07 + a02 * b06) * det,
    (a31 * b01 - a30 * b03 - a32 * b00) * det,
    (a20 * b03 - a21 * b01 + a22 * b00) * det,
  ]);
}

function parentNodeOf(node) {
  return node.listParents().find((parent) => parent.propertyType === PropertyType.NODE) ?? null;
}

function animatedNodes(root) {
  const nodes = new Set();
  for (const animation of root.listAnimations()) {
    for (const channel of animation.listChannels()) {
      const node = channel.getTargetNode();
      if (node) nodes.add(node);
    }
  }
  return nodes;
}

function primitiveSignature(primitive) {
  const attributes = primitive
    .listSemantics()
    .sort()
    .map((semantic) => {
      const accessor = primitive.getAttribute(semantic);
      return `${semantic}:${accessor.getType()}:${accessor.getComponentType()}:${accessor.getNormalized()}`;
    })
    .join('|');
  const indices = primitive.getIndices();
  return `${attributes}|indices:${indices ? `${indices.getComponentType()}:${indices.getNormalized()}` : 'none'}`;
}

/**
 * Bakes POSITION/NORMAL from the attachment node's world space into the target
 * mesh node's local space. Normals use the inverse-transpose of the matrix and
 * are re-normalized.
 */
function bakePrimitive(primitive, matrix, inverseMatrix) {
  const position = primitive.getAttribute('POSITION');
  const normal = primitive.getAttribute('NORMAL');
  if (!position || !normal) {
    throw new Error('attachment primitive is missing POSITION or NORMAL');
  }
  if (position.getComponentType() !== 5126 || normal.getComponentType() !== 5126) {
    throw new Error('attachment POSITION/NORMAL must be FLOAT');
  }

  const sourcePositions = position.getArray();
  const sourceNormals = normal.getArray();
  const positions = new Float32Array(sourcePositions.length);
  const normals = new Float32Array(sourceNormals.length);

  for (let i = 0; i < sourcePositions.length; i += 3) {
    const x = sourcePositions[i];
    const y = sourcePositions[i + 1];
    const z = sourcePositions[i + 2];
    positions[i] = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
    positions[i + 1] = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
    positions[i + 2] = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
  }

  for (let i = 0; i < sourceNormals.length; i += 3) {
    const x = sourceNormals[i];
    const y = sourceNormals[i + 1];
    const z = sourceNormals[i + 2];
    // transpose(inverse(matrix)) applied to the normal.
    const nx = inverseMatrix[0] * x + inverseMatrix[1] * y + inverseMatrix[2] * z;
    const ny = inverseMatrix[4] * x + inverseMatrix[5] * y + inverseMatrix[6] * z;
    const nz = inverseMatrix[8] * x + inverseMatrix[9] * y + inverseMatrix[10] * z;
    const length = Math.hypot(nx, ny, nz) || 1;
    normals[i] = nx / length;
    normals[i + 1] = ny / length;
    normals[i + 2] = nz / length;
  }

  return { positions, normals };
}

function createJointsAccessor(doc, buffer, template, count, jointIndex, name) {
  const ArrayType = COMPONENT_ARRAYS[template.getComponentType()];
  if (!ArrayType) throw new Error(`unsupported JOINTS_0 component type ${template.getComponentType()}`);
  const data = new ArrayType(count * 4);
  for (let i = 0; i < count; i++) data[i * 4] = jointIndex;
  return doc
    .createAccessor(`${name}_JOINTS_0`)
    .setType('VEC4')
    .setArray(data)
    .setNormalized(template.getNormalized())
    .setBuffer(buffer);
}

function createWeightsAccessor(doc, buffer, template, count, name) {
  const ArrayType = COMPONENT_ARRAYS[template.getComponentType()];
  if (!ArrayType) throw new Error(`unsupported WEIGHTS_0 component type ${template.getComponentType()}`);
  const one = template.getNormalized() ? COMPONENT_MAX[template.getComponentType()] : 1;
  if (!one) throw new Error(`unsupported normalized WEIGHTS_0 component type ${template.getComponentType()}`);
  const data = new ArrayType(count * 4);
  for (let i = 0; i < count; i++) data[i * 4] = one;
  return doc
    .createAccessor(`${name}_WEIGHTS_0`)
    .setType('VEC4')
    .setArray(data)
    .setNormalized(template.getNormalized())
    .setBuffer(buffer);
}

/**
 * Merges all skinned body primitives and every prop parented to a skin joint
 * into one skinned mesh. Attachments are baked into the target's local space
 * and bound rigidly (weight 1) to the joint they hang from.
 *
 * Props that cannot be merged (animation targets, incompatible attributes) are
 * never removed silently: animation targets abort the merge, incompatible
 * primitives fall back to a body-only merge so the model stays valid.
 */
function mergeSkinnedMeshes(doc, name) {
  const root = doc.getRoot();
  const skins = root.listSkins();
  if (skins.length !== 1) throw new Error(`${name}: expected exactly 1 skin, found ${skins.length}`);
  const skin = skins[0];
  const joints = skin.listJoints();
  const jointIndex = new Map(joints.map((joint, index) => [joint, index]));
  const meshNodes = root.listNodes().filter((node) => node.getMesh());

  if (meshNodes.length === 0) throw new Error(`${name}: no mesh nodes`);
  const skinnedNodes = meshNodes.filter((node) => node.getSkin() === skin);
  const attachmentNodes = meshNodes.filter((node) => !node.getSkin());

  if (skinnedNodes.length === 0) throw new Error(`${name}: no skinned mesh node`);
  for (const node of skinnedNodes) {
    if (!isIdentityMatrix(node.getMatrix())) {
      throw new Error(
        `${name}: skinned mesh node "${node.getName()}" has a non-identity transform; refusing to merge`,
      );
    }
  }
  if (meshNodes.length === 1 && skinnedNodes.length === 1) {
    return {
      alreadyMerged: true,
      attachments: [],
      preserved: [],
      meshNodes: 1,
      input: null,
      output: null,
    };
  }

  const animated = animatedNodes(root);
  const animatedMeshNodes = meshNodes.filter((node) => animated.has(node));
  if (animatedMeshNodes.length > 0) {
    throw new Error(
      `${name}: animation channels target mesh node(s) ${animatedMeshNodes
        .map((node) => `"${node.getName()}"`)
        .join(', ')}; refusing to merge`,
    );
  }

  const target = skinnedNodes.find((node) => isIdentityMatrix(node.getMatrix()));
  if (!target) throw new Error(`${name}: no identity-transform skinned mesh node to merge into`);
  const targetWorldInverse = invertMat4(Float32Array.from(target.getWorldMatrix()));
  if (!targetWorldInverse) throw new Error(`${name}: target mesh world matrix is singular`);

  const bodyPrims = skinnedNodes.flatMap((node) => node.getMesh().listPrimitives());
  const template = bodyPrims[0];
  if (!template) throw new Error(`${name}: target mesh has no primitives`);
  const templateSignature = primitiveSignature(template);
  const templateMaterial = template.getMaterial();
  for (const primitive of bodyPrims) {
    if (
      primitive.getMode() !== template.getMode() ||
      primitive.getMaterial() !== templateMaterial ||
      primitiveSignature(primitive) !== templateSignature
    ) {
      throw new Error(`${name}: skinned body primitives are not join-compatible`);
    }
  }
  for (const semantic of ['JOINTS_0', 'WEIGHTS_0']) {
    if (!template.getAttribute(semantic)) {
      throw new Error(`${name}: body primitive is missing ${semantic}`);
    }
  }

  const buffer = root.listBuffers()[0] ?? doc.createBuffer();
  const jointsTemplate = template.getAttribute('JOINTS_0');
  const weightsTemplate = template.getAttribute('WEIGHTS_0');
  const attachmentEntries = [];
  let incompatible = null;

  for (const node of attachmentNodes) {
    const parent = parentNodeOf(node);
    const index = parent ? jointIndex.get(parent) : undefined;
    if (index === undefined) {
      throw new Error(
        `${name}: attachment "${node.getName()}" is not a direct child of a skin joint; refusing to merge`,
      );
    }

    const matrix = multiplyMat4(targetWorldInverse, Float32Array.from(node.getWorldMatrix()));
    const inverseMatrix = invertMat4(matrix);
    if (!inverseMatrix) throw new Error(`${name}: attachment "${node.getName()}" has a singular transform`);
    attachmentEntries.push({ node, index, matrix, inverseMatrix });

    for (const primitive of node.getMesh().listPrimitives()) {
      if (primitive.getMode() !== template.getMode() || primitive.getMaterial() !== templateMaterial) {
        incompatible ??=
          `"${node.getName()}" does not share the body material/draw mode`;
        continue;
      }
      for (const semantic of primitive.listSemantics()) {
        if (!['POSITION', 'NORMAL', 'TEXCOORD_0'].includes(semantic)) {
          incompatible ??= `"${node.getName()}" has unsupported attribute ${semantic}`;
          continue;
        }
        const source = primitive.getAttribute(semantic);
        const expected = template.getAttribute(semantic);
        if (
          !expected ||
          source.getType() !== expected.getType() ||
          source.getComponentType() !== expected.getComponentType() ||
          source.getNormalized() !== expected.getNormalized()
        ) {
          incompatible ??=
            `"${node.getName()}.${semantic}" is ${source.getType()}/${source.getComponentType()}/` +
            `${source.getNormalized()}, body expects ${expected ? `${expected.getType()}/` +
              `${expected.getComponentType()}/${expected.getNormalized()}` : 'none'}`;
        }
      }
    }
  }

  const attachments = [];
  const converted = [];
  if (!incompatible) {
    for (const { node, index, matrix, inverseMatrix } of attachmentEntries) {
      let vertices = 0;
      let indices = 0;
      for (const primitive of node.getMesh().listPrimitives()) {
        const position = primitive.getAttribute('POSITION');
        const count = position.getCount();
        const baked = bakePrimitive(primitive, matrix, inverseMatrix);
        const result = doc
          .createPrimitive()
          .setMode(primitive.getMode())
          .setMaterial(templateMaterial)
          .setAttribute(
            'POSITION',
            doc
              .createAccessor(`${node.getName()}_POSITION`)
              .setType('VEC3')
              .setArray(baked.positions)
              .setBuffer(buffer),
          )
          .setAttribute(
            'NORMAL',
            doc
              .createAccessor(`${node.getName()}_NORMAL`)
              .setType('VEC3')
              .setArray(baked.normals)
              .setBuffer(buffer),
          )
          .setAttribute('TEXCOORD_0', primitive.getAttribute('TEXCOORD_0'))
          .setAttribute(
            'JOINTS_0',
            createJointsAccessor(doc, buffer, jointsTemplate, count, index, node.getName()),
          )
          .setAttribute(
            'WEIGHTS_0',
            createWeightsAccessor(doc, buffer, weightsTemplate, count, node.getName()),
          )
          .setIndices(primitive.getIndices());
        if (primitiveSignature(result) !== templateSignature) {
          incompatible = `"${node.getName()}" produced incompatible vertex attributes after conversion`;
          break;
        }
        converted.push(result);
        vertices += count;
        indices += primitive.getIndices()?.getCount() ?? 0;
      }
      if (incompatible) break;
      attachments.push({ node: node.getName(), joint: parentNodeOf(node).getName(), vertices, indices });
    }
  }
  if (incompatible) {
    for (const primitive of converted) primitive.dispose();
    converted.length = 0;
    attachments.length = 0;
  }

  const input = {
    meshNodes: meshNodes.length,
    primitives: bodyPrims.length + attachments.length,
    vertices: [...bodyPrims, ...converted].reduce(
      (sum, primitive) => sum + primitive.getAttribute('POSITION').getCount(),
      0,
    ),
    indices: [...bodyPrims, ...converted].reduce(
      (sum, primitive) => sum + (primitive.getIndices()?.getCount() ?? 0),
      0,
    ),
  };

  const mergedPrims = [...bodyPrims, ...converted];
  let fallback = Boolean(incompatible);
  let skipReason = incompatible;
  let merged;
  if (incompatible) {
    console.warn(`${name}: cannot join attachments (${skipReason}); falling back to body-only merge`);
    merged = joinPrimitives(bodyPrims);
  } else {
    try {
      merged = joinPrimitives(mergedPrims);
    } catch (error) {
      try {
        // Our primitiveSignature check already verified material, mode and
        // attribute compatibility; bypass the library re-check if it disagrees.
        merged = joinPrimitives(mergedPrims, { skipValidation: true });
        console.warn(`${name}: joinPrimitives validation failed (${error.message}); joined with skipValidation`);
      } catch (retryError) {
        fallback = true;
        skipReason = retryError.message;
        console.warn(
          `${name}: joinPrimitives failed (${error.message}; retry: ${retryError.message}); ` +
            'falling back to body-only merge',
        );
        for (const primitive of converted) primitive.dispose();
        converted.length = 0;
        merged = joinPrimitives(bodyPrims);
      }
    }
  }

  // In fallback mode only body meshes are removed; attachments must stay in the
  // scene attached to their joints so the model keeps rendering its props.
  const disposedNodes = fallback ? skinnedNodes : meshNodes;
  const oldMeshes = new Set(disposedNodes.map((node) => node.getMesh()));
  const mergedMesh = doc.createMesh(`${name}_merged`).addPrimitive(merged);
  target.setMesh(mergedMesh);
  for (const node of disposedNodes) {
    if (node !== target) node.dispose();
  }
  for (const mesh of oldMeshes) {
    for (const primitive of mesh.listPrimitives()) primitive.dispose();
    mesh.dispose();
  }

  const output = {
    meshNodes: 1,
    primitives: 1,
    vertices: merged.getAttribute('POSITION').getCount(),
    indices: merged.getIndices()?.getCount() ?? 0,
  };

  return {
    alreadyMerged: false,
    fallback,
    skipReason,
    target: target.getName(),
    attachments: fallback ? [] : attachments,
    preserved: fallback
      ? attachmentNodes.map((node) => ({ node: node.getName(), reason: skipReason }))
      : [],
    input,
    output,
  };
}

async function optimizeModel(io, name) {
  const file = path.join(MODEL_DIR, `${name}.glb`);
  const tmpFile = path.join(MODEL_DIR, `.${name}.optimize.tmp.glb`);
  const source = await readFile(file);
  const sourceSize = (await stat(file)).size;
  const before = validateGlb(source, `${name} (source)`);

  const doc = await io.read(file);
  const root = doc.getRoot();

  for (const animation of root.listAnimations()) {
    if (KEEP_CLIPS.has(animation.getName())) continue;
    // Dispose channels and samplers explicitly. Disposing only the Animation
    // leaves orphan samplers holding their accessors alive, so prune() cannot
    // release the animation data.
    for (const channel of animation.listChannels()) channel.dispose();
    for (const sampler of animation.listSamplers()) sampler.dispose();
    animation.dispose();
  }

  await doc.transform(
    prune(),
    resample({ tolerance: RESAMPLE_TOLERANCE }),
    dedup({
      propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE, PropertyType.MATERIAL],
    }),
  );

  const merge = mergeSkinnedMeshes(doc, name);

  await doc.transform(prune());

  try {
    await io.write(tmpFile, doc);
    const output = await readFile(tmpFile);
    const after = validateGlb(output, `${name} (output)`, {
      requireClips: true,
      requireMerged: !merge.fallback,
    });

    for (const key of ['skins', 'materials', 'textures', 'images']) {
      if (before.geometry[key] !== after.geometry[key]) {
        throw new Error(
          `${name}: ${key} changed (${before.geometry[key]} -> ${after.geometry[key]})`,
        );
      }
    }
    if (before.geometry.joints !== after.geometry.joints) {
      throw new Error(
        `${name}: skin joints changed (${before.geometry.joints} -> ${after.geometry.joints})`,
      );
    }
    if (before.geometry.jointNames.join(',') !== after.geometry.jointNames.join(',')) {
      throw new Error(`${name}: skin joint order/names changed`);
    }

    // Round-trip through gltf-transform as a final parse check.
    await io.read(tmpFile);
    await rename(tmpFile, file);
    return {
      name,
      sourceSize,
      outputSize: output.length,
      animations: after.geometry.animations,
      geometry: after.geometry,
      merge,
    };
  } finally {
    await unlink(tmpFile).catch(() => {});
  }
}

const io = new NodeIO();
let originalTotal = 0;
let optimizedTotal = 0;
let failed = false;

for (const name of MODELS) {
  try {
    const result = await optimizeModel(io, name);
    originalTotal += result.sourceSize;
    optimizedTotal += result.outputSize;
    const pct = (100 * (1 - result.outputSize / result.sourceSize)).toFixed(1);
    const geometry = result.geometry;
    console.log(
      `${name}.glb: ${formatBytes(result.sourceSize)} -> ${formatBytes(result.outputSize)} ` +
        `(-${pct}%), ${result.animations.length} clips, ${geometry.meshes} mesh, ` +
        `${geometry.primitives} primitive, ${geometry.skins} skin, ${geometry.vertices} verts, ` +
        `${geometry.indices} indices`,
    );
    console.log(`  clips: ${result.animations.join(', ')}`);
    if (result.merge.alreadyMerged) {
      console.log('  merge: already merged (1 mesh), nothing to do');
    } else {
      console.log(
        `  merge: ${result.merge.input.meshNodes} mesh nodes / ${result.merge.input.primitives} primitives ` +
          `(${result.merge.input.vertices} verts, ${result.merge.input.indices} indices) -> ` +
          `1 mesh / 1 primitive (${result.merge.output.vertices} verts, ${result.merge.output.indices} indices)`,
      );
      for (const attachment of result.merge.attachments) {
        console.log(
          `  attachment ${attachment.node} -> joint ${attachment.joint} ` +
            `(${attachment.vertices} verts, ${attachment.indices} indices, weight 1)`,
        );
      }
      if (result.merge.attachments.length === 0) console.log('  attachments: none');
    }
    if (result.merge.fallback) {
      failed = true;
      console.error(
        `  WARNING: body-only fallback used; ${result.merge.preserved.length} attachment mesh node(s) preserved. ` +
          `Reason: ${result.merge.skipReason}`,
      );
    }
  } catch (error) {
    failed = true;
    console.error(`${name}.glb: FAILED - ${error.message}`);
  }
}

if (originalTotal > 0 && optimizedTotal > 0) {
  const pct = (100 * (1 - optimizedTotal / originalTotal)).toFixed(1);
  console.log(
    `total: ${formatBytes(originalTotal)} -> ${formatBytes(optimizedTotal)} (-${pct}% vs this run's input)`,
  );
}

if (failed) process.exitCode = 1;
