import bpy, bmesh, os, math
from mathutils import Vector

ROOT = r"D:/fun/it-survival/.tmp/unpacked"
BASE = ROOT + r"/base/Universal Base Characters[Standard]/Base Characters/Godot - UE/Superhero_Male_FullBody.gltf"
OUT = ROOT + r"/outfits/Modular Character Outfits - Fantasy[Standard]/Exports/glTF (Godot-Unreal)/Modular Parts"
HAIR = ROOT + r"/base/Universal Base Characters[Standard]/Hairstyles/Rigged to Head Bone/glTF (Godot -Unreal)/Hair_Buzzed.gltf"
BLEND = r"D:/fun/it-survival/.tmp/blender/wuxia_male.blend"
EXPORT = r"D:/fun/it-survival/apps/client/public/models/wuxia_male.glb"

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def import_gltf(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]

def fix_images():
    for img in bpy.data.images:
        p = bpy.path.abspath(img.filepath)
        if not os.path.exists(p) and "_png.png" in p:
            alt = p.replace("_png.png", ".png")
            if os.path.exists(alt):
                img.filepath = alt
                img.reload()

def retarget_part(meshes, base_arm):
    for o in meshes:
        o.parent = base_arm
        o.matrix_parent_inverse = base_arm.matrix_world.inverted()
        mods = [m for m in o.modifiers if m.type == 'ARMATURE']
        if mods:
            for m in mods:
                m.object = base_arm
        else:
            o.modifiers.new('Armature', 'ARMATURE').object = base_arm

def trim_above(obj, zmax):
    bm = bmesh.new(); bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    mw = obj.matrix_world
    doomed = [f for f in bm.faces if all((mw @ v.co).z > zmax for v in f.verts)]
    bmesh.ops.delete(bm, geom=doomed, context='FACES')
    bm.to_mesh(obj.data); bm.free()

def trim_body(obj):
    keep = set()
    hg = {obj.vertex_groups[n].index for n in ('hand_l', 'hand_r') if n in obj.vertex_groups}
    for v in obj.data.vertices:
        if v.co.z > 1.50:
            keep.add(v.index); continue
        for g in v.groups:
            if g.group in hg and g.weight > 0.3:
                keep.add(v.index); break
    bm = bmesh.new(); bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    doomed = [f for f in bm.faces if all(v.index not in keep for v in f.verts)]
    bmesh.ops.delete(bm, geom=doomed, context='FACES')
    bm.to_mesh(obj.data); bm.free()
    print("trim body kept", len(keep), "verts")

def new_mat(name, color, rough=0.8):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = rough
    mat.diffuse_color = (*color, 1)
    return mat

def new_mesh(name, verts, faces, base_arm, mat, weights):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mat)
    for bone, idxs, w in weights:
        vg = ob.vertex_groups.new(name=bone)
        vg.add(idxs, w, 'REPLACE')
    ob.modifiers.new('Armature', 'ARMATURE').object = base_arm
    return ob

def build_robe(base_arm):
    # Knee-length wrap skirt with a front slit; pants and boots show below.
    segs = 28
    top_z, bot_z = 0.99, 0.63
    top_r, bot_r = 0.205, 0.255
    slit = math.radians(20)
    front = -math.pi / 2
    verts, faces = [], []
    for i in range(segs):
        a0 = 2 * math.pi * i / segs
        a1 = 2 * math.pi * (i + 1) / segs
        d0 = abs(((a0 - front + math.pi) % (2 * math.pi)) - math.pi)
        d1 = abs(((a1 - front + math.pi) % (2 * math.pi)) - math.pi)
        if d0 < slit or d1 < slit:
            continue
        b = len(verts)
        verts += [
            (math.cos(a0) * top_r, math.sin(a0) * top_r, top_z),
            (math.cos(a1) * top_r, math.sin(a1) * top_r, top_z),
            (math.cos(a0) * bot_r, math.sin(a0) * bot_r, bot_z),
            (math.cos(a1) * bot_r, math.sin(a1) * bot_r, bot_z),
        ]
        faces.append((b, b + 2, b + 3, b + 1))
    mat = new_mat('RobeCloth', (0.045, 0.06, 0.11), 0.9)
    ob = new_mesh('RobeSkirt', verts, faces, base_arm, mat, [])
    groups = {}
    for idx, (x, y, z) in enumerate(verts):
        bone = 'thigh_l' if x < 0 else 'thigh_r'
        if z < 0.86:
            mix = [(bone, 0.65), ('pelvis', 0.35)]
        else:
            mix = [('pelvis', 1.0)]
        for name, w in mix:
            vg = groups.get(name)
            if vg is None:
                vg = ob.vertex_groups.new(name=name)
                groups[name] = vg
            vg.add([idx], w, 'REPLACE')
    return ob

def build_collar(base_arm):
    # Red placket down the tunic front.
    verts = [
        (-0.028, -0.138, 1.40), (0.028, -0.138, 1.40),
        (0.028, -0.152, 1.02), (-0.028, -0.152, 1.02),
    ]
    mat = new_mat('CollarCloth', (0.32, 0.06, 0.055), 0.75)
    return new_mesh(
        'CrossCollar', verts, [(0, 1, 2, 3)], base_arm, mat,
        [('spine_03', [0, 1], 0.6), ('spine_02', [2, 3], 0.6)],
    )

def build_sash(base_arm):
    segs = 28
    verts, faces = [], []
    z0, z1 = 1.00, 1.045
    rx, ry = 0.182, 0.132
    for i in range(segs):
        a0 = 2 * math.pi * i / segs; a1 = 2 * math.pi * (i + 1) / segs
        b = len(verts)
        verts += [
            (math.cos(a0) * rx, math.sin(a0) * ry, z0),
            (math.cos(a1) * rx, math.sin(a1) * ry, z0),
            (math.cos(a1) * rx, math.sin(a1) * ry, z1),
            (math.cos(a0) * rx, math.sin(a0) * ry, z1),
        ]
        faces.append((b, b + 1, b + 2, b + 3))
    mat = new_mat('Sash', (0.27, 0.045, 0.04), 0.85)
    sash = new_mesh('WaistSash', verts, faces, base_arm, mat, [('pelvis', list(range(len(verts))), 1.0)])
    return sash

def build_outer_robe(base_arm):
    # Long open coat: two side-front panels and one back panel.
    verts = [
        # left front
        (-0.225, -0.145, 1.42), (-0.135, -0.160, 1.42), (-0.155, -0.175, 0.30), (-0.250, -0.160, 0.30),
        # right front
        (0.225, -0.145, 1.42), (0.135, -0.160, 1.42), (0.155, -0.175, 0.30), (0.250, -0.160, 0.30),
        # back
        (-0.215, 0.150, 1.42), (0.215, 0.150, 1.42), (0.235, 0.170, 0.30), (-0.235, 0.170, 0.30),
    ]
    faces = [(0, 1, 2, 3), (4, 7, 6, 5), (8, 9, 10, 11)]
    mat = new_mat('OuterRobe', (0.035, 0.047, 0.09), 0.9)
    return new_mesh(
        'OuterRobe', verts, faces, base_arm, mat,
        [
            ('spine_02', [0, 1, 4, 5], 0.65),
            ('spine_03', [0, 1, 4, 5, 8, 9], 0.35),
            ('pelvis', [2, 3, 6, 7, 10, 11], 1.0),
        ],
    )

def build_hair(base_arm):
    objs = import_gltf(HAIR)
    meshes = [o for o in objs if o.type == 'MESH']
    arms = [o for o in objs if o.type == 'ARMATURE']
    retarget_part(meshes, base_arm)
    for a in arms:
        bpy.data.objects.remove(a, do_unlink=True)
    for o in meshes:
        o.data.materials.clear()
        o.data.materials.append(new_mat('HairBrown', (0.055, 0.032, 0.02), 0.85))
    # topknot bun at the back of the head
    import mathutils
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.048, location=(0, 0.07, 1.78))
    bun = bpy.context.active_object
    bun.name = 'HairBun'
    bun.data.materials.append(new_mat('HairBunMat', (0.045, 0.026, 0.018), 0.85))
    for vg in list(bun.vertex_groups):
        bun.vertex_groups.remove(vg)
    vg = bun.vertex_groups.new(name='Head')
    vg.add(list(range(len(bun.data.vertices))), 1.0, 'REPLACE')
    bun.modifiers.new('Armature', 'ARMATURE').object = base_arm
    return meshes + [bun]

def build_front_panel(base_arm):
    verts = [
        (-0.18, -0.195, 0.99), (0.18, -0.195, 0.99),
        (0.20, -0.215, 0.62), (-0.20, -0.215, 0.62),
    ]
    mat = new_mat('RobeFront', (0.04, 0.05, 0.095), 0.9)
    return new_mesh('RobeFront', verts, [(0, 1, 2, 3)], base_arm, mat, [('pelvis', [0, 1, 2, 3], 1.0)])

def build():
    reset()
    import_gltf(BASE)
    fix_images()
    base_arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
    base_arm.name = 'Armature'
    body = bpy.data.objects.get('SuperHero_Male')
    if body:
        trim_body(body)
    if 'Icosphere' in bpy.data.objects:
        bpy.data.objects.remove(bpy.data.objects['Icosphere'], do_unlink=True)
    meshes_all = [o for o in bpy.data.objects if o.type == 'MESH']

    parts = ['Male_Peasant_Body.gltf', 'Male_Peasant_Arms.gltf', 'Male_Peasant_Legs.gltf', 'Male_Peasant_Feet.gltf']
    for part in parts:
        objs = import_gltf(os.path.join(OUT, part))
        meshes = [o for o in objs if o.type == 'MESH' and o.name != 'Icosphere']
        arms = [o for o in objs if o.type == 'ARMATURE']
        junk = [o for o in objs if o.type == 'MESH' and o.name == 'Icosphere']
        retarget_part(meshes, base_arm)
        for o in arms + junk:
            bpy.data.objects.remove(o, do_unlink=True)
        meshes_all += meshes

    meshes_all += build_hair(base_arm)

    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes_all:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes_all[0]
    bpy.ops.object.join()
    char = bpy.context.view_layer.objects.active
    char.name = 'WuxiaMale'
    if not any(m.type == 'ARMATURE' for m in char.modifiers):
        char.modifiers.new('Armature', 'ARMATURE').object = base_arm

    for ual in [
        ROOT + r"/ual1/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb",
        ROOT + r"/ual2/Universal Animation Library 2[Standard]/Unreal-Godot/UAL2_Standard.glb",
    ]:
        objs = import_gltf(ual)
        doomed = [o for o in objs if o.type in ('ARMATURE', 'MESH')]
        for o in doomed:
            bpy.data.objects.remove(o, do_unlink=True)
    for a in bpy.data.actions:
        a.use_fake_user = True
    print("actions", len(bpy.data.actions))
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    bpy.ops.export_scene.gltf(
        filepath=EXPORT,
        export_format='GLB',
        export_animations=True,
        export_animation_mode='ACTIONS',
        export_apply=False,
        export_yup=True,
    )
    print("exported", EXPORT)
    return char, base_arm

char, arm = build()
print("CHAR verts", len(char.data.vertices), "mats", len(char.data.materials), "groups", len(char.vertex_groups))
