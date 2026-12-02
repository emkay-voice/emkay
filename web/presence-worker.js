// Faces in the camera's picture, in a Web Worker of its own (looking never
// holds up the page or OVOS), with YuNet - OpenCV's small face detector
// (opencv_zoo, MIT; tools/fetch_vision_models.py) - run with onnxruntime-web,
// as the wake word is (wakeword.js). web/presence.js sends it small frames.
//
// YuNet as OpenCV's FaceDetectorYN runs it: the picture as BGR, 0..255, no
// scaling, padded to a multiple of 32; for each stride (8, 16, 32) a grid of
// anchors with a class and an objectness score (the face's score is the
// square root of their product), a box (centre offset and log size, in
// strides) and five points (right eye, left eye, nose tip, right and left
// mouth corner - as seen by the camera, so "right" is on the picture's left);
// then non-maximum suppression.
//
// As a worker it takes {cmd: "start", model: URL} and then {cmd: "frame",
// id, width, height, data: RGBA bytes}, and posts {ready}, {id, faces, ms}
// and {error}. The functions are exported for tests (tools/probes/presence_node.mjs).

const STRIDES = [8, 16, 32];
const SCORE = 0.6;          // OpenCV's default
const NMS_IOU = 0.3;

/** The frame (RGBA) as YuNet's input: BGR planes, 0..255, padded with black
 * to a multiple of 32. Returns {tensor: Float32Array, padW, padH}. */
export function preprocess(rgba, width, height) {
  const padW = Math.ceil(width / 32) * 32, padH = Math.ceil(height / 32) * 32;
  const plane = padW * padH;
  const out = new Float32Array(3 * plane);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, o = y * padW + x;
      out[o] = rgba[i + 2];              // B
      out[plane + o] = rgba[i + 1];      // G
      out[2 * plane + o] = rgba[i];      // R
    }
  }
  return { tensor: out, padW, padH };
}

/** The model's outputs ({name: {data}}) as faces: [{score, box: [x, y, w, h],
 * points: [[x, y] x 5]}], in the padded frame's pixels. */
export function decode(outputs, padW, padH, threshold = SCORE) {
  const faces = [];
  for (const s of STRIDES) {
    const cols = padW / s, rows = padH / s;
    const cls = outputs[`cls_${s}`].data, obj = outputs[`obj_${s}`].data;
    const bbox = outputs[`bbox_${s}`].data, kps = outputs[`kps_${s}`].data;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const score = Math.sqrt(Math.min(1, Math.max(0, cls[i])) * Math.min(1, Math.max(0, obj[i])));
        if (score < threshold) continue;
        const cx = (c + bbox[i * 4]) * s, cy = (r + bbox[i * 4 + 1]) * s;
        const w = Math.exp(bbox[i * 4 + 2]) * s, h = Math.exp(bbox[i * 4 + 3]) * s;
        const points = [];
        for (let k = 0; k < 5; k++) points.push([(kps[i * 10 + 2 * k] + c) * s, (kps[i * 10 + 2 * k + 1] + r) * s]);
        faces.push({ score, box: [cx - w / 2, cy - h / 2, w, h], points });
      }
    }
  }
  return nms(faces, NMS_IOU);
}

function iou(a, b) {
  const [ax, ay, aw, ah] = a.box, [bx, by, bw, bh] = b.box;
  const w = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
  const h = Math.min(ay + ah, by + bh) - Math.max(ay, by);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (aw * ah + bw * bh - w * h);
}

/** Keep the best face of each overlapping group. */
export function nms(faces, threshold = NMS_IOU) {
  const kept = [];
  for (const f of faces.sort((a, b) => b.score - a.score)) {
    if (kept.every((k) => iou(k, f) < threshold)) kept.push(f);
  }
  return kept;
}

/**
 * Does this face look at the screen? From the five points: the nose tip
 * sits between the eyes (not turned sideways) and below them by about the
 * distance between the eyes (not looking far up or down). `eyes` is that
 * distance, in the frame's pixels: a face far away is too small to tell.
 */
export function looking(face, minEyes = 12) {
  const [re, le, nose] = face.points;
  const eyes = Math.hypot(le[0] - re[0], le[1] - re[1]);
  if (eyes < minEyes) return false;
  const midX = (re[0] + le[0]) / 2, midY = (re[1] + le[1]) / 2;
  const yaw = (nose[0] - midX) / eyes;        // 0 straight on
  const pitch = (nose[1] - midY) / eyes;      // about 0.5 straight on
  const roll = Math.abs(le[1] - re[1]) / eyes;
  return Math.abs(yaw) < 0.22 && pitch > 0.25 && pitch < 0.95 && roll < 0.35;
}

/** One frame through the model. */
export async function detect(ort, session, rgba, width, height) {
  const { tensor, padW, padH } = preprocess(rgba, width, height);
  const input = new ort.Tensor("float32", tensor, [1, 3, padH, padW]);
  const outputs = await session.run({ [session.inputNames[0]]: input });
  return decode(outputs, padW, padH).map((f) => ({ ...f, looking: looking(f) }));
}

// ----------------------------------------------------------------- worker
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  let ort = null, session = null;
  self.onmessage = async ({ data }) => {
    try {
      if (data.cmd === "start") {
        ort = await import(new URL("ort/ort.wasm.bundle.min.mjs", import.meta.url).href);
        ort.env.wasm.wasmPaths = new URL("ort/", import.meta.url).href;
        ort.env.wasm.numThreads = 1;   // the page is not cross-origin isolated
        session = await ort.InferenceSession.create(data.model, { executionProviders: ["wasm"] });
        self.postMessage({ ready: true });
      } else if (data.cmd === "frame" && session) {
        const t = performance.now();
        const faces = await detect(ort, session, new Uint8ClampedArray(data.data), data.width, data.height);
        self.postMessage({ id: data.id, faces, ms: Math.round(performance.now() - t) });
      }
    } catch (e) {
      self.postMessage({ id: data.id, error: e.message || String(e) });
    }
  };
}
