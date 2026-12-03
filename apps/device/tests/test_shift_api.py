"""Protected locked-screen setup uses the actual local API and durable worker."""

import json
from contextlib import closing

import pytest
import test_driver_api as api_fixtures
from test_driver_api import PIN, T0, Kiosk
from test_shifts import School

from itssb_device.database import Database
from itssb_device.shifts import ShiftDesk

env = api_fixtures.env
pin_hash = api_fixtures.pin_hash


def configured(env):
    class Clock:
        wall = T0

    school = School(Clock())
    desk = ShiftDesk(
        env.db_path,
        env.api.sessions,
        school,
        lambda: env.api.judge.state() != "moving",
        now_ms=lambda: T0,
        monotonic=env.clock,
    )
    env.api.shifts = desk
    env.api._start_lock = desk.operation_lock
    return desk, school


def test_locked_kiosk_requests_approval_but_cannot_unlock_before_installation(env):
    desk, school = configured(env)
    kiosk = Kiosk(env.api)
    kiosk.post("/api/shift", {"requestId": "fictional_shift_1", "pin": PIN})
    assert kiosk.get("/api/shift")["status"] == "saved"
    assert kiosk.get("/api/session")["drivers"] == []
    kiosk.post("/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN}, expect=403)
    school.approved = True
    desk.sync_once()
    assert kiosk.get("/api/shift")["status"] == "installed"
    assert kiosk.get("/api/session")["drivers"][0]["driverId"] == "fictional_driver_1"
    kiosk.post("/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN})
    assert kiosk.get("/api/session")["routes"][0]["routeVersionId"] == "fictional_route_1"
    assert "candidate" not in json.dumps(kiosk.get("/api/shift"))


def test_shift_setup_keeps_cookie_csrf_origin_and_motion_guards(env):
    _desk, _school = configured(env)
    kiosk = Kiosk(env.api)
    data = {"requestId": "fictional_shift_1", "pin": PIN}
    kiosk.post("/api/shift", data, expect=403, Origin="https://unrelated.invalid")
    kiosk.post("/api/shift", data, expect=403, **{"X-ITSSB-CSRF": "wrong"})
    kiosk.post("/api/shift", data, expect=401, Cookie=None)
    env.gps(4.0)
    kiosk.post("/api/shift", data, expect=409)
    assert kiosk.get("/api/shift")["status"] == "none"


def test_expired_pin_cannot_unlock_or_record_after_rollback_restart(env):
    desk, school = configured(env)
    kiosk = Kiosk(env.api)
    kiosk.post("/api/shift", {"requestId": "fictional_shift_1", "pin": PIN})
    school.approved = True
    desk.sync_once()
    kiosk.post("/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN})
    school.offline = True
    env.clock.t += 3601
    assert kiosk.get("/api/shift")["status"] == "expired"
    # Move wall time back into the old grant, then recreate the managed service desk.
    recovered = ShiftDesk(
        env.db_path,
        env.api.sessions,
        school,
        lambda: True,
        now_ms=lambda: T0 + 60_000,
        monotonic=env.clock,
    )
    env.api.shifts = recovered
    env.api._start_lock = recovered.operation_lock
    recovered.sync_once()
    locked = Kiosk(env.api)
    locked.post("/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN}, expect=403)
    locked.post(
        "/api/recordings",
        {
            "requestId": "00000000-0000-4000-8000-000000000141",
            "name": "Morning",
            "direction": "to_school",
        },
        expect=403,
    )
    assert locked.get("/api/shift")["status"] == "expired"


def install_for_api(env):
    desk, school = configured(env)
    kiosk = Kiosk(env.api)
    kiosk.post("/api/shift", {"requestId": "fictional_shift_1", "pin": PIN})
    school.approved = True
    desk.sync_once()
    kiosk.post("/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN})
    school.offline = True
    return desk, school, kiosk


def assert_rollback_restart_denied(env, school):
    # Restart before any shift-status request or worker tick can save expiry.
    recovered = ShiftDesk(
        env.db_path,
        env.api.sessions,
        school,
        lambda: True,
        now_ms=lambda: T0 + 60_000,
        monotonic=env.clock,
    )
    env.api.shifts = recovered
    env.api._start_lock = recovered.operation_lock
    locked = Kiosk(env.api)
    locked.post("/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN}, expect=403)
    locked.post(
        "/api/recordings",
        {
            "requestId": "00000000-0000-4000-8000-000000000141",
            "name": "Morning",
            "direction": "to_school",
        },
        expect=403,
    )
    with closing(Database(env.db_path)) as db:
        assert db.conn.execute("SELECT local_expired FROM driver_shift_requests").fetchone()[0] == 1


@pytest.mark.parametrize("entry", ["dashboard", "session", "unlock", "recording", "page"])
def test_api_observed_expiry_survives_rollback_restart_without_sync(env, entry):
    _desk, school, kiosk = install_for_api(env)
    env.clock.t += 3601
    if entry == "dashboard":
        assert kiosk.get("/api/status")["session"]["unlocked"] is False
    elif entry == "session":
        assert kiosk.get("/api/session")["driver"] is None
    elif entry == "unlock":
        kiosk.post(
            "/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN}, expect=403
        )
    elif entry == "recording":
        kiosk.post(
            "/api/recordings",
            {
                "requestId": "00000000-0000-4000-8000-000000000141",
                "name": "Morning",
                "direction": "to_school",
            },
            expect=403,
        )
    else:
        assert env.api.handle("GET", "/", {"Cookie": kiosk.cookie}, b"").status == 200
    assert_rollback_restart_denied(env, school)


def test_expiry_during_pin_hash_denies_unlock_and_survives_restart(env, monkeypatch):
    from itssb_device import local_auth

    _desk, school, kiosk = install_for_api(env)
    kiosk.post("/api/session/lock")
    original = local_auth.verify_pin

    def cross_deadline(pin, encoded):
        result = original(pin, encoded)
        env.clock.t += 3601
        return result

    with monkeypatch.context() as patch:
        patch.setattr(local_auth, "verify_pin", cross_deadline)
        kiosk.post(
            "/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN}, expect=403
        )
    assert_rollback_restart_denied(env, school)


@pytest.mark.parametrize("lock_page", [False, True])
def test_queued_recording_rechecks_shift_expiry_and_lock_stays_immediate(
    env, monkeypatch, lock_page
):
    import sqlite3
    import threading

    from itssb_device import driver_api

    _desk, school, kiosk = install_for_api(env)
    env.gps(0.0)
    assert env.api.judge.confirm_parked(T0)
    waiting = threading.Event()
    result = {}

    def traced_database(path):
        db = Database(path)
        db.conn.set_trace_callback(lambda sql: waiting.set() if sql == "BEGIN IMMEDIATE" else None)
        return db

    monkeypatch.setattr(driver_api, "Database", traced_database)

    def record():
        result["reply"] = env.api.handle(
            "POST",
            "/api/recordings",
            kiosk.headers(),
            json.dumps(
                {
                    "requestId": "00000000-0000-4000-8000-000000000141",
                    "name": "Morning",
                    "direction": "to_school",
                }
            ).encode(),
        )

    locked = threading.Event()

    def lock():
        result["lock"] = env.api.handle("POST", "/api/session/lock", kiosk.headers(), b"{}")
        locked.set()

    locker = None
    with closing(sqlite3.connect(env.db_path, isolation_level=None)) as blocker:
        blocker.execute("BEGIN IMMEDIATE")
        worker = threading.Thread(target=record)
        worker.start()
        try:
            assert waiting.wait(5), "Recording did not reach the SQLite writer"
            env.clock.t += 3601
            env.gps(0.0)
            assert env.api.judge.confirm_parked(T0)
            if lock_page:
                locker = threading.Thread(target=lock)
                locker.start()
                assert locked.wait(5), "Lock waited behind the queued recording"
                assert result["lock"].status == 200
        finally:
            blocker.execute("COMMIT")
            worker.join(5)
            if locker is not None:
                locker.join(5)
    assert not worker.is_alive()
    assert result["reply"].status == 409
    with closing(Database(env.db_path)) as db:
        assert db.conn.execute("SELECT COUNT(*) FROM route_drafts").fetchone()[0] == 0
    assert_rollback_restart_denied(env, school)


@pytest.mark.parametrize("outcome", ["accepted", "rejected", "unknown"])
@pytest.mark.parametrize("restart", [False, True])
def test_worker_resolves_saved_start_after_expiry_without_restoring_pin(env, outcome, restart):
    from itssb_device.trips import HttpTripEvents
    from itssb_device.uploader import HttpResponse

    class LostStart:
        def __init__(self):
            self.bodies = []

        def post(self, path, body, headers):
            self.bodies.append(body)
            if len(self.bodies) == 1 or outcome == "unknown":
                return HttpResponse(503, {}, b"{}")
            if outcome == "rejected":
                return HttpResponse(403, {}, b'{"error":{"code":"DRIVER_GRANT_DENIED"}}')
            return HttpResponse(
                200, {}, b'{"status":"accepted","runId":"fictional_run_1","state":"active"}'
            )

    desk, school, kiosk = install_for_api(env)
    transport = LostStart()
    events = HttpTripEvents(transport, "EXAMPLE_ONLY_DEVICE_TOKEN")
    desk.trip_events = events
    env.api.trip_events = events
    env.api.service_timezone = "America/New_York"
    env.gps(0.0)
    kiosk.post("/api/motion/parked")
    command = {
        "requestId": "00000000-0000-4000-8000-000000000141",
        "routeVersionId": "fictional_route_1",
    }
    kiosk.post("/api/runs/start", command, expect=202)
    with closing(Database(env.db_path)) as db:
        saved = db.pending_start()["payload"]
        assert db.active_run_id() is None
    env.clock.t += 3601
    assert kiosk.get("/api/shift")["status"] == "expired"
    kiosk.post("/api/runs/start", command, expect=403)
    kiosk.post("/api/shift", {"requestId": "replacement", "pin": PIN}, expect=409)
    if restart:
        desk = ShiftDesk(
            env.db_path,
            env.api.sessions,
            school,
            lambda: True,
            now_ms=lambda: T0 + 60_000,
            monotonic=env.clock,
        )
        desk.trip_events = events
        env.api.shifts = desk
        env.api._start_lock = desk.operation_lock
        kiosk = Kiosk(env.api)
    desk.sync_once()
    assert len(transport.bodies) == 2
    assert transport.bodies[1] == transport.bodies[0]
    assert json.loads(transport.bodies[1]) == saved
    assert kiosk.get("/api/shift")["status"] == "expired"
    env.gps(0.0)
    kiosk.post("/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN}, expect=403)
    with closing(Database(env.db_path)) as db:
        assert db.conn.execute("SELECT local_expired FROM driver_shift_requests").fetchone()[0] == 1
        result = db.start_request(command["requestId"])
        assert result["status"] == ("pending" if outcome == "unknown" else outcome)
        assert db.active_run_id() == ("fictional_run_1" if outcome == "accepted" else None)
    if outcome == "rejected":
        kiosk.post("/api/shift", {"requestId": "replacement", "pin": PIN})
        assert kiosk.get("/api/shift")["status"] == "saved"
    else:
        kiosk.post("/api/shift", {"requestId": "replacement", "pin": PIN}, expect=409)
    if outcome != "unknown":
        desk.sync_once()
        assert len(transport.bodies) == 2
    if outcome == "unknown":
        outcome = "rejected"
        desk.sync_once()
        assert transport.bodies == [transport.bodies[0]] * 3
        with closing(Database(env.db_path)) as db:
            assert db.pending_start() is None
            assert db.start_request(command["requestId"])["status"] == "rejected"
        kiosk.post(
            "/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN}, expect=403
        )
        kiosk.post("/api/shift", {"requestId": "replacement", "pin": PIN})


class SchoolTrips:
    """A fictional school that accepts this bus's start, then answers its end.
    After a withdrawal it answers only an exact retry of an end it already
    accepted (#157); anything else is refused."""

    def __init__(self):
        self.bodies = []
        self.end = "accepted"
        self.on_end = None
        self.accepted = {}  # requestId -> the exact end the school accepted
        self.withdrawn = False
        self.on_connect = None  # runs while the connection is being made

    def post(self, path, body, headers, ready=None):
        from itssb_device.uploader import HttpResponse

        if self.on_connect is not None:
            self.on_connect()
        if ready is not None:
            ready()  # the connection is up; a refusal here writes nothing
        data = json.loads(body)
        self.bodies.append(data)
        if data["type"] == "startRun":
            answer = {"status": "accepted", "runId": "fictional_run_1", "state": "active"}
            return HttpResponse(200, {}, json.dumps(answer).encode())
        if self.on_end is not None:
            self.on_end(data)
        done = {"status": "accepted", "runId": data["runId"], "state": "completed"}
        if self.accepted.get(data["requestId"]) == data:
            return HttpResponse(200, {}, json.dumps(done).encode())
        if self.withdrawn or self.end == "refused":
            return HttpResponse(403, {}, b'{"error":{"code":"GRANT_NOT_AUTHORIZED"}}')
        if self.end == "lost":
            return HttpResponse(503, {}, b"{}")
        if self.end == "stale":
            # The school already holds positions after this end's final sequence.
            return HttpResponse(400, {}, b'{"error":{"code":"INVALID_REQUEST"}}')
        self.accepted[data["requestId"]] = data
        if self.end == "accepted-lost":
            return HttpResponse(503, {}, b"{}")  # ended at school; the answer never arrives
        return HttpResponse(200, {}, json.dumps(done).encode())

    def ends(self):
        return [b for b in self.bodies if b["type"] == "endRun"]


def started_then_expired(env):
    """An installed shift starts a trip, then expires while the trip is active."""
    from itssb_device.trips import HttpTripEvents

    desk, school, kiosk = install_for_api(env)
    trips = SchoolTrips()
    events = HttpTripEvents(trips, "EXAMPLE_ONLY_DEVICE_TOKEN")
    desk.trip_events = events
    env.api.trip_events = events
    env.api.service_timezone = "America/New_York"
    env.gps(0.0)
    kiosk.post("/api/motion/parked")
    kiosk.post(
        "/api/runs/start",
        {
            "requestId": "00000000-0000-4000-8000-000000000141",
            "routeVersionId": "fictional_route_1",
        },
    )
    with closing(Database(env.db_path)) as db:
        assert db.active_run_id() == "fictional_run_1"
        candidate = db.conn.execute("SELECT candidate FROM driver_shift_requests").fetchone()[0]
    env.clock.t += 3601
    assert kiosk.get("/api/shift")["status"] == "expired"
    return desk, school, Kiosk(env.api), trips, candidate


END = "/api/runs/fictional_run_1/end-after-shift"


def ended_here(env):
    """(run state, saved end payload or None) for the trip on this bus."""
    with closing(Database(env.db_path)) as db:
        state = db.conn.execute(
            "SELECT state FROM local_runs WHERE run_id='fictional_run_1'"
        ).fetchone()[0]
        end = db.conn.execute(
            "SELECT payload, status FROM run_end_requests WHERE run_id='fictional_run_1'"
        ).fetchone()
    return state, (json.loads(end["payload"]), end["status"]) if end else None


def record_position(env):
    """The recorder saving one more position for the active trip."""
    from itssb_device.models import Fix

    with closing(Database(env.db_path)) as db:
        count = db.conn.execute("SELECT COUNT(*) FROM telemetry_events").fetchone()[0]
        fix = Fix(T0 + 60_000 + count * 1000, 34.1, -83.98, 0.0, 0.0, 6.0, 3)
        return db.record_observation(
            "fictional_run_1", fix, "3cd44c56-c96b-4b83-a970-5414990bc25a", count
        )


def test_an_expired_shift_ends_only_its_own_trip_with_its_pin_and_unlocks_nothing(env):
    _desk, _school, kiosk, trips, candidate = started_then_expired(env)
    env.gps(0.0)
    offered = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert offered["available"] is True and offered["runId"] == "fictional_run_1"
    assert offered["driverName"] == "Dana Driver" and offered["shiftEndedAtMs"] is not None
    kiosk.post("/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN}, expect=403)
    command = {"requestId": "00000000-0000-4000-8000-000000000151", "pin": PIN}
    # Wrong PIN, moving bus, or another run: nothing ends.
    assert kiosk.post(END, {**command, "pin": "000000"}, expect=403)["error"] == "WRONG_PIN"
    env.gps(6.0)
    assert kiosk.post(END, command, expect=409)["error"] == "NOT_STOPPED"
    env.gps(0.0)
    other = "/api/runs/another_run/end-after-shift"
    assert kiosk.post(other, command, expect=403)["error"] == "END_UNAVAILABLE"
    assert ended_here(env) == ("active", None)
    ended = kiosk.post(END, command)
    assert ended["completedLocally"] is True and ended["endSync"] == "accepted"
    assert ended["summary"]["runId"] == "fictional_run_1"
    sent = trips.bodies[-1]
    assert sent["type"] == "endRun" and sent["runId"] == "fictional_run_1"
    assert sent["driverOperatingGrant"] == candidate == trips.bodies[0]["driverOperatingGrant"]
    # Completed here with exactly the command the school accepted.
    assert ended_here(env) == ("completed", (sent, "accepted"))
    # A retry after a lost answer gets the saved outcome, not a second end.
    assert kiosk.post(END, command)["runId"] == "fictional_run_1"
    assert [b["type"] for b in trips.bodies] == ["startRun", "endRun"]
    # Still locked: the expired shift can do nothing else on this bus.
    assert kiosk.get("/api/session")["driver"] is None
    assert "endAfterShift" not in kiosk.get("/api/status")["capabilities"]
    kiosk.post(
        "/api/runs/start",
        {
            "requestId": "00000000-0000-4000-8000-000000000161",
            "routeVersionId": "fictional_route_1",
        },
        expect=403,
    )
    kiosk.post(
        "/api/roster-actions",
        {
            "requestId": rid_(),
            "type": "recordAttendance",
            "assignmentId": "a1",
            "status": "boarded",
        },
        expect=403,
    )


def rid_():
    import uuid

    return str(uuid.uuid4())


def test_no_school_answer_keeps_the_trip_active_and_recording_and_resends_the_same_end(env):
    """Review finding: the Pi stopped recording on its own while the school had
    not accepted the end, so families saw an active trip that stopped moving."""
    _desk, school, kiosk, trips, _candidate = started_then_expired(env)
    trips.end = "lost"
    env.gps(0.0)
    command = {"requestId": "00000000-0000-4000-8000-000000000152", "pin": PIN}
    lost = kiosk.post(END, command, expect=202)
    assert lost["completedLocally"] is False and lost["endSync"] == "unknown"
    assert "still active" in lost["message"]
    first = trips.ends()[0]
    assert ended_here(env) == ("active", None)
    record_position(env)  # the bus keeps reporting while the school has not answered
    with closing(Database(env.db_path)) as db:
        assert db.pending_end_payloads() == []  # nothing ended here for the end retry to send
    offered = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert offered["available"] is True and offered["end"]["status"] == "pending"
    assert "still active" in offered["end"]["message"]
    # A restart keeps the saved end; a retry, even with a new requestId after a
    # reload, resends exactly those bytes, so the school never gets two ends.
    restarted = ShiftDesk(
        env.db_path, env.api.sessions, school, lambda: True, now_ms=lambda: T0, monotonic=env.clock
    )
    env.api.shifts, env.api._start_lock = restarted, restarted.operation_lock
    env.gps(0.0)
    kiosk.post(END, {**command, "requestId": rid_()}, expect=202)
    assert trips.ends() == [first, first]
    trips.end = "accepted"
    env.gps(0.0)
    done = kiosk.post(END, command)
    assert done["completedLocally"] is True and done["endSync"] == "accepted"
    assert trips.ends() == [first, first, first]
    assert ended_here(env) == ("completed", (first, "accepted"))


def test_a_school_refusal_of_the_late_end_keeps_the_trip_active_and_sends_the_driver_to_the_office(
    env,
):
    _desk, _school, kiosk, trips, _candidate = started_then_expired(env)
    trips.end = "refused"  # withdrawn after expiry, or past the school's window
    env.gps(0.0)
    command = {"requestId": "00000000-0000-4000-8000-000000000156", "pin": PIN}
    refused = kiosk.post(END, command)
    assert refused["completedLocally"] is False and refused["endSync"] == "rejected"
    assert "ask the office" in refused["message"]
    assert ended_here(env) == ("active", None)
    with closing(Database(env.db_path)) as db:
        assert db.trip_grant_denied(trips.ends()[0]["driverOperatingGrant"])
    offered = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert offered["available"] is False and "office" in offered["reason"]
    # The refusal is kept: the same request answers from it, a new one is refused here.
    assert kiosk.post(END, command)["endSync"] == "rejected"
    env.gps(0.0)
    kiosk.post(END, {**command, "requestId": rid_()}, expect=403)
    assert len(trips.ends()) == 1
    assert ended_here(env) == ("active", None)


def test_a_stale_end_is_refused_and_a_fresh_end_covers_the_newer_positions(env):
    _desk, _school, kiosk, trips, _candidate = started_then_expired(env)
    trips.end = "lost"
    env.gps(0.0)
    kiosk.post(END, {"requestId": rid_(), "pin": PIN}, expect=202)
    stale = trips.ends()[0]
    newest = record_position(env)  # recorded and accepted while the end got no answer
    trips.end = "stale"
    env.gps(0.0)
    refused = kiosk.post(END, {"requestId": rid_(), "pin": PIN})
    assert trips.ends()[-1] == stale
    assert refused["endSync"] == "rejected" and "end again" in refused["message"]
    assert kiosk.get("/api/status")["capabilities"]["endAfterShift"]["available"] is True
    assert ended_here(env) == ("active", None)
    trips.end = "accepted"
    env.gps(0.0)
    fresh_id = rid_()
    assert kiosk.post(END, {"requestId": fresh_id, "pin": PIN})["completedLocally"] is True
    fresh = trips.ends()[-1]
    assert fresh["requestId"] == fresh_id != stale["requestId"]
    assert fresh["lastRunSequence"] == newest.run_sequence > (stale["lastRunSequence"] or -1)
    assert ended_here(env) == ("completed", (fresh, "accepted"))


def test_the_bus_moving_while_the_end_waits_for_sqlite_sends_nothing(env, monkeypatch):
    """Review finding: the parked check ran before the write transaction, so an
    end queued behind another writer still went out after the bus moved."""
    import sqlite3
    import threading

    from itssb_device import driver_api

    _desk, _school, kiosk, trips, _candidate = started_then_expired(env)
    env.gps(0.0)
    waiting = threading.Event()

    def traced_database(path):
        db = Database(path)
        db.conn.set_trace_callback(lambda sql: waiting.set() if sql == "BEGIN IMMEDIATE" else None)
        return db

    monkeypatch.setattr(driver_api, "Database", traced_database)
    result = {}

    def end():
        result["reply"] = env.api.handle(
            "POST",
            END,
            kiosk.headers(),
            json.dumps({"requestId": rid_(), "pin": PIN}).encode(),
        )

    with closing(sqlite3.connect(env.db_path, isolation_level=None)) as blocker:
        blocker.execute("BEGIN IMMEDIATE")  # the recorder or another request is writing
        worker = threading.Thread(target=end)
        worker.start()
        try:
            assert waiting.wait(5), "The end did not reach the SQLite writer"
            env.gps(6.0)  # the bus moves while the end waits
        finally:
            blocker.execute("COMMIT")
            worker.join(5)
    assert not worker.is_alive()
    reply = result["reply"]
    assert reply.status == 409 and json.loads(reply.body)["error"] == "NOT_STOPPED"
    assert trips.ends() == []
    assert ended_here(env) == ("active", None)


def test_the_bus_moving_while_the_end_waits_for_the_connection_sends_nothing(env):
    """The stop is checked again right before the request leaves, after waiting
    for the connection another sender holds."""
    import threading

    _desk, _school, kiosk, trips, _candidate = started_then_expired(env)
    events = env.api.trip_events
    held, waiting = events._lock, threading.Event()

    class Traced:
        def __enter__(self):
            waiting.set()
            held.acquire()

        def __exit__(self, *exc):
            held.release()

    events._lock = Traced()
    env.gps(0.0)
    command = {"requestId": rid_(), "pin": PIN}
    result = {}

    def end():
        result["reply"] = env.api.handle("POST", END, kiosk.headers(), json.dumps(command).encode())

    held.acquire()  # an earlier end is still talking to the school
    worker = threading.Thread(target=end)
    worker.start()
    try:
        assert waiting.wait(5), "The end did not reach the connection"
        env.gps(6.0)  # the bus moves while the end waits
    finally:
        held.release()
        worker.join(5)
    assert not worker.is_alive()
    reply = result["reply"]
    assert reply.status == 409 and json.loads(reply.body)["error"] == "NOT_STOPPED"
    assert "nothing was sent" in json.loads(reply.body)["message"]
    assert trips.ends() == []
    assert ended_here(env) == ("active", None)
    # Saved but never sent: the screen says so and what to do, and the next
    # stop sends those same bytes.
    shown = kiosk.get("/api/status")["capabilities"]["endAfterShift"]["end"]
    assert shown["status"] == "pending" and shown["sent"] is False and shown["attempts"] == 0
    assert "has not reached the school" in shown["message"]
    env.gps(0.0)
    assert kiosk.post(END, {**command, "requestId": rid_()})["completedLocally"] is True
    assert trips.ends()[0]["requestId"] == command["requestId"]


def test_an_accepted_end_completes_here_even_if_the_bus_moved_since(env):
    """Once the school ends the trip, the bus never keeps recording it."""
    _desk, _school, kiosk, trips, _candidate = started_then_expired(env)
    trips.on_end = lambda body: env.gps(6.0)  # the bus moves while the school answers
    env.gps(0.0)
    done = kiosk.post(END, {"requestId": rid_(), "pin": PIN})
    assert done["completedLocally"] is True and done["endSync"] == "accepted"
    assert ended_here(env) == ("completed", (trips.ends()[0], "accepted"))
    assert "endAfterShift" not in kiosk.get("/api/status")["capabilities"]


def test_a_saved_end_is_never_sent_on_its_own_only_from_a_parked_bus(env):
    """Review finding: a restart sent the saved end without any GPS check."""
    _desk, school, kiosk, trips, _candidate = started_then_expired(env)
    trips.end = "accepted-lost"  # the school ended it; a crash lost the answer
    env.gps(0.0)
    kiosk.post(END, {"requestId": rid_(), "pin": PIN}, expect=202)
    saved = trips.ends()[0]
    restarted = ShiftDesk(
        env.db_path, env.api.sessions, school, lambda: True, now_ms=lambda: T0, monotonic=env.clock
    )
    restarted.trip_events = env.api.trip_events
    env.api.shifts, env.api._start_lock = restarted, restarted.operation_lock
    env.gps(6.0)  # the bus is driving when the service comes back
    restarted.sync_once()
    restarted.sync_once()
    assert trips.ends() == [saved]  # nothing goes on its own
    shown = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert shown["available"] is True and shown["end"]["status"] == "pending"
    assert "Stop safely and try again" in shown["end"]["message"]
    command = {"requestId": rid_(), "pin": PIN}
    assert kiosk.post(END, command, expect=409)["error"] == "NOT_STOPPED"
    assert trips.ends() == [saved]
    env.gps(0.0)  # parked again: the same bytes go, and the school's answer ends it here
    assert kiosk.post(END, command)["completedLocally"] is True
    assert trips.ends() == [saved, saved]
    assert ended_here(env) == ("completed", (saved, "accepted"))


@pytest.mark.parametrize("closed", ["dropped", "ended_by_server"])
def test_the_bus_moving_during_a_slow_reconnect_sends_nothing(env, monkeypatch, closed):
    """Review finding: the stop was checked before a slow (TLS) reconnect, so the
    end could still leave after the bus moved. Real HTTP to the local fake school."""
    import http.client

    from itssb_device.devtools.fake_backend import FakeBackend
    from itssb_device.trips import HttpTripEvents
    from itssb_device.uploader import HttpTransport

    desk, _school, kiosk = install_for_api(env)
    with closing(Database(env.db_path)) as db:
        candidate = db.conn.execute("SELECT candidate FROM driver_shift_requests").fetchone()[0]
    backend = FakeBackend(0, token="EXAMPLE_ONLY_DEVICE_TOKEN").start()  # noqa: S106
    try:
        backend.grants[candidate] = {"fictional_route_1"}
        events = HttpTripEvents(HttpTransport(backend.origin, 3.0), "EXAMPLE_ONLY_DEVICE_TOKEN")
        desk.trip_events = env.api.trip_events = events
        env.api.service_timezone = "America/New_York"
        env.gps(0.0)
        kiosk.post("/api/motion/parked")
        start = {"requestId": rid_(), "routeVersionId": "fictional_route_1"}
        run_id = kiosk.post("/api/runs/start", start)["runId"]
        env.clock.t += 3601
        assert kiosk.get("/api/shift")["status"] == "expired"
        if closed == "dropped":
            events.transport.close()  # the kept-alive connection is gone
        else:
            events.transport._conn.close()  # the server ended it after its answer
        connect = http.client.HTTPConnection.connect
        moving = {"on": True}

        def slow_connect(conn):
            connect(conn)
            if moving["on"]:
                env.gps(6.0)  # the bus pulls away during a slow handshake

        monkeypatch.setattr(http.client.HTTPConnection, "connect", slow_connect)
        env.gps(0.0)
        end = f"/api/runs/{run_id}/end-after-shift"
        refused = kiosk.post(end, {"requestId": rid_(), "pin": PIN}, expect=409)
        assert refused["error"] == "NOT_STOPPED"
        sent = [json.loads(body)["type"] for body, _ in backend.trip_requests.values()]
        assert sent == ["startRun"]  # the end never reached the school
        assert backend.runs[run_id]["state"] == "active"  # families keep the live trip
        with closing(Database(env.db_path)) as db:
            assert db.active_run_id() == run_id
        moving["on"] = False
        env.gps(0.0)
        assert kiosk.post(end, {"requestId": rid_(), "pin": PIN})["completedLocally"] is True
        assert backend.runs[run_id]["state"] == "completed"
    finally:
        backend.stop()


@pytest.mark.parametrize("school_had_accepted", [True, False])
def test_after_a_withdrawal_only_the_saved_end_goes_again(env, school_had_accepted):
    """Review finding: once the office withdrew the shift, a saved end whose
    acceptance was lost could never be reconciled. Only that exact end may go,
    with the shift PIN, from a parked bus; it never unlocks anything."""
    desk, school, kiosk, trips, _candidate = started_then_expired(env)
    desk.sync_once()  # the service has been running a while: its start is behind it
    trips.end = "accepted-lost" if school_had_accepted else "lost"
    env.gps(0.0)
    kiosk.post(END, {"requestId": rid_(), "pin": PIN}, expect=202)
    saved = trips.ends()[0]
    school.offline = False
    school.terminal = "revoked"  # then the office withdraws the expired shift
    desk.sync_once()
    trips.withdrawn = True
    offered = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert offered["available"] is True and offered["resendOnly"] is True
    assert "withdrew" in offered["reason"] and "saved" in offered["reason"]
    env.gps(6.0)
    assert kiosk.post(END, {"requestId": rid_(), "pin": PIN}, expect=409)["error"] == "NOT_STOPPED"
    env.gps(0.0)
    wrong = kiosk.post(END, {"requestId": rid_(), "pin": "000000"}, expect=403)
    assert wrong["error"] == "WRONG_PIN"
    answer = kiosk.post(END, {"requestId": rid_(), "pin": PIN})
    assert trips.ends() == [saved, saved]  # the same bytes; nothing new was built
    assert kiosk.get("/api/session")["driver"] is None
    if school_had_accepted:
        assert answer["completedLocally"] is True and answer["endSync"] == "accepted"
        assert ended_here(env) == ("completed", (saved, "accepted"))
        return
    assert answer["completedLocally"] is False and answer["endSync"] == "rejected"
    assert "office" in answer["message"]
    assert ended_here(env) == ("active", None)
    offered = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert offered["available"] is False and "office" in offered["reason"]
    env.gps(0.0)
    assert kiosk.post(END, {"requestId": rid_(), "pin": PIN}, expect=403)["error"] == (
        "END_UNAVAILABLE"
    )
    assert trips.ends() == [saved, saved]
    with closing(Database(env.db_path)) as db:
        assert db.conn.execute("SELECT COUNT(*) FROM run_shift_ends").fetchone()[0] == 1


def test_an_end_refused_before_sending_is_reported_in_polling(env):
    """Review finding: when the screen timed out before the bus refused the end
    (it moved during a slow reconnect), polling still said "no answer" because
    the send count did not change. The refusal is now in the polled status, and
    never reads as a send or a school answer."""
    _desk, school, kiosk, trips, _candidate = started_then_expired(env)
    trips.on_connect = lambda: env.gps(6.0)  # the bus moves while connecting
    env.gps(0.0)
    command = {"requestId": rid_(), "pin": PIN}
    assert kiosk.post(END, command, expect=409)["error"] == "NOT_STOPPED"
    assert trips.ends() == []
    shown = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert shown["notSent"]["count"] == 1 and shown["notSent"]["latest"] is True
    assert shown["notSent"]["message"].startswith("Not sent:")
    assert "Stop safely and end again" in shown["notSent"]["message"]
    assert "earlier attempt" not in shown["notSent"]["message"]
    assert shown["end"]["sent"] is False and shown["end"]["attempts"] == 0
    # Refused at the door too (still moving): counted the same way.
    env.gps(6.0)
    assert kiosk.post(END, command, expect=409)["error"] == "NOT_STOPPED"
    assert kiosk.get("/api/status")["capabilities"]["endAfterShift"]["notSent"]["count"] == 2
    # Saved: a restart keeps it.
    restarted = ShiftDesk(
        env.db_path, env.api.sessions, school, lambda: True, now_ms=lambda: T0, monotonic=env.clock
    )
    env.api.shifts, env.api._start_lock = restarted, restarted.operation_lock
    assert kiosk.get("/api/status")["capabilities"]["endAfterShift"]["notSent"]["latest"] is True
    # Once an end is sent, the refusal is no longer the latest outcome.
    trips.on_connect = None
    trips.end = "lost"
    env.gps(0.0)
    kiosk.post(END, command, expect=202)
    shown = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert shown["notSent"] == {**shown["notSent"], "count": 2, "latest": False}
    assert shown["end"]["sent"] is True and shown["end"]["attempts"] == 1
    # A later attempt blocked by motion: that earlier send may have reached the
    # school (answer lost), so the message never says nothing did.
    trips.on_connect = lambda: env.gps(6.0)
    env.gps(0.0)
    assert kiosk.post(END, command, expect=409)["error"] == "NOT_STOPPED"
    shown = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert shown["notSent"]["latest"] is True and shown["end"]["attempts"] == 1
    assert "earlier attempt may already have reached the school" in shown["notSent"]["message"]
    assert "Nothing reached" not in shown["notSent"]["message"]


def test_a_retried_end_reports_its_own_trip_not_a_later_one(env):
    """Review finding: a retry read the latest ended trip, so trip A could
    inherit trip B's confirmation or refusal."""
    _desk, _school, kiosk, _trips, _candidate = started_then_expired(env)
    env.gps(0.0)
    command = {"requestId": "00000000-0000-4000-8000-000000000171", "pin": PIN}
    assert kiosk.post(END, command)["endSync"] == "accepted"
    with closing(Database(env.db_path)) as db:  # a later trip ended with a refused end
        db.save_run("fictional_run_2", "active")
        later = "00000000-0000-4000-8000-000000000172"
        db.end_run_locally("fictional_run_2", later, "EXAMPLE_ONLY_GRANT_" + "x" * 40, T0)
        db.resolve_end_request(later, "rejected", "GRANT_NOT_AUTHORIZED", T0)
        assert db.last_ended_run()["runId"] == "fictional_run_2"
    retried = kiosk.post(END, command)
    assert retried["runId"] == "fictional_run_1" and retried["endSync"] == "accepted"
    assert retried["summary"]["runId"] == "fictional_run_1"
    assert retried["summary"]["endSync"] == "accepted"


def test_overlapping_retries_of_one_end_get_its_saved_answer(env, monkeypatch):
    """Review finding: a retry that waited behind the first attempt was refused
    once the first had ended the trip, instead of getting the saved answer."""
    _desk, _school, kiosk, trips, _candidate = started_then_expired(env)
    env.gps(0.0)
    command = {"requestId": "00000000-0000-4000-8000-000000000173", "pin": PIN}
    original = env.api.sessions.check_pin
    first = {}

    def check_pin(pin_hash, pin):
        checked = original(pin_hash, pin)
        if not first:
            # The other attempt finishes while this one is past its PIN check.
            first["reply"] = "running"
            first["reply"] = kiosk.post(END, command)
        return checked

    monkeypatch.setattr(env.api.sessions, "check_pin", check_pin)
    second = kiosk.post(END, command)
    assert first["reply"]["completedLocally"] is True
    assert second["completedLocally"] is True and second["endSync"] == "accepted"
    assert len(trips.ends()) == 1


def start_trip(env):
    from itssb_device.trips import HttpTripEvents

    desk, school, kiosk = install_for_api(env)
    trips = SchoolTrips()
    events = HttpTripEvents(trips, "EXAMPLE_ONLY_DEVICE_TOKEN")
    desk.trip_events = events
    env.api.trip_events = events
    env.api.service_timezone = "America/New_York"
    env.gps(0.0)
    kiosk.post("/api/motion/parked")
    kiosk.post(
        "/api/runs/start",
        {
            "requestId": "00000000-0000-4000-8000-000000000142",
            "routeVersionId": "fictional_route_1",
        },
    )
    return desk, school, kiosk, trips


def assert_withdrawn(env, kiosk, trips, school):
    offered = kiosk.get("/api/status")["capabilities"]["endAfterShift"]
    assert offered["available"] is False and "office" in offered["reason"]
    env.gps(0.0)
    command = {"requestId": rid_(), "pin": PIN}
    assert kiosk.post(END, command, expect=403)["error"] == "END_UNAVAILABLE"
    # Saved before returning: a restart does not give the old PIN the end back.
    restarted = ShiftDesk(
        env.db_path, env.api.sessions, school, lambda: True, now_ms=lambda: T0, monotonic=env.clock
    )
    env.api.shifts, env.api._start_lock = restarted, restarted.operation_lock
    assert kiosk.get("/api/status")["capabilities"]["endAfterShift"]["available"] is False
    env.gps(0.0)
    assert kiosk.post(END, command, expect=403)["error"] == "END_UNAVAILABLE"
    assert trips.ends() == []
    assert ended_here(env) == ("active", None)


def test_a_withdrawn_shift_cannot_end_its_trip_on_the_bus(env):
    desk, school, kiosk, trips = start_trip(env)
    school.offline = False
    school.terminal = "revoked"
    desk.sync_once()  # the office withdrew the shift while the trip was active
    assert kiosk.get("/api/shift")["status"] == "revoked"
    env.clock.t += 3601  # and it would have expired anyway
    assert_withdrawn(env, kiosk, trips, school)


def test_a_withdrawal_answered_while_the_shift_expires_is_kept(env):
    """Review finding: expiry during the shift check discarded the office's
    withdrawal, so the old PIN could still end the trip on the bus."""
    desk, school, kiosk, trips = start_trip(env)
    school.offline = False
    school.terminal = "revoked"

    def expire_during_the_check(request):
        env.clock.t += 3601

    school.hook = expire_during_the_check
    desk.sync_once()
    school.hook = None
    assert kiosk.get("/api/shift")["status"] == "revoked"
    assert_withdrawn(env, kiosk, trips, school)


def test_an_ended_shift_keeps_checking_for_withdrawal_while_its_trip_is_active(env):
    """Review finding: after expiry the bus stopped asking about its shift, so a
    later withdrawal never reached it and the old PIN could end the trip."""
    desk, school, kiosk, trips, _candidate = started_then_expired(env)
    school.offline = False
    asked = len(school.requests)
    desk.sync_once()  # still only expired: asked, and still endable
    assert school.requests[asked:] == [
        {"schemaVersion": 1, "requestId": "fictional_shift_1", "operation": "check"}
    ]
    assert kiosk.get("/api/status")["capabilities"]["endAfterShift"]["available"] is True
    school.terminal = "revoked"  # then the office withdraws it
    desk.sync_once()
    assert_withdrawn(env, kiosk, trips, school)
    asked = len(school.requests)
    env.api.shifts.sync_once()  # withdrawal is final: nothing more to ask
    assert len(school.requests) == asked


def test_a_current_shift_uses_the_ordinary_unlock_not_this_path(env):
    _desk, _school, kiosk, _trips = start_trip(env)
    status = kiosk.get("/api/status")
    assert "endAfterShift" not in status["capabilities"]
    assert 0 < status["session"]["shiftRemainingMs"] <= 3600_000
    assert status["session"]["shiftEndsAtMs"] is not None
    command = {"requestId": "00000000-0000-4000-8000-000000000154", "pin": PIN}
    assert kiosk.post(END, command, expect=403)["error"] == "END_UNAVAILABLE"


def test_wrong_pins_for_an_expired_trip_share_the_device_lockout(env):
    _desk, _school, kiosk, _trips, _candidate = started_then_expired(env)
    env.gps(0.0)
    command = {"requestId": "00000000-0000-4000-8000-000000000155", "pin": "000000"}
    for _ in range(4):
        kiosk.post(END, command, expect=403)
    kiosk.post(END, command, expect=429)  # the fifth wrong PIN starts the shared lockout
    assert kiosk.post(END, {**command, "pin": PIN}, expect=429)["error"] == "LOCKED_OUT"
    kiosk.post("/api/session/unlock", {"driverId": "fictional_driver_1", "pin": PIN}, expect=429)
    with closing(Database(env.db_path)) as db:
        assert db.active_run_id() == "fictional_run_1"
