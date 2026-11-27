"""Give reports made before MRV records existed an evidence record.

The input frame hashes are real (computed from the stored originals). The model and rules that
decided back then were not recorded, so the record says so ("backfilled": true, model sha256
null) instead of claiming today's versions. Safe to re-run: reports with a record are skipped.

Usage (from backend/):  .venv/Scripts/python tools/backfill_evidence.py
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select  # noqa: E402

from app import mrv  # noqa: E402
from app.db import SessionLocal, init_schema  # noqa: E402
from app.models import Report  # noqa: E402
from app.storage import get_storage  # noqa: E402


def main() -> None:
    init_schema()
    storage = get_storage()
    done = missing = 0
    with SessionLocal() as db:
        for r in db.scalars(select(Report).where(Report.evidence.is_(None))):
            frames = []
            for key in r.photo_uris or []:
                try:
                    frames.append(storage.load(key))
                except FileNotFoundError:
                    missing += 1
            ev = mrv.build_evidence(r, frames, None)
            det = r.detections or {}
            if det.get("available"):
                ev["measure"]["model"] = {"file": det.get("model"), "sha256": None,
                                          "note": "model hash not recorded before MRV records existed"}
            ev["decision"]["rules_version"] = None
            ev["decision"]["rules"] = None
            ev["decision"]["note"] = "decided before rules were versioned"
            ev["backfilled"] = True
            r.evidence = mrv._seal(ev)
            done += 1
        db.commit()
    print(f"backfilled {done} reports ({missing} stored frames missing)")


if __name__ == "__main__":
    main()
