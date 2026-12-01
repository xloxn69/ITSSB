"""Protected locked-screen setup uses the actual local API and durable worker."""

import json

import test_driver_api as api_fixtures
from test_driver_api import PIN, T0, Kiosk
from test_shifts import School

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
        {"requestId": "fictional_recording", "name": "Morning", "direction": "to_school"},
        expect=403,
    )
    assert locked.get("/api/shift")["status"] == "expired"
