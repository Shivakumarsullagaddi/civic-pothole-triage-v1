"""Training labels from real outcomes (see models.TrainingLabel). Recorded as things happen;
nothing is trained here. Each (report, source) is stored once."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Report, TrainingLabel

POTHOLE, NO_POTHOLE, UNUSABLE = "pothole", "no_pothole", "unusable"


def is_repair_check(report: Report) -> bool:
    return bool((report.detections or {}).get("repair_check"))


def record(db: Session, report: Report, label: str, source: str, strength: str,
           actor: str = "system", note: str | None = None, ai_state: str | None = None) -> None:
    if db.scalar(select(TrainingLabel.id).where(TrainingLabel.report_id == report.id,
                                                TrainingLabel.source == source)):
        return
    for obj in db.new:  # also skip duplicates added earlier in this same transaction
        if isinstance(obj, TrainingLabel) and obj.report_id == report.id and obj.source == source:
            return
    ev = report.evidence or {}
    model = (ev.get("measure") or {}).get("model") or {}
    db.add(TrainingLabel(
        report_id=report.id, issue_id=report.issue_id, label=label, strength=strength, source=source,
        actor=actor, note=note, ai_state=ai_state or report.state, ai_burst_score=(report.detections or {}).get("burst_score"),
        model_sha256=model.get("sha256"), record_sha256=ev.get("record_sha256")))


def record_issue(db: Session, reports: list[Report], label: str, source: str, actor: str, note: str | None) -> None:
    """Label every original report of a pothole (not the later repair-check photos)."""
    for r in reports:
        if not is_repair_check(r):
            record(db, r, label, source, "human", actor, note)


def backfill(db: Session) -> int:
    """Rebuild labels from history recorded before labels existed (safe to re-run).

    Office actions label only the reports received before the action; repair checks and
    crowd corroboration come from what each report stored at the time.
    """
    from app.models import Issue, IssueEvent
    from app.states import EventType, IssueStatus

    before = db.query(TrainingLabel).count()
    actions = {IssueStatus.ACKNOWLEDGED: "acknowledge", IssueStatus.CLAIMED_FIXED: "claim_fixed",
               IssueStatus.DISMISSED: "dismiss"}
    for e in db.scalars(select(IssueEvent).where(IssueEvent.type == EventType.STATUS_CHANGED,
                                                 IssueEvent.to_status.in_(list(actions)),
                                                 IssueEvent.actor != "system")):
        issue = db.get(Issue, e.issue_id)
        if issue is None:
            continue
        action = actions[e.to_status]
        label = NO_POTHOLE if action == "dismiss" else POTHOLE
        record_issue(db, [r for r in issue.reports if r.received_at <= e.at], label, f"office_{action}", e.actor, e.note)
        db.flush()
    for r in db.scalars(select(Report)):
        rc = (r.detections or {}).get("repair_check") or {}
        if rc.get("outcome") == "verified_fixed":
            record(db, r, NO_POTHOLE, "repair_verified", "model")
        elif rc.get("outcome") == "reopened":
            record(db, r, POTHOLE, "repair_reopened", "model")
        if (r.trust_signals or {}).get("corroborated"):
            record(db, r, POTHOLE, "crowd_corroborated", "crowd")
        appeal = r.appeal or {}
        if appeal.get("status") in ("overturned", "upheld"):
            before_appeal = next((a["data"].get("from_state") for a in (r.evidence or {}).get("amendments", [])
                                  if a["kind"].startswith("appeal_") and "from_state" in a["data"]), None)
            label = POTHOLE if appeal["status"] == "overturned" else (
                UNUSABLE if before_appeal == "rejected" else NO_POTHOLE)
            source = "appeal_overturned" if appeal["status"] == "overturned" else "appeal_upheld"
            record(db, r, label, source, "human", appeal.get("decided_by", "staff"), appeal.get("reason"),
                   ai_state=before_appeal)
        db.flush()
    db.commit()
    return db.query(TrainingLabel).count() - before
