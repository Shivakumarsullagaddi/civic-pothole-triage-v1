"""The caller's network address for rate limits."""

import os

from fastapi import Request


def client_ip(request: Request) -> str | None:
    """On Cloud Run, Google's front end appends the real client address as the LAST
    X-Forwarded-For entry; earlier entries come from the caller and can be forged."""
    if os.environ.get("K_SERVICE"):
        parts = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
        if parts:
            return parts[-1]
    return request.client.host if request.client else None
