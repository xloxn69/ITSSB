"""Local API request and session protection (docs/04 §11-12, docs/05 §8, docs/17 §3).

Loopback binding limits who can connect, not which web page is asking. A page
from anywhere that the kiosk browser visits could aim requests at
127.0.0.1:8765, so every protected request must prove it came from the
driver UI this service served:

1. Host names a loopback host (blocks DNS rebinding). Checked in api.py.
2. State changes carry an Origin that is exactly this service's origin
   (scheme, host, AND port: SameSite cookies do not isolate ports), never
   `null`; `Sec-Fetch-Site`, when sent, is `same-origin`; and the body is JSON.
3. A kiosk session cookie (HttpOnly, SameSite=Strict) issued with the UI page.
4. A per-session CSRF token in the `X-ITSSB-CSRF` header. Only same-origin
   script can read it (`GET /api/session` sends no CORS headers).
5. Sensitive actions also need an unlocked driver (PIN) on that session.

PINs are verified against scrypt hashes provisioned by an administrator in a
root-owned drivers file. There is no plaintext PIN, no default PIN, and no
override PIN. Failures are rate limited for the whole device.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import math
import re
import secrets
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger(__name__)

SESSION_COOKIE = "itssb_kiosk"
CSRF_HEADER = "X-ITSSB-CSRF"
MAX_KIOSK_SESSIONS = 8
DRIVER_SESSION_MAX_S = 12 * 3600  # one long shift; Lock ends it sooner

# scrypt parameters: ~16 MiB and well under a second on a Pi 5.
SCRYPT_N, SCRYPT_R, SCRYPT_P = 2**14, 8, 1

FREE_ATTEMPTS = 5
LOCKOUT_BASE_S = 30.0
LOCKOUT_MAX_S = 15 * 60.0


# ── Request checks ───────────────────────────────────────────────────


def allowed_origins(port: int) -> frozenset[str]:
    return frozenset({f"http://127.0.0.1:{port}", f"http://localhost:{port}"})


def check_state_change(headers: Mapping[str, str], origins: frozenset[str]) -> str | None:
    """Returns why a state-changing request is refused, or None if it may proceed
    to the session and CSRF checks."""
    origin = headers.get("Origin")
    if origin is None or origin == "null" or origin not in origins:
        return "origin not allowed"
    site = headers.get("Sec-Fetch-Site")
    if site is not None and site != "same-origin":
        return "cross-site request"
    ctype = (headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
    if ctype != "application/json":
        return "JSON body required"
    return None


def check_protected_read(headers: Mapping[str, str]) -> str | None:
    """Protected reads come from same-origin script. A browser that sends
    Sec-Fetch-Site says where the request came from; refuse anything else."""
    site = headers.get("Sec-Fetch-Site")
    if site is not None and site not in ("same-origin", "none"):
        return "cross-site request"
    return None


def read_cookie(header: str | None, name: str = SESSION_COOKIE) -> str | None:
    if not header:
        return None
    for part in header.split(";"):
        k, _, v = part.strip().partition("=")
        if k == name and v:
            return v
    return None


# ── PIN hashing ──────────────────────────────────────────────────────


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


def hash_pin(pin: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.scrypt(pin.encode(), salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P, dklen=32)
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${_b64(salt)}${_b64(dk)}"


def verify_pin(pin: str, encoded: str) -> bool:
    try:
        scheme, n, r, p, salt, expected = encoded.split("$")
        if scheme != "scrypt":
            return False
        dk = hashlib.scrypt(
            pin.encode(),
            salt=base64.b64decode(salt),
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=len(base64.b64decode(expected)),
            maxmem=64 * 1024 * 1024,
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(dk, base64.b64decode(expected))


def valid_pin_format(pin: object) -> bool:
    return isinstance(pin, str) and pin.isdigit() and 4 <= len(pin) <= 12


# ── Drivers provisioned on this device ───────────────────────────────


@dataclass(frozen=True, slots=True)
class RouteChoice:
    route_version_id: str
    label: str


GRANT_RE = re.compile(r"^[A-Za-z0-9_-]{32,512}$")


@dataclass(frozen=True, slots=True)
class Driver:
    driver_id: str
    display_name: str
    pin_hash: str = field(repr=False)
    # Server-authorized driver operating secret (docs/08 §6-7), installed
    # by the managed shift exchange or legacy technical provisioning.
    # Never sent to the browser.
    operating_grant: str | None = field(default=None, repr=False)
    route_versions: tuple[RouteChoice, ...] = ()
    authorized_until_ms: int | None = None
    expires_mono: float | None = field(default=None, repr=False)


def load_drivers(path: Path | None) -> dict[str, Driver]:
    """Reads the administrator-provisioned drivers file. A missing or invalid
    file means no driver can unlock; it never falls back to a default."""
    if path is None or not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text())
        drivers = {}
        for d in raw["drivers"]:
            grant = d.get("operatingGrant")
            routes = tuple(
                RouteChoice(str(r["routeVersionId"]), str(r["label"]))
                for r in d.get("routeVersions", [])
            )
            driver = Driver(
                str(d["driverId"]),
                str(d["displayName"]),
                str(d["pinHash"]),
                str(grant) if grant else None,
                routes,
            )
            if not driver.pin_hash.startswith("scrypt$"):
                raise ValueError(f"driver {driver.driver_id}: pinHash must be an scrypt hash")
            if driver.operating_grant and not GRANT_RE.match(driver.operating_grant):
                raise ValueError(f"driver {driver.driver_id}: operatingGrant is not a grant")
            drivers[driver.driver_id] = driver
        return drivers
    except (OSError, ValueError, KeyError, TypeError) as exc:
        log.error("drivers file %s unusable (%s); no driver can unlock", path, exc)
        return {}


# ── Kiosk sessions ───────────────────────────────────────────────────


@dataclass(slots=True)
class KioskSession:
    session_id: str
    csrf: str
    driver: Driver | None = None
    unlocked_mono: float | None = None


class UnlockResult:
    OK = "ok"
    WRONG = "wrong_pin"
    LOCKED_OUT = "locked_out"
    UNKNOWN_DRIVER = "unknown_driver"
    BAD_INPUT = "bad_input"
    NOT_ALLOWED_NOW = "not_allowed_now"


class SessionManager:
    def __init__(
        self,
        drivers: dict[str, Driver],
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self.drivers = drivers
        self._mono = monotonic
        self._lock = threading.Lock()
        self._sessions: OrderedDict[str, KioskSession] = OrderedDict()
        self._failures = 0
        self._locked_until: float | None = None
        # One PIN attempt at a time: the lockout check, the hash, and the
        # counter update happen together, so parallel guesses can't race past
        # the limit or an in-flight guess finish during a lockout.
        self._attempt_lock = threading.Lock()

    def new_session(self) -> KioskSession:
        s = KioskSession(secrets.token_urlsafe(32), secrets.token_urlsafe(32))
        with self._lock:
            self._sessions[s.session_id] = s
            while len(self._sessions) > MAX_KIOSK_SESSIONS:
                self._sessions.popitem(last=False)
        return s

    def get(self, session_id: str | None, *, check_expiry: bool = True) -> KioskSession | None:
        if not session_id:
            return None
        with self._lock:
            s = self._sessions.get(session_id)
            if s is None:
                return None
            if check_expiry and (
                (
                    s.unlocked_mono is not None
                    and self._mono() - s.unlocked_mono > DRIVER_SESSION_MAX_S
                )
                or (
                    s.driver is not None
                    and s.driver.expires_mono is not None
                    and self._mono() >= s.driver.expires_mono
                )
            ):
                s.driver, s.unlocked_mono = None, None
            return s

    def replace_drivers(self, drivers: dict[str, Driver]) -> None:
        """A managed installation invalidates unlocked pages before another PIN can succeed."""
        with self._attempt_lock, self._lock:
            self.drivers = drivers
            for session in self._sessions.values():
                session.driver, session.unlocked_mono = None, None

    @staticmethod
    def csrf_ok(session: KioskSession, token: str | None) -> bool:
        return token is not None and hmac.compare_digest(session.csrf, token)

    def shift_remaining_ms(self, driver: Driver) -> int | None:
        """Time left on a managed shift by this device's monotonic clock, or None."""
        if driver.expires_mono is None:
            return None
        return max(0, math.floor((driver.expires_mono - self._mono()) * 1000))

    def lockout_remaining_s(self) -> float:
        with self._lock:
            if self._locked_until is None:
                return 0.0
            return max(0.0, self._locked_until - self._mono())

    def unlock(
        self,
        session: KioskSession,
        driver_id: object,
        pin: object,
        still_allowed: Callable[[], bool] | None = None,
    ) -> str:
        """`still_allowed` is re-evaluated at the moment of granting, after the
        PIN check, so a condition checked earlier (a run starting meanwhile)
        cannot be bypassed by timing."""
        with self._attempt_lock:
            return self._unlock(session, driver_id, pin, still_allowed)

    def _unlock(
        self,
        session: KioskSession,
        driver_id: object,
        pin: object,
        still_allowed: Callable[[], bool] | None = None,
    ) -> str:
        if not isinstance(driver_id, str) or not valid_pin_format(pin):
            return UnlockResult.BAD_INPUT
        if self.lockout_remaining_s() > 0:
            return UnlockResult.LOCKED_OUT
        driver = self.drivers.get(driver_id)
        if driver and driver.expires_mono is not None and self._mono() >= driver.expires_mono:
            driver = None
        # Hash even for an unknown driver so timing does not reveal the roster.
        ok = verify_pin(pin, driver.pin_hash) if driver else (verify_pin(pin, _DUMMY) and False)
        with self._lock:
            # A bounded grant may expire while scrypt runs. Never install it
            # after that deadline, even if the PIN matched before the wait.
            if driver and driver.expires_mono is not None and self._mono() >= driver.expires_mono:
                driver = None
            if ok and driver:
                self._failures = 0
                self._locked_until = None
                if still_allowed is not None and not still_allowed():
                    return UnlockResult.NOT_ALLOWED_NOW
                session.driver, session.unlocked_mono = driver, self._mono()
                log.info("driver %s unlocked", driver.driver_id)
                return UnlockResult.OK
            self._record_failure("driver unlock")
            return UnlockResult.UNKNOWN_DRIVER if driver is None else UnlockResult.WRONG

    def check_pin(self, pin_hash: str, pin: object) -> str:
        """Verifies one PIN under the same device-wide attempt limit as unlock,
        without unlocking any session. For narrow single-action capabilities,
        such as ending the trip a just-expired shift started (docs/08 §6)."""
        with self._attempt_lock:
            if not valid_pin_format(pin):
                return UnlockResult.BAD_INPUT
            if self.lockout_remaining_s() > 0:
                return UnlockResult.LOCKED_OUT
            ok = verify_pin(pin, pin_hash)
            with self._lock:
                if ok:
                    self._failures = 0
                    self._locked_until = None
                    return UnlockResult.OK
                self._record_failure("shift PIN check")
                return UnlockResult.WRONG

    def _record_failure(self, what: str) -> None:
        """Counts a wrong PIN toward the shared lockout. Caller holds `_lock`."""
        self._failures += 1
        if self._failures >= FREE_ATTEMPTS:
            extra = self._failures - FREE_ATTEMPTS
            self._locked_until = self._mono() + min(LOCKOUT_MAX_S, LOCKOUT_BASE_S * 2**extra)
        log.warning("%s failed (%d consecutive)", what, self._failures)

    def lock(self, session: KioskSession) -> None:
        with self._lock:
            session.driver, session.unlocked_mono = None, None


_DUMMY = hash_pin("000000", salt=b"itssb-dummy-salt")
