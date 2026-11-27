"""Admin switches. Public: whether anti-spoofing is on, and its change history without names.
Admin: turn it on or off, with a reason (logged, and part of the versioned rules)."""

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import mrv
from app.auth import require_admin
from app.db import get_db
from app.models import AppSetting, SettingChange, User
from app.switches import DEFAULTS, set_switch

router = APIRouter(tags=["settings"])


class SwitchChange(BaseModel):
    enabled: bool
    at: datetime
    by: str  # role only on public pages
    reason: str | None


class SwitchState(BaseModel):
    key: str
    enabled: bool
    updated_at: datetime | None
    rules_version: str
    history: list[SwitchChange]


class SwitchIn(BaseModel):
    enabled: bool
    reason: str = Field(min_length=5, max_length=300)


def _state(db: Session, key: str, show_names: bool = False) -> SwitchState:
    row = db.get(AppSetting, key)
    changes = db.scalars(select(SettingChange).where(SettingChange.key == key)
                         .order_by(SettingChange.at.desc()).limit(20)).all()
    return SwitchState(
        key=key, enabled=bool(row.value.get("enabled")) if row else DEFAULTS[key],
        updated_at=row.updated_at if row else None, rules_version=mrv.rules_version(),
        history=[SwitchChange(enabled=bool(c.value.get("enabled")), at=c.at,
                              by=c.actor if show_names else "admin", reason=c.reason) for c in changes])


@router.get("/api/settings/antispoof", response_model=SwitchState, summary="Is the anti-spoofing check on?")
def get_antispoof(db: Session = Depends(get_db)) -> SwitchState:
    return _state(db, "antispoof")


@router.put("/api/admin/settings/antispoof", response_model=SwitchState, summary="Turn anti-spoofing on or off")
def put_antispoof(body: SwitchIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)) -> SwitchState:
    set_switch(db, "antispoof", body.enabled, admin.email, body.reason.strip())
    return _state(db, "antispoof", show_names=True)
