"""Local SQLite state and outbox (docs/04 §7-8).

A selected observation and its outbox row are written in ONE transaction, so
an observation is either fully saved and queued, or not saved at all.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path

from .drafts_schema import DRAFTS_MIGRATION, REVIEW_ROTATION_MIGRATION, SUBMISSIONS_MIGRATION
from .models import Fix, StartedTripIdentity, TelemetryEvent

MIGRATIONS: list[str] = [
    # 1: runs, telemetry, outbox
    """
    CREATE TABLE local_runs (
        run_id TEXT PRIMARY KEY,
        state TEXT NOT NULL CHECK (state IN ('scheduled','active','completed','cancelled')),
        next_run_sequence INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE telemetry_events (
        event_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES local_runs(run_id),
        run_sequence INTEGER NOT NULL,
        captured_at_ms INTEGER NOT NULL,
        UNIQUE (run_id, run_sequence)
    );
    CREATE TABLE outbox (
        event_id TEXT PRIMARY KEY REFERENCES telemetry_events(event_id),
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending','acknowledged','rejected')),
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at_ms INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
    );
    CREATE INDEX outbox_pending ON outbox(status, next_attempt_at_ms);
    """,
    # 2: online run-start requests; requestId is saved before sending (docs/04 §10)
    """
    CREATE TABLE run_start_requests (
        request_id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending','accepted','rejected')),
        run_id TEXT,
        last_error TEXT,
        created_at_ms INTEGER NOT NULL
    );
    """,
    # 3: route recording drafts with ordered stops (docs/05 §6)
    DRAFTS_MIGRATION,
    # 4: end-of-run commands, saved with the local completion (docs/08 §6)
    """
    CREATE TABLE run_end_requests (
        request_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL UNIQUE REFERENCES local_runs(run_id),
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending','accepted','rejected')),
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at_ms INTEGER NOT NULL,
        resolved_at_ms INTEGER
    );
    """,
    # 5: route points remember their heading and whether they mark a turn,
    # so thinning never removes a corner
    """
    ALTER TABLE route_draft_points ADD COLUMN heading_degrees REAL;
    ALTER TABLE route_draft_points ADD COLUMN corner INTEGER NOT NULL DEFAULT 0;
    """,
    # 6: route drafts submitted for staff review, queued until the server answers
    SUBMISSIONS_MIGRATION,
    # 7: review-status reads rotate by a counter, not the wall clock
    REVIEW_ROTATION_MIGRATION,
    # 8: runs the school cancelled, learned from the server (docs/13 D14).
    # Separate from run_end_requests: nothing is sent for them.
    """
    CREATE TABLE run_cancellations (
        run_id TEXT PRIMARY KEY REFERENCES local_runs(run_id),
        cancelled_at_ms INTEGER,
        noted_at_ms INTEGER NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('health','telemetry','end_answer'))
    );
    """,
    # 9: driver delay and issue reports, queued until the server answers (run_reports.py)
    """
    CREATE TABLE run_reports (
        request_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        category TEXT NOT NULL,
        minutes INTEGER,
        payload TEXT NOT NULL,
        sync TEXT NOT NULL DEFAULT 'pending' CHECK (sync IN ('pending','accepted','rejected')),
        code TEXT,
        message TEXT,
        server_report_id TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at_ms INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        captured_at_ms INTEGER NOT NULL,
        resolved_at_ms INTEGER
    );
    CREATE INDEX run_reports_pending ON run_reports(sync, next_attempt_at_ms);
    """,
    # 10: reversible local library archive; no recording or submission is removed.
    """
    ALTER TABLE route_drafts ADD COLUMN archived INTEGER NOT NULL DEFAULT 0
        CHECK (archived IN (0, 1));
    CREATE INDEX route_drafts_library ON route_drafts(archived, started_at_ms DESC, draft_id DESC);
    """,
    # 11: editable successors retain their rejected original and actual capture times.
    """
    ALTER TABLE route_drafts ADD COLUMN revision_of TEXT REFERENCES route_drafts(draft_id);
    ALTER TABLE route_drafts ADD COLUMN revision_created_at_ms INTEGER;
    ALTER TABLE route_drafts ADD COLUMN revision_reason TEXT;
    """,
]

# Optional display data can be added without blocking a rollback of the Pi release.
TRIP_IDENTITIES_SCHEMA = """
CREATE TABLE IF NOT EXISTS trip_identities (
    run_id TEXT PRIMARY KEY REFERENCES local_runs(run_id) ON DELETE CASCADE,
    body TEXT NOT NULL
)
"""

# Ends for a trip that outlived its driver shift (docs/08 §6). Saved and sent
# BEFORE the run completes here: only the school's acceptance of this exact
# command stops recording. At most one live (unanswered or accepted) end per
# run; a refused one stays as the record of that attempt. The shift desk creates
# it with IF NOT EXISTS, like its own table, so the numbered schema (and a
# rollback to the previous release) is unchanged. `run_shift_end_blocks` counts
# ends for a trip that the bus refused before sending anything (the bus moved
# or its fix went stale), with the trip's send count at that moment, so a
# screen that timed out still learns why nothing went.
SHIFT_ENDS_SCHEMA = """
CREATE TABLE IF NOT EXISTS run_shift_ends (
    request_id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES local_runs(run_id),
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','accepted','rejected')),
    code TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at_ms INTEGER NOT NULL,
    resolved_at_ms INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS run_shift_ends_live ON run_shift_ends(run_id)
    WHERE status IN ('pending','accepted');
CREATE TABLE IF NOT EXISTS run_shift_end_blocks (
    run_id TEXT PRIMARY KEY REFERENCES local_runs(run_id),
    blocked INTEGER NOT NULL,
    sends_then INTEGER NOT NULL,
    at_ms INTEGER NOT NULL
);
"""

# The most recently ended run, by driver end or school cancellation. Runs are
# inserted at start and only one is active at a time, so start order is end
# order. The trip summary and pruning share this so they agree.
LAST_ENDED_RUN_SQL = (
    "SELECT run_id FROM local_runs WHERE run_id IN (SELECT run_id FROM run_end_requests) "
    "OR run_id IN (SELECT run_id FROM run_cancellations) ORDER BY rowid DESC LIMIT 1"
)


class RunNotActive(Exception):
    pass


def _end_payload(
    tx: sqlite3.Connection, run_id: str, request_id: str, grant: str, captured_at_ms: int
) -> dict:
    """The endRun command for the active run: its final sequence boundary and a
    capture time that covers every saved observation. GPS time can run slightly
    ahead of this clock, and the server rejects telemetry captured after the
    end as late history."""
    row = tx.execute(
        "SELECT next_run_sequence FROM local_runs WHERE run_id=? AND state='active'",
        (run_id,),
    ).fetchone()
    if row is None:
        raise RunNotActive(run_id)
    last = row["next_run_sequence"] - 1
    newest = tx.execute(
        "SELECT MAX(captured_at_ms) AS m FROM telemetry_events WHERE run_id=?", (run_id,)
    ).fetchone()["m"]
    return {
        "schemaVersion": 1,
        "requestId": request_id,
        "type": "endRun",
        "driverOperatingGrant": grant,
        "runId": run_id,
        "capturedAtMs": max(captured_at_ms, newest or 0),
        "lastRunSequence": last if last >= 0 else None,
    }


def _shift_end(row: sqlite3.Row | None) -> dict | None:
    if row is None:
        return None
    return {
        "requestId": row["request_id"],
        "runId": row["run_id"],
        "payload": json.loads(row["payload"]),
        "status": row["status"],
        "code": row["code"],
        "attempts": row["attempts"],
    }


class GuardRefused(Exception):
    """A write's precondition (for example Parked) no longer holds once the
    write lock is held; the transaction is rolled back."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class Database:
    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)
        self.conn = sqlite3.connect(path, isolation_level=None, timeout=5.0)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA foreign_keys=ON")
        self.conn.execute("PRAGMA synchronous=FULL")
        # Optional check run right after BEGIN IMMEDIATE, i.e. after any wait
        # for another writer. Raise GuardRefused to roll the write back.
        self.write_guard: Callable[[], None] | None = None
        self._migrate()

    def close(self) -> None:
        self.conn.close()

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            if self.write_guard is not None:
                self.write_guard()
            yield self.conn
        except BaseException:
            self.conn.execute("ROLLBACK")
            raise
        self.conn.execute("COMMIT")

    def _migrate(self) -> None:
        current = self.conn.execute("PRAGMA user_version").fetchone()[0]
        for version, sql in enumerate(MIGRATIONS[current:], start=current + 1):
            with self.transaction() as tx:
                for statement in filter(str.strip, sql.split(";")):
                    tx.execute(statement)
                tx.execute(f"PRAGMA user_version={version}")

    # ── Runs ──────────────────────────────────────────────────────────

    def save_run(self, run_id: str, state: str) -> None:
        """Commits a server-issued run identity before normal operation continues."""
        with self.transaction() as tx:
            tx.execute(
                "INSERT INTO local_runs(run_id, state) VALUES(?, ?) "
                "ON CONFLICT(run_id) DO UPDATE SET state=excluded.state",
                (run_id, state),
            )

    def active_run_id(self) -> str | None:
        row = self.conn.execute("SELECT run_id FROM local_runs WHERE state='active'").fetchone()
        return row["run_id"] if row else None

    def active_run(self) -> dict | None:
        """The persisted active run, if any. Restart recovery reads this; it is
        never created implicitly."""
        row = self.conn.execute(
            "SELECT run_id, state, next_run_sequence FROM local_runs WHERE state='active'"
        ).fetchone()
        if row is None:
            return None
        return {
            "runId": row["run_id"],
            "state": row["state"],
            "nextRunSequence": row["next_run_sequence"],
        }

    def remember_trip_grant_denial(self, tx: sqlite3.Connection, grant: str) -> None:
        tx.execute("CREATE TABLE IF NOT EXISTS trip_label_denials (grant_hash TEXT PRIMARY KEY)")
        tx.execute(
            "INSERT OR IGNORE INTO trip_label_denials(grant_hash) VALUES(?)",
            (hashlib.sha256(grant.encode()).hexdigest(),),
        )

    def trip_grant_denied(self, grant: str) -> bool:
        if not self.conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='trip_label_denials'"
        ).fetchone():
            return False
        return (
            self.conn.execute(
                "SELECT 1 FROM trip_label_denials WHERE grant_hash=?",
                (hashlib.sha256(grant.encode()).hexdigest(),),
            ).fetchone()
            is not None
        )

    def trip_identity(self, run_id: str) -> StartedTripIdentity | None:
        exists = self.conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='trip_identities'"
        ).fetchone()
        if not exists:
            return None
        row = self.conn.execute(
            "SELECT body FROM trip_identities WHERE run_id=?", (run_id,)
        ).fetchone()
        return json.loads(row["body"]) if row else None

    def last_captured_at_ms(self, run_id: str, at_most: int | None = None) -> int | None:
        """Newest saved capture time for the run. `at_most` ignores implausible
        future rows (saved before plausibility checks existed or under a wrong
        clock) so they can't block every later observation."""
        if at_most is None:
            row = self.conn.execute(
                "SELECT MAX(captured_at_ms) AS m FROM telemetry_events WHERE run_id=?", (run_id,)
            ).fetchone()
        else:
            row = self.conn.execute(
                "SELECT MAX(captured_at_ms) AS m FROM telemetry_events "
                "WHERE run_id=? AND captured_at_ms<=?",
                (run_id, at_most),
            ).fetchone()
        return row["m"]

    def save_start_request(self, request_id: str, payload: dict, created_at_ms: int) -> None:
        """Persists a start request once; a retry with the same requestId is a no-op."""
        with self.transaction() as tx:
            tx.execute(
                "INSERT OR IGNORE INTO run_start_requests(request_id, payload, created_at_ms) "
                "VALUES(?, ?, ?)",
                (request_id, json.dumps(payload, separators=(",", ":")), created_at_ms),
            )

    def pending_start_request(self) -> dict | None:
        row = self.conn.execute(
            "SELECT payload FROM run_start_requests WHERE status='pending' ORDER BY rowid LIMIT 1"
        ).fetchone()
        return json.loads(row["payload"]) if row else None

    def resolve_start_request(
        self,
        request_id: str,
        accepted_run_id: str | None,
        error: str | None = None,
        *,
        prepared_roster: dict | None = None,
        fetched_at_ms: int | None = None,
        trip_identity: StartedTripIdentity | None = None,
    ) -> None:
        """Accepted: record the server-issued run as active in the same transaction.
        Rejected: keep the request with its reason. Never creates a run otherwise."""
        with self.transaction() as tx:
            if accepted_run_id:
                tx.execute(
                    "UPDATE run_start_requests SET status='accepted', run_id=?, last_error=NULL "
                    "WHERE request_id=?",
                    (accepted_run_id, request_id),
                )
                tx.execute(
                    # A known scheduled run becomes active; a completed or
                    # cancelled one is never reactivated by a late answer.
                    "INSERT INTO local_runs(run_id, state) VALUES(?, 'active') "
                    "ON CONFLICT(run_id) DO UPDATE SET state='active' "
                    "WHERE local_runs.state='scheduled'",
                    (accepted_run_id,),
                )
                if trip_identity is not None:
                    tx.execute(TRIP_IDENTITIES_SCHEMA)
                    tx.execute(
                        "INSERT INTO trip_identities(run_id, body) "
                        "SELECT run_id, ? FROM local_runs WHERE run_id=? AND state='active' "
                        "ON CONFLICT(run_id) DO NOTHING",
                        (json.dumps(trip_identity, separators=(",", ":")), accepted_run_id),
                    )
                if prepared_roster is not None and fetched_at_ms is not None:
                    # Persist the manifest with the accepted run, before the
                    # UI can report success or a restart can lose its roster.
                    tx.execute(
                        "CREATE TABLE IF NOT EXISTS roster_cache (run_id TEXT PRIMARY KEY, "
                        "body TEXT NOT NULL, fetched_at_ms INTEGER NOT NULL)"
                    )
                    tx.execute("DELETE FROM roster_cache WHERE run_id<>?", (accepted_run_id,))
                    tx.execute(
                        "INSERT INTO roster_cache(run_id,body,fetched_at_ms) VALUES(?,?,?) "
                        "ON CONFLICT(run_id) DO UPDATE SET body=excluded.body,"
                        "fetched_at_ms=excluded.fetched_at_ms",
                        (
                            accepted_run_id,
                            json.dumps(prepared_roster, separators=(",", ":")),
                            fetched_at_ms,
                        ),
                    )
            else:
                tx.execute(
                    "UPDATE run_start_requests SET status='rejected', last_error=? "
                    "WHERE request_id=?",
                    (error, request_id),
                )

    def pending_start(self) -> dict | None:
        """The start request still waiting for an answer, with its requestId."""
        row = self.conn.execute(
            "SELECT request_id, payload, created_at_ms FROM run_start_requests "
            "WHERE status='pending' ORDER BY rowid LIMIT 1"
        ).fetchone()
        if row is None:
            return None
        return {
            "requestId": row["request_id"],
            "payload": json.loads(row["payload"]),
            "createdAtMs": row["created_at_ms"],
        }

    def start_request(self, request_id: str) -> dict | None:
        row = self.conn.execute(
            "SELECT status, run_id, last_error, payload FROM run_start_requests WHERE request_id=?",
            (request_id,),
        ).fetchone()
        if row is None:
            return None
        return {
            "status": row["status"],
            "runId": row["run_id"],
            "code": row["last_error"],
            "payload": json.loads(row["payload"]),
        }

    def last_start_result(self) -> dict | None:
        row = self.conn.execute(
            "SELECT request_id, status, run_id, last_error FROM run_start_requests "
            "ORDER BY rowid DESC LIMIT 1"
        ).fetchone()
        if row is None:
            return None
        return {
            "requestId": row["request_id"],
            "status": row["status"],
            "runId": row["run_id"],
            "code": row["last_error"],
        }

    def end_run_locally(
        self, run_id: str, request_id: str, grant: str, captured_at_ms: int
    ) -> dict:
        """In ONE transaction: mark the active run completed, freeze its final
        sequence boundary, and save the endRun command for upload. Telemetry
        insertion re-checks `active`, so nothing is recorded after this.

        Idempotent per run: ending an already-ended run returns its saved
        command instead of building a second one."""
        with self.transaction() as tx:
            existing = tx.execute(
                "SELECT payload FROM run_end_requests WHERE run_id=?", (run_id,)
            ).fetchone()
            if existing is not None:
                return json.loads(existing["payload"])
            payload = _end_payload(tx, run_id, request_id, grant, captured_at_ms)
            tx.execute("UPDATE local_runs SET state='completed' WHERE run_id=?", (run_id,))
            tx.execute(
                "INSERT INTO run_end_requests(request_id, run_id, payload, created_at_ms) "
                "VALUES(?, ?, ?, ?)",
                (
                    request_id,
                    run_id,
                    json.dumps(payload, separators=(",", ":")),
                    payload["capturedAtMs"],
                ),
            )
        return payload

    # ── Ending a trip that outlived its shift (docs/08 §6) ────────────

    def save_shift_end(self, run_id: str, request_id: str, grant: str, captured_at_ms: int) -> dict:
        """Saves the endRun command for the active run BEFORE it is sent. The run
        stays active and keeps recording; only the school's acceptance of these
        exact bytes completes it (`complete_shift_end`). The write guard runs
        after any wait for another writer. `attempts` counts actual sends."""
        with self.transaction() as tx:
            payload = _end_payload(tx, run_id, request_id, grant, captured_at_ms)
            tx.execute(
                "INSERT INTO run_shift_ends(request_id, run_id, payload, created_at_ms) "
                "VALUES(?, ?, ?, ?)",
                (request_id, run_id, json.dumps(payload, separators=(",", ":")), captured_at_ms),
            )
        return payload

    def shift_end(self, request_id: str) -> dict | None:
        return _shift_end(
            self.conn.execute(
                "SELECT * FROM run_shift_ends WHERE request_id=?", (request_id,)
            ).fetchone()
        )

    def pending_shift_end(self, run_id: str) -> dict | None:
        """The run's saved end the school has not answered (or that was never sent)."""
        return _shift_end(
            self.conn.execute(
                "SELECT * FROM run_shift_ends WHERE run_id=? AND status='pending'", (run_id,)
            ).fetchone()
        )

    def shift_end_sends(self, run_id: str) -> int:
        """How many times an end for this trip was sent, across its saved ends.
        Never goes down, so the screen can tell a new answer from an old one."""
        return self.conn.execute(
            "SELECT COALESCE(SUM(attempts), 0) FROM run_shift_ends WHERE run_id=?", (run_id,)
        ).fetchone()[0]

    def note_shift_end_not_sent(self, run_id: str, now_ms: int) -> None:
        """An end for this trip was refused on the bus before anything was sent.
        Counted (never down) with the trip's send count now: while no end has
        been sent since, this refusal is the trip's latest end outcome."""
        with self.transaction() as tx:
            sends = tx.execute(
                "SELECT COALESCE(SUM(attempts), 0) FROM run_shift_ends WHERE run_id=?", (run_id,)
            ).fetchone()[0]
            tx.execute(
                "INSERT INTO run_shift_end_blocks(run_id, blocked, sends_then, at_ms) "
                "VALUES(?, 1, ?, ?) ON CONFLICT(run_id) DO UPDATE SET "
                "blocked=blocked+1, sends_then=excluded.sends_then, at_ms=excluded.at_ms",
                (run_id, sends, now_ms),
            )

    def shift_end_not_sent(self, run_id: str) -> dict | None:
        """How many ends for this trip were refused before sending, and whether
        the latest of them is still the trip's latest end outcome."""
        row = self.conn.execute(
            "SELECT blocked, sends_then FROM run_shift_end_blocks WHERE run_id=?", (run_id,)
        ).fetchone()
        if row is None:
            return None
        return {
            "count": row["blocked"],
            "latest": row["sends_then"] == self.shift_end_sends(run_id),
        }

    def latest_shift_end(self, run_id: str) -> dict | None:
        return _shift_end(
            self.conn.execute(
                "SELECT * FROM run_shift_ends WHERE run_id=? ORDER BY rowid DESC LIMIT 1",
                (run_id,),
            ).fetchone()
        )

    def shift_end_refused(self, run_id: str, code: str) -> bool:
        return (
            self.conn.execute(
                "SELECT 1 FROM run_shift_ends WHERE run_id=? AND status='rejected' AND code=?",
                (run_id, code),
            ).fetchone()
            is not None
        )

    def resolve_shift_end(
        self,
        request_id: str,
        status: str | None,
        code: str | None,
        now_ms: int,
        *,
        denied_grant: str | None = None,
    ) -> None:
        """The school's answer to one send, other than acceptance. `status` None =
        no answer: it stays pending, and only these exact bytes may be sent for
        this run until the school answers them."""
        with self.transaction() as tx:
            if status is None:
                tx.execute(
                    "UPDATE run_shift_ends SET attempts=attempts+1, code=? "
                    "WHERE request_id=? AND status='pending'",
                    (code, request_id),
                )
            else:
                tx.execute(
                    "UPDATE run_shift_ends SET attempts=attempts+1, status=?, code=?, "
                    "resolved_at_ms=? WHERE request_id=? AND status='pending'",
                    (status, code, now_ms, request_id),
                )
                if denied_grant is not None:
                    self.remember_trip_grant_denial(tx, denied_grant)

    def complete_shift_end(self, request_id: str, now_ms: int) -> bool:
        """The school accepted this saved end. In ONE transaction: complete the run
        here with exactly the accepted command, record that command as accepted
        (it is never resent), and close the saved end. Unconditional: the school
        already ended the trip, so the bus never keeps recording it, wherever it
        is now. Returns False if the run was no longer active here (only the
        school's answer is then recorded)."""
        with self.transaction() as tx:
            row = tx.execute(
                "SELECT run_id, payload, attempts FROM run_shift_ends "
                "WHERE request_id=? AND status='pending'",
                (request_id,),
            ).fetchone()
            if row is None:
                return False
            ended = tx.execute(
                "UPDATE local_runs SET state='completed' WHERE run_id=? AND state='active'",
                (row["run_id"],),
            ).rowcount
            if ended:
                tx.execute(
                    "INSERT INTO run_end_requests(request_id, run_id, payload, status, attempts, "
                    "created_at_ms, resolved_at_ms) VALUES(?, ?, ?, 'accepted', ?, ?, ?)",
                    (
                        request_id,
                        row["run_id"],
                        row["payload"],
                        row["attempts"] + 1,
                        json.loads(row["payload"])["capturedAtMs"],
                        now_ms,
                    ),
                )
            tx.execute(
                "UPDATE run_shift_ends SET attempts=attempts+1, status='accepted', code=NULL, "
                "resolved_at_ms=? WHERE request_id=?",
                (now_ms, request_id),
            )
        return bool(ended)

    def pending_end_payloads(self) -> list[dict]:
        rows = self.conn.execute(
            "SELECT payload FROM run_end_requests WHERE status='pending' ORDER BY rowid"
        ).fetchall()
        return [json.loads(r["payload"]) for r in rows]

    def resolve_end_request(
        self,
        request_id: str,
        status: str | None,
        error: str | None,
        now_ms: int,
        *,
        denied_grant: str | None = None,
    ) -> None:
        """`status` None = no answer: count the attempt and keep it pending."""
        with self.transaction() as tx:
            if status is None:
                tx.execute(
                    "UPDATE run_end_requests SET attempts=attempts+1, last_error=? "
                    "WHERE request_id=? AND status='pending'",
                    (error, request_id),
                )
            else:
                tx.execute(
                    "UPDATE run_end_requests SET status=?, last_error=?, resolved_at_ms=?, "
                    "attempts=attempts+1 WHERE request_id=? AND status='pending'",
                    (status, error, now_ms, request_id),
                )
                if denied_grant is not None:
                    self.remember_trip_grant_denial(tx, denied_grant)

    def cancel_run_locally(
        self, run_id: str, cancelled_at_ms: int | None, noted_at_ms: int, source: str
    ) -> bool:
        """The server says the school cancelled this run (docs/13 D14). In ONE
        transaction: mark it `cancelled` locally and record when. Only the
        named run, and only while it is active here, or completed by the
        driver with an end the server has not accepted (staff cancelled first;
        the end request stays as the audit of the driver's attempt). Nothing is
        sent to the server and no queued row changes (the server decides each
        one). Returns True if this call recorded it."""
        with self.transaction() as tx:
            ended = tx.execute(
                "UPDATE local_runs SET state='cancelled' WHERE run_id=? AND (state='active' "
                "OR (state='completed' AND NOT EXISTS (SELECT 1 FROM run_end_requests e "
                "WHERE e.run_id=local_runs.run_id AND e.status='accepted')))",
                (run_id,),
            ).rowcount
            if ended:
                tx.execute(
                    "INSERT INTO run_cancellations(run_id, cancelled_at_ms, noted_at_ms, source) "
                    "VALUES(?, ?, ?, ?)",
                    (run_id, cancelled_at_ms, noted_at_ms, source),
                )
        return bool(ended)

    def unconfirmed_end_run_id(self) -> str | None:
        """The most recently ended run, if the driver ended it here and the
        server has not accepted that end (pending or refused). Health asks the
        server about it, so a school cancellation still arrives (docs/13 D14)."""
        row = self.conn.execute(
            "SELECT r.run_id FROM local_runs r JOIN run_end_requests e ON e.run_id=r.run_id "  # noqa: S608 - constant SQL
            "WHERE r.state='completed' AND e.status!='accepted' "
            f"AND r.run_id IN ({LAST_ENDED_RUN_SQL})"
        ).fetchone()
        return row["run_id"] if row else None

    def run_of_event(self, event_id: str) -> str | None:
        row = self.conn.execute(
            "SELECT run_id FROM telemetry_events WHERE event_id=?", (event_id,)
        ).fetchone()
        return row["run_id"] if row else None

    def last_ended_run(self) -> dict | None:
        """The most recently ended run and its sync state, for the trip summary.
        `endedBy` is `driver` (ended here, end sent to the server) or `school`
        (cancelled by staff). A school cancellation wins over a driver's end the
        server never accepted; that attempt stays visible as `driverEndedAtMs`
        with its `endSync`. With no driver attempt, `endSync` is `not_needed`."""
        last = self.conn.execute(LAST_ENDED_RUN_SQL).fetchone()
        return None if last is None else self.ended_run(last["run_id"])

    def run_position_counts(self, run_id: str) -> dict[str, int]:
        """Persisted delivery outcomes for one active or ended run."""
        counts = self.conn.execute(
            "SELECT COUNT(*) AS events, "
            "COALESCE(SUM(o.status='pending'), 0) AS pending, "
            "COALESCE(SUM(o.status='acknowledged'), 0) AS acknowledged, "
            "COALESCE(SUM(o.status='rejected'), 0) AS rejected "
            "FROM telemetry_events t LEFT JOIN outbox o ON o.event_id=t.event_id "
            "WHERE t.run_id=?",
            (run_id,),
        ).fetchone()
        return {
            "positionsRecorded": counts["events"],
            "positionsWaiting": counts["pending"],
            "positionsAccepted": counts["acknowledged"],
            "positionsRejected": counts["rejected"],
        }

    def ended_run(self, run_id: str) -> dict | None:
        """The same summary for one named run, or None if it has not ended here.
        A retried end answers from its own run, never from a later trip."""
        end = self.conn.execute(
            "SELECT status, last_error, attempts, payload FROM run_end_requests WHERE run_id=?",
            (run_id,),
        ).fetchone()
        c = self.conn.execute(
            "SELECT cancelled_at_ms, noted_at_ms FROM run_cancellations WHERE run_id=?", (run_id,)
        ).fetchone()
        if end is None and c is None:
            return None
        positions = self.run_position_counts(run_id)
        if c is None and end is not None:
            return {
                "runId": run_id,
                "endedBy": "driver",
                "endedAtMs": json.loads(end["payload"])["capturedAtMs"],
                "endSync": end["status"],
                "endError": end["last_error"],
                "endAttempts": end["attempts"],
                **positions,
            }
        summary = {
            "runId": run_id,
            "endedBy": "school",
            "endedAtMs": c["noted_at_ms"] if c["cancelled_at_ms"] is None else c["cancelled_at_ms"],
            "cancelledAtMs": c["cancelled_at_ms"],
            "cancelNotedAtMs": c["noted_at_ms"],
            "endSync": "not_needed",
            "endError": None,
            "endAttempts": 0,
            **positions,
        }
        if end is not None:
            summary.update(
                driverEndedAtMs=json.loads(end["payload"])["capturedAtMs"],
                endSync=end["status"],
                endError=end["last_error"],
                endAttempts=end["attempts"],
            )
        return summary

    # ── Observations ──────────────────────────────────────────────────

    def record_observation(
        self, run_id: str, fix: Fix, boot_id: str, sequence: int
    ) -> TelemetryEvent:
        """Atomically: check the run is active, reserve runSequence, create the
        eventId once, store the event, and queue its exact payload."""
        with self.transaction() as tx:
            row = tx.execute(
                "SELECT next_run_sequence FROM local_runs WHERE run_id=? AND state='active'",
                (run_id,),
            ).fetchone()
            if row is None:
                raise RunNotActive(run_id)
            run_sequence = row["next_run_sequence"]
            event = TelemetryEvent(
                event_id=str(uuid.uuid4()),
                boot_id=boot_id,
                sequence=sequence,
                run_sequence=run_sequence,
                run_id=run_id,
                fix=fix,
            )
            tx.execute(
                "INSERT INTO telemetry_events(event_id, run_id, run_sequence, captured_at_ms) "
                "VALUES(?, ?, ?, ?)",
                (event.event_id, run_id, run_sequence, fix.captured_at_ms),
            )
            tx.execute(
                "INSERT INTO outbox(event_id, payload) VALUES(?, ?)",
                (event.event_id, json.dumps(event.to_wire(), separators=(",", ":"))),
            )
            tx.execute(
                "UPDATE local_runs SET next_run_sequence=? WHERE run_id=?",
                (run_sequence + 1, run_id),
            )
        return event

    # ── Outbox ────────────────────────────────────────────────────────

    def pending_payloads(
        self, now_ms: int, limit: int = 50, newest_first: bool = False
    ) -> list[dict]:
        """Due pending payloads, oldest first. With `newest_first`, the newest due
        payload leads the list so current tracking resumes immediately after an
        outage while history drains (docs/04 §9). Payloads are byte-for-byte
        what was saved, so retries reuse the same eventId."""
        rows = self.conn.execute(
            "SELECT rowid, payload FROM outbox WHERE status='pending' AND next_attempt_at_ms<=? "
            "ORDER BY rowid LIMIT ?",
            (now_ms, limit),
        ).fetchall()
        if newest_first and rows:
            newest = self.conn.execute(
                "SELECT rowid, payload FROM outbox WHERE status='pending' "
                "AND next_attempt_at_ms<=? ORDER BY rowid DESC LIMIT 1",
                (now_ms,),
            ).fetchone()
            rest = [r for r in rows if r["rowid"] != newest["rowid"]]
            rows = [newest, *rest[: limit - 1]]
        return [json.loads(r["payload"]) for r in rows]

    def prune_acknowledged(self, captured_before_ms: int, limit: int) -> int:
        """Removes up to `limit` acknowledged events captured before the cutoff,
        with their outbox rows. Never touches a pending or rejected row, the
        active (or scheduled) run, or the most recently ended (or cancelled)
        run, whose trip summary counts its rows. Returns how many events were removed."""
        with self.transaction() as tx:
            ids = [
                (r["event_id"],)
                for r in tx.execute(
                    "SELECT o.event_id FROM outbox o JOIN telemetry_events t "  # noqa: S608 - constant SQL
                    "ON t.event_id = o.event_id WHERE o.status='acknowledged' "
                    "AND t.captured_at_ms < ? "
                    "AND t.run_id NOT IN (SELECT run_id FROM local_runs "
                    "  WHERE state IN ('active','scheduled')) "
                    f"AND t.run_id NOT IN ({LAST_ENDED_RUN_SQL}) "
                    "ORDER BY o.rowid LIMIT ?",
                    (captured_before_ms, limit),
                )
            ]
            # Outbox first: it references the event (foreign keys are on).
            tx.executemany("DELETE FROM outbox WHERE event_id=? AND status='acknowledged'", ids)
            tx.executemany("DELETE FROM telemetry_events WHERE event_id=?", ids)
        return len(ids)

    def outbox_counts(self) -> dict:
        counts = {"pending": 0, "acknowledged": 0, "rejected": 0}
        for row in self.conn.execute("SELECT status, COUNT(*) AS n FROM outbox GROUP BY status"):
            counts[row["status"]] = row["n"]
        row = self.conn.execute(
            "SELECT MIN(t.captured_at_ms) AS m FROM outbox o "
            "JOIN telemetry_events t ON t.event_id = o.event_id WHERE o.status='pending'"
        ).fetchone()
        return {**counts, "oldestPendingCapturedAtMs": row["m"]}

    def list_outbox(self, limit: int = 100) -> list[dict]:
        """Oldest-first outbox rows for diagnostics (no coordinates)."""
        rows = self.conn.execute(
            "SELECT o.event_id, o.status, o.attempts, o.next_attempt_at_ms, o.last_error, "
            "t.run_id, t.run_sequence, t.captured_at_ms FROM outbox o "
            "JOIN telemetry_events t ON t.event_id = o.event_id ORDER BY o.rowid LIMIT ?",
            (limit,),
        ).fetchall()
        return [
            {
                "eventId": r["event_id"],
                "status": r["status"],
                "attempts": r["attempts"],
                "nextAttemptAtMs": r["next_attempt_at_ms"],
                "lastError": r["last_error"],
                "runId": r["run_id"],
                "runSequence": r["run_sequence"],
                "capturedAtMs": r["captured_at_ms"],
            }
            for r in rows
        ]

    def outbox_status(self, event_id: str) -> str | None:
        row = self.conn.execute(
            "SELECT status FROM outbox WHERE event_id=?", (event_id,)
        ).fetchone()
        return row["status"] if row else None
