"""Spoof check: is the "pothole photo" really a photo of a phone, laptop or TV screen?

A small COCO-pretrained YOLO11n (exported to ONNX at 320 px, CPU, fixed settings) looks for the
three screen classes: cell phone, laptop, tv. Someone showing a pothole picture on a phone to
the camera usually leaves the phone's body or bezel in view, which this catches in ~20 ms.
When the screen fills the whole frame, the moiré check (screen.py) is the fallback.

The whole frame is letterboxed (never cropped), like the pothole detector.
"""

from __future__ import annotations

import ast
import hashlib
import time
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

from app.pipeline.detect import decode_yolo_v8, letterbox, nms

SCREEN_CLASSES = {"cell phone": "phone", "laptop": "laptop", "tv": "TV or monitor"}


@dataclass
class ScreenHit:
    kind: str
    score: float
    area: float  # share of the full frame covered by the box (0..1)


class ScreenDetector:
    def __init__(self, path: Path, conf: float = 0.35, threads: int = 2):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads, opts.inter_op_num_threads = threads, 1
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        self.session = ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])
        inp = self.session.get_inputs()[0]
        self.input_name, self.size = inp.name, int(inp.shape[2])
        names = ast.literal_eval(self.session.get_modelmeta().custom_metadata_map["names"])
        self.class_ids = {i: SCREEN_CLASSES[n] for i, n in names.items() if n in SCREEN_CLASSES}
        if len(self.class_ids) != 3:
            raise ValueError("model has no phone/laptop/tv classes")
        self.conf, self.path = conf, path
        self.sha256 = hashlib.sha256(Path(path).read_bytes()).hexdigest()

    def detect(self, image_bgr: np.ndarray) -> tuple[list[ScreenHit], float]:
        t0 = time.perf_counter()
        h, w = image_bgr.shape[:2]
        lb, scale, _, _ = letterbox(image_bgr, self.size)
        blob = cv2.cvtColor(lb, cv2.COLOR_BGR2RGB).transpose(2, 0, 1)[None].astype(np.float32) / 255.0
        out = self.session.run(None, {self.input_name: blob})[0][0]
        hits = []
        for cid, kind in self.class_ids.items():
            for x1, y1, x2, y2, s in nms(decode_yolo_v8(out, [cid], self.conf), 0.5):
                area = max(0.0, x2 - x1) * max(0.0, y2 - y1) / (scale * scale) / (w * h)
                hits.append(ScreenHit(kind, float(s), min(1.0, float(area))))
        hits.sort(key=lambda x: x.score * x.area, reverse=True)
        return hits, (time.perf_counter() - t0) * 1000


_det: ScreenDetector | None = None
_err: str | None = None


def get_screen_detector() -> ScreenDetector | None:
    global _det, _err
    if _det is None and _err is None:
        from app.config import get_settings

        s = get_settings()
        try:
            _det = ScreenDetector(s.resolve(s.screen_model_path))
        except Exception as exc:  # noqa: BLE001 - reported via /health; moiré check still runs
            _err = f"{type(exc).__name__}: {exc}"
    return _det


def screen_detector_status() -> dict:
    d = get_screen_detector()
    return {"loaded": True, "file": d.path.name, "sha256": d.sha256} if d else {"loaded": False, "error": _err}
