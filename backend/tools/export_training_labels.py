"""Export the stored training labels as a versioned dataset manifest, for retraining on Kaggle later.

Every line of manifest.jsonl is one labelled report: the label, how strong it is (human / crowd /
model), and the storage key + SHA-256 of each FULL original frame. Frames are never cropped,
tiled or masked (AGENTS.md); with --copy-frames they are copied byte for byte. For pothole labels
the model's own boxes are included as pseudo-boxes with needs_box_review=true: a person should
check them before they become training boxes.

Usage (from backend/):
  .venv/Scripts/python tools/export_training_labels.py                 # all labels, manifest only
  .venv/Scripts/python tools/export_training_labels.py --strength human,crowd --copy-frames
  .venv/Scripts/python tools/export_training_labels.py --backfill      # first rebuild from history
"""

import argparse
import hashlib
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select  # noqa: E402

from app import labels as label_store  # noqa: E402
from app.db import SessionLocal, init_schema  # noqa: E402
from app.models import Report, TrainingLabel  # noqa: E402
from app.storage import get_storage  # noqa: E402

OUT_ROOT = Path(__file__).resolve().parents[2] / "data" / "labels"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--strength", default="human,crowd,model", help="comma-separated strengths to include")
    ap.add_argument("--include-unusable", action="store_true", help="also export 'unusable' (spoofed) photos")
    ap.add_argument("--copy-frames", action="store_true", help="copy the full original frames next to the manifest")
    ap.add_argument("--backfill", action="store_true", help="rebuild labels from past history first")
    args = ap.parse_args()
    wanted = {s.strip() for s in args.strength.split(",") if s.strip()}

    init_schema()
    storage = get_storage()
    lines, skipped = [], Counter()
    with SessionLocal() as db:
        if args.backfill:
            print(f"backfilled {label_store.backfill(db)} labels from history")
        rows = db.scalars(select(TrainingLabel).order_by(TrainingLabel.report_id, TrainingLabel.source)).all()
        for lab in rows:
            if lab.strength not in wanted or (lab.label == label_store.UNUSABLE and not args.include_unusable):
                skipped["filtered"] += 1
                continue
            r = db.get(Report, lab.report_id)
            if r is None:
                skipped["report_deleted"] += 1
                continue
            recorded = {i["frame"]: i["sha256"] for i in ((r.evidence or {}).get("measure") or {}).get("inputs", [])}
            det_frames = (r.detections or {}).get("frames") or []
            frames = []
            for i, key in enumerate(r.photo_uris or []):
                try:
                    sha = hashlib.sha256(storage.load(key)).hexdigest()
                except FileNotFoundError:
                    skipped["frame_missing"] += 1
                    continue
                f = {"key": key, "sha256": sha, "matches_evidence": recorded.get(i) == sha}
                if i < len(det_frames):
                    f["width"], f["height"] = det_frames[i]["width"], det_frames[i]["height"]
                    if lab.label == label_store.POTHOLE:
                        f["pseudo_boxes"] = det_frames[i]["boxes"]
                frames.append(f)
            if not frames:
                skipped["no_frames"] += 1
                continue
            lines.append({"report_id": r.id, "label": lab.label, "strength": lab.strength, "source": lab.source,
                          "ai_state": lab.ai_state, "ai_burst_score": lab.ai_burst_score,
                          "model_sha256": lab.model_sha256, "record_sha256": lab.record_sha256,
                          "labelled_at": lab.at.isoformat(), "needs_box_review": lab.label == label_store.POTHOLE,
                          "capture_source": r.capture_source, "frames": frames})

    body = "\n".join(json.dumps(x, sort_keys=True) for x in lines) + ("\n" if lines else "")
    version = "labels-" + hashlib.sha256(body.encode()).hexdigest()[:12]
    out = OUT_ROOT / version
    out.mkdir(parents=True, exist_ok=True)
    (out / "manifest.jsonl").write_text(body, encoding="utf-8")
    summary = {"version": version, "created_at": datetime.now(timezone.utc).isoformat(), "reports": len(lines),
               "by_label": dict(Counter(x["label"] for x in lines)),
               "by_strength": dict(Counter(x["strength"] for x in lines)),
               "by_source": dict(Counter(x["source"] for x in lines)), "skipped": dict(skipped),
               "strengths": sorted(wanted), "frames_copied": args.copy_frames,
               "note": "Full original frames only. Pothole pseudo_boxes need human review before training."}
    (out / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    if args.copy_frames:
        for x in lines:
            for f in x["frames"]:
                dest = out / "frames" / f["key"]
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(storage.load(f["key"]))  # byte-identical copy of the full frame
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
