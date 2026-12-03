// Run web/presence-worker.js under Node on raw RGBA frames and print the
// faces it finds, whether they look at the screen, and how long it took.
//
//   node tools/probes/presence_node.mjs MODEL.onnx WIDTHxHEIGHT frame.rgba [frame.rgba ...]
//   e.g. node tools/probes/presence_node.mjs build/vision/face_yunet.onnx 320x240 me.rgba
//
// A frame: `python3 -c "from PIL import Image; Image.open('me.jpg').convert('RGBA')
//   .resize((320, 240)).save('me.rgba', 'raw')"` (or any RGBA bytes of that size).
import fs from "fs";
import * as ort from "onnxruntime-web";
import { detect } from "../../web/presence-worker.js";

const [model, size, ...files] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(fs.readFileSync(model), { executionProviders: ["wasm"] });
for (const f of files) {
  const rgba = new Uint8ClampedArray(fs.readFileSync(f));
  await detect(ort, session, rgba, width, height);          // warm up
  const t = performance.now();
  const runs = 10;
  let faces = [];
  for (let i = 0; i < runs; i++) faces = await detect(ort, session, rgba, width, height);
  const ms = ((performance.now() - t) / runs).toFixed(1);
  console.log(`${f}: ${faces.length} face(s), ${ms} ms a frame`);
  for (const face of faces) {
    console.log(`  score ${face.score.toFixed(2)} box ${face.box.map(Math.round)} looking ${face.looking}`);
  }
}
