"""MRV endpoints.

Public: the Measure -> Report -> Verify chain of one pothole, the MRV ledger (recent evidence
records, integrity, per-corporation fairness numbers) and the versions deciding right now.
Staff: a report's full evidence record, replay (re-run the model on the stored frames), and
deciding citizen appeals (a person overrides or upholds the AI, with a reason on record).
"""

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from geoalchemy2.shape import to_shape
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app import labels, mrv
from app.api.issues import issue_out
from app.auth import require_authority
from app.db import get_db
from app.lifecycle.transitions import ACTIVE, SLA_DAYS, start_clock
from app.models import DeletedRecord, Issue, IssueEvent, Report, TrainingLabel, Ward
from app.pipeline.cluster import attach_to_issue
from app.pipeline.detect import Detector, get_detector
from app.schemas import IssueOut
from app.states import EventType, IssueStatus, ReportState
from app.storage import get_storage

router = APIRouter(tags=["mrv"])


class PublicRecord(BaseModel):
    report_ref: str
    received_at: datetime
    state: str
    severity: str | None
    capture_source: str
    frames: int
    input_sha256: list[str]
    model_file: str | None
    model_sha256: str | None
    burst_score: float | None
    trust_score: float | None
    rules_version: str | None
    ward_data_version: str | None
    repair_check: str | None
    amendments: list[dict]
    record_sha256: str | None
    record_intact: bool | None
    backfilled: bool


class StepEvent(BaseModel):
    at: datetime
    note: str | None
    to_status: str | None = None


class ReportStep(BaseModel):
    ward: str | None
    corporation: str | None
    authority_name: str | None
    ward_data_version: str
    sla_days: int
    due_at: datetime | None
    overdue: bool
    escalation_level: int
    routing: list[StepEvent]
    escalations: list[StepEvent]


class VerifyCheck(BaseModel):
    at: datetime
    report_ref: str
    outcome: str
    detail: str | None


class VerifyStep(BaseModel):
    status: str
    claimed_fixed: list[StepEvent]
    checks: list[VerifyCheck]
    verified_at: datetime | None
    reopened_count: int


class IssueMRV(BaseModel):
    issue: IssueOut
    measure: list[PublicRecord]
    report: ReportStep
    verify: VerifyStep
    current_rules_version: str


class Versions(BaseModel):
    schema_: str = Field(alias="schema")
    model: dict | None
    rules_version: str
    rules: dict
    ward_data_version: str


class LedgerRow(PublicRecord):
    issue_id: str | None
    issue_status: str | None
    ward: str | None
    corporation: str | None
    appeal: str | None


class FairnessRow(BaseModel):
    corporation: str
    potholes: int
    open: int
    overdue: int
    verified_fixed: int
    median_days_to_verified_fix: float | None


class LedgerTotals(BaseModel):
    records: int
    accepted: int
    held: int
    not_accepted: int
    appeals_pending: int
    appeals_overturned: int
    appeals_upheld: int
    deleted: int


class DeletedRow(BaseModel):
    report_ref: str
    received_at: datetime | None
    state: str | None
    deleted_at: datetime
    reason: str
    final_record_sha256: str | None


class Ledger(BaseModel):
    generated_at: datetime
    versions: Versions
    totals: LedgerTotals
    fairness: list[FairnessRow]
    records: list[LedgerRow]
    deleted: list[DeletedRow]


def _events(issue: Issue, kind: str) -> list[StepEvent]:
    return [StepEvent(at=e.at, note=e.note, to_status=e.to_status) for e in issue.events if e.type == kind]


@router.get("/api/mrv/versions", response_model=Versions, summary="Model, rules and data versions deciding right now")
def current_versions(detector: Detector | None = Depends(get_detector)) -> dict:
    return mrv.versions(detector)


@router.get("/api/issues/{issue_id}/mrv", response_model=IssueMRV, summary="Public MRV chain of one pothole")
def issue_mrv(issue_id: str, db: Session = Depends(get_db)) -> IssueMRV:
    issue = db.get(Issue, issue_id)
    if issue is None:
        raise HTTPException(404, "Issue not found")
    reports = sorted(issue.reports, key=lambda r: r.received_at)
    base = issue_out(issue)
    checks = []
    for r in reports:
        rc = (r.detections or {}).get("repair_check")
        if rc:
            checks.append(VerifyCheck(at=r.received_at, report_ref=r.id[:8], outcome=rc["outcome"], detail=rc.get("detail")))
    claimed = [StepEvent(at=e.at, note=e.note, to_status=e.to_status) for e in issue.events
               if e.to_status == IssueStatus.CLAIMED_FIXED]
    verified = [e.at for e in issue.events if e.to_status == IssueStatus.VERIFIED_FIXED]
    return IssueMRV(
        issue=IssueOut(**base),
        measure=[PublicRecord(**mrv.public_record(r)) for r in reports],
        report=ReportStep(
            ward=f"Ward {issue.ward.ward_no} {issue.ward.name}" if issue.ward else None,
            corporation=issue.ward.corporation if issue.ward else None,
            authority_name=issue.authority.name if issue.authority else None,
            ward_data_version=mrv.WARD_DATA_VERSION,
            sla_days=SLA_DAYS.get(issue.severity, SLA_DAYS[None]),
            due_at=issue.due_at, overdue=base["overdue"], escalation_level=issue.escalation_level,
            routing=_events(issue, EventType.CREATED) + _events(issue, EventType.ROUTED),
            escalations=_events(issue, EventType.ESCALATED)),
        verify=VerifyStep(
            status=issue.status, claimed_fixed=claimed, checks=checks,
            verified_at=verified[-1] if verified else None,
            reopened_count=sum(1 for e in issue.events if e.to_status == IssueStatus.REOPENED)),
        current_rules_version=mrv.rules_version(),
    )


@router.get("/api/ledger", response_model=Ledger, summary="Public MRV ledger: recent evidence records and fairness")
def ledger(limit: int = Query(50, ge=1, le=200), db: Session = Depends(get_db),
           detector: Detector | None = Depends(get_detector)) -> Ledger:
    now = datetime.now(timezone.utc)
    by_state = dict(db.execute(select(Report.state, func.count()).group_by(Report.state)).all())
    appeals = [a for (a,) in db.execute(select(Report.appeal).where(Report.appeal.is_not(None)))]
    rows = db.scalars(select(Report).options(joinedload(Report.issue).joinedload(Issue.ward))
                      .order_by(Report.received_at.desc()).limit(limit)).unique().all()
    records = []
    for r in rows:
        issue = r.issue
        records.append(LedgerRow(
            **mrv.public_record(r), issue_id=r.issue_id, issue_status=issue.status if issue else None,
            ward=f"Ward {issue.ward.ward_no} {issue.ward.name}" if issue and issue.ward else None,
            corporation=issue.ward.corporation if issue and issue.ward else None,
            appeal=(r.appeal or {}).get("status")))

    overdue_cond = Issue.status.in_(list(ACTIVE)) & (Issue.due_at < now)
    fixed_at = (select(IssueEvent.issue_id, func.min(IssueEvent.at).label("at"))
                .where(IssueEvent.to_status == IssueStatus.VERIFIED_FIXED).group_by(IssueEvent.issue_id).subquery())
    fair = db.execute(
        select(Ward.corporation, func.count(Issue.id),
               func.count(Issue.id).filter(Issue.status.in_(list(ACTIVE))),
               func.count(Issue.id).filter(overdue_cond),
               func.count(Issue.id).filter(Issue.status == IssueStatus.VERIFIED_FIXED),
               func.percentile_cont(0.5).within_group(func.extract("epoch", fixed_at.c.at - Issue.opened_at) / 86400))
        .select_from(Ward).join(Issue, Issue.ward_id == Ward.id, isouter=True)
        .join(fixed_at, fixed_at.c.issue_id == Issue.id, isouter=True)
        .group_by(Ward.corporation).order_by(Ward.corporation)).all()

    return Ledger(
        generated_at=now,
        versions=Versions(**mrv.versions(detector)),
        totals=LedgerTotals(
            records=sum(by_state.values()),
            accepted=by_state.get(ReportState.ACCEPTED, 0),
            held=by_state.get(ReportState.NEEDS_REVIEW, 0),
            not_accepted=by_state.get(ReportState.NO_DAMAGE, 0) + by_state.get(ReportState.REJECTED, 0),
            appeals_pending=sum(1 for a in appeals if a.get("status") == "pending"),
            appeals_overturned=sum(1 for a in appeals if a.get("status") == "overturned"),
            appeals_upheld=sum(1 for a in appeals if a.get("status") == "upheld"),
            deleted=db.scalar(select(func.count()).select_from(DeletedRecord)) or 0),
        fairness=[FairnessRow(corporation=c, potholes=n, open=o, overdue=d, verified_fixed=v,
                              median_days_to_verified_fix=round(m, 1) if m is not None else None)
                  for c, n, o, d, v, m in fair],
        records=records,
        deleted=[DeletedRow(report_ref=d.report_id[:8], received_at=d.received_at, state=d.state,
                            deleted_at=d.deleted_at, reason=d.reason, final_record_sha256=d.final_record_sha256)
                 for d in db.scalars(select(DeletedRecord).order_by(DeletedRecord.deleted_at.desc()).limit(20))],
    )


# ---- Staff ----

class Evidence(BaseModel):
    report_id: str
    record_intact: bool
    evidence: dict | None


@router.get("/api/authority/reports/{report_id}/evidence", response_model=Evidence, summary="Full MRV evidence record")
def evidence(report_id: str, _: str = Depends(require_authority), db: Session = Depends(get_db)) -> Evidence:
    r = db.get(Report, report_id)
    if r is None:
        raise HTTPException(404, "Report not found")
    return Evidence(report_id=r.id, record_intact=mrv.verify_record(r.evidence), evidence=r.evidence)


class ReplayFrame(BaseModel):
    frame: int
    stored_boxes: int
    replay_boxes: int
    same: bool
    ms: int


class Replay(BaseModel):
    model: dict | None
    not_scored: bool = False
    inputs_intact: bool
    record_intact: bool
    model_matches: bool
    identical: bool
    frames: list[ReplayFrame]
    stored_burst_score: float | None = None
    replay_burst_score: float | None = None
    note: str | None = None


@router.post("/api/authority/reports/{report_id}/replay", response_model=Replay,
             summary="Re-run the model on the stored frames and compare with the stored result")
def replay(report_id: str, _: str = Depends(require_authority), db: Session = Depends(get_db),
           detector: Detector | None = Depends(get_detector)) -> Replay:
    r = db.get(Report, report_id)
    if r is None:
        raise HTTPException(404, "Report not found")
    return Replay(**mrv.replay(r, get_storage(), detector))


class AppealRow(BaseModel):
    id: str
    received_at: datetime
    state: str
    severity: str | None
    trust_score: float | None
    reasons: list[str]
    reject_reason: str | None
    burst_score: float | None
    lat: float
    lng: float
    appeal: dict
    ai_state: str  # what the AI decided before any appeal decision


def ai_state_of(r: Report) -> str:
    """The AI's own decision: the state stored at filing, else the decision amendment's from_state."""
    if (r.appeal or {}).get("ai_state"):
        return r.appeal["ai_state"]
    for a in (r.evidence or {}).get("amendments", []):
        if a.get("kind", "").startswith("appeal_") and (a.get("data") or {}).get("from_state"):
            return a["data"]["from_state"]
    return r.state


def appeal_row(r: Report) -> AppealRow:
    p = to_shape(r.location)
    return AppealRow(
        id=r.id, received_at=r.received_at, state=r.state, severity=r.severity, trust_score=r.trust_score,
        reasons=[s["detail"] for s in (r.trust_signals or {}).get("signals", [])], reject_reason=r.reject_reason,
        burst_score=(r.detections or {}).get("burst_score"), lat=p.y, lng=p.x, appeal=r.appeal, ai_state=ai_state_of(r))


class AppealDecision(BaseModel):
    decision: Literal["overturn", "uphold"]
    reason: str = Field(min_length=5, max_length=500)


@router.get("/api/authority/appeals", response_model=list[AppealRow], summary="Citizen appeals, pending first")
def appeals(_: str = Depends(require_authority), db: Session = Depends(get_db)) -> list[AppealRow]:
    rows = db.scalars(select(Report).where(Report.appeal.is_not(None)).order_by(Report.received_at.desc())).all()
    out = [appeal_row(r) for r in rows]
    return sorted(out, key=lambda a: a.appeal.get("status") != "pending")


@router.post("/api/authority/reports/{report_id}/appeal", response_model=AppealRow, summary="Decide a citizen appeal")
def decide_appeal(report_id: str, body: AppealDecision, actor: str = Depends(require_authority),
                  db: Session = Depends(get_db)) -> AppealRow:
    r = db.get(Report, report_id)
    if r is None or not r.appeal:
        raise HTTPException(404, "Appeal not found")
    if r.appeal.get("status") != "pending":
        raise HTTPException(409, "This appeal has already been decided")
    reason = body.reason.strip()
    previous = r.state
    if body.decision == "overturn":
        r.state = ReportState.ACCEPTED
        p = to_shape(r.location)
        if r.issue_id is None:
            issue = attach_to_issue(db, r, p.y, p.x, r.gps_accuracy_m)
        else:
            issue = r.issue
            if issue.status == IssueStatus.UNVERIFIED:
                issue.status = IssueStatus.OPEN
                start_clock(issue)
                db.add(IssueEvent(issue_id=issue.id, type=EventType.STATUS_CHANGED,
                                  from_status=IssueStatus.UNVERIFIED, to_status=IssueStatus.OPEN,
                                  actor=actor, note=f"Citizen appeal accepted by staff: {reason}"))
        db.flush()
        db.add(IssueEvent(issue_id=issue.id, type=EventType.APPEAL_ACCEPTED, actor=actor,
                          note=f"Report {r.id[:8]} accepted on appeal (AI said {previous}): {reason}"))
    # A person decided: store it as a training label (spoofed photos are never trained on).
    if body.decision == "overturn":
        labels.record(db, r, labels.POTHOLE, "appeal_overturned", "human", actor, reason, ai_state=previous)
    else:
        labels.record(db, r, labels.UNUSABLE if previous == ReportState.REJECTED else labels.NO_POTHOLE,
                      "appeal_upheld", "human", actor, reason, ai_state=previous)
    r.appeal = {**r.appeal, "status": "overturned" if body.decision == "overturn" else "upheld",
                "decided_by": actor, "reason": reason, "decided_at": datetime.now(timezone.utc).isoformat()}
    mrv.amend(r, f"appeal_{r.appeal['status']}", {"from_state": previous, "to_state": r.state,
                                                  "reason": reason, "issue_id": r.issue_id}, actor=actor)
    db.commit()
    db.refresh(r)
    return appeal_row(r)


class LabelCount(BaseModel):
    label: str
    strength: str
    source: str
    count: int


class LabelSummary(BaseModel):
    total: int
    by_label: dict[str, int]
    rows: list[LabelCount]


@router.get("/api/authority/labels", response_model=LabelSummary, summary="Training labels collected from outcomes")
def label_summary(_: str = Depends(require_authority), db: Session = Depends(get_db)) -> LabelSummary:
    rows = db.execute(select(TrainingLabel.label, TrainingLabel.strength, TrainingLabel.source, func.count())
                      .group_by(TrainingLabel.label, TrainingLabel.strength, TrainingLabel.source)
                      .order_by(TrainingLabel.label, TrainingLabel.strength)).all()
    by_label: dict[str, int] = {}
    for label, _s, _src, n in rows:
        by_label[label] = by_label.get(label, 0) + n
    return LabelSummary(total=sum(by_label.values()), by_label=by_label,
                        rows=[LabelCount(label=a, strength=b, source=c, count=n) for a, b, c, n in rows])
