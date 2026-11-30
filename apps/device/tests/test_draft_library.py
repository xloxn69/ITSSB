"""The complete local library stays reachable without loading every summary."""

import uuid
from contextlib import closing

import pytest

from itssb_device.database import Database
from itssb_device.drafts import DraftError, Drafts

T0 = 1_795_608_000_000


def seed(db, count=27):
    drafts = Drafts(db)
    states = ["not_submitted", "pending", "refused", "submitted", "approved", "rejected", "unknown"]
    ids = []
    for i in range(count):
        d = drafts.start(str(uuid.uuid4()), f"Example route {i:02}", "to_school", "demo", T0 + i)
        drafts.finish(d["draftId"], T0 + i + 1)
        state = states[i % len(states)]
        if state != "not_submitted":
            db.conn.execute(
                "INSERT INTO route_draft_submissions(request_id,draft_id,payload,sync,"
                "review_status,captured_at_ms) VALUES(?,?,?,?,?,?)",
                (
                    str(uuid.uuid4()),
                    d["draftId"],
                    '{"fictional":"immutable"}',
                    "pending"
                    if state == "pending"
                    else "rejected"
                    if state == "refused"
                    else "accepted",
                    {"unknown": "not_found"}.get(state, state)
                    if state in ("submitted", "approved", "rejected", "unknown")
                    else None,
                    T0 + i,
                ),
            )
        ids.append(d["draftId"])
    return ids


def test_all_27_drafts_are_reachable_and_old_attention_is_filterable(tmp_path):
    with closing(Database(tmp_path / "d.sqlite3")) as db:
        ids = seed(db)
        drafts = Drafts(db)
        cursor = None
        found = []
        while True:
            page = drafts.library("all", cursor)
            assert page["total"] == 27
            assert len(page["drafts"]) <= 2
            found += [d["draftId"] for d in page["drafts"]]
            cursor = page["nextCursor"]
            if cursor is None:
                break
        assert found == list(reversed(ids))
        attention = drafts.library("attention", None)
        assert attention["total"] == 11
        assert all(
            d["submission"] in ("refused", "rejected", "unknown") for d in attention["drafts"]
        )
        assert drafts.library("draft", None)["total"] == 4
        assert drafts.library("waiting", None)["total"] == 8
        assert drafts.library("approved", None)["total"] == 4
        assert drafts.library("rejected", None)["total"] == 4


def test_cursor_survives_newer_insert_and_orders_equal_timestamps(tmp_path):
    with closing(Database(tmp_path / "d.sqlite3")) as db:
        ids = seed(db, 5)
        db.conn.execute("UPDATE route_drafts SET started_at_ms=?", (T0,))
        drafts = Drafts(db)
        first = drafts.library("all", None)
        newer = drafts.start(str(uuid.uuid4()), "New recording", "to_school", "demo", T0 + 100)
        second = drafts.library("all", first["nextCursor"])
        third = drafts.library("all", second["nextCursor"])
        found = [d["draftId"] for p in [first, second, third] for d in p["drafts"]]
        assert found == sorted(ids, reverse=True)
        assert newer["draftId"] not in found


def test_archive_is_reversible_survives_restart_and_keeps_original(tmp_path):
    path = tmp_path / "d.sqlite3"
    with closing(Database(path)) as db:
        ids = seed(db, 7)
        drafts = Drafts(db)
        original = drafts.detail(ids[4])
        payload = db.conn.execute(
            "SELECT payload FROM route_draft_submissions WHERE draft_id=?", (ids[4],)
        ).fetchone()[0]
        drafts.set_archived(ids[4], True)
        drafts.set_archived(ids[4], True)
        assert drafts.library("all", None)["total"] == 6
        assert drafts.library("archived", None)["drafts"][0]["draftId"] == ids[4]
    with closing(Database(path)) as db:
        drafts = Drafts(db)
        assert drafts.library("archived", None)["total"] == 1
        assert drafts.detail(ids[4]) == original
        assert (
            db.conn.execute(
                "SELECT payload FROM route_draft_submissions WHERE draft_id=?", (ids[4],)
            ).fetchone()[0]
            == payload
        )
        drafts.set_archived(ids[4], False)
        assert drafts.library("all", None)["total"] == 7
        assert drafts.library("archived", None)["total"] == 0


def test_unresolved_and_recording_drafts_cannot_be_archived(tmp_path):
    with closing(Database(tmp_path / "d.sqlite3")) as db:
        ids = seed(db, 7)
        drafts = Drafts(db)
        for i in [1, 2, 3, 6]:
            with pytest.raises(DraftError, match="Resolve"):
                drafts.set_archived(ids[i], True)
        d = drafts.start(str(uuid.uuid4()), "Recording", "to_school", "demo", T0 + 100)
        with pytest.raises(DraftError, match="Finish"):
            drafts.set_archived(d["draftId"], True)


def test_an_archived_draft_with_new_unresolved_work_returns_to_attention(tmp_path):
    with closing(Database(tmp_path / "d.sqlite3")) as db:
        ids = seed(db, 7)
        drafts = Drafts(db)
        drafts.set_archived(ids[4], True)
        db.conn.execute(
            "UPDATE route_draft_submissions SET review_status='not_found' WHERE draft_id=?",
            (ids[4],),
        )
        assert drafts.library("archived", None)["total"] == 0
        page = drafts.library("attention", None)
        assert page["total"] == 4
        found = list(page["drafts"])
        while page["nextCursor"] is not None:
            page = drafts.library("attention", page["nextCursor"])
            found.extend(page["drafts"])
        assert any(d["draftId"] == ids[4] and d["archived"] is False for d in found)
