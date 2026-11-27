"""Firebase Auth without a service-account key.

- ID tokens are verified locally against Google's public signing certificates (cached for as
  long as Google says), with audience = project id and issuer = securetoken.google.com/<project>.
- Staff accounts are created, and password-reset emails sent, through Firebase's public REST API
  with the web API key (the same calls the browser SDK makes).
"""

from __future__ import annotations

import re
import threading
import time

import requests
from google.auth import jwt

from app.config import get_settings

CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
REST = "https://identitytoolkit.googleapis.com/v1"
_certs: dict[str, str] = {}
_certs_expire = 0.0
_lock = threading.Lock()


class FirebaseError(Exception):
    """A Firebase REST call failed; `code` is Firebase's error code, e.g. EMAIL_EXISTS."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def enabled() -> bool:
    return bool(get_settings().firebase_project_id)


def _public_certs() -> dict[str, str]:
    global _certs, _certs_expire
    with _lock:
        if not _certs or time.time() > _certs_expire:
            r = requests.get(CERTS_URL, timeout=10)
            r.raise_for_status()
            m = re.search(r"max-age=(\d+)", r.headers.get("Cache-Control", ""))
            _certs, _certs_expire = r.json(), time.time() + (int(m.group(1)) if m else 3600)
        return _certs


def verify_id_token(token: str) -> dict | None:
    """Claims of a valid Firebase ID token for this project, or None."""
    project = get_settings().firebase_project_id
    if not project or not token:
        return None
    try:
        claims = jwt.decode(token, certs=_public_certs(), audience=project, clock_skew_in_seconds=30)
    except Exception:  # noqa: BLE001 - any invalid token is simply "not signed in"
        return None
    if claims.get("iss") != f"https://securetoken.google.com/{project}" or not claims.get("sub"):
        return None
    return claims


def _post(path: str, body: dict) -> dict:
    key = get_settings().firebase_api_key
    if not key:
        raise FirebaseError("FIREBASE_API_KEY_NOT_SET")
    r = requests.post(f"{REST}/{path}?key={key}", json=body, timeout=15)
    data = r.json() if r.content else {}
    if r.status_code != 200:
        msg = (data.get("error") or {}).get("message", f"HTTP_{r.status_code}")
        raise FirebaseError(msg.split(" ")[0])
    return data


def create_password_user(email: str, password: str) -> str:
    """Create an email/password sign-in account. Returns the Firebase uid."""
    return _post("accounts:signUp", {"email": email, "password": password, "returnSecureToken": False})["localId"]


def send_password_reset(email: str) -> None:
    _post("accounts:sendOobCode", {"requestType": "PASSWORD_RESET", "email": email})


ERROR_TEXT = {
    "EMAIL_EXISTS": "A Firebase sign-in account already exists for this email. It links automatically "
                    "the first time the person signs in with a verified email.",
    "OPERATION_NOT_ALLOWED": "Email/Password sign-in is turned off in the Firebase console "
                             "(Authentication > Sign-in method).",
    "WEAK_PASSWORD": "Firebase rejected the password as too weak (at least 6 characters).",
    "FIREBASE_API_KEY_NOT_SET": "FIREBASE_API_KEY is not set on the server.",
    "EMAIL_NOT_FOUND": "No Firebase sign-in account exists for this email.",
}


def explain(e: FirebaseError) -> str:
    return ERROR_TEXT.get(e.code, f"Firebase error: {e.code}")
