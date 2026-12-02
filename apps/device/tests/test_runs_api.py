"""Run start and end from the touchscreen, against the local fake backend
(real HTTP, FICTIONAL grants and route versions)."""

import http.client
import json
import uuid

import pytest

from itssb_device.api import LocalApiServer
from itssb_device.database import Database, RunNotActive
from itssb_device.devtools.fake_backend import FakeBackend
from itssb_device.driver_api import DriverApi
from itssb_device.local_auth import Driver, RouteChoice, SessionManager, allowed_origins, hash_pin
from itssb_device.models import Fix
from itssb_device.motion import MotionJudge, ObservedFixHolder
from itssb_device.status import StatusBoard
from itssb_device.students import DeviceGrantClient, StudentDesk, ensure_schema
from itssb_device.trips import EndRetryThread, HttpTripEvents
from itssb_device.uploader import HttpTransport

PIN = "482916"
GRANT = "fictional_grant_" + "x" * 24
ROUTE = "demo_route_version_003"
T0 = 1_795_608_000_000


@pytest.fixture(scope="module")
def pin_hash():
    return hash_pin(PIN)


@pytest.fixture
def backend():
    b = FakeBackend(0, token="fake-dev-token").start()  # noqa: S106
    b.grants[GRANT] = {ROUTE}
    yield b
    b.stop()


def events_for(backend):
    return HttpTripEvents(HttpTransport(backend.origin, 3.0), "fake-dev-token")


class Env:
    def __init__(
        self, tmp_path, pin_hash, events, grant=GRANT, tz="America/New_York", relief_routes=()
    ):
        # A clock that only moves when a test moves it: machine load can't
        # age the parked fix out from under the test.
        self.mono = 1000.0
        self.latest = ObservedFixHolder()
        self.judge = MotionJudge(self.latest, monotonic=lambda: self.mono)
        self.latest.judge = self.judge
        self.db_path = tmp_path / "d.sqlite3"
        Database(self.db_path).close()
        driver = Driver(
            "drv_demo", "Demo Driver", pin_hash, grant, (RouteChoice(ROUTE, "Demo Route North"),)
        )
        self.api = DriverApi(
            StatusBoard("3cd44c56-c96b-4b83-a970-5414990bc25a", upload_enabled=True),
            SessionManager(
                {
                    "drv_demo": driver,
                    "drv_relief": Driver(
                        "drv_relief",
                        "Relief Driver",
                        pin_hash,
                        "fictional_relief_grant_" + "y" * 24,
                        tuple(RouteChoice(route, "Relief Route") for route in relief_routes),
                    ),
                }
            ),
            self.judge,
            self.latest,
            self.db_path,
            None,
            allowed_origins(8765),
            trip_events=events,
            service_timezone=tz,
            monotonic=lambda: self.mono,
        )
        r = self.api.handle("GET", "/api/session", {}, b"")
        self.cookie = dict(r.headers)["Set-Cookie"].split(";", 1)[0]
        self.csrf = json.loads(r.body)["csrfToken"]
        self.park()
        self.post("/api/session/unlock", {"driverId": "drv_demo", "pin": PIN})
        self.post("/api/motion/parked")

    def park(self):
        self.latest.set(Fix(T0, 34.1, -83.98, 0.0, 0.0, 6.0, 3), self.mono)

    def post(self, path, data=None):
        headers = {
            "Cookie": self.cookie,
            "Origin": "http://127.0.0.1:8765",
            "Content-Type": "application/json",
            "X-ITSSB-CSRF": self.csrf,
        }
        r = self.api.handle("POST", path, headers, json.dumps(data or {}).encode())
        return r.status, json.loads(r.body)

    def status(self):
        r = self.api.handle("GET", "/api/status", {"Cookie": self.cookie}, b"")
        return json.loads(r.body)

    def db(self):
        return Database(self.db_path)


def rid():
    return str(uuid.uuid4())


def test_start_creates_the_server_issued_run_only(tmp_path, pin_hash, backend):
    env = Env(tmp_path, pin_hash, events_for(backend))
    assert env.status()["capabilities"]["startRoute"] == {"available": True}
    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    assert (code, body["status"]) == (200, "accepted")
    db = env.db()
    assert db.active_run()["runId"] == body["runId"] == "demo_run_001"
    db.close()
    sent = json.loads(next(iter(backend.trip_requests.values()))[0])
    assert sent["driverOperatingGrant"] == GRANT and sent["serviceTimezone"] == "America/New_York"
    # A second start while one is active is refused locally.
    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    assert (code, body["error"]) == (409, "RUN_ACTIVE")


def test_lost_response_then_retry_reuses_the_request_and_makes_one_run(tmp_path, pin_hash, backend):
    env = Env(tmp_path, pin_hash, events_for(backend))
    backend.mode = "drop_response"  # server starts the run, the answer is lost
    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    assert (code, body["status"]) == (202, "unknown")
    db = env.db()
    assert db.active_run() is None  # never invented locally
    db.close()
    assert env.status()["runStart"]["pending"] is True
    backend.mode = "ok"
    # The UI's new tap carries a new requestId; the device resends the pending one.
    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    assert (code, body["status"]) == (200, "accepted")
    assert len(backend.runs) == 1
    assert env.status()["runStart"]["pending"] is False


def test_accepted_identity_survives_offline_restart_and_is_scoped(tmp_path, pin_hash, backend):
    backend.trip_identity_on_start = True
    env = Env(tmp_path, pin_hash, events_for(backend), relief_routes=("other_route",))
    request = {"requestId": rid(), "routeVersionId": ROUTE}
    backend.mode = "drop_response"
    assert env.post("/api/runs/start", request)[0] == 202
    assert env.status()["run"] is None
    backend.mode = "ok"
    code, result = env.post("/api/runs/start", request)
    assert code == 200
    run_id = result["runId"]
    sent, reply = next(iter(backend.trip_requests.values()))
    identity = reply["tripIdentity"]
    assert json.loads(sent)["serviceDate"] == identity["serviceDate"]
    assert env.status()["run"]["tripIdentity"] == identity

    offline = Env(tmp_path, pin_hash, None, relief_routes=("other_route",))
    assert offline.status()["run"]["tripIdentity"] == identity
    assert offline.post("/api/session/lock")[0] == 200
    assert "tripIdentity" not in offline.status()["run"]
    sign_in_relief(offline)
    assert "tripIdentity" not in offline.status()["run"]
    assert offline.post("/api/session/lock")[0] == 200
    assert offline.post("/api/session/unlock", {"driverId": "drv_demo", "pin": PIN})[0] == 200
    assert offline.post("/api/motion/parked")[0] == 200
    assert offline.post(f"/api/runs/{run_id}/end", {"requestId": rid()})[0] == 200
    assert offline.status()["lastEndedRun"]["tripIdentity"] == identity
    sign_in_relief(offline)
    assert "tripIdentity" not in offline.status()["lastEndedRun"]


def test_map_grant_denial_hides_saved_trip_name_even_after_restart(tmp_path, pin_hash, backend):
    backend.trip_identity_on_start = True
    env = Env(tmp_path, pin_hash, events_for(backend))
    env.api.students = StudentDesk(
        env.db_path, DeviceGrantClient(HttpTransport(backend.origin, 3.0), "fake-dev-token")
    )
    assert env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})[0] == 200
    assert "tripIdentity" in env.status()["run"]
    backend.grants.clear()
    reply = env.api.handle("GET", "/api/map", {"Cookie": env.cookie}, b"")
    assert reply.status == 403
    assert "tripIdentity" not in env.status()["run"]
    restarted = Env(tmp_path, pin_hash, None)
    assert "tripIdentity" not in restarted.status()["run"]


def test_end_grant_denial_hides_saved_trip_name_even_after_restart(tmp_path, pin_hash, backend):
    backend.trip_identity_on_start = True
    env = Env(tmp_path, pin_hash, events_for(backend), relief_routes=(ROUTE,))
    _, result = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    run_id = result["runId"]
    assert "tripIdentity" in env.status()["run"]
    backend.grants.clear()
    code, body = env.post(f"/api/runs/{run_id}/end", {"requestId": rid()})
    assert (code, body["endSync"]) == (200, "rejected")
    assert body["summary"]["endError"] == "GRANT_NOT_AUTHORIZED"
    assert "tripIdentity" not in env.status()["lastEndedRun"]

    offline = Env(tmp_path, pin_hash, None, relief_routes=(ROUTE,))
    assert offline.status()["lastEndedRun"]["endError"] == "GRANT_NOT_AUTHORIZED"
    assert "tripIdentity" not in offline.status()["lastEndedRun"]
    sign_in_relief(offline)
    assert "tripIdentity" in offline.status()["lastEndedRun"]


def test_rejected_grant_records_nothing(tmp_path, pin_hash, backend):
    backend.grants.clear()
    env = Env(tmp_path, pin_hash, events_for(backend))
    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    assert (code, body["error"]) == (409, "GRANT_NOT_AUTHORIZED")
    assert "transport office" in body["message"]
    db = env.db()
    assert db.active_run() is None and db.pending_start() is None
    db.close()


@pytest.mark.parametrize(
    ("events", "grant", "tz", "words"),
    [
        (None, GRANT, "America/New_York", "no school server"),
        ("x", None, "America/New_York", "not authorized you"),
        ("x", GRANT, None, "time zone"),
    ],
)
def test_start_unavailable_says_why(tmp_path, pin_hash, events, grant, tz, words):
    env = Env(tmp_path, pin_hash, events and object(), grant=grant, tz=tz)
    cap = env.status()["capabilities"]["startRoute"]
    assert cap["available"] is False and words in cap["reason"]
    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    assert (code, body["error"]) == (409, "START_UNAVAILABLE")


def test_start_refuses_routes_outside_the_drivers_list(tmp_path, pin_hash, backend):
    env = Env(tmp_path, pin_hash, events_for(backend))
    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": "other_route"})
    assert (code, body["error"]) == (400, "BAD_ROUTE")


def test_start_and_end_need_parked(tmp_path, pin_hash, backend):
    env = Env(tmp_path, pin_hash, events_for(backend))
    env.latest.set(Fix(T0 + 1000, 34.1, -83.98, 6.0, 0.0, 6.0, 3), env.mono)
    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    assert (code, body["error"]) == (409, "NOT_PARKED")
    assert backend.trip_requests == {}


def test_end_completes_locally_first_and_syncs(tmp_path, pin_hash, backend):
    env = Env(tmp_path, pin_hash, events_for(backend))
    _, started = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    run_id = started["runId"]
    db = env.db()
    db.record_observation(run_id, Fix(T0 + 5000, 34.1, -83.98, 0.0, 0.0, 6.0, 3), "boot", 0)
    db.close()
    code, body = env.post(f"/api/runs/{run_id}/end", {"requestId": rid()})
    assert code == 200 and body["completedLocally"] is True and body["endSync"] == "accepted"
    assert body["summary"]["positionsRecorded"] == 1
    assert backend.runs[run_id]["state"] == "completed"
    end_sent = [json.loads(c) for c, _ in backend.trip_requests.values() if '"endRun"' in c]
    assert end_sent[0]["lastRunSequence"] == 0
    db = env.db()
    with pytest.raises(RunNotActive):  # nothing records after the end
        db.record_observation(run_id, Fix(T0 + 9000, 34.1, -83.98, 0.0, 0.0, 6.0, 3), "boot", 1)
    db.close()
    assert env.status()["lastEndedRun"]["endSync"] == "accepted"


def test_end_while_server_down_stays_pending_then_retries_same_request(tmp_path, pin_hash, backend):
    env = Env(tmp_path, pin_hash, events_for(backend))
    _, started = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    run_id = started["runId"]
    backend.mode = "down"
    code, body = env.post(f"/api/runs/{run_id}/end", {"requestId": rid()})
    assert (code, body["endSync"]) == (200, "pending")
    db = env.db()
    assert db.active_run() is None  # completed locally even without the server
    # A double tap resends the SAME saved end command; it never builds a second one.
    first = db.pending_end_payloads()[0]["requestId"]
    code, again = env.post(f"/api/runs/{run_id}/end", {"requestId": rid()})
    assert (code, again["endSync"]) == (200, "pending")
    assert [p["requestId"] for p in db.pending_end_payloads()] == [first]
    backend.mode = "ok"
    retry = EndRetryThread(env.db_path, events_for(backend), stop=None, now_ms=lambda: T0)
    assert retry.tick(db) == 1
    assert db.pending_end_payloads() == []
    assert backend.runs[run_id]["state"] == "completed"
    db.close()


def test_end_payload_matches_the_shared_fixture_shape(tmp_path):
    db = Database(tmp_path / "d.sqlite3")
    db.save_run("demo_run_001", "active")
    payload = db.end_run_locally("demo_run_001", rid(), GRANT, T0)
    assert set(payload) == {
        "schemaVersion",
        "requestId",
        "type",
        "driverOperatingGrant",
        "runId",
        "capturedAtMs",
        "lastRunSequence",
    }
    assert payload["lastRunSequence"] is None  # nothing recorded
    db.close()


def test_overlapping_starts_with_one_request_id_never_conflict(
    tmp_path, pin_hash, backend, monkeypatch
):
    """Review finding: two taps of one start could both build fresh payloads;
    the second got REQUEST_ID_CONFLICT and stranded the server's run."""
    import threading
    import time

    env = Env(tmp_path, pin_hash, events_for(backend))
    ticks = iter(range(T0, T0 + 10_000, 7))
    env.api.now_ms = lambda: next(ticks)  # each request sees a different "now"
    real = Database.pending_start

    def slow_pending(self):
        found = real(self)
        time.sleep(0.2)  # widen the gap between "no pending start" and saving one
        return found

    monkeypatch.setattr(Database, "pending_start", slow_pending)
    same = rid()
    gate = threading.Barrier(2)
    answers = []

    def tap():
        gate.wait()
        answers.append(env.post("/api/runs/start", {"requestId": same, "routeVersionId": ROUTE}))

    threads = [threading.Thread(target=tap) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert [a[1]["status"] for a in answers] == ["accepted", "accepted"]
    assert answers[0][1]["runId"] == answers[1][1]["runId"]
    assert len(backend.runs) == 1
    db = env.db()
    assert db.active_run()["runId"] == answers[0][1]["runId"]
    db.close()


def test_end_time_covers_positions_captured_ahead_of_the_device_clock(tmp_path):
    """Review finding: an end stamped with the device clock could fall before a
    saved fix whose GPS time ran slightly ahead, so the server would reject it."""
    db = Database(tmp_path / "d.sqlite3")
    db.save_run("demo_run_001", "active")
    db.record_observation("demo_run_001", Fix(T0 + 1500, 34.1, -83.98, 0.0, 0.0, 6.0, 3), "b", 0)
    payload = db.end_run_locally("demo_run_001", rid(), GRANT, T0)
    assert payload["capturedAtMs"] == T0 + 1500
    assert payload["lastRunSequence"] == 0
    db.close()


def test_summary_counts_rejected_positions(tmp_path):
    db = Database(tmp_path / "d.sqlite3")
    db.save_run("demo_run_001", "active")
    a = db.record_observation("demo_run_001", Fix(T0, 34.1, -83.98, 0.0, 0.0, 6.0, 3), "b", 0)
    db.record_observation("demo_run_001", Fix(T0 + 5000, 34.1, -83.98, 0.0, 0.0, 6.0, 3), "b", 1)
    db.conn.execute("UPDATE outbox SET status='rejected' WHERE event_id=?", (a.event_id,))
    db.end_run_locally("demo_run_001", rid(), GRANT, T0 + 9000)
    s = db.last_ended_run()
    assert (s["positionsRejected"], s["positionsWaiting"], s["positionsAccepted"]) == (1, 1, 0)
    db.close()


def test_trip_closeout_counts_only_persisted_rows_for_the_authorized_active_run(
    tmp_path, pin_hash, backend
):
    env = Env(tmp_path, pin_hash, events_for(backend))
    fix = Fix(T0, 34.1, -83.98, 0.0, 0.0, 6.0, 3)
    db = env.db()
    ensure_schema(db)
    db.save_run("older", "active")
    db.record_observation("older", fix, "boot", 0)
    db.save_run("older", "completed")
    db.close()

    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    assert code == 200
    run_id = body["runId"]
    db = env.db()
    for i, status in enumerate(("acknowledged", "pending", "rejected"), start=1):
        event = db.record_observation(run_id, fix, "boot", i)
        db.conn.execute("UPDATE outbox SET status=? WHERE event_id=?", (status, event.event_id))
    for target in (run_id, "older"):
        for status in ("pending", "rejected") if target == run_id else ("pending",):
            db.conn.execute(
                "INSERT INTO roster_actions(request_id, run_id, assignment_id, "
                "student_display_name, type, intent, payload, sync, captured_at_ms) "
                "VALUES(?, ?, 'demo', 'Fictional Student', 'recordAttendance', '{}', '{}', ?, ?)",
                (rid(), target, status, T0),
            )
        db.conn.execute(
            "INSERT INTO run_reports(request_id, run_id, category, payload, sync, captured_at_ms) "
            "VALUES(?, ?, 'traffic', '{}', ?, ?)",
            (rid(), target, "rejected" if target == run_id else "pending", T0),
        )
    db.close()

    with LocalApiServer("127.0.0.1", 0, env.api.board, env.api) as server:
        server.start()
        conn = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=5)

        def get(path="/api/status/trip-closeout"):
            conn.request("GET", path, headers={"Cookie": env.cookie})
            response = conn.getresponse()
            assert response.status == 200
            return json.loads(response.read())

        try:
            assert "tripCloseout" not in get("/api/status")
            data = get()
            assert data["outbox"]["pending"] == 2
            assert data["tripCloseout"] == {
                "runId": run_id,
                "positions": {
                    "positionsRecorded": 3,
                    "positionsWaiting": 1,
                    "positionsAccepted": 1,
                    "positionsRejected": 1,
                },
                "studentChanges": {"waiting": 1, "refused": 1},
                "reports": {"waiting": 0, "refused": 1},
            }
            env.latest.set(Fix(T0, 34.1, -83.98, 10.0, 0.0, 6.0, 3), env.mono)
            assert "tripCloseout" not in get()
            env.park()
            assert env.post("/api/motion/parked")[0] == 200
            assert env.post("/api/session/lock")[0] == 200
            assert "tripCloseout" not in get()
            sign_in_relief(env)
            assert "tripCloseout" not in get()
        finally:
            conn.close()
            server.shutdown()


@pytest.mark.parametrize("change", ["moving", "locked", "trip ended"])
def test_closeout_discards_counts_when_authority_changes_during_read(
    tmp_path, pin_hash, backend, monkeypatch, change
):
    env = Env(tmp_path, pin_hash, events_for(backend))
    code, body = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    assert code == 200
    run_id = body["runId"]
    original = Database.run_position_counts

    def change_while_reading(db, requested_run):
        counts = original(db, requested_run)
        if change == "moving":
            env.latest.set(Fix(T0, 34.1, -83.98, 10.0, 0.0, 6.0, 3), env.mono)
        elif change == "locked":
            assert env.post("/api/session/lock")[0] == 200
        else:
            db.save_run(run_id, "completed")
        return counts

    monkeypatch.setattr(Database, "run_position_counts", change_while_reading)
    result = env.api.handle("GET", "/api/status/trip-closeout", {"Cookie": env.cookie}, b"")
    assert result.status == 200
    status = json.loads(result.body)
    assert "tripCloseout" not in status
    if change == "locked":
        assert status["session"]["unlocked"] is False
    if change == "trip ended":
        assert status["run"] is None


def sign_in_relief(env):
    assert env.post("/api/session/lock")[0] == 200
    assert env.post("/api/session/unlock", {"driverId": "drv_relief", "pin": PIN})[0] == 200
    assert env.post("/api/motion/parked")[0] == 200


@pytest.mark.parametrize("offline", [False, True])
def test_unrelated_route_driver_cannot_end_or_queue_the_active_run(
    tmp_path, pin_hash, backend, offline
):
    env = Env(tmp_path, pin_hash, events_for(backend), relief_routes=("other_route",))
    _, started = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    run_id = started["runId"]
    backend.grants["fictional_relief_grant_" + "y" * 24] = {"other_route"}
    sign_in_relief(env)
    if offline:
        env.api.trip_events = None
    code, body = env.post(f"/api/runs/{run_id}/end", {"requestId": rid()})
    assert (code, body.get("error")) == (403, "NOT_YOUR_ROUTE")
    db = env.db()
    assert db.active_run_id() == run_id
    assert db.pending_end_payloads() == []
    assert db.last_ended_run() is None
    db.close()
    assert backend.runs[run_id]["state"] == "active"


@pytest.mark.parametrize("offline", [False, True])
def test_same_route_relief_driver_can_end_and_retry_after_restart(
    tmp_path, pin_hash, backend, offline
):
    env = Env(tmp_path, pin_hash, events_for(backend), relief_routes=(ROUTE,))
    _, started = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    run_id = started["runId"]
    grant = "fictional_relief_grant_" + "y" * 24
    backend.grants[grant] = {ROUTE}
    # Recreate the API/session manager using only the persisted trip metadata.
    env = Env(tmp_path, pin_hash, events_for(backend), relief_routes=(ROUTE,))
    sign_in_relief(env)
    if offline:
        env.api.trip_events = None
    code, body = env.post(f"/api/runs/{run_id}/end", {"requestId": rid()})
    assert code == 200 and body["completedLocally"] is True
    assert body["endSync"] == ("pending" if offline else "accepted")
    db = env.db()
    assert db.active_run_id() is None
    saved = json.loads(
        db.conn.execute(
            "SELECT payload FROM run_end_requests WHERE run_id=?", (run_id,)
        ).fetchone()["payload"]
    )
    assert saved["driverOperatingGrant"] == grant
    code, again = env.post(f"/api/runs/{run_id}/end", {"requestId": rid()})
    assert code == 200 and again["runId"] == run_id
    assert (
        json.loads(
            db.conn.execute(
                "SELECT payload FROM run_end_requests WHERE run_id=?", (run_id,)
            ).fetchone()["payload"]
        )
        == saved
    )
    if offline:
        retry = EndRetryThread(env.db_path, events_for(backend), stop=None, now_ms=lambda: T0)
        assert retry.tick(db) == 1
    assert backend.runs[run_id]["state"] == "completed"
    db.close()


def test_end_fails_closed_without_persisted_route_authority(tmp_path, pin_hash, backend):
    env = Env(tmp_path, pin_hash, events_for(backend))
    db = env.db()
    db.save_run("legacy_trip", "active")
    code, body = env.post("/api/runs/legacy_trip/end", {"requestId": rid()})
    assert (code, body.get("error")) == (403, "NOT_YOUR_ROUTE")
    assert db.active_run_id() == "legacy_trip"
    assert db.pending_end_payloads() == []
    db.close()


def test_unrelated_driver_cannot_replay_another_routes_saved_end(tmp_path, pin_hash, backend):
    env = Env(tmp_path, pin_hash, events_for(backend), relief_routes=("other_route",))
    _, started = env.post("/api/runs/start", {"requestId": rid(), "routeVersionId": ROUTE})
    run_id = started["runId"]
    env.api.trip_events = None
    assert env.post(f"/api/runs/{run_id}/end", {"requestId": rid()})[0] == 200
    db = env.db()
    saved = db.pending_end_payloads()
    sign_in_relief(env)
    env.api.trip_events = events_for(backend)
    code, body = env.post(f"/api/runs/{run_id}/end", {"requestId": rid()})
    assert (code, body.get("error")) == (403, "NOT_YOUR_ROUTE")
    assert db.pending_end_payloads() == saved
    assert backend.runs[run_id]["state"] == "active"
    db.close()
