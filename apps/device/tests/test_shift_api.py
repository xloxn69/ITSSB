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
