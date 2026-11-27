"""Live updates over Server-Sent Events: GET /api/live.

The server sends `event: change` whenever reports, potholes or their history change. Pages
then refetch what they show, so no page needs a Refresh button.

Cost: one tiny "change cursor" query (counts and maxima) at most every 2 seconds, shared by
every open connection. A stream closes itself after ~1 minute; the browser reconnects on its
own, so a Cloud Run instance is never held open forever by one tab.
"""

import asyncio
import json
import time

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import text

from app.db import engine

router = APIRouter(tags=["live"])

POLL_S = 2.0
STREAM_S = 55  # short streams: the browser reconnects in 3 s, and a reload or deploy never waits long
PING_S = 20
CURSOR_SQL = text("""
    SELECT (SELECT count(*) FROM report), (SELECT max(received_at) FROM report),
           (SELECT max(id) FROM issue_event), (SELECT count(*) FROM issue),
           (SELECT max(updated_at) FROM issue), (SELECT count(*) FROM report WHERE appeal IS NOT NULL),
           (SELECT count(*) FROM report WHERE appeal->>'status' = 'pending'),
           (SELECT max(appeal->>'decided_at') FROM report),
           (SELECT max(id) FROM setting_change)
""")

_cursor: str | None = None
_cursor_at = 0.0
_lock = asyncio.Lock()


def _read_cursor() -> str:
    with engine.connect() as conn:
        return "|".join(str(v) for v in conn.execute(CURSOR_SQL).one())


async def change_cursor() -> str | None:
    """The shared cursor, recomputed at most once per POLL_S for all listeners together."""
    global _cursor, _cursor_at
    async with _lock:
        if time.monotonic() - _cursor_at >= POLL_S:
            try:
                _cursor = await asyncio.to_thread(_read_cursor)
            except Exception:  # noqa: BLE001 - database hiccup: keep the last cursor
                pass
            _cursor_at = time.monotonic()
        return _cursor


@router.get("/api/live", summary="Server-Sent Events: 'change' whenever data changes")
async def live(request: Request) -> StreamingResponse:
    async def stream():
        yield "retry: 3000\n\n"
        last, last_sent, end = None, time.monotonic(), time.monotonic() + STREAM_S
        while time.monotonic() < end:
            if await request.is_disconnected():
                return
            cur = await change_cursor()
            if cur is not None and cur != last:
                yield f"event: change\ndata: {json.dumps({'cursor': cur, 'first': last is None})}\n\n"
                last, last_sent = cur, time.monotonic()
            elif time.monotonic() - last_sent > PING_S:
                yield ": ping\n\n"
                last_sent = time.monotonic()
            await asyncio.sleep(POLL_S)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
