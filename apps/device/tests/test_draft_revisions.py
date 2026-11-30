"""A revision preserves rejected capture history and command identity."""

import sqlite3
import uuid
from contextlib import closing

import pytest

from itssb_device.database import MIGRATIONS, Database, GuardRefused
from itssb_device.drafts import DraftError, Drafts
from itssb_device.models import Fix

T0 = 1_795_608_000_000


def rejected(db, *, state="rejected", name="Fictional morning"):
    drafts = Drafts(db)
    did = drafts.start(str(uuid.uuid4()), name, "to_school", "original_driver", T0)["draftId"]
    for i in range(3):
        fix = Fix(T0 + i * 1000, 34.1 + i * 0.001, -83.98, 5.0, 0.0, 6.0, 3)
        drafts.add_point(did, fix)
        drafts.mark_stop(did, str(uuid.uuid4()), f"Stop {i + 1}", fix, "original_driver")
    drafts.finish(did, T0 + 4000)
    db.conn.execute(
        "INSERT INTO route_draft_submissions(request_id,draft_id,payload,sync,review_status,"
        "review_reason,captured_at_ms) VALUES(?,?,?,'accepted',?,?,?)",
        (
            str(uuid.uuid4()),
            did,
            '{"fictional":"original payload"}',
            state,
            "Rename Stop 2 to Cedar Corner.",
            T0 + 5000,
        ),
    )
    return did


def test_stop_revision_is_independent_and_preserves_observations_and_rejected_original(tmp_path):
    with closing(Database(tmp_path / "d.sqlite3")) as db:
        drafts = Drafts(db)
        did = rejected(db)
        original = drafts.detail(did)
        payload = db.conn.execute("SELECT payload FROM route_draft_submissions").fetchone()[0]
        revision = drafts.revise(did, str(uuid.uuid4()), "relief_driver", T0 + 10000)
        detail = drafts.detail(revision["draftId"])
        assert revision["submission"] == "not_submitted"
        assert revision["status"] == "finished"
        assert detail["path"] == original["path"]
        assert detail["startedAtMs"] == original["startedAtMs"]
        assert detail["finishedAtMs"] == original["finishedAtMs"]
        assert detail["revision"]["sourceDraftId"] == did
        assert detail["revision"]["decisionReason"] == "Rename Stop 2 to Cedar Corner."
        assert {s["stopId"] for s in detail["stops"]}.isdisjoint(
            s["stopId"] for s in original["stops"]
        )
        copied = [{k: v for k, v in s.items() if k != "stopId"} for s in detail["stops"]]
        assert copied == [{k: v for k, v in s.items() if k != "stopId"} for s in original["stops"]]
        drafts.rename_stop(revision["draftId"], detail["stops"][1]["stopId"], "Cedar Corner")
        assert drafts.stops(revision["draftId"])[1]["name"] == "Cedar Corner"
        assert drafts.detail(did) == original
        assert (
            db.conn.execute("SELECT payload FROM route_draft_submissions").fetchone()[0] == payload
        )
        with pytest.raises(DraftError, match="submitted"):
            drafts.rename_stop(did, original["stops"][1]["stopId"], "Not allowed")


def test_retry_after_restart_returns_same_revision_and_rejects_reused_identity(tmp_path):
    path = tmp_path / "d.sqlite3"
    request = str(uuid.uuid4())
    with closing(Database(path)) as db:
        did = rejected(db)
        other = rejected(db)
        created = Drafts(db).revise(did, request, "driver", T0 + 10000)
    with closing(Database(path)) as db:
        drafts = Drafts(db)
        assert drafts.revise(did, request, "driver", T0 + 20000) == created
        with pytest.raises(DraftError) as error:
            drafts.revise(other, request, "driver", T0 + 20000)
        assert error.value.code == "REQUEST_ID_CONFLICT"
        with pytest.raises(DraftError):
            drafts.revise(did, request, "another_driver", T0 + 20000)
        assert db.conn.execute("SELECT COUNT(*) FROM route_drafts").fetchone()[0] == 3
        assert drafts.library("draft")["drafts"][0]["draftId"] == created["draftId"]
        assert drafts.library("all")["drafts"][0]["draftId"] == created["draftId"]


@pytest.mark.parametrize("state", ["submitted", "approved", "not_found"])
def test_only_staff_rejected_drafts_offer_a_revision(tmp_path, state):
    with closing(Database(tmp_path / "d.sqlite3")) as db:
        did = rejected(db, state=state)
        with pytest.raises(DraftError) as error:
            Drafts(db).revise(did, str(uuid.uuid4()), "driver", T0 + 10000)
        assert error.value.code == "NOT_REJECTED"
        assert db.conn.execute("SELECT COUNT(*) FROM route_drafts").fetchone()[0] == 1


def test_parked_guard_failure_leaves_no_partial_revision(tmp_path):
    with closing(Database(tmp_path / "d.sqlite3")) as db:
        did = rejected(db)

        def moving():
            raise GuardRefused("NOT_PARKED", "Park first")

        db.write_guard = moving
        with pytest.raises(GuardRefused):
            Drafts(db).revise(did, str(uuid.uuid4()), "driver", T0 + 10000)
        assert db.conn.execute("SELECT COUNT(*) FROM route_drafts").fetchone()[0] == 1


def test_migration_keeps_existing_captures_and_submissions(tmp_path):
    path = tmp_path / "old.sqlite3"
    with closing(sqlite3.connect(path)) as conn:
        for sql in MIGRATIONS[:10]:
            conn.executescript(sql)
        conn.execute(
            "INSERT INTO route_drafts(draft_id,request_id,name,direction,status,"
            "driver_id,started_at_ms,finished_at_ms) VALUES(?,?,?,'to_school',"
            "'finished','original_driver',?,?)",
            ("old", str(uuid.uuid4()), "Fictional", T0, T0 + 1000),
        )
        conn.execute("PRAGMA user_version=10")
        conn.commit()
    with closing(Database(path)) as db:
        assert db.conn.execute("PRAGMA user_version").fetchone()[0] == 11
        assert Drafts(db).summary("old")["revision"] is None
        assert Drafts(db).summary("old")["startedAtMs"] == T0
        assert db.conn.execute("PRAGMA foreign_key_check").fetchall() == []


def test_trip_start_before_write_lock_refuses_new_revision(tmp_path):
    with closing(Database(tmp_path / "d.sqlite3")) as db:
        did = rejected(db)

        def trip_started():
            db.conn.execute("INSERT INTO local_runs(run_id,state) VALUES('fictional_run','active')")

        db.write_guard = trip_started
        with pytest.raises(DraftError) as error:
            Drafts(db).revise(did, str(uuid.uuid4()), "driver", T0 + 10000)
        assert error.value.code == "RUN_ACTIVE"
        assert db.conn.execute("SELECT COUNT(*) FROM route_drafts").fetchone()[0] == 1


def test_copy_failure_rolls_back_successor_points_and_stops(tmp_path):
    with closing(Database(tmp_path / "d.sqlite3")) as db:
        did = rejected(db)
        original = Drafts(db).detail(did)
        db.conn.executescript(
            "CREATE TRIGGER reject_copy BEFORE INSERT ON route_draft_stops "
            "WHEN NEW.draft_id != '" + did + "' "
            "BEGIN SELECT RAISE(ABORT, 'fictional write failure'); END;"
        )
        with pytest.raises(sqlite3.IntegrityError, match="fictional write failure"):
            Drafts(db).revise(did, str(uuid.uuid4()), "driver", T0 + 10000)
        assert db.conn.execute("SELECT COUNT(*) FROM route_drafts").fetchone()[0] == 1
        assert db.conn.execute("SELECT COUNT(*) FROM route_draft_points").fetchone()[0] == 3
        assert db.conn.execute("SELECT COUNT(*) FROM route_draft_stops").fetchone()[0] == 3
        assert Drafts(db).detail(did) == original
