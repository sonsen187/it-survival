import { NodeIO } from '@gltf-transform/core';
import { dedup, prune, textureCompress } from '@gltf-transform/functions';
import sharp from 'sharp';

const io = new NodeIO();
const file = 'apps/client/public/models/wuxia_male.glb';
const doc = await io.read(file);
await doc.transform(
  dedup(),
  prune(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 82 }),
);
await io.write('apps/client/public/models/wuxia_male_opt.glb', doc);
console.log('done');
