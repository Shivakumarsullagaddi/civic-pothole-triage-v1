"""Privacy blur for staff viewing: faces and number plates are pixelated in the photos staff see.

Only a *viewing copy* is blurred. The stored originals are never changed, and pothole detection,
replay, evaluation and training data always use the untouched full original frame (see
AGENTS.md). The viewing copy keeps the full frame and its size, so detection boxes still line up.

Detection uses OpenCV's bundled Haar cascades (frontal + profile faces, number plates) on a
whole-frame downscaled grey copy. They are fast, run on CPU, need no download, and can miss
faces or plates (small, turned, blurred, unusual plate styles): the staff UI says so.
"""

from __future__ import annotations

import threading
from collections import OrderedDict

import cv2
import numpy as np

from app.pipeline.detect import decode_image

DETECT_MAX_SIDE = 1280  # detection runs on a whole-frame downscaled copy; blur on the full frame
PAD = 0.18  # grow each region a little so edges of faces/plates are covered
_cache: OrderedDict[str, tuple[bytes, int]] = OrderedDict()
_cache_lock = threading.Lock()
CACHE_SIZE = 128


_local = threading.local()


def _cascade(name: str) -> cv2.CascadeClassifier:
    """One classifier per thread: a CascadeClassifier shared by parallel requests (the browser
    loads several photos at once) returns corrupted detections."""
    cache = _local.__dict__.setdefault("cascades", {})
    if name not in cache:
        c = cv2.CascadeClassifier(cv2.data.haarcascades + name)
        if c.empty():
            raise RuntimeError(f"OpenCV cascade {name} is missing")
        cache[name] = c
    return cache[name]


def find_sensitive(img: np.ndarray) -> list[tuple[int, int, int, int, str]]:
    """(x, y, w, h, kind) of faces and number plates, in full-frame pixels."""
    h, w = img.shape[:2]
    scale = min(1.0, DETECT_MAX_SIDE / max(h, w))
    small = cv2.resize(img, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA) if scale < 1 else img
    gray = cv2.equalizeHist(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY))
    sw = gray.shape[1]
    found: list[tuple[int, int, int, int, str]] = []

    def add(rects, kind: str, flipped: bool = False):
        for x, y, rw, rh in rects:
            if flipped:
                x = sw - x - rw
            found.append((int(x / scale), int(y / scale), int(rw / scale), int(rh / scale), kind))

    min_face = max(20, sw // 60)
    add(_cascade("haarcascade_frontalface_default.xml").detectMultiScale(gray, 1.1, 5, minSize=(min_face, min_face)), "face")
    add(_cascade("haarcascade_frontalface_alt2.xml").detectMultiScale(gray, 1.1, 4, minSize=(min_face, min_face)), "face")
    add(_cascade("haarcascade_profileface.xml").detectMultiScale(gray, 1.1, 5, minSize=(min_face, min_face)), "face")
    add(_cascade("haarcascade_profileface.xml").detectMultiScale(cv2.flip(gray, 1), 1.1, 5, minSize=(min_face, min_face)),
        "face", flipped=True)
    add(_cascade("haarcascade_russian_plate_number.xml").detectMultiScale(gray, 1.1, 4, minSize=(max(30, sw // 40), 10)),
        "plate")
    return found


def blur_regions(img: np.ndarray, regions: list[tuple[int, int, int, int, str]]) -> np.ndarray:
    """A copy of the full frame (same size) with each region pixelated and smoothed."""
    out = img.copy()
    h, w = out.shape[:2]
    for x, y, rw, rh, _ in regions:
        px, py = int(rw * PAD), int(rh * PAD)
        x1, y1, x2, y2 = max(0, x - px), max(0, y - py), min(w, x + rw + px), min(h, y + rh + py)
        if x2 - x1 < 2 or y2 - y1 < 2:
            continue
        roi = out[y1:y2, x1:x2]
        block = max(6, min(x2 - x1, y2 - y1) // 8)
        tiny = cv2.resize(roi, (max(1, (x2 - x1) // block), max(1, (y2 - y1) // block)), interpolation=cv2.INTER_AREA)
        pix = cv2.resize(tiny, (x2 - x1, y2 - y1), interpolation=cv2.INTER_NEAREST)
        out[y1:y2, x1:x2] = cv2.GaussianBlur(pix, (0, 0), block / 2)
    return out


def _inside_pothole(region: tuple[int, int, int, int, str], boxes: list[dict]) -> bool:
    """A 'face' or 'plate' lying mostly inside a detected pothole box is road texture, not a person."""
    x, y, w, h, _ = region
    area = max(1, w * h)
    for b in boxes:
        ix = max(0.0, min(x + w, b["x2"]) - max(x, b["x1"]))
        iy = max(0.0, min(y + h, b["y2"]) - max(y, b["y1"]))
        if ix * iy / area > 0.5:
            return True
    return False


def blurred_copy(key: str, data: bytes, pothole_boxes: list[dict] | None = None) -> tuple[bytes, int]:
    """JPEG viewing copy with faces/plates blurred, and how many regions were blurred. Cached.
    Regions inside the detected pothole boxes are left sharp, so the evidence is never hidden."""
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    img = decode_image(data)  # whole-frame EXIF orientation, same frame the detector saw
    regions = [r for r in find_sensitive(img) if not _inside_pothole(r, pothole_boxes or [])]
    ok, enc = cv2.imencode(".jpg", blur_regions(img, regions), [cv2.IMWRITE_JPEG_QUALITY, 88])
    if not ok:
        raise RuntimeError("could not encode the viewing copy")
    result = (enc.tobytes(), len(regions))
    with _cache_lock:
        _cache[key] = result
        while len(_cache) > CACHE_SIZE:
            _cache.popitem(last=False)
    return result


def forget(key: str) -> None:
    with _cache_lock:
        _cache.pop(key, None)
