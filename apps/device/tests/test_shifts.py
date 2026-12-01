"""Fictional school/bus exchange through durable ShiftDesk entry points."""

import copy
import hashlib
import json
from contextlib import closing

import pytest

from itssb_device.database import Database, GuardRefused
from itssb_device.local_auth import Driver, SessionManager, UnlockResult, hash_pin, verify_pin
from itssb_device.shifts import ShiftDesk
from itssb_device.students import GrantReply

T0 = 1_795_608_000_000
PIN = "482916"
REQUEST = "fictional_shift_1"


class Clock:
    def __init__(self):
        self.wall = T0
        self.server_wall = T0
        self.mono = 500.0

    def advance(self, seconds):
        self.wall += int(seconds * 1000)
        self.server_wall += int(seconds * 1000)
        self.mono += seconds


class School:
    def __init__(self, clock):
        self.clock = clock
        self.requests = []
        self.body = None
        self.approved = False
        self.terminal = None
        self.lose = None
        self.offline = False
        self.credential_denied = False
        self.hook = None
        self.downloads = 0
        self.installs = 0

    def post(self, path, payload):
        server_now = getattr(self.clock, "server_wall", self.clock.wall)
        assert path == "/device/v1/driver-session"
        request = json.loads(payload)
        self.requests.append(request)
        if self.hook:
            self.hook(request)
        if self.offline:
            return GrantReply("unknown", None, {}, "no_response")
        if self.credential_denied:
            return GrantReply("refused", 401, {}, "UNAUTHENTICATED")
        if request["operation"] == "prepare" and self.body is None:
            self.body = {
                "schemaVersion": 1,
                "requestId": request["requestId"],
                "status": "pending",
                "serverNowMs": server_now,
                "pairingExpiresAtMs": server_now + 600_000,
            }
        assert self.body is not None
        if self.approved and self.body["status"] == "pending":
            self.body.update(
                status="approved",
                grant={
                    "grantId": "fictional_grant_1",
                    "driverUserId": "fictional_driver_1",
                    "driverName": "Dana Driver",
                    "deviceId": "fictional_bus_1",
                    "routeVersions": [{"routeVersionId": "fictional_route_1", "label": "Morning"}],
                    "issuedAtMs": server_now,
                    "expiresAtMs": server_now + 3600_000,
                },
                downloadedAtMs=None,
                installedAtMs=None,
                lastCheckedAtMs=None,
            )
        if request["operation"] == "acknowledge":
            if request["stage"] == "downloaded" and self.body["downloadedAtMs"] is None:
                self.body.update(status="downloaded", downloadedAtMs=server_now)
                self.downloads += 1
            if request["stage"] == "installed" and self.body["installedAtMs"] is None:
                assert self.body["downloadedAtMs"] is not None
                self.body.update(status="installed", installedAtMs=server_now)
                self.installs += 1
        if self.terminal:
            self.body = {
                "schemaVersion": 1,
                "requestId": request["requestId"],
                "status": self.terminal,
                "serverNowMs": server_now,
            }
        self.body["serverNowMs"] = server_now
        if self.lose == request.get("stage", request["operation"]):
            self.lose = None
            return GrantReply("unknown", None, {}, "no_response")
        return GrantReply("ok", 200, copy.deepcopy(self.body), None)


@pytest.fixture
def env(tmp_path):
    clock = Clock()
    path = tmp_path / "device.sqlite3"
    Database(path).close()
    school = School(clock)
    sessions = SessionManager(
        {"legacy": Driver("legacy", "Legacy", hash_pin(PIN))}, monotonic=lambda: clock.mono
    )
    moving = [False]

    def make():
        return ShiftDesk(
            path,
            sessions,
            school,
            lambda: not moving[0],
            now_ms=lambda: clock.wall,
            monotonic=lambda: clock.mono,
        )

    return path, clock, school, sessions, moving, make


def row(path):
    with closing(Database(path)) as db:
        return dict(
            db.conn.execute(
                "SELECT * FROM driver_shift_requests ORDER BY rowid DESC LIMIT 1"
            ).fetchone()
        )


def install(env):
    _path, _clock, school, _sessions, _moving, make = env
    desk = make()
    desk.begin(REQUEST, PIN)
    desk.sync_once()
    school.approved = True
    desk.sync_once()
    assert desk.status()["status"] == "installed"
    return desk


def test_saved_before_network_and_never_exposes_candidate_or_pin(env):
    path, _clock, school, sessions, _moving, make = env
    desk = make()
    status = desk.begin(REQUEST, PIN)
    saved = row(path)
    assert not school.requests and not sessions.drivers
    assert verify_pin(PIN, saved["pin_hash"])
    assert len(status["pairingCode"]) == 10
    desk.sync_once()
    sent = school.requests[0]
    assert sent["candidateHash"] == hashlib.sha256(saved["candidate"].encode()).hexdigest()
    assert sent["pairingHash"] == hashlib.sha256(saved["pairing_code"].encode()).hexdigest()
    public = json.dumps(desk.status()) + json.dumps(school.requests)
    assert (
        saved["candidate"] not in public and saved["pin_hash"] not in public and PIN not in public
    )


def test_retry_begin_does_not_replace_saved_pin_or_expose_a_pin_oracle(env):
    path, _clock, _school, _sessions, _moving, make = env
    desk = make()
    first = desk.begin(REQUEST, PIN)
    saved = row(path)
    assert desk.begin(REQUEST, "982345") == first
    assert row(path) == saved
    assert verify_pin(PIN, row(path)["pin_hash"])


@pytest.mark.parametrize("lost", ["prepare", "downloaded", "installed"])
def test_lost_response_restart_keeps_original_identity_and_expiry(env, lost):
    path, clock, school, sessions, _moving, make = env
    desk = make()
    desk.begin(REQUEST, PIN)
    saved = row(path)
    school.approved = True
    school.lose = lost
    desk.sync_once()
    original_expiry = school.body["grant"]["expiresAtMs"]
    assert not sessions.drivers
    clock.advance(10)
    recovered = make()
    recovered.sync_once()
    recovered.sync_once()
    assert recovered.status()["status"] == "installed"
    assert row(path)["candidate"] == saved["candidate"]
    assert school.body["grant"]["expiresAtMs"] == original_expiry
    assert {r["requestId"] for r in school.requests} == {REQUEST}
    assert school.downloads == school.installs == 1
    session = sessions.new_session()
    assert sessions.unlock(session, "fictional_driver_1", PIN) == UnlockResult.OK


def test_refresh_keeps_unlocked_session_and_original_driver_object(env):
    _path, clock, _school, sessions, _moving, _make = env
    desk = install(env)
    session = sessions.new_session()
    sessions.unlock(session, "fictional_driver_1", PIN)
    driver = session.driver
    deadline = driver.expires_mono
    clock.advance(10)
    desk.sync_once()
    assert session.driver is driver and driver.expires_mono == deadline


def test_installed_offline_restart_uses_remaining_original_lifetime(env):
    _path, clock, school, sessions, _moving, make = env
    install(env)
    deadline = sessions.drivers["fictional_driver_1"].expires_mono
    clock.advance(120)
    school.offline = True
    recovered = make()
    assert sessions.drivers["fictional_driver_1"].expires_mono == deadline
    recovered.sync_once()
    assert recovered.status()["offline"] is True
    assert recovered.status()["remainingMs"] == 3480_000
    clock.advance(3481)
    assert recovered.status()["status"] == "expired" and not sessions.drivers
    assert make().status()["status"] == "expired" and not sessions.drivers


@pytest.mark.parametrize("installed", [False, True])
@pytest.mark.parametrize("observation", ["status", "sync", "restart"])
def test_observed_expiry_cannot_revive_after_clock_rollback_and_restart(
    env, installed, observation
):
    _path, clock, school, sessions, _moving, make = env
    if installed:
        desk = install(env)
    else:
        desk = make()
        desk.begin(REQUEST, PIN)
        desk.sync_once()
    school.offline = True
    clock.advance(3601 if installed else 601)
    if observation == "sync":
        desk.sync_once()
    elif observation == "restart":
        desk = make()
    else:
        assert desk.status()["status"] == "expired"
    assert not sessions.drivers
    # Still after the saved observation, so the ordinary rollback check cannot detect it.
    clock.wall = T0 + 60_000
    recovered = make()
    recovered.sync_once()
    assert recovered.status()["status"] == "expired"
    assert recovered.status()["remainingMs"] == 0
    assert "pairingCode" not in recovered.status()
    session = sessions.new_session()
    assert sessions.unlock(session, "fictional_driver_1", PIN) != UnlockResult.OK
    assert not sessions.drivers


def test_expiry_during_inflight_reply_wins_over_the_reply(env):
    path, clock, school, sessions, _moving, make = env
    desk = install(env)
    original = row(path)["answer"]

    def expire(_request):
        clock.advance(3601)
        assert desk.status()["status"] == "expired"
        clock.wall = T0 + 60_000

    school.hook = expire
    desk.sync_once()
    assert row(path)["answer"] == original
    assert desk.status()["status"] == "expired"
    assert make().status()["status"] == "expired"
    assert not sessions.drivers


def test_existing_shift_database_gains_expiry_latch_without_changing_authority(env):
    path, clock, school, sessions, _moving, make = env
    install(env)
    original = row(path)
    # Model a database created before the local expiry column was introduced.
    with closing(Database(path)) as db:
        db.conn.execute("ALTER TABLE driver_shift_requests DROP COLUMN local_expired")
    clock.advance(60)
    school.offline = True
    recovered = make()
    assert recovered.status()["status"] == "installed"
    for key in ("candidate", "pin_hash", "answer", "local_installed"):
        assert row(path)[key] == original[key]
    assert recovered.status()["remainingMs"] == 3540_000
    session = sessions.new_session()
    assert sessions.unlock(session, "fictional_driver_1", PIN) == UnlockResult.OK


def test_new_staff_approved_request_can_replace_an_expired_shift(env):
    _path, clock, school, _sessions, _moving, make = env
    desk = install(env)
    clock.advance(3601)
    assert desk.status()["status"] == "expired"
    school.body = None
    desk.begin("fictional_shift_2", PIN)
    desk.sync_once()
    assert desk.status()["status"] == "installed"
    assert make().status()["status"] == "installed"


def test_wall_rollback_restart_refuses_until_server_refresh(env):
    _path, clock, _school, sessions, _moving, make = env
    install(env)
    clock.wall -= 1
    recovered = make()
    assert not sessions.drivers and recovered.status()["status"] == "clock_check_required"
    recovered.sync_once()
    assert recovered.status()["status"] == "installed" and sessions.drivers


def test_runtime_wall_rollback_cannot_extend_monotonic_expiry(env):
    _path, clock, school, sessions, _moving, _make = env
    desk = install(env)
    school.offline = True
    session = sessions.new_session()
    sessions.unlock(session, "fictional_driver_1", PIN)
    clock.advance(3601)
    clock.wall = T0 - 10000
    assert sessions.get(session.session_id).driver is None
    assert desk.status()["status"] == "expired" and not sessions.drivers


def test_school_check_age_never_becomes_newer_after_runtime_wall_rollback(env):
    _path, clock, school, _sessions, _moving, _make = env
    desk = install(env)
    school.offline = True
    clock.advance(120)
    assert desk.status()["lastCheckedAgeMs"] == 120_000
    clock.wall -= 110_000
    assert desk.status()["lastCheckedAgeMs"] == 120_000
    clock.advance(20)
    assert desk.status()["lastCheckedAgeMs"] == 140_000


@pytest.mark.parametrize("terminal", ["revoked", "superseded", "expired"])
def test_known_revocation_or_expiry_stays_closed_across_restart(env, terminal):
    _path, _clock, school, sessions, _moving, make = env
    desk = install(env)
    school.terminal = terminal
    desk.sync_once()
    assert desk.status()["status"] == terminal and not sessions.drivers
    assert make().status()["status"] == terminal and not sessions.drivers


def test_credential_denial_is_persisted_before_registry_is_cleared(env):
    _path, _clock, school, sessions, _moving, make = env
    desk = install(env)
    school.credential_denied = True
    desk.sync_once()
    assert desk.status()["status"] == "revoked" and not sessions.drivers
    recovered = make()
    assert recovered.status()["status"] == "revoked" and not sessions.drivers


def test_pending_pairing_expires_offline(env):
    _path, clock, _school, _sessions, _moving, make = env
    desk = make()
    desk.begin(REQUEST, PIN)
    desk.sync_once()
    clock.advance(601)
    assert desk.status()["status"] == "expired"
    assert "pairingCode" not in desk.status()


@pytest.mark.parametrize("busy", ["moving", "active_run", "pending_start"])
def test_new_shift_is_refused_before_saving_or_relocking_when_busy(env, busy):
    path, _clock, _school, sessions, moving, make = env
    desk = make()
    if busy == "moving":
        moving[0] = True
    with closing(Database(path)) as db:
        if busy == "active_run":
            db.conn.execute("INSERT INTO local_runs(run_id,state) VALUES('fictional_run','active')")
        if busy == "pending_start":
            db.conn.execute(
                "INSERT INTO run_start_requests(request_id,payload,created_at_ms) "
                "VALUES('saved','{}',?)",
                (T0,),
            )
    with pytest.raises(GuardRefused):
        desk.begin(REQUEST, PIN)
    assert sessions.drivers.get("legacy")
    assert desk.status()["status"] == "none"


def test_download_does_not_install_if_motion_changes_during_exchange(env):
    path, _clock, school, sessions, moving, make = env
    desk = make()
    desk.begin(REQUEST, PIN)
    school.approved = True

    def change_motion(request):
        if request.get("stage") == "downloaded":
            moving[0] = True

    school.hook = change_motion
    desk.sync_once()
    assert desk.status()["status"] == "downloaded"
    assert row(path)["local_installed"] == 0 and not sessions.drivers
    assert school.installs == 0
    moving[0] = False
    school.hook = None
    desk.sync_once()
    assert desk.status()["status"] == "installed"


def test_mismatched_response_cannot_install_or_replace_saved_identity(env):
    _path, _clock, school, sessions, _moving, make = env
    desk = make()
    desk.begin(REQUEST, PIN)
    school.body = {
        "schemaVersion": 1,
        "requestId": "different",
        "status": "pending",
        "serverNowMs": T0,
        "pairingExpiresAtMs": T0 + 600_000,
    }
    desk.sync_once()
    assert desk.status()["status"] == "saved"
    assert desk.status()["problem"] == "BAD_RESPONSE" and not sessions.drivers


def test_recoverable_school_refusal_keeps_saved_identity_and_actionable_reason(env):
    path, _clock, school, sessions, _moving, make = env
    desk = make()
    desk.begin(REQUEST, PIN)
    saved = row(path)
    real_post = school.post

    def refused(path, payload):
        return GrantReply(
            "ok",
            200,
            {
                "schemaVersion": 1,
                "requestId": REQUEST,
                "serverNowMs": T0,
                "status": "refused",
                "code": "trip_in_progress",
                "message": "Finish the current trip before changing shifts.",
            },
            None,
        )

    school.post = refused
    desk.sync_once()
    assert desk.status()["status"] == "saved" and not sessions.drivers
    assert desk.status()["problem"] == "Finish the current trip before changing shifts."
    assert not desk.status()["offline"]
    assert row(path)["candidate"] == saved["candidate"]
    school.post = real_post
    school.approved = True
    desk.sync_once()
    assert desk.status()["status"] == "installed" and desk.status()["problem"] is None


def test_late_reply_cannot_reinstall_a_shift_after_a_new_request(env):
    _path, _clock, school, sessions, _moving, _make = env
    desk = install(env)

    def begin_new(request):
        school.hook = None
        desk.begin("fictional_shift_2", "735291")

    school.hook = begin_new
    desk.sync_once()
    assert desk.status()["requestId"] == "fictional_shift_2"
    assert desk.status()["status"] == "saved" and not sessions.drivers


def test_network_wait_does_not_hold_the_local_status_operation_lock(env):
    import threading

    _path, _clock, school, _sessions, _moving, _make = env
    desk = install(env)
    entered, release, answered = threading.Event(), threading.Event(), threading.Event()

    def block(request):
        entered.set()
        assert release.wait(5), "Test must release its own network gate"

    school.hook = block
    network = threading.Thread(target=desk.sync_once)
    network.start()
    reader = None
    try:
        assert entered.wait(2)
        reader = threading.Thread(target=lambda: (desk.status(), answered.set()))
        reader.start()
        assert answered.wait(2), "A cloud timeout must not block local shift reads"
    finally:
        release.set()
        network.join(5)
        if reader is not None:
            reader.join(5)
    assert not network.is_alive()


def test_staff_approved_recording_recovery_preserves_points_and_original_author(env):
    import uuid

    from itssb_device.drafts import Drafts
    from itssb_device.models import Fix

    path, _clock, school, _sessions, _moving, make = env
    with closing(Database(path)) as db:
        drafts = Drafts(db)
        did = drafts.start(
            str(uuid.uuid4()), "Fictional morning", "to_school", "original_driver", T0
        )["draftId"]
        drafts.add_point(did, Fix(T0, 34.1, -83.98, 0.0, 0.0, 6.0, 3))
        original = drafts.detail(did)
    desk = make()
    with pytest.raises(GuardRefused, match="Confirm saving"):
        desk.begin(REQUEST, PIN)
    desk.begin(REQUEST, PIN, did)
    desk.sync_once()
    with closing(Database(path)) as db:
        assert Drafts(db).detail(did)["status"] == "recording"
    school.approved = True
    desk.sync_once()
    with closing(Database(path)) as db:
        saved = Drafts(db).detail(did)
        assert saved["status"] == "finished" and saved["path"] == original["path"]
        assert saved["startedAtMs"] == original["startedAtMs"]
        assert (
            db.conn.execute(
                "SELECT driver_id FROM route_drafts WHERE draft_id=?", (did,)
            ).fetchone()[0]
            == "original_driver"
        )
    assert desk.status()["status"] == "installed"


def test_recording_recovery_cannot_finish_a_different_recording(env):
    import uuid

    from itssb_device.drafts import Drafts

    path, _clock, school, sessions, _moving, make = env
    with closing(Database(path)) as db:
        drafts = Drafts(db)
        first = drafts.start(
            str(uuid.uuid4()), "Fictional first", "to_school", "original_driver", T0
        )["draftId"]
    desk = make()
    desk.begin(REQUEST, PIN, first)
    desk.sync_once()
    with closing(Database(path)) as db:
        drafts = Drafts(db)
        drafts.finish(first, T0 + 1)
        second = drafts.start(
            str(uuid.uuid4()), "Fictional next", "to_school", "original_driver", T0 + 2
        )["draftId"]
    school.approved = True
    desk.sync_once()
    assert desk.status()["status"] == "downloaded" and not sessions.drivers
    with closing(Database(path)) as db:
        assert Drafts(db).detail(second)["status"] == "recording"
    assert school.installs == 0


def test_revocation_leaves_authorized_run_and_pending_telemetry_untouched(env):
    path, _clock, school, sessions, _moving, _make = env
    desk = install(env)
    with closing(Database(path)) as db:
        db.conn.execute("INSERT INTO local_runs(run_id,state) VALUES('fictional_run','active')")
        db.conn.execute(
            "INSERT INTO telemetry_events(event_id,run_id,run_sequence,captured_at_ms) "
            "VALUES('fictional_event','fictional_run',0,?)",
            (T0,),
        )
        db.conn.execute("INSERT INTO outbox(event_id,payload) VALUES('fictional_event','{}')")
    school.terminal = "revoked"
    desk.sync_once()
    with closing(Database(path)) as db:
        assert db.active_run_id() == "fictional_run"
        assert db.outbox_counts()["pending"] == 1
    assert not sessions.drivers
