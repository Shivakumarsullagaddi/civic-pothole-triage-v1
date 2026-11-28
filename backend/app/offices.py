"""Who may act on a pothole, and how to e-mail its responsible office."""

from __future__ import annotations

import re

from app.config import get_settings
from app.models import Authority, Issue, User

EMAIL = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


def chain_ids(authority: Authority | None) -> list[int]:
    """The office and every office above it (ward -> zone -> corporation -> GBA)."""
    out, seen = [], set()
    while authority is not None and authority.id not in seen:
        out.append(authority.id)
        seen.add(authority.id)
        authority = authority.parent
    return out


def can_act(user: User | None, issue: Issue) -> bool:
    """Admins act anywhere. A ward officer acts on their own ward's potholes, even after they
    escalate to the zone; a zone or corporation officer acts on potholes currently with their office
    or with an office below it. Officers without an office, and the shared authority token, are not
    restricted."""
    if user is None or user.role == "admin" or user.authority_id is None:
        return True
    own_ward_office = issue.ward.authority_id if issue.ward else None
    return user.authority_id == own_ward_office or user.authority_id in chain_ids(issue.authority)


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:48]


def office_email(authority: Authority | None) -> tuple[str | None, bool]:
    """(address, is_demo). An official address set by an admin wins. Otherwise, when DEMO_OFFICE_INBOX
    is configured, a clearly-labelled plus address on the team's demo inbox, so a demo e-mail really
    arrives. Never an invented government address."""
    if authority is None:
        return None, False
    if authority.email:
        return authority.email, False
    inbox = get_settings().demo_office_inbox.strip()
    if not EMAIL.match(inbox):
        return None, False
    local, domain = inbox.split("@", 1)
    return f"{local.split('+', 1)[0]}+{_slug(authority.key)}@{domain}", True
