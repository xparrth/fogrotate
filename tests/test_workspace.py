from datetime import UTC, datetime, timedelta

import pytest

from tests.test_demo_api import call, demo_environment  # noqa: F401

pytestmark = pytest.mark.usefixtures("demo_environment")


def open_workspace():
    status, workspace = call("POST", "/api/v1/demo/sessions", body={"workspace": True})
    assert status == 201
    return workspace


def slot(id, start, desk="desk-1"):
    return {
        "slot_id": id, "service_id": "verification", "resource_id": desk,
        "starts_at": start.isoformat(), "duration_minutes": 20,
    }


def sample(count):
    start = datetime.now(UTC) + timedelta(days=2)
    rows = []
    for i in range(count):
        desk, index = divmod(i, 10)
        time = start + timedelta(minutes=index * 20)
        earliest = start + timedelta(minutes=20 * (2 if index == 0 else 0 if index == 1 else 1 if index == 2 else index))
        latest = start + timedelta(minutes=20 * (2 if index == 0 else index))
        rows.append({
            "appointment_id": f"a{i}", "participant_id": f"p{i}", "student_name": f"Student {i}",
            "slot": slot(f"s{i}", time, f"desk-{desk}"),
            "earliest_start": earliest.isoformat(), "latest_start": latest.isoformat(),
            "allow_exchange": True, "version": 0,
        })
    return rows


def save(token, rev, appointments, available_slots):
    return call("POST", "/api/v1/demo/schedule", token, {
        "revision": rev, "appointments": appointments, "available_slots": available_slots,
    })


def test_booking_student_report_and_cancellation():
    w = open_workspace()
    admin = w["session_token"]
    booking = w["booking_token"]
    start = datetime.now(UTC) + timedelta(days=1)
    s = slot("open1", start)
    status, saved = save(admin, 0, [], [s])
    assert status == 200
    status, inventory = call("GET", "/api/v1/demo/booking", booking)
    assert status == 200
    assert [x["slot_id"] for x in inventory["available_slots"]] == ["open1"]
    status, booked = call("POST", "/api/v1/demo/booking", booking, {
        "student_name": "Test student", "slot_id": "open1", "allow_exchange": True,
    })
    assert status == 201
    student = booked["access_token"]
    assert call("POST", "/api/v1/demo/booking", booking, {
        "student_name": "Another student", "slot_id": "open1", "allow_exchange": True,
    })[0] == 409
    assert call("GET", "/api/v1/demo/session", student)[0] == 401
    assert call("GET", "/api/v1/demo/student", booking)[0] == 401
    assert call("POST", "/api/v1/demo/student", student, {
        "earliest_start": (start + timedelta(minutes=20)).isoformat(),
        "latest_start": (start + timedelta(minutes=40)).isoformat(),
        "allow_exchange": True,
    })[0] == 200
    _, refreshed = call("GET", "/api/v1/demo/session", admin)
    assert refreshed["disrupted_count"] == 1
    assert refreshed["schedule"]["available_slots"] == []
    assert refreshed["schedule"]["appointments"][0]["student_name"] == "Test student"
    assert save(admin, saved["revision"], [], [s])[0] == 409
    assert save(admin, refreshed["revision"], [], [s])[0] == 200
    assert call("GET", "/api/v1/demo/student", student)[0] == 401
    assert call("GET", "/api/v1/demo/booking", booking)[1]["available_slots"][0]["slot_id"] == "open1"


def test_sixty_people_recover_all_six_cycles():
    w = open_workspace()
    token = w["session_token"]
    rows = sample(60)
    status, current = save(token, 0, rows, [])
    assert status == 200
    assert current["disrupted_count"] == 6
    original = {a["slot"]["slot_id"] for a in rows}
    for remaining in range(6, 0, -1):
        recommendation = current["recommendations"][0]
        pid = recommendation["proposal_id"]
        status, proposal = call("POST", "/api/v1/demo/proposals", token, {"proposal_id": pid})
        assert status == 201
        assert call("POST", "/api/v1/demo/commit", token, {"proposal_id": pid})[0] == 409
        for invite in proposal["invitations"].values():
            assert call("POST", "/api/v1/demo/review", invite, {"decision": "approved"})[0] == 200
        status, current = call("POST", "/api/v1/demo/commit", token, {"proposal_id": pid})
        assert status == 200
        assert current["disrupted_count"] == remaining - 1
        assert len(current["schedule"]["appointments"]) == 60
    assert {a["slot"]["slot_id"] for a in current["schedule"]["appointments"]} == original
    _, saved = call("GET", "/api/v1/demo/session", token)
    assert saved["schedule"] == current["schedule"]


def test_capacity_and_stale_invites():
    w = open_workspace()
    token = w["session_token"]
    assert save(token, 0, sample(61), [])[0] == 422
    status, saved = save(token, 0, sample(3), [])
    assert status == 200
    pid = saved["recommendations"][0]["proposal_id"]
    _, proposal = call("POST", "/api/v1/demo/proposals", token, {"proposal_id": pid})
    rows = saved["schedule"]["appointments"]
    rows[0]["student_name"] = "Edited student"
    status, new = save(token, saved["revision"], rows, [])
    assert status == 200
    assert new["recommendations"][0]["proposal_id"] != pid
    invite = next(iter(proposal["invitations"].values()))
    assert call("POST", "/api/v1/demo/review", invite, {"decision": "approved"})[0] == 409
    assert call("POST", "/api/v1/demo/commit", token, {"proposal_id": pid})[0] == 409


def test_admin_created_student_link_reports_only_own_booking():
    w = open_workspace()
    token = w["session_token"]
    _, saved = save(token, 0, sample(3), [])
    status, data = call("POST", "/api/v1/demo/student-link", token, {
        "participant_id": "p1", "revision": saved["revision"],
    })
    assert status == 200
    student = data["access_token"]
    status, profile = call("GET", "/api/v1/demo/student", student)
    assert status == 200
    assert profile["appointment"]["participant_id"] == "p1"
    appointment = profile["appointment"]
    assert call("POST", "/api/v1/demo/student", student, {
        "earliest_start": appointment["earliest_start"], "latest_start": appointment["latest_start"],
        "allow_exchange": False, "participant_id": "p2",
    })[0] == 400
    assert call("POST", "/api/v1/demo/student", student, {
        "earliest_start": appointment["earliest_start"], "latest_start": appointment["latest_start"],
        "allow_exchange": False,
    })[0] == 200
    _, result = call("GET", "/api/v1/demo/session", token)
    assert next(a for a in result["schedule"]["appointments"] if a["participant_id"] == "p1")["allow_exchange"] is False
    assert next(a for a in result["schedule"]["appointments"] if a["participant_id"] == "p2")["allow_exchange"] is True
