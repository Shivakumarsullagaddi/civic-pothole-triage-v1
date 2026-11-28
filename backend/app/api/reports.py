from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from geoalchemy2.shape import to_shape
from sqlalchemy.orm import Session

from app.auth import citizen_uid
from app.netutil import client_ip
from app.db import get_db
from app.integrity.exif import read_exif
from app.mrv import amend
from app.models import Report
from app.pipeline.detect import Detector, get_detector
from app.pipeline.ingest import MAX_FRAME_BYTES, InputError, build_input
from app.pipeline.run import run_report
from app.ratelimit import check_limits
from app.schemas import ReportOut
from app.states import ReportState
from app.storage import get_storage

router = APIRouter(prefix="/api/reports", tags=["reports"])


def report_out(report: Report) -> ReportOut:
    p = to_shape(report.location)
    issue = report.issue
    return ReportOut(
        id=report.id,
        state=report.state,
        issue_id=report.issue_id,
        lat=p.y,
        lng=p.x,
        gps_accuracy_m=report.gps_accuracy_m,
        capture_source=report.capture_source,
        location_source=report.location_source,
        received_at=report.received_at,
        frame_count=len(report.photo_uris or []),
        severity=report.severity,
        detections=report.detections,
        trust_score=report.trust_score,
        trust_signals=report.trust_signals,
        reject_reason=report.reject_reason,
        issue_status=issue.status if issue else None,
        issue_report_count=issue.report_count if issue else None,
        repair_check=(report.detections or {}).get("repair_check"),
        ward_name=f"Ward {issue.ward.ward_no} {issue.ward.name}" if issue and issue.ward else None,
        corporation=issue.ward.corporation if issue and issue.ward else None,
        authority_name=issue.authority.name if issue and issue.authority else None,
        appeal=report.appeal,
        record_sha256=(report.evidence or {}).get("record_sha256"),
    )


@router.post("", response_model=ReportOut, status_code=201)
def create_report(
    request: Request,
    frames: Annotated[list[UploadFile], File(description="1 to 3 full camera frames")],
    device_id: Annotated[str, Form()],
    lat: Annotated[float | None, Form()] = None,
    lng: Annotated[float | None, Form()] = None,
    location_source: Annotated[Literal["gps", "manual"], Form()] = "gps",
    accuracy_m: Annotated[float | None, Form()] = None,
    captured_at: Annotated[datetime | None, Form()] = None,
    capture_source: Annotated[Literal["camera", "upload"], Form()] = "camera",
    db: Session = Depends(get_db),
    detector: Detector | None = Depends(get_detector),
    uid: str | None = Depends(citizen_uid),
) -> ReportOut:
    if reason := check_limits(db, device_id, client_ip(request)):
        raise HTTPException(status_code=429, detail=reason)
    # Read one byte past the limit so oversized frames are rejected without reading them whole.
    data = [f.file.read(MAX_FRAME_BYTES + 1) for f in frames]
    source: str = location_source
    if lat is None or lng is None:
        # No location sent: fall back to the photo's own GPS (gallery photos often carry it).
        exif = read_exif(data[0]) if data and data[0] else None
        if exif is None or exif.lat is None or exif.lng is None:
            raise HTTPException(status_code=422, detail="No location: allow location access, or drop a pin on the map")
        lat, lng, accuracy_m, source = exif.lat, exif.lng, None, "photo"
    elif source == "manual":
        accuracy_m = None
    try:
        inp = build_input(data, lat, lng, accuracy_m, captured_at, device_id, capture_source, source)
    except InputError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    report = run_report(db, get_storage(), inp, detector, citizen_uid=uid)
    return report_out(report)


@router.get("/{report_id}", response_model=ReportOut)
def get_report(report_id: str, db: Session = Depends(get_db)) -> ReportOut:
    report = db.get(Report, report_id)
    if report is None:
        raise HTTPException(status_code=404, detail="Report not found")
    return report_out(report)


my_router = APIRouter(prefix="/api/my", tags=["citizen"])


@my_router.get("/reports", response_model=list[ReportOut], summary="Reports from this browser and, if signed in, this Google account")
def my_reports(device_id: str = Query("", max_length=64), uid: str | None = Depends(citizen_uid),
               db: Session = Depends(get_db)) -> list[ReportOut]:
    conds = []
    if len(device_id) >= 8:
        conds.append(Report.device_id == device_id)
    if uid:
        conds.append(Report.citizen_uid == uid)
    if not conds:
        return []
    rows = db.scalars(select(Report).where(or_(*conds)).order_by(Report.received_at.desc()).limit(100))
    return [report_out(r) for r in rows]


class AppealIn(BaseModel):
    device_id: str = Field(max_length=64)
    note: str = Field(min_length=3, max_length=500)


APPEALABLE = {ReportState.NO_DAMAGE, ReportState.NEEDS_REVIEW, ReportState.REJECTED}


@router.post("/{report_id}/appeal", response_model=ReportOut, summary="Ask a person to look again at an AI decision")
def appeal(report_id: str, body: AppealIn, uid: str | None = Depends(citizen_uid),
           db: Session = Depends(get_db)) -> ReportOut:
    report = db.get(Report, report_id)
    owner = report is not None and (report.device_id == body.device_id or (uid and report.citizen_uid == uid))
    if not owner:
        raise HTTPException(404, "Report not found")
    if report.state not in APPEALABLE:
        raise HTTPException(409, "Only reports that were not accepted can be appealed")
    if report.appeal:
        raise HTTPException(409, "This report has already been appealed")
    report.appeal = {"status": "pending", "note": body.note.strip(), "at": datetime.now(timezone.utc).isoformat(),
                     "ai_state": report.state}
    amend(report, "appeal_filed", {"note": body.note.strip()}, actor="citizen")
    db.commit()
    db.refresh(report)
    return report_out(report)
