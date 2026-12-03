"""Driver touchscreen routes on the local API (docs/04 §12, docs/05 §8).

Transport-free: `DriverApi.handle()` takes a method, path, headers, and body
and returns a `Response`, so every rule here is tested without sockets.
api.py does the HTTP plumbing and the loopback Host check.

Rules enforced here, not in the browser:
- protected reads need the kiosk session cookie; state changes also need
  this exact Origin, a JSON body, and the session's CSRF token (local_auth.py)
- route and recording actions need an unlocked driver
- anything that changes a draft needs the bus confirmed parked; recording
  itself keeps sampling while driving
- stop coordinates come from this device's own fresh fix, never the request
- submitting a draft for review queues it (draft_submit.py); it reads as
  submitted only after the server accepted it
- a delay report queues it (run_reports.py); it reads as sent only after
  the server accepted it
- "stopped near a stop" comes from this device's own fresh fix and the
  roster's approved stops; it never claims arrival
- static files are served only from the built UI directory
"""

from __future__ import annotations

import json
import logging
import mimetypes
import re
import sqlite3
import threading
import time
import uuid
from collections.abc import Callable, Mapping
from contextlib import nullcontext
from dataclasses import dataclass, field
from datetime import datetime
from http import HTTPStatus
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit
from zoneinfo import ZoneInfo

from .database import Database, GuardRefused, RunNotActive
from .draft_submit import DraftDesk
from .drafts import DraftError, Drafts
from .gps_reader import LatestFixHolder
from .local_auth import (
    CSRF_HEADER,
    SESSION_COOKIE,
    KioskSession,
    SessionManager,
    UnlockResult,
    check_protected_read,
    check_state_change,
    read_cookie,
)
from .models import Fix
from .motion import FIX_FRESH_S, MotionJudge
from .predeparture import RoutePreparation
from .route_geometry import NEAR_STOP_M, nearest_stop
from .run_reports import RunReportDesk
from .shifts import ShiftDesk
from .status import StatusBoard
from .students import StudentDesk
from .trips import (
    HttpRunStarter,
    HttpTripEvents,
    StartRunRequest,
    end_run,
    send_shift_end,
    start_run_online,
)

log = logging.getLogger(__name__)

MAX_BODY_BYTES = 16 * 1024

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: https://tile.openstreetmap.org; "
    "connect-src 'self'; frame-ancestors 'none'; "
    "base-uri 'none'; form-action 'none'"
)
STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".json": "application/json",
}

SERVER_WORDS = {
    "GRANT_NOT_AUTHORIZED": "The school server did not accept your driver authorization for this "
    "route. Ask your transport office.",
    "ACTIVE_RUN_CONFLICT": "The school server says this bus or route already has an active run.",
    "SERVICE_DATE_OUT_OF_RANGE": "This device's date does not match the school server.",
    "CLOCK_OUT_OF_RANGE": "This device's clock does not match the school server.",
    "UNAUTHENTICATED": "The school server did not accept this device's credential.",
    "REQUEST_ID_CONFLICT": "The school server saw this request before with different details.",
    "RUN_NOT_AUTHORIZED": "The school server does not recognize this run for this device.",
    "RUN_NOT_ACTIVE": "The school server says this run was already ended.",
}

AFTER_SHIFT_UNAVAILABLE = "This trip can't be ended on the bus. Ask the office to end it."
AFTER_SHIFT_UNANSWERED = (
    "No answer from the school. The trip is still active on this bus and keeps reporting. "
    "Stop safely and try again."
)
AFTER_SHIFT_NOT_SENT = (
    "Not sent: the bus moved or GPS went stale before this attempt could leave. "
    "Stop safely and end again."
)
# Only this attempt was blocked: an earlier send may have reached the school
# and its answer been lost, so the school may already have ended the trip.
AFTER_SHIFT_NOT_SENT_AFTER_SEND = (
    "Not sent: the bus moved or GPS went stale before this attempt could leave. An earlier "
    "attempt may already have reached the school. Stop safely and end again to resend it."
)
AFTER_SHIFT_UNSENT = (
    "The end is saved on this bus but has not reached the school. The trip is still active; "
    "stop safely and end again to send it."
)


def after_shift_refusal(code: str | None) -> str:
    """The school refused an end after the shift: the trip is still active here."""
    if code == "GRANT_NOT_AUTHORIZED":
        return (
            "The school no longer accepts an end from this shift. The trip is still active "
            "on this bus; ask the office to end it."
        )
    if code == "INVALID_REQUEST":
        # The bus kept recording while the end waited, so the school holds
        # positions after its final sequence: a fresh end covers them.
        return (
            "The school asked for an updated end because the bus kept reporting. "
            "The trip is still active; stop safely and end again."
        )
    words = SERVER_WORDS.get(code or "", f"The school server refused the end ({code}).")
    return f"{words} The trip is still active on this bus; ask the office to end it."


def after_shift_end_words(end: dict[str, Any]) -> str:
    """The latest end saved for a trip that is still active on this bus."""
    if end["status"] == "rejected":
        return after_shift_refusal(end.get("code"))
    return AFTER_SHIFT_UNANSWERED if end.get("sent") else AFTER_SHIFT_UNSENT


NOT_YET = {
    "showQr": "QR codes come from the school server, and this device has none set up.",
    "showStudents": "The roster comes from the school server, and this device has none set up.",
    "submitRoute": "Route review is on the school server, and this device has none set up.",
    "reportDelay": "Reports go to the school server, and this device has none set up.",
}


@dataclass
class Response:
    status: int
    body: bytes = b""
    content_type: str = "application/json"
    headers: list[tuple[str, str]] = field(default_factory=list)


def _motion_unknown() -> Response:
    return _error(
        HTTPStatus.CONFLICT,
        "MOTION_UNKNOWN",
        "Unlock when the bus is stopped and GPS has a current fix.",
    )


def _json(status: int, payload: Any, headers: list[tuple[str, str]] | None = None) -> Response:
    return Response(
        status, json.dumps(payload, separators=(",", ":")).encode(), headers=headers or []
    )


def _error(status: int, code: str, message: str, **extra: Any) -> Response:
    return _json(status, {"error": code, "message": message, **extra})


_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
_DRAFT = re.compile(rf"^/api/recordings/({_UUID})$")
_DRAFT_STOPS = re.compile(rf"^/api/recordings/({_UUID})/stops$")
_DRAFT_STOP = re.compile(rf"^/api/recordings/({_UUID})/stops/({_UUID})$")
_DRAFT_REVISE = re.compile(rf"^/api/recordings/({_UUID})/revise$")
_DRAFT_ARCHIVE = re.compile(rf"^/api/recordings/({_UUID})/archive$")
_DRAFT_FINISH = re.compile(rf"^/api/recordings/({_UUID})/finish$")
_DRAFT_SUBMIT = re.compile(rf"^/api/recordings/({_UUID})/submit$")
_RUN_END = re.compile(r"^/api/runs/([A-Za-z0-9_-]{1,128})/end$")
# Ends the one trip a just-expired managed shift started (docs/08 §6).
_RUN_END_AFTER_SHIFT = re.compile(r"^/api/runs/([A-Za-z0-9_-]{1,128})/end-after-shift$")


class DriverApi:
    def __init__(
        self,
        board: StatusBoard,
        sessions: SessionManager,
        judge: MotionJudge,
        latest: LatestFixHolder,
        database_path: Path | str,
        static_dir: Path | None,
        origins: frozenset[str],
        now_ms: Callable[[], int] = lambda: time.time_ns() // 1_000_000,
        monotonic: Callable[[], float] = time.monotonic,
        trip_events: HttpTripEvents | None = None,
        service_timezone: str | None = None,
        students: StudentDesk | None = None,
        draft_desk: DraftDesk | None = None,
        run_reports: RunReportDesk | None = None,
        shifts: ShiftDesk | None = None,
    ) -> None:
        # Delay and issue reports (run_reports.py); None without a server.
        self.run_reports = run_reports
        # Submitting drafts for review (draft_submit.py); None without a server.
        self.draft_desk = draft_desk
        # QR codes, roster and driver actions (students.py); None without a server.
        self.students = students
        self.preparation = RoutePreparation(students) if students is not None else None
        self.trip_events = trip_events
        self.service_timezone = service_timezone
        # One start at a time: choosing between "resend the saved request" and
        # "build a new one" must not interleave, or two requests with the same
        # requestId could carry different content.
        self.shifts = shifts
        self._start_lock = shifts.operation_lock if shifts is not None else threading.RLock()
        self.board = board
        self.sessions = sessions
        self.judge = judge
        self.latest = latest
        self.database_path = database_path
        self.static_dir = static_dir.resolve() if static_dir and static_dir.is_dir() else None
        self.origins = origins
        self.now_ms = now_ms
        self.mono = monotonic

    @property
    def serves_ui(self) -> bool:
        return self.static_dir is not None and (self.static_dir / "index.html").is_file()

    # ── Entry point ──────────────────────────────────────────────────

    def handle(self, method: str, path: str, headers: Mapping[str, str], body: bytes) -> Response:
        # Explicit Lock only removes authority and must never wait for a writer.
        # Every other entry checks before use and persists expiry crossed while
        # hashing or waiting, after all session locks and transactions release.
        if self.shifts is None or (method == "POST" and path == "/api/session/lock"):
            return self._handle(method, path, headers, body)
        self.shifts.expire_if_due()
        try:
            return self._handle(method, path, headers, body)
        finally:
            self.shifts.expire_if_due()

    def _handle(self, method: str, path: str, headers: Mapping[str, str], body: bytes) -> Response:
        if not path.startswith("/api/"):
            if method != "GET":
                return _error(HTTPStatus.METHOD_NOT_ALLOWED, "METHOD", "Method not allowed.")
            return self._static(path, headers)
        # Lock needs the page identity, never the grant's authority or expiry.
        check_expiry = not (method == "POST" and path == "/api/session/lock")
        session = self.sessions.get(read_cookie(headers.get("Cookie")), check_expiry=check_expiry)
        if method == "GET":
            refused = check_protected_read(headers)
            if refused:
                return _error(HTTPStatus.FORBIDDEN, "FORBIDDEN", refused)
            if path == "/api/session":
                return self._session_info(session)
            if session is None:
                return _error(HTTPStatus.UNAUTHORIZED, "NO_SESSION", "Reload the driver screen.")
            return self._get(path, session)
        if method != "POST":
            return _error(HTTPStatus.METHOD_NOT_ALLOWED, "METHOD", "Method not allowed.")
        refused = check_state_change(headers, self.origins)
        if refused:
            return _error(HTTPStatus.FORBIDDEN, "FORBIDDEN", refused)
        if session is None:
            return _error(HTTPStatus.UNAUTHORIZED, "NO_SESSION", "Reload the driver screen.")
        if not self.sessions.csrf_ok(session, headers.get(CSRF_HEADER)):
            return _error(HTTPStatus.FORBIDDEN, "CSRF", "Request token missing or wrong.")
        if len(body) > MAX_BODY_BYTES:
            return _error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "TOO_LARGE", "Request too large.")
        try:
            data = json.loads(body or b"{}")
        except ValueError:
            return _error(HTTPStatus.BAD_REQUEST, "BAD_JSON", "Body must be JSON.")
        if not isinstance(data, dict):
            return _error(HTTPStatus.BAD_REQUEST, "BAD_JSON", "Body must be a JSON object.")
        try:
            # Lock must stay immediate even behind a queued database write;
            # installation itself clears sessions under SessionManager's locks.
            # PIN checks (unlock, end after shift) hash outside the operation
            # lock and take it themselves only for the state change.
            operation = (
                self._start_lock
                if self.shifts is not None
                and path not in {"/api/session/lock", "/api/session/unlock"}
                and not _RUN_END_AFTER_SHIFT.match(path)
                else nullcontext()
            )
            with operation:
                # Expiry or an installation may have invalidated the session
                # while this action waited behind another operation.
                if self.sessions.get(session.session_id, check_expiry=check_expiry) is not session:
                    return _error(
                        HTTPStatus.UNAUTHORIZED, "NO_SESSION", "Reload the driver screen."
                    )
                return self._post(path, session, data)
        except GuardRefused as exc:
            return _error(HTTPStatus.CONFLICT, exc.code, str(exc))
        except DraftError as exc:
            status = HTTPStatus.NOT_FOUND if exc.code == "NOT_FOUND" else HTTPStatus.CONFLICT
            if exc.code.startswith("BAD_"):
                status = HTTPStatus.BAD_REQUEST
            return _error(status, exc.code, str(exc))

    # ── Static UI ────────────────────────────────────────────────────

    def _static(self, path: str, headers: Mapping[str, str]) -> Response:
        if self.static_dir is None:
            return _error(HTTPStatus.NOT_FOUND, "NOT_FOUND", "Driver UI not installed.")
        rel = unquote(path.split("?", 1)[0]).lstrip("/") or "index.html"
        parts = rel.split("/")
        if any(p in ("", ".", "..") or p.startswith(".") or "\\" in p or "\0" in p for p in parts):
            return _error(HTTPStatus.NOT_FOUND, "NOT_FOUND", "Not found.")
        target = (self.static_dir / rel).resolve()
        if not target.is_relative_to(self.static_dir) or not target.is_file():
            return _error(HTTPStatus.NOT_FOUND, "NOT_FOUND", "Not found.")
        ctype = STATIC_TYPES.get(target.suffix.lower())
        if ctype is None:
            ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        extra = [("Content-Security-Policy", CSP)]
        # index.html carries the kiosk session. Reuse a live one so a reload
        # keeps the driver unlocked; otherwise start a new one.
        if (
            target.name == "index.html"
            and self.sessions.get(read_cookie(headers.get("Cookie"))) is None
        ):
            extra.append(("Set-Cookie", self._cookie(self.sessions.new_session())))
        return Response(HTTPStatus.OK, target.read_bytes(), ctype, extra)

    @staticmethod
    def _cookie(s: KioskSession) -> str:
        return f"{SESSION_COOKIE}={s.session_id}; Path=/; HttpOnly; SameSite=Strict"

    # ── Reads ────────────────────────────────────────────────────────

    def _session_info(self, session: KioskSession | None) -> Response:
        headers = []
        if session is None:
            session = self.sessions.new_session()
            headers.append(("Set-Cookie", self._cookie(session)))
        return _json(
            HTTPStatus.OK,
            {
                "csrfToken": session.csrf,
                "driver": self._driver_public(session),
                "routes": [
                    {"routeVersionId": r.route_version_id, "label": r.label}
                    for r in (session.driver.route_versions if session.driver else ())
                ],
                "drivers": [
                    {"driverId": d.driver_id, "displayName": d.display_name}
                    for d in self.sessions.drivers.values()
                ],
                "lockoutRemainingS": round(self.sessions.lockout_remaining_s()),
            },
            headers,
        )

    def _shift_timing(self, session: KioskSession) -> dict[str, Any]:
        """When an unlocked managed shift ends: server time for display, and
        this device's monotonic remaining time for warnings."""
        d = session.driver
        remaining = self.sessions.shift_remaining_ms(d) if d is not None else None
        if d is None or remaining is None:
            return {}
        return {"shiftEndsAtMs": d.authorized_until_ms, "shiftRemainingMs": remaining}

    @staticmethod
    def _driver_public(session: KioskSession) -> dict[str, str] | None:
        d = session.driver
        return {"driverId": d.driver_id, "displayName": d.display_name} if d else None

    def status(self, session: KioskSession, *, include_closeout: bool = False) -> dict[str, Any]:
        snap = self.board.snapshot()
        driver, unlocked_at = session.driver, session.unlocked_mono
        # A trip that outlived the shift that started it (docs/08 §6).
        after = self.shifts.trip_after_expiry() if self.shifts is not None else None
        if after is not None and "end" in after:
            after["end"]["message"] = after_shift_end_words(after["end"])
        if after is not None and "notSent" in after:
            sent_before = bool(after.get("end", {}).get("attempts"))
            after["notSent"]["message"] = (
                AFTER_SHIFT_NOT_SENT_AFTER_SEND if sent_before else AFTER_SHIFT_NOT_SENT
            )
        with self._db() as db:
            local_recording = Drafts(db).recording()
            recording = local_recording if driver is not None else None
            pending = db.pending_start()
            last_start = db.last_start_result()
            last_ended = db.last_ended_run()
            # The run and queue straight from SQLite: the board refreshes only
            # every publish interval, and a just-ended run must not read as active.
            run = db.active_run()
            outbox = db.outbox_counts()
            # Driver changes to students (students.py); names only when unlocked.
            changes = (
                self.students.summary(
                    db,
                    self.now_ms(),
                    {r.route_version_id for r in driver.route_versions},
                )
                if self.students is not None and driver is not None
                else None
            )
            # The driver's own reports, sync state included; only when unlocked.
            reports = (
                RunReportDesk.recent(
                    db,
                    self.now_ms(),
                    {r.route_version_id for r in driver.route_versions},
                )
                if self.run_reports is not None and driver is not None
                else None
            )
            closeout = None
            if include_closeout and driver is not None and run is not None and self.judge.parked():
                context = StudentDesk.authorized_run_context(session, db, run["runId"])
                if not isinstance(context, tuple):
                    closeout = {
                        "runId": context.run_id,
                        "positions": db.run_position_counts(context.run_id),
                        "studentChanges": StudentDesk.trip_delivery_counts(db, context.run_id),
                        "reports": RunReportDesk.trip_delivery_counts(db, context.run_id),
                    }
                    run = db.active_run()
            identities = []
            if (
                driver is not None
                and driver.operating_grant
                and not db.trip_grant_denied(driver.operating_grant)
            ):
                route_ids = {route.route_version_id for route in driver.route_versions}
                for trip in (run, last_ended):
                    if trip is not None:
                        identity = db.trip_identity(trip["runId"])
                        if identity is not None and identity["routeVersionId"] in route_ids:
                            trip["tripIdentity"] = identity
                            identities.append(trip)
            if include_closeout or identities:
                live = self.sessions.get(session.session_id)
                if (
                    live is not session
                    or live.driver is not driver
                    or live.unlocked_mono != unlocked_at
                ):
                    # Do not return protected data read under a previous unlock.
                    recording, changes, reports, closeout = None, None, None, None
                    for trip in identities:
                        del trip["tripIdentity"]
                    driver = None
        motion = self.judge.snapshot()
        if closeout is not None and (
            not motion["parked"] or run is None or closeout["runId"] != run["runId"]
        ):
            closeout = None
        snap.update(
            {
                "motion": motion,
                "session": {
                    "unlocked": driver is not None,
                    **({"driverId": driver.driver_id} if driver else {}),
                    "driverName": driver.display_name if driver else None,
                    **(self._shift_timing(session) if driver else {}),
                },
                "capabilities": {
                    "manageShift": {
                        "available": self.shifts is not None
                        and self.shifts.client is not None
                        and run is None
                        and pending is None
                        and self.judge.state() != "moving"
                    },
                    "recordRoute": {"available": True},
                    "startRoute": self._start_capability(session),
                    "prepareRoute": {"available": self.preparation is not None and run is None},
                    "showQr": self._students_capability(session, run, "showQr"),
                    "showStudents": self._students_capability(session, run, "showStudents"),
                    "reviseRoute": {
                        "available": run is None,
                        "reason": "End the active run first." if run is not None else None,
                    },
                    "submitRoute": self.draft_desk.capability(session)
                    if self.draft_desk is not None
                    else {"available": False, "reason": NOT_YET["submitRoute"]},
                    "reportDelay": StudentDesk.capability(session, run)
                    if self.run_reports is not None
                    else {"available": False, "reason": NOT_YET["reportDelay"]},
                    **({"endAfterShift": after} if after is not None else {}),
                },
                # Only for an unlocked driver: route drafts are protected.
                "recording": recording,
                "runStart": {
                    "pending": pending is not None,
                    "routeVersionId": pending["payload"]["routeVersionId"] if pending else None,
                    "lastStatus": last_start["status"] if last_start else None,
                    "lastCode": last_start["code"] if last_start else None,
                },
                "lastEndedRun": last_ended,
                "run": run,
                "outbox": outbox,
                "studentChanges": changes,
                "runReports": reports,
                **({"tripCloseout": closeout} if closeout is not None else {}),
            }
        )
        return snap

    def _students_capability(
        self, session: KioskSession, run: dict[str, Any] | None, kind: str
    ) -> dict[str, Any]:
        if self.students is None:
            return {"available": False, "reason": NOT_YET[kind]}
        return self.students.capability(session, run)

    def _start_capability(self, session: KioskSession) -> dict[str, Any]:
        def no(reason: str) -> dict[str, Any]:
            return {"available": False, "reason": reason}

        if self.trip_events is None:
            return no("This device has no school server set up, so it cannot start runs.")
        if self.service_timezone is None:
            return no("This device's service time zone is not set, so it cannot start runs.")
        d = session.driver
        if d is not None and not d.operating_grant:
            return no("Your transport office has not authorized you to start runs on this device.")
        if d is not None and not d.route_versions:
            return no("No approved routes are assigned to you on this device.")
        return {"available": True}

    def _get(self, path: str, session: KioskSession) -> Response:
        if path == "/api/shift" and self.shifts is not None:
            return _json(HTTPStatus.OK, self.shifts.status())
        if path in ("/api/status", "/api/status/trip-closeout"):
            return _json(
                HTTPStatus.OK, self.status(session, include_closeout=path != "/api/status")
            )
        if session.driver is None:
            return _error(HTTPStatus.FORBIDDEN, "LOCKED", "Unlock with your driver PIN first.")
        if path == "/api/map":
            return self._live_map(session)
        if path == "/api/roster" and self.students is not None:
            # Never behind an unknown or moving bus (docs/05 §3).
            if not self.judge.parked():
                return _error(
                    HTTPStatus.CONFLICT, "NOT_PARKED", "Stop safely and confirm parked first."
                )
            return _json(*self.students.roster(session))
        if path == "/api/stop" and self.students is not None:
            if not self.judge.parked():
                return _error(
                    HTTPStatus.CONFLICT, "NOT_PARKED", "Stop safely and confirm parked first."
                )
            return self._stop(session)
        with self._db() as db:
            drafts = Drafts(db)
            if urlsplit(path).path == "/api/recordings/library":
                params = parse_qs(urlsplit(path).query, keep_blank_values=True)
                if any(k not in ("filter", "cursor") or len(v) != 1 for k, v in params.items()):
                    return _error(
                        HTTPStatus.BAD_REQUEST, "BAD_QUERY", "Reload the saved-route library."
                    )
                try:
                    return _json(
                        HTTPStatus.OK,
                        drafts.library(
                            params.get("filter", ["all"])[0], params.get("cursor", [None])[0]
                        ),
                    )
                except DraftError as exc:
                    return _error(HTTPStatus.BAD_REQUEST, exc.code, str(exc))
            if path == "/api/recordings":
                return _json(HTTPStatus.OK, {"drafts": drafts.list()})
            m = _DRAFT.match(path)
            if m:
                try:
                    return _json(HTTPStatus.OK, drafts.detail(m.group(1)))
                except DraftError as exc:
                    return _error(HTTPStatus.NOT_FOUND, exc.code, str(exc))
        return _error(HTTPStatus.NOT_FOUND, "NOT_FOUND", "Not found.")

    # ── Writes ───────────────────────────────────────────────────────

    def _live_map(self, session: KioskSession) -> Response:
        """Read-only, including while moving. Never returns students or credentials.

        The existing grant/active-run checks apply to route geometry as well.
        GPS is this process's own measurement, aged with the monotonic clock.
        """
        driver = session.driver
        with self._db() as db:
            run_id = db.active_run_id()
        roster: dict[str, Any] = {}
        if run_id is not None and self.students is not None:
            status, roster = self.students.roster(session)
            if status != HTTPStatus.OK:
                return _error(
                    status,
                    roster.get("code", "MAP_UNAVAILABLE"),
                    roster.get("message", "Route map unavailable."),
                )
            # A run may have ended or changed while the cloud request was in flight.
            with self._db() as db:
                if db.active_run_id() != run_id:
                    return _error(HTTPStatus.CONFLICT, "RUN_CHANGED", "The run changed.")
        if session.driver is None or session.driver is not driver:
            return _error(HTTPStatus.FORBIDDEN, "LOCKED", "Unlock with your driver PIN first.")
        latest = self.latest.get()
        fix = latest.fix if latest else None
        age = max(0, round((self.mono() - latest.received_mono) * 1000)) if latest else None
        return _json(
            HTTPStatus.OK,
            {
                "runId": run_id,
                "generatedAtMs": self.now_ms(),
                "routeMap": roster.get("routeMap"),
                "stops": roster.get("stops", []),
                "routeAgeMs": roster.get("ageMs"),
                "serverNowMs": roster.get("serverNowMs"),
                "routeStale": roster.get("stale", False),
                "position": {
                    "latitude": fix.latitude,
                    "longitude": fix.longitude,
                    "capturedAtMs": fix.captured_at_ms,
                    "ageMs": age,
                    "current": age is not None and age <= FIX_FRESH_S * 1000,
                }
                if fix
                else None,
            },
        )

    def _fresh_fix(self) -> Fix | None:
        lf = self.latest.get()
        if lf is None or self.mono() - lf.received_mono > FIX_FRESH_S:
            return None
        return lf.fix

    def _unlock_motion_ok(self) -> bool:
        """During a run, unknown motion (no fix, or a stale one) is not a stop:
        the bus may be moving. Before a run, unknown is allowed so a driver can
        unlock indoors without a fix."""
        state = self.judge.state()
        if state == "moving":
            return False
        if state == "stopped":
            return True
        with self._db() as db:
            return db.active_run_id() is None

    def _post(self, path: str, session: KioskSession, data: dict[str, Any]) -> Response:
        # A locked page may request office approval; this grants no authority.
        if path == "/api/shift" and self.shifts is not None:
            return _json(
                HTTPStatus.OK,
                self.shifts.begin(
                    data.get("requestId"), data.get("pin"), data.get("recordingToSave")
                ),
            )
        if path == "/api/session/unlock":
            if self.judge.state() == "moving":
                return _error(HTTPStatus.CONFLICT, "MOVING", "Unlock when the bus is stopped.")
            if not self._unlock_motion_ok():
                return _motion_unknown()
            # Checked again at the moment of granting: a run may have started
            # (from another page) while the PIN was being verified.
            result = self.sessions.unlock(
                session, data.get("driverId"), data.get("pin"), self._unlock_motion_ok
            )
            if result == UnlockResult.NOT_ALLOWED_NOW:
                return _motion_unknown()
            if result == UnlockResult.OK:
                return _json(HTTPStatus.OK, {"driver": self._driver_public(session)})
            if result == UnlockResult.BAD_INPUT:
                return _error(
                    HTTPStatus.BAD_REQUEST, "BAD_INPUT", "Choose a driver and enter the PIN."
                )
            wait = round(self.sessions.lockout_remaining_s())
            if result == UnlockResult.LOCKED_OUT or wait > 0:
                return _error(
                    HTTPStatus.TOO_MANY_REQUESTS,
                    "LOCKED_OUT",
                    f"Too many wrong PINs. Try again in {wait} s.",
                    lockoutRemainingS=wait,
                )
            # Same answer for an unknown driver and a wrong PIN.
            return _error(HTTPStatus.FORBIDDEN, "WRONG_PIN", "That PIN is not right.")
        if path == "/api/session/lock":
            self.sessions.lock(session)
            return _json(HTTPStatus.OK, {"driver": None})
        finish = _RUN_END_AFTER_SHIFT.match(path)
        if finish and self.shifts is not None:
            return self._end_after_shift(finish.group(1), data)

        driver = session.driver
        if driver is None:
            return _error(HTTPStatus.FORBIDDEN, "LOCKED", "Unlock with your driver PIN first.")

        if path == "/api/motion/parked":
            if not self.judge.confirm_parked(self.now_ms()):
                return _error(
                    HTTPStatus.CONFLICT,
                    "NOT_STOPPED",
                    "The bus is not known to be stopped. Parked needs a current GPS fix "
                    "showing no movement.",
                    motion=self.judge.snapshot(),
                )
            return _json(HTTPStatus.OK, {"motion": self.judge.snapshot()})

        if path == "/api/route-roster" and self.preparation is not None:

            def require_preparation_session() -> None:
                live = self.sessions.get(session.session_id)
                if live is not session or live.driver is not driver:
                    raise GuardRefused("LOCKED", "Unlock with your driver PIN first.")
                self._require_parked()
                with self._db() as db:
                    if db.active_run_id() is not None:
                        raise GuardRefused("RUN_ACTIVE", "Use the active trip roster.")

            with self._db() as db:
                if db.active_run_id() is not None:
                    return _error(HTTPStatus.CONFLICT, "RUN_ACTIVE", "Use the active trip roster.")
            return _json(
                *self.preparation.roster(
                    session, data.get("routeVersionId"), require_preparation_session
                )
            )

        if path in ("/api/qr-codes", "/api/roster-actions") and self.students is not None:
            if not self.judge.parked():
                return _error(
                    HTTPStatus.CONFLICT, "NOT_PARKED", "Stop safely and confirm parked first."
                )
            if path == "/api/qr-codes":
                reply = self.students.qr(session, data)
                live = self.sessions.get(session.session_id)
                if live is not session or live.driver is not driver:
                    return _error(
                        HTTPStatus.FORBIDDEN, "LOCKED", "Unlock with your driver PIN first."
                    )
                self._require_parked()
                return _json(*reply)
            return _json(*self.students.action(session, data, guard=self._require_parked))

        if path == "/api/run-reports":
            if self.run_reports is None:
                return _error(HTTPStatus.CONFLICT, "NO_SERVER", NOT_YET["reportDelay"])
            # Reporting takes attention: parked only, rechecked under the write lock.
            if not self.judge.parked():
                return _error(
                    HTTPStatus.CONFLICT, "NOT_PARKED", "Stop safely and confirm parked first."
                )
            with self._db() as db:
                reply = self.run_reports.report(db, session, data, guard=self._require_parked)
            return _json(*reply)

        if path == "/api/recordings/review-status":
            # A read from the server with the driver's grant; no draft changes.
            if self.draft_desk is None:
                return _error(HTTPStatus.CONFLICT, "NO_SERVER", NOT_YET["submitRoute"])
            with self._db() as db:
                refreshed = self.draft_desk.refresh(db, session)
                return _json(HTTPStatus.OK, {**refreshed, "drafts": Drafts(db).list()})

        if path == "/api/runs/start" or _RUN_END.match(path):
            if not self.judge.parked():
                return _error(
                    HTTPStatus.CONFLICT, "NOT_PARKED", "Stop safely and confirm parked first."
                )
            if path == "/api/runs/start":
                return self._start_run(session, data)
            m = _RUN_END.match(path)
            assert m is not None  # noqa: S101 - matched above
            return self._end_run(session, m.group(1), data)

        # Everything below edits a route draft: safely stopped only.
        if not self.judge.parked():
            return _error(
                HTTPStatus.CONFLICT, "NOT_PARKED", "Stop safely and confirm parked first."
            )

        with self._db() as db:
            # Parked again AFTER any wait for the SQLite writer: the bus may
            # have moved while this request was queued.
            def require_draft_driver() -> None:
                live = self.sessions.get(session.session_id)
                if live is not session or live.driver is not driver:
                    raise GuardRefused("LOCKED", "Unlock with your driver PIN first.")
                self._require_parked()

            db.write_guard = require_draft_driver
            drafts = Drafts(db)
            if path == "/api/recordings":
                if db.active_run_id() is not None:
                    return _error(HTTPStatus.CONFLICT, "RUN_ACTIVE", "End the active run first.")
                if self._fresh_fix() is None:
                    return _error(
                        HTTPStatus.CONFLICT, "NO_FIX", "Recording needs a current GPS fix."
                    )
                summary = drafts.start(
                    data.get("requestId"),
                    data.get("name"),
                    data.get("direction"),
                    driver.driver_id,
                    self.now_ms(),
                )
                return _json(HTTPStatus.OK, summary)
            m = _DRAFT_REVISE.match(path)
            if m:
                if db.active_run_id() is not None:
                    return _error(HTTPStatus.CONFLICT, "RUN_ACTIVE", "End the active run first.")
                return _json(
                    HTTPStatus.OK,
                    drafts.revise(
                        m.group(1), data.get("requestId"), driver.driver_id, self.now_ms()
                    ),
                )
            m = _DRAFT_ARCHIVE.match(path)
            if m:
                drafts.set_archived(m.group(1), data.get("archived"))
                return _json(HTTPStatus.OK, {"archived": data["archived"]})
            m = _DRAFT_STOPS.match(path)
            if m:
                fix = self._fresh_fix()
                if fix is None:
                    return _error(
                        HTTPStatus.CONFLICT, "NO_FIX", "Marking a stop needs a current GPS fix."
                    )
                stop = drafts.mark_stop(
                    m.group(1), data.get("requestId"), data.get("name"), fix, driver.driver_id
                )
                return _json(HTTPStatus.OK, stop)
            m = _DRAFT_STOP.match(path)
            if m:
                draft_id, stop_id = m.groups()
                if data.get("remove") is True:
                    drafts.remove_stop(draft_id, stop_id)
                elif "position" in data:
                    drafts.move_stop(draft_id, stop_id, data["position"])
                elif "name" in data:
                    drafts.rename_stop(draft_id, stop_id, data["name"])
                else:
                    return _error(HTTPStatus.BAD_REQUEST, "BAD_INPUT", "Nothing to change.")
                return _json(HTTPStatus.OK, {"stops": drafts.stops(draft_id)})
            m = _DRAFT_FINISH.match(path)
            if m:
                return _json(HTTPStatus.OK, drafts.finish(m.group(1), self.now_ms()))
            m = _DRAFT_SUBMIT.match(path)
            if m:
                if self.draft_desk is None:
                    return _error(HTTPStatus.CONFLICT, "NO_SERVER", NOT_YET["submitRoute"])
                code, body = self.draft_desk.submit(db, session, m.group(1), data)
                if code != HTTPStatus.OK:
                    return _json(code, body)
                return _json(HTTPStatus.OK, drafts.summary(m.group(1)))
        return _error(HTTPStatus.NOT_FOUND, "NOT_FOUND", "Not found.")

    def _stop(self, session: KioskSession) -> Response:
        """D14: the run's roster with the approved stop this bus is parked
        near, from the device's own fresh fix. "Near" is NEAR_STOP_M; it is
        never an arrival, which only the server computes."""
        assert self.students is not None  # noqa: S101 - checked by the caller
        code, roster = self.students.roster(session)
        if code != HTTPStatus.OK:
            return _json(code, roster)
        fix = self._fresh_fix()
        near: dict[str, Any] | None = None
        nearest: dict[str, Any] | None = None
        if fix is not None:
            found = nearest_stop(roster.get("stops") or [], fix.latitude, fix.longitude)
            if found is not None:
                stop, distance = found
                nearest = {
                    "stopId": stop.get("stopId"),
                    "label": stop.get("label"),
                    "sequence": stop.get("sequence"),
                    "distanceM": round(distance),
                }
                near = nearest if distance <= NEAR_STOP_M else None
        return _json(
            HTTPStatus.OK,
            {
                **roster,
                "position": "fresh" if fix is not None else "unknown",
                "nearStop": near,
                "nearestStop": nearest,
                "nearRadiusM": NEAR_STOP_M,
            },
        )

    def _require_parked(self) -> None:
        if not self.judge.parked():
            raise GuardRefused("NOT_PARKED", "The bus moved. Stop safely and confirm parked again.")

    # ── Runs ─────────────────────────────────────────────────────────

    def _start_run(self, session: KioskSession, data: dict[str, Any]) -> Response:
        with self._start_lock:
            return self._start_run_locked(session, data)

    def _start_run_locked(self, session: KioskSession, data: dict[str, Any]) -> Response:
        """Online start (docs/05 §5, docs/08 §6). The run exists only once the
        server answers `accepted` with its runId; nothing is invented here."""
        cap = self._start_capability(session)
        driver = session.driver
        if not cap["available"] or driver is None or not driver.operating_grant:
            return _error(
                HTTPStatus.CONFLICT, "START_UNAVAILABLE", cap.get("reason") or "Unavailable."
            )
        assert self.trip_events is not None and self.service_timezone is not None  # noqa: S101
        route = data.get("routeVersionId")
        if route not in {r.route_version_id for r in driver.route_versions}:
            return _error(
                HTTPStatus.BAD_REQUEST, "BAD_ROUTE", "Choose one of your approved routes."
            )
        now = self.now_ms()
        with self._db() as db:
            # A requestId the device has seen before is answered from its saved
            # outcome, never rebuilt with new content.
            seen = db.start_request(str(data.get("requestId")))
            if seen is not None and seen["status"] == "accepted":
                return _json(HTTPStatus.OK, {"status": "accepted", "runId": seen["runId"]})
            if seen is not None and seen["status"] == "rejected":
                code = seen["code"] or "REJECTED"
                words = SERVER_WORDS.get(code, f"The school server refused the start ({code}).")
                return _error(HTTPStatus.CONFLICT, code, words)
            if db.active_run_id() is not None:
                return _error(HTTPStatus.CONFLICT, "RUN_ACTIVE", "A run is already active.")
            if Drafts(db).recording() is not None:
                return _error(HTTPStatus.CONFLICT, "RECORDING", "Finish the route recording first.")
            pending = db.pending_start()
            if pending is not None:
                # An earlier start got no answer: resend exactly that request
                # (same requestId) instead of risking a second run.
                if pending["payload"]["routeVersionId"] != route:
                    return _error(
                        HTTPStatus.CONFLICT,
                        "START_PENDING",
                        "An earlier start for another route is still waiting for an answer.",
                    )
                request = StartRunRequest(
                    request_id=pending["requestId"],
                    route_version_id=pending["payload"]["routeVersionId"],
                    service_date=pending["payload"]["serviceDate"],
                    service_timezone=pending["payload"]["serviceTimezone"],
                    captured_at_ms=pending["payload"]["capturedAtMs"],
                    driver_operating_grant=pending["payload"]["driverOperatingGrant"],
                )
            else:
                try:
                    rid = str(uuid.UUID(str(data.get("requestId"))))
                except ValueError:
                    return _error(
                        HTTPStatus.BAD_REQUEST, "BAD_REQUEST_ID", "requestId must be a UUID."
                    )
                zone = ZoneInfo(self.service_timezone)
                request = StartRunRequest(
                    request_id=rid,
                    route_version_id=route,
                    service_date=datetime.fromtimestamp(now / 1000, zone).date().isoformat(),
                    service_timezone=self.service_timezone,
                    captured_at_ms=now,
                    driver_operating_grant=driver.operating_grant,
                )
            result = start_run_online(db, HttpRunStarter(self.trip_events), request, now)
        if result.status == "accepted":
            return _json(
                HTTPStatus.OK,
                {
                    "status": "accepted",
                    "runId": result.run_id,
                    "rosterPrepared": result.prepared_roster is not None,
                    "message": "Trip started. Its roster is saved on this bus."
                    if result.prepared_roster is not None
                    else "Trip started, but no roster was supplied. "
                    "Connect and open Students before departure.",
                },
            )
        if result.status == "unknown":
            return _json(
                HTTPStatus.ACCEPTED,
                {
                    "status": "unknown",
                    "message": "No answer from the school server. No run has started on this "
                    "device. Tap Start again to resend the same request.",
                },
            )
        words = SERVER_WORDS.get(
            result.code or "", f"The school server refused the start ({result.code})."
        )
        return _error(HTTPStatus.CONFLICT, result.code or "REJECTED", words)

    def _end_run(self, session: KioskSession, run_id: str, data: dict[str, Any]) -> Response:
        driver = session.driver
        if driver is None or not driver.operating_grant:
            return _error(
                HTTPStatus.FORBIDDEN,
                "END_UNAVAILABLE",
                "Your transport office has not authorized you to end runs on this device.",
            )
        try:
            rid = str(uuid.UUID(str(data.get("requestId"))))
        except ValueError:
            return _error(HTTPStatus.BAD_REQUEST, "BAD_REQUEST_ID", "requestId must be a UUID.")
        with self._db() as db:
            context = StudentDesk.authorized_run_context(session, db, run_id)
            if isinstance(context, tuple):
                return _json(*context)
            try:
                payload, result = end_run(
                    db, self.trip_events, run_id, rid, context.grant, self.now_ms()
                )
            except RunNotActive:
                return _error(
                    HTTPStatus.CONFLICT, "RUN_NOT_ACTIVE", "That run is not active on this device."
                )
            summary = db.last_ended_run()
        sync = "pending" if result is None or result.status == "unknown" else result.status
        body: dict[str, Any] = {
            "completedLocally": True,
            "runId": payload["runId"],
            "endSync": sync,
            "summary": summary,
        }
        if result is not None and result.run_state == "cancelled":
            body["message"] = "The school had already cancelled this run."
        elif result is not None and result.status == "rejected":
            body["message"] = SERVER_WORDS.get(
                result.code or "", f"The school server refused the end ({result.code})."
            )
        return _json(HTTPStatus.OK, body)

    def _end_after_shift(self, run_id: str, data: dict[str, Any]) -> Response:
        """Ends the one trip an expired managed shift started (docs/08 §6).

        Server first: the end is saved, then sent, and the trip completes on
        this bus only once the school accepts that exact command. Until then it
        stays active and keeps recording, so families never see a trip whose
        position stopped because the bus gave up on its own. Once the school
        accepts, the trip completes here even if the bus has moved since: the
        school already ended it. Needs that shift's PIN and a fresh fix showing
        the bus parked, checked again once the connection is up, right before
        the request bytes are written. It unlocks nothing: the expired shift
        can do nothing else on this bus. After a withdrawal only the end
        already saved may be sent again, never a new one.
        """
        assert self.shifts is not None  # noqa: S101 - routed only with a shift desk
        try:
            rid = str(uuid.UUID(str(data.get("requestId"))))
        except ValueError:
            return _error(HTTPStatus.BAD_REQUEST, "BAD_REQUEST_ID", "requestId must be a UUID.")
        saved = self._shift_end_receipt(run_id, rid)
        if saved is not None:
            return saved
        allowed = self.shifts.trip_after_expiry_grant(run_id)
        if allowed is None:
            return _error(HTTPStatus.FORBIDDEN, "END_UNAVAILABLE", AFTER_SHIFT_UNAVAILABLE)
        if self.trip_events is None:
            return _error(
                HTTPStatus.CONFLICT,
                "NO_SERVER",
                "This bus has no school server set up, so the school cannot confirm the end.",
            )
        if not self.judge.confirm_parked(self.now_ms()):
            self._note_end_not_sent(run_id)
            return _error(
                HTTPStatus.CONFLICT,
                "NOT_STOPPED",
                "Stop safely first. Ending needs a current GPS fix showing the bus is stopped.",
                motion=self.judge.snapshot(),
            )
        checked = self.sessions.check_pin(allowed[0], data.get("pin"))
        if checked == UnlockResult.BAD_INPUT:
            return _error(HTTPStatus.BAD_REQUEST, "BAD_INPUT", "Enter your shift PIN.")
        wait = round(self.sessions.lockout_remaining_s())
        if checked == UnlockResult.LOCKED_OUT or (checked != UnlockResult.OK and wait > 0):
            return _error(
                HTTPStatus.TOO_MANY_REQUESTS,
                "LOCKED_OUT",
                f"Too many wrong PINs. Try again in {wait} s.",
                lockoutRemainingS=wait,
            )
        if checked != UnlockResult.OK:
            return _error(HTTPStatus.FORBIDDEN, "WRONG_PIN", "That PIN is not right.")
        with self._start_lock:
            # An overlapping retry of this same end may have finished it while
            # this request checked the PIN: answer with its saved outcome.
            saved = self._shift_end_receipt(run_id, rid)
            if saved is not None:
                return saved
            # Nothing may have changed during the PIN check: same shift, same run.
            if self.shifts.trip_after_expiry_grant(run_id) != allowed:
                return _error(HTTPStatus.FORBIDDEN, "END_UNAVAILABLE", AFTER_SHIFT_UNAVAILABLE)
            try:
                return self._send_end_after_shift(run_id, rid, allowed[1], resend_only=allowed[2])
            except GuardRefused as refused:
                if refused.code == "NOT_STOPPED":
                    self._note_end_not_sent(run_id)
                raise

    def _note_end_not_sent(self, run_id: str) -> None:
        """Saved for the polled status: a screen whose request timed out while
        this end waited (for example on a slow reconnect) still learns that
        nothing was sent, and why. Failing to save it never changes the refusal."""
        try:
            with self._db() as db:
                db.note_shift_end_not_sent(run_id, self.now_ms())
        except sqlite3.Error as exc:
            log.warning("could not save a blocked end for %s (%s)", run_id, type(exc).__name__)

    def _require_stopped_for_end(self) -> None:
        """Parked with a fresh fix. Runs after every wait: once the SQLite write
        lock is held, and again once the connection (TLS included) is up,
        immediately before the request bytes are written."""
        if not self.judge.parked():
            raise GuardRefused(
                "NOT_STOPPED",
                "The bus moved or GPS went stale. Stop safely and end again; "
                "nothing was sent to the school.",
            )

    def _send_end_after_shift(
        self, run_id: str, rid: str, grant: str, *, resend_only: bool
    ) -> Response:
        """Caller holds the operation lock. At most one unanswered end per run: it
        is resent byte for byte, whatever requestId this tap carries, so the
        school can never receive two different ends for one trip. With
        `resend_only` (the shift was withdrawn) nothing new is ever built."""
        assert self.trip_events is not None  # noqa: S101 - checked by the caller
        with self._db() as db:
            pending = db.pending_shift_end(run_id)
            if pending is None and resend_only:
                return _error(HTTPStatus.FORBIDDEN, "END_UNAVAILABLE", AFTER_SHIFT_UNAVAILABLE)
            if pending is None:
                # Saved before sending, so a crash cannot lose or change it.
                db.write_guard = self._require_stopped_for_end
                try:
                    payload = db.save_shift_end(run_id, rid, grant, self.now_ms())
                except RunNotActive:
                    return _error(
                        HTTPStatus.CONFLICT,
                        "RUN_NOT_ACTIVE",
                        "That run is not active on this device.",
                    )
                finally:
                    db.write_guard = None
                request_id = rid
            else:
                payload, request_id = pending["payload"], pending["requestId"]
            # Parked, with a fresh fix, once the connection is up and right
            # before the bytes are written: after every wait for the operation
            # lock, SQLite, this connection and its (TLS) handshake.
            result = send_shift_end(
                db,
                self.trip_events,
                request_id,
                payload,
                self.now_ms(),
                ready=self._require_stopped_for_end,
            )
            if result.status == "unknown":
                return _json(
                    HTTPStatus.ACCEPTED,
                    {
                        "completedLocally": False,
                        "runId": run_id,
                        "endSync": "unknown",
                        "message": AFTER_SHIFT_UNANSWERED,
                    },
                )
            if result.status == "rejected":
                body: dict[str, Any] = {
                    "completedLocally": False,
                    "runId": run_id,
                    "endSync": "rejected",
                    "code": result.code,
                    "message": after_shift_refusal(result.code),
                }
                if result.run_state == "cancelled":
                    body.update(
                        runState="cancelled", message="The school had already cancelled this run."
                    )
                return _json(HTTPStatus.OK, body)
            # Accepted: completed here in the same step, with exactly that command.
            completed = db.conn.execute(
                "SELECT 1 FROM run_end_requests WHERE request_id=?", (request_id,)
            ).fetchone()
            if completed is None:  # the run had already stopped here, for example cancelled
                return _error(
                    HTTPStatus.CONFLICT, "RUN_NOT_ACTIVE", "That run is not active on this device."
                )
            return _json(HTTPStatus.OK, self._shift_end_done(db, run_id))

    def _shift_end_receipt(self, run_id: str, rid: str) -> Response | None:
        """The saved outcome when this end was already decided, read from this
        run's own records, never from whichever trip ended last."""
        with self._db() as db:
            mine = db.shift_end(rid)
            if mine is not None and mine["runId"] != run_id:
                return _error(
                    HTTPStatus.CONFLICT,
                    "REQUEST_ID_CONFLICT",
                    "This request already names another trip.",
                )
            done = db.conn.execute(
                "SELECT 1 FROM run_end_requests e JOIN run_shift_ends s "
                "ON s.request_id=e.request_id WHERE e.run_id=? AND s.status='accepted'",
                (run_id,),
            ).fetchone()
            if done is not None:
                return _json(HTTPStatus.OK, self._shift_end_done(db, run_id))
            if mine is not None and mine["status"] == "rejected":
                body: dict[str, Any] = {
                    "completedLocally": False,
                    "runId": run_id,
                    "endSync": "rejected",
                    "code": mine["code"],
                    "message": after_shift_refusal(mine["code"]),
                }
                summary = db.ended_run(run_id)
                if summary is not None and summary["endedBy"] == "school":
                    body.update(
                        runState="cancelled", message="The school had already cancelled this run."
                    )
                return _json(HTTPStatus.OK, body)
        return None

    @staticmethod
    def _shift_end_done(db: Database, run_id: str) -> dict[str, Any]:
        return {
            "completedLocally": True,
            "runId": run_id,
            "endSync": "accepted",
            "summary": db.ended_run(run_id),
        }

    def _db(self) -> _DbContext:
        return _DbContext(self.database_path)


class _DbContext:
    """One connection per request: the server runs a thread per request."""

    def __init__(self, path: Path | str) -> None:
        self.path = path

    def __enter__(self) -> Database:
        self.db = Database(self.path)
        return self.db

    def __exit__(self, *exc: object) -> None:
        self.db.close()
