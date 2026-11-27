"""Admin switches stored in the database (AppSetting), cached for a few seconds per process.

`antispoof`: run the screen-recapture checks (phone/laptop/TV detector + moiré). On by default.
Each switch is part of the versioned rules (app/mrv.py), so every evidence record shows which
setting decided it, and every change is logged in SettingChange.
"""

import time

from sqlalchemy.orm import Session

from app.models import AppSetting, SettingChange, utcnow

DEFAULTS = {"antispoof": True}
TTL_S = 3.0
_cache: dict[str, tuple[bool, float]] = {}


def is_on(key: str) -> bool:
    hit = _cache.get(key)
    if hit and time.monotonic() - hit[1] < TTL_S:
        return hit[0]
    value = DEFAULTS[key]
    try:
        from app.db import SessionLocal

        with SessionLocal() as db:
            row = db.get(AppSetting, key)
            if row is not None:
                value = bool(row.value.get("enabled", value))
    except Exception:  # noqa: BLE001 - no table yet / database down: use the safe default
        pass
    _cache[key] = (value, time.monotonic())
    return value


def set_switch(db: Session, key: str, enabled: bool, actor: str, reason: str | None) -> AppSetting:
    if key not in DEFAULTS:
        raise KeyError(key)
    row = db.get(AppSetting, key)
    if row is None:
        row = AppSetting(key=key, value={"enabled": enabled})
        db.add(row)
    row.value, row.updated_by, row.updated_at = {"enabled": enabled}, actor, utcnow()
    db.add(SettingChange(key=key, value={"enabled": enabled}, actor=actor, reason=reason))
    db.commit()
    _cache.pop(key, None)
    return row


def forget_cache() -> None:
    _cache.clear()
