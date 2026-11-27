"""Export the fake-photo screen detector: COCO-pretrained YOLO11n -> ONNX at 320 px.

Needs the Ultralytics training environment (backend/.venv-train) and yolo11n.pt in backend/.
Writes backend/models/screen_yolo11n_coco_320.onnx (classes used: cell phone, laptop, tv).

Usage (from backend/):  .venv-train/Scripts/python tools/export_screen_model.py
"""

import os
import shutil
from pathlib import Path

os.environ.setdefault("YOLO_AUTOINSTALL", "False")  # never pip-install anything during export
from ultralytics import YOLO  # noqa: E402

BACKEND = Path(__file__).resolve().parent.parent
out = Path(YOLO(str(BACKEND / "yolo11n.pt")).export(format="onnx", imgsz=320, opset=17, simplify=False, dynamic=False))
dest = BACKEND / "models" / "screen_yolo11n_coco_320.onnx"
dest.parent.mkdir(exist_ok=True)
shutil.move(str(out), dest)
print(f"wrote {dest}")
