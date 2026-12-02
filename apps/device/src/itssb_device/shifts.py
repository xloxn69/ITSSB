"""Durable, staff-approved shift installation; no routine driver-file editing.

The candidate secret and PIN hash never leave SQLite. Network operations run
without a SQLite transaction; start/install share one operation lock. The
registry changes only after a durable installation and the server's receipt.
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
import re
import secrets
import threading
import time
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from typing import Any

from .database import SHIFT_ENDS_SCHEMA, Database, GuardRefused
from .drafts import Drafts
from .local_auth import Driver, SessionManager, hash_pin, valid_pin_format
from .shift_contracts import DriverSessionAnswer
from .students import DeviceGrantClient
from .trips import HttpTripEvents, retry_pending_start

log = logging.getLogger(__name__)

PATH = "/device/v1/driver-session"
PAIRING_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ"
FINAL = {"expired", "revoked", "superseded", "refused"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS driver_shift_requests (
    request_id TEXT PRIMARY KEY,
    candidate TEXT NOT NULL,
    pairing_code TEXT NOT NULL,
    pin_hash TEXT NOT NULL,
    answer TEXT,
    prepared INTEGER NOT NULL DEFAULT 0,
    local_installed INTEGER NOT NULL DEFAULT 0,
    observed_wall_ms INTEGER,
    observed_server_ms INTEGER,
    offline INTEGER NOT NULL DEFAULT 1,
    problem TEXT,
    denied INTEGER NOT NULL DEFAULT 0,
    recording_to_save TEXT,
    local_expired INTEGER NOT NULL DEFAULT 0
);
"""


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


class ShiftDesk:
    def __init__(
        self,
        database_path: Path | str,
        sessions: SessionManager,
        client: DeviceGrantClient | None,
        motion_safe: Callable[[], bool],
        *,
        now_ms: Callable[[], int] = lambda: time.time_ns() // 1_000_000,
        monotonic: Callable[[], float] = time.monotonic,
        wake: threading.Event | None = None,
        trip_events: HttpTripEvents | None = None,
    ) -> None:
        self.database_path = database_path
        self.sessions = sessions
        self.client = client
        self.motion_safe = motion_safe
        self.now_ms = now_ms
        self.mono = monotonic
        self.wake = wake or threading.Event()
        self.trip_events = trip_events
        self.operation_lock = threading.RLock()
        self._sync_lock = threading.Lock()
        self._enabled: tuple[str, str] | None = None
        self._deadline: float | None = None
        self._state_deadline: float | None = None
        self._observed_mono: float | None = None
        self._restored_age_ms = 0
        with closing(Database(database_path)) as db:
            db.conn.executescript(SCHEMA + SHIFT_ENDS_SCHEMA)
            columns = {
                column["name"]
                for column in db.conn.execute("PRAGMA table_info(driver_shift_requests)")
            }
            if "local_expired" not in columns:
                db.conn.execute(
                    "ALTER TABLE driver_shift_requests "
                    "ADD COLUMN local_expired INTEGER NOT NULL DEFAULT 0"
                )
            row = self._current(db)
            if row is not None:
                # Once managed, never fall back to an old file grant on restart.
                self.sessions.replace_drivers({})
                self._restore(db, row)
                db.conn.execute(
                    "UPDATE driver_shift_requests SET offline=1 WHERE request_id=?",
                    (row["request_id"],),
                )

    @staticmethod
    def _current(db: Database) -> Any:
        return db.conn.execute(
            "SELECT * FROM driver_shift_requests ORDER BY rowid DESC LIMIT 1"
        ).fetchone()

    def _safe(self, db: Database, recording_to_save: str | None = None) -> None:
        if not self.motion_safe():
            raise GuardRefused("MOVING", "Change shifts only while safely stopped.")
        if db.active_run_id() is not None or db.pending_start() is not None:
            raise GuardRefused("RUN_ACTIVE", "Finish the trip and resolve any saved start first.")
        recording = Drafts(db).recording()
        if recording is not None and recording["draftId"] != recording_to_save:
            raise GuardRefused(
                "RECORDING", "Confirm saving the current recording before changing shifts."
            )

    def begin(
        self, request_id: object, pin: object, recording_to_save: object = None
    ) -> dict[str, Any]:
        if not isinstance(request_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", request_id):
            raise GuardRefused("BAD_REQUEST", "Reload the shift form and try again.")
        if recording_to_save is not None and (
            not isinstance(recording_to_save, str) or len(recording_to_save) > 64
        ):
            raise GuardRefused(
                "BAD_RECORDING", "Check the current recording before requesting recovery."
            )
        if not valid_pin_format(pin):
            raise GuardRefused("BAD_PIN", "Choose a PIN of 4 to 12 digits.")
        if self.client is None:
            raise GuardRefused("NO_SERVER", "This bus has no school server configured.")
        with self.operation_lock:
            with closing(Database(self.database_path)) as db:
                row = self._current(db)
                seen = db.conn.execute(
                    "SELECT * FROM driver_shift_requests WHERE request_id=?", (request_id,)
                ).fetchone()
                if seen is not None:
                    if row["request_id"] != request_id:
                        raise GuardRefused(
                            "REQUEST_ID_CONFLICT", "This request already names an earlier shift."
                        )
                    # A retry returns the saved request without a PIN comparison
                    # oracle. It never replaces the originally saved PIN.
                    return self.status()
                self._safe(db, recording_to_save)
                encoded = hash_pin(pin)
                candidate = secrets.token_urlsafe(48)
                pairing = "".join(secrets.choice(PAIRING_ALPHABET) for _ in range(10))
                # Check again after hashing and after any wait for the writer.
                db.write_guard = lambda: self._safe(db, recording_to_save)
                with db.transaction() as tx:
                    tx.execute(
                        "INSERT INTO driver_shift_requests"
                        "(request_id,candidate,pairing_code,pin_hash,recording_to_save) "
                        "VALUES(?,?,?,?,?)",
                        (request_id, candidate, pairing, encoded, recording_to_save),
                    )
            self._clear()
            self._state_deadline = None
            self._observed_mono = None
            self._restored_age_ms = 0
            self.wake.set()
            return self.status()

    def _clear(self) -> None:
        if self._enabled is not None or self.sessions.drivers:
            self.sessions.replace_drivers({})
        self._enabled = None
        self._deadline = None

    def expire_if_due(self) -> None:
        """Persist API-observed expiry outside session locks and write transactions."""
        if not any(
            deadline is not None and self.mono() >= deadline
            for deadline in (self._deadline, self._state_deadline)
        ):
            return
        with self.operation_lock, closing(Database(self.database_path)) as db:
            row = self._current(db)
            if row is not None:
                self._expire_if_due(db, row)

    def _expire_if_due(self, db: Database, row: Any) -> bool:
        expired = bool(row["local_expired"]) or any(
            deadline is not None and self.mono() >= deadline
            for deadline in (self._deadline, self._state_deadline)
        )
        if not expired:
            return False
        if not row["local_expired"]:
            # Commit the terminal local fact before clearing memory. A later
            # clock rollback, restart or late answer must never revive this request.
            with db.transaction() as tx:
                tx.execute(
                    "UPDATE driver_shift_requests SET local_expired=1 WHERE request_id=?",
                    (row["request_id"],),
                )
        self._clear()
        self._state_deadline = None
        return True

    @staticmethod
    def _started_trip(db: Database, row: Any) -> str | None:
        """The active run, if this shift's own grant started it."""
        run_id = db.active_run_id()
        if run_id is None:
            return None
        started = db.conn.execute(
            "SELECT payload FROM run_start_requests WHERE run_id=? AND status='accepted'",
            (run_id,),
        ).fetchone()
        if (
            started is None
            or json.loads(started["payload"]).get("driverOperatingGrant") != row["candidate"]
        ):
            return None
        return run_id

    def _watching(self, db: Database, row: Any) -> bool:
        """An ended shift whose trip is still active is checked with the school
        until the trip ends: a withdrawal takes away even the right to end that
        trip on the bus (docs/08 §6), so it must reach the bus after expiry too."""
        if row["denied"] or not row["answer"]:
            return False
        if json.loads(row["answer"]).get("status") in {"revoked", "superseded"}:
            return False
        return self._started_trip(db, row) is not None

    def _trip_after_expiry(
        self, db: Database
    ) -> tuple[dict[str, Any], tuple[str, str, bool] | None] | None:
        """The trip a managed shift started that is still active after the shift ended.

        Returns the screen's view of it and, only when ending is allowed, the
        (PIN hash, grant, resend only) that may end exactly that run (docs/08
        §6). Read-only: expiry itself is persisted by `expire_if_due` on every
        API request. Never a session, and never for any run this shift did not
        start.
        """
        row = self._current(db)
        if row is None or not row["answer"]:
            return None
        run_id = self._started_trip(db, row)
        if run_id is None:
            return None
        answer = json.loads(row["answer"])
        grant = answer.get("grant") or {}
        view: dict[str, Any] = {
            "runId": run_id,
            "driverName": grant.get("driverName"),
            "shiftEndedAtMs": grant.get("expiresAtMs"),
        }
        last = db.latest_shift_end(run_id)
        if last is not None:
            # The latest end saved for this trip, sent or not, so the screen
            # follows the school's answer and keeps showing what to do.
            # `attempts` counts every send for this trip and never goes down.
            view["end"] = {
                "status": last["status"],
                "code": last["code"],
                "sent": bool(last["attempts"]),
                "attempts": db.shift_end_sends(run_id),
            }
        not_sent = db.shift_end_not_sent(run_id)
        if not_sent is not None:
            # An end refused here before anything was sent: never a send, never
            # a school answer. `latest` while no end has been sent since.
            view["notSent"] = not_sent
        pending = db.pending_shift_end(run_id) is not None
        if row["denied"] or answer.get("status") == "revoked":
            stopped = "The office withdrew this shift."
        elif db.shift_end_refused(run_id, "GRANT_NOT_AUTHORIZED"):
            # Withdrawn after expiry, or past the school's completion window.
            stopped = "The school no longer accepts an end from this shift."
        else:
            stopped = None
        if stopped is not None:
            if not pending:
                return {
                    **view,
                    "available": False,
                    "reason": f"{stopped} Ask the office to end this trip.",
                }, None
            # The school may have accepted the saved end before this, with its
            # answer lost. Only that exact end may go again, to learn the
            # answer; nothing new is built or authorized.
            return {
                **view,
                "available": True,
                "resendOnly": True,
                "reason": f"{stopped} Only the end already saved on this bus can be sent "
                "again, to learn whether the school accepted it.",
            }, (row["pin_hash"], row["candidate"], True)
        if not (row["local_expired"] or answer.get("status") == "expired"):
            return None  # still a current shift: unlock and End as usual
        return {**view, "available": True}, (row["pin_hash"], row["candidate"], False)

    def trip_after_expiry(self) -> dict[str, Any] | None:
        """What the screen may show about a trip that outlived its shift."""
        with closing(Database(self.database_path)) as db:
            found = self._trip_after_expiry(db)
        return found[0] if found else None

    def trip_after_expiry_grant(self, run_id: str) -> tuple[str, str, bool] | None:
        """(PIN hash, grant, resend only) allowed to end `run_id` after the shift
        expired, or None. With resend only, nothing but the saved end may go."""
        with self.operation_lock, closing(Database(self.database_path)) as db:
            found = self._trip_after_expiry(db)
        if found is None or found[1] is None or found[0]["runId"] != run_id:
            return None
        return found[1]

    def _restore(self, db: Database, row: Any) -> None:
        if not row["answer"] or row["denied"] or row["local_expired"]:
            return
        try:
            answer = DriverSessionAnswer.parse(json.loads(row["answer"]))
            elapsed = self.now_ms() - row["observed_wall_ms"]
            if elapsed < 0:
                return  # a rolled-back clock requires an authoritative refresh
            estimated = row["observed_server_ms"] + elapsed
            self._observed_mono = self.mono()
            self._restored_age_ms = elapsed
            self._remember_expiry(answer, estimated)
            if not self._expire_if_due(db, row):
                self._enable(db, row, answer, estimated)
        except (ValueError, KeyError, TypeError):
            return

    def _remember_expiry(self, answer: DriverSessionAnswer, estimated_server_ms: int) -> None:
        expiry = answer.grant.expires_at_ms if answer.grant else answer.pairing_expires_at_ms
        self._state_deadline = (
            self.mono() + max(0, expiry - estimated_server_ms) / 1000
            if expiry is not None
            else None
        )

    def _enable(
        self, db: Database, row: Any, answer: DriverSessionAnswer, estimated_server_ms: int
    ) -> None:
        grant = answer.grant
        if answer.status != "installed" or not row["local_installed"] or grant is None:
            return
        remaining_ms = grant.expires_at_ms - estimated_server_ms
        if remaining_ms <= 0:
            self._expire_if_due(db, row)
            return
        identity = (row["request_id"], grant.grant_id)
        if self._enabled == identity:
            # Refresh cannot extend the originally established monotonic limit.
            self._expire_if_due(db, row)
            return
        deadline = self.mono() + remaining_ms / 1000
        driver = Driver(
            grant.driver_id,
            grant.driver_name,
            row["pin_hash"],
            row["candidate"],
            grant.routes,
            grant.expires_at_ms,
            deadline,
        )
        self.sessions.replace_drivers({driver.driver_id: driver})
        self._enabled, self._deadline = identity, deadline

    def status(self) -> dict[str, Any]:
        with self.operation_lock, closing(Database(self.database_path)) as db:
            row = self._current(db)
            recording = Drafts(db).recording()
            recovery = {"recordingToSave": recording["draftId"] if recording else None}
            if row is None:
                return {"status": "none", "available": self.client is not None, **recovery}
            expired = self._expire_if_due(db, row)
            answer = json.loads(row["answer"]) if row["answer"] else None
            state = answer["status"] if answer else "saved"
            elapsed = (
                self.now_ms() - row["observed_wall_ms"]
                if row["observed_wall_ms"] is not None
                else None
            )
            # Wall changes never make the permission newer. Runtime expiry is monotonic.
            remaining = (
                max(0, math.floor((self._deadline - self.mono()) * 1000))
                if self._deadline is not None
                else 0
            )
            if row["denied"] or state == "revoked":
                state = "revoked"  # a withdrawal stays visible after expiry too
            elif expired:
                state = "expired"
            elif state == "installed" and self._enabled is None:
                state = "clock_check_required" if elapsed is not None and elapsed < 0 else "expired"
            result: dict[str, Any] = {
                "status": state,
                **recovery,
                "available": self.client is not None,
                "requestId": row["request_id"],
                "offline": bool(row["offline"]),
                "lastCheckedAgeMs": self._restored_age_ms
                + max(0, math.floor((self.mono() - self._observed_mono) * 1000))
                if self._observed_mono is not None
                else None,
                "remainingMs": remaining
                if state == "installed"
                else max(0, math.floor((self._state_deadline - self.mono()) * 1000))
                if self._state_deadline is not None
                else 0,
                "problem": row["problem"],
            }
            if state in {"saved", "pending"}:
                result["pairingCode"] = row["pairing_code"]
                result["pairingExpiresAtMs"] = answer.get("pairingExpiresAtMs") if answer else None
            if answer and "grant" in answer:
                result["grant"] = answer["grant"]
            return result

    def _save_reply(
        self, request_id: str, body: dict[str, Any], started: float
    ) -> tuple[Any, DriverSessionAnswer] | None:
        answer = DriverSessionAnswer.parse(body)
        if answer.request_id != request_id:
            raise ValueError("shift reply names a different request")
        duration_ms = max(0, math.ceil((self.mono() - started) * 1000))
        with closing(Database(self.database_path)) as db, db.transaction() as tx:
            row = self._current(db)
            if row is None or row["request_id"] != request_id:
                return None
            # Refusals of a mutation (e.g. now moving/active remotely) are not a
            # new grant state. Retain the saved candidate and retry unchanged.
            if answer.status == "refused":
                tx.execute(
                    "UPDATE driver_shift_requests SET offline=0,problem=? WHERE request_id=?",
                    (answer.message, request_id),
                )
                return None
            tx.execute(
                "UPDATE driver_shift_requests SET answer=?,prepared=1,observed_wall_ms=?,"
                "observed_server_ms=?,offline=0,denied=0,problem=NULL WHERE request_id=?",
                (
                    json.dumps(body, separators=(",", ":")),
                    self.now_ms(),
                    answer.server_now_ms + duration_ms,
                    request_id,
                ),
            )
            return self._current(db), answer

    def _save_after_end(self, request_id: str, reply: Any) -> None:
        """An answer for a shift that already ended. Only a withdrawal is news: it
        is saved before returning, so neither a restart nor a later reply lets the
        old PIN end the trip this shift started. Nothing here restores the shift,
        and a denial is never cleared."""
        withdrawn: str | None = None
        problem: str | None = reply.code
        if reply.kind == "ok":
            try:
                answer = DriverSessionAnswer.parse(reply.data)
            except (ValueError, KeyError, TypeError):
                answer, problem = None, "BAD_RESPONSE"
            if answer is not None and answer.request_id != request_id:
                answer, problem = None, "BAD_RESPONSE"
            if answer is not None and answer.status == "revoked":
                withdrawn = json.dumps(reply.data, separators=(",", ":"))
        denied = int(reply.kind == "refused" and reply.http_status in (401, 403))
        with closing(Database(self.database_path)) as db, db.transaction() as tx:
            if withdrawn is not None:
                tx.execute(
                    "UPDATE driver_shift_requests SET answer=?,offline=0,problem=NULL "
                    "WHERE request_id=?",
                    (withdrawn, request_id),
                )
            elif reply.kind == "ok" and problem is None:
                tx.execute(
                    "UPDATE driver_shift_requests SET offline=0,problem=NULL WHERE request_id=?",
                    (request_id,),
                )
            else:
                tx.execute(
                    "UPDATE driver_shift_requests SET offline=1,problem=?,denied=MAX(denied,?) "
                    "WHERE request_id=?",
                    (problem, denied, request_id),
                )
        if withdrawn is not None or denied:
            log.warning(
                "ended driver shift was withdrawn; its trip can only be ended by the office"
            )

    def sync_once(self) -> None:
        if self.client is None:
            return
        with self._sync_lock:
            # A lost start acknowledgement must not require a still-valid PIN
            # to reconcile. Keep the same lock as manual starts and replacement
            # installation, and never replace the saved command with new inputs.
            with self.operation_lock, closing(Database(self.database_path)) as db:
                row = self._current(db)
                if row is not None:
                    self._expire_if_due(db, row)
                if self.trip_events is not None:
                    retry_pending_start(db, self.trip_events, self.now_ms())
            # A bounded sequence handles an ordinary approval in one round;
            # every step is persisted and can resume after a crash/timeout.
            for _ in range(4):
                with self.operation_lock, closing(Database(self.database_path)) as db:
                    row = self._current(db)
                    if row is None:
                        return
                    old = (
                        DriverSessionAnswer.parse(json.loads(row["answer"]))
                        if row["answer"]
                        else None
                    )
                    ended = self._expire_if_due(db, row)
                    if old is not None and old.status in FINAL:
                        self._clear()
                        ended = True
                    request: dict[str, Any] = {"schemaVersion": 1, "requestId": row["request_id"]}
                    if ended:
                        # Nothing can renew an ended shift. Only ask whether the
                        # office withdrew it while the trip it started is active.
                        if not self._watching(db, row):
                            return
                        request.update(operation="check")
                    elif not row["prepared"]:
                        request.update(
                            operation="prepare",
                            candidateHash=_hash(row["candidate"]),
                            pairingHash=_hash(row["pairing_code"]),
                        )
                    elif old and old.status == "approved" and old.grant:
                        request.update(
                            operation="acknowledge", stage="downloaded", grantId=old.grant.grant_id
                        )
                    elif old and old.status == "downloaded" and old.grant:
                        try:
                            db.write_guard = lambda db=db, recording=row["recording_to_save"]: (
                                self._safe(db, recording)
                            )
                            self._safe(db, row["recording_to_save"])
                            if Drafts(db).recording() is not None:
                                # Staff approved this replacement, and the driver
                                # explicitly selected this recording for recovery.
                                # Finish preserves every point and its original author.
                                Drafts(db).finish(row["recording_to_save"], self.now_ms())
                            with db.transaction() as tx:
                                tx.execute(
                                    "UPDATE driver_shift_requests SET local_installed=1 "
                                    "WHERE request_id=?",
                                    (row["request_id"],),
                                )
                        except GuardRefused:
                            # Still check for expiry/revocation without installing.
                            request.update(operation="check")
                        else:
                            request.update(
                                operation="acknowledge",
                                stage="installed",
                                grantId=old.grant.grant_id,
                            )
                    else:
                        request.update(operation="check")
                started = self.mono()
                reply = self.client.post(PATH, json.dumps(request, separators=(",", ":")).encode())
                with self.operation_lock:
                    with closing(Database(self.database_path)) as db:
                        current = self._current(db)
                        if current is None or current["request_id"] != row["request_id"]:
                            return  # a newer request owns the screen and registry
                        ended = self._expire_if_due(db, current) or ended
                    if ended:
                        # Expiry while waiting wins over a newer grant in the
                        # answer, never over a withdrawal: that is still saved.
                        self._save_after_end(row["request_id"], reply)
                        return
                    if reply.kind != "ok":
                        with closing(Database(self.database_path)) as db, db.transaction() as tx:
                            tx.execute(
                                "UPDATE driver_shift_requests SET offline=1,problem=? "
                                "WHERE request_id=?",
                                (reply.code, row["request_id"]),
                            )
                        if reply.kind == "refused" and reply.http_status in (401, 403):
                            # Persist denial before clearing, so restart cannot restore it.
                            with (
                                closing(Database(self.database_path)) as db,
                                db.transaction() as tx,
                            ):
                                tx.execute(
                                    "UPDATE driver_shift_requests SET denied=1 WHERE request_id=?",
                                    (row["request_id"],),
                                )
                            self._clear()
                        return
                    try:
                        saved = self._save_reply(row["request_id"], reply.data, started)
                    except (ValueError, KeyError, TypeError):
                        with closing(Database(self.database_path)) as db, db.transaction() as tx:
                            tx.execute(
                                "UPDATE driver_shift_requests SET offline=1,problem='BAD_RESPONSE' "
                                "WHERE request_id=?",
                                (row["request_id"],),
                            )
                        return
                    if saved is None:
                        return
                    row, answer = saved
                    self._observed_mono = self.mono()
                    self._restored_age_ms = 0
                    self._remember_expiry(answer, row["observed_server_ms"])
                    if answer.status in FINAL:
                        self._clear()
                        return
                    with closing(Database(self.database_path)) as db:
                        if self._expire_if_due(db, row):
                            return
                        if answer.status == "installed":
                            self._enable(db, row, answer, row["observed_server_ms"])
                            return
                    if answer.status == "pending" or (
                        request["operation"] == "check" and answer.status == "downloaded"
                    ):
                        return


class ShiftSyncThread(threading.Thread):
    def __init__(self, desk: ShiftDesk, stop: threading.Event) -> None:
        super().__init__(name="driver-shift-sync", daemon=True)
        self.desk, self.stop = desk, stop

    def run(self) -> None:
        while not self.stop.is_set():
            try:
                self.desk.sync_once()
            except Exception as exc:
                # Keep the worker alive without printing request material.
                log.warning("driver shift sync tick failed (%s)", type(exc).__name__)
            self.desk.wake.wait(5.0)
            self.desk.wake.clear()
