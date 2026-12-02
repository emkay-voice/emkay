"""Fetch the camera's model the site ships (web/presence-worker.js).

* YuNet, OpenCV's small face detector (opencv/face_detection_yunet on
  Hugging Face, from opencv_zoo; MIT): 227 KB, faces with five points
  (eyes, nose, mouth corners), which is enough to tell whether someone looks
  at the screen. The published model has a fixed 640x640 input; the network
  itself is fully convolutional (its reshapes are -1, its upsampling is by
  scale), as OpenCV's FaceDetectorYN uses it at any size. So the input's
  height and width are made free here, and the page runs it on a small
  frame (320x256), which is what keeps it light on older devices.

Needs the `onnx` package (pip install onnx).

Usage: python3 tools/fetch_vision_models.py OUT_DIR
"""
import sys
import urllib.request
from pathlib import Path

import onnx

REPO = "opencv/face_detection_yunet"
REVISION = "3cc26e7f1014a5ee5d74a42acee58bafc9d0a310"
URL = f"https://huggingface.co/{REPO}/resolve/{REVISION}/"
MODEL = "face_detection_yunet_2023mar.onnx"
OUT_NAME = "face_yunet.onnx"


def free_input_size(model: onnx.ModelProto) -> onnx.ModelProto:
    """Make the input's height and width (and the outputs' anchor count)
    symbolic, and drop the stored intermediate shapes that assume 640x640."""
    dims = model.graph.input[0].type.tensor_type.shape.dim
    dims[2].ClearField("dim_value")
    dims[2].dim_param = "height"
    dims[3].ClearField("dim_value")
    dims[3].dim_param = "width"
    for out in model.graph.output:
        d = out.type.tensor_type.shape.dim[1]
        d.ClearField("dim_value")
        d.dim_param = f"anchors_{out.name}"
    del model.graph.value_info[:]
    return model


def main(out_dir: str):
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    for name in ("LICENSE", MODEL):
        urllib.request.urlretrieve(URL + name, out / name)
    model = free_input_size(onnx.load(out / MODEL))
    onnx.checker.check_model(model)
    onnx.save(model, out / OUT_NAME)
    (out / MODEL).unlink()
    (out / "LICENSE").rename(out / "LICENSE.yunet")
    (out / "SOURCE").write_text(f"{URL}{MODEL} (input size made free)\n")
    print(f"{out / OUT_NAME}: {(out / OUT_NAME).stat().st_size} bytes")


if __name__ == "__main__":
    main(sys.argv[1])
