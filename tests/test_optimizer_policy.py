from datetime import UTC, datetime, timedelta
from itertools import permutations

import pytest

from backend.models import Schedule
from backend.optimizer import hungarian, optimize, simulate
from tests.test_demo_api import call, demo_environment  # noqa: F401
from tests.test_workspace import open_workspace, save, slot

pytestmark = pytest.mark.usefixtures("demo_environment")


def test_assignment_matches_exhaustive_search():
    cost = [[4, 3, 8, 2], [1, 7, 5, 6], [9, 4, 2, 3]]
    result = hungarian(cost)
    assert len(set(result)) == 3
    assert sum(row[j] for row, j in zip(cost, result)) == min(sum(row[j] for row, j in zip(cost, order)) for order in permutations(range(4), 3))


def chain(start):
    starts = [start + timedelta(minutes=20*i) for i in range(3)]
    return [{"appointment_id": f"a{i}", "participant_id": f"p{i}", "student_name": f"Student {i}",
             "slot": slot(f"s{i}", starts[i]), "earliest_start": starts[i+1 if i==0 else i].isoformat(),
             "latest_start": starts[i+1].isoformat(), "allow_exchange": True} for i in range(2)], [slot("s2", starts[2])]


def test_open_chain_requires_both_approvals_and_conserves_slots():
    w = open_workspace()
    admin = w["session_token"]
    rows, slots = chain(datetime.now(UTC)+timedelta(days=1))
    status, _ = save(admin, 0, rows, slots)
    assert status == 200
    status, plan = call("GET", "/api/v1/demo/optimize", admin)
    assert status == 200 and plan["recovered"] == 1 and plan["moves"] == 2
    p = plan["proposals"][0]["proposal_id"]
    status, proposal = call("POST", "/api/v1/demo/proposals", admin, {"proposal_id": p})
    assert status == 201
    assert call("POST", "/api/v1/demo/commit", admin, {"proposal_id":p})[0] == 409
    for invite in proposal["invitations"].values():
        assert call("POST", "/api/v1/demo/review", invite, {"decision":"approved"})[0] == 200
    status, result = call("POST", "/api/v1/demo/commit", admin, {"proposal_id":p})
    assert status == 200
    assert result["disrupted_count"] == 0
    assert [s["slot_id"] for s in result["schedule"]["available_slots"]] == ["s0"]
    assert all(a["move_count"] == 1 for a in result["schedule"]["appointments"])


def test_dynamic_cutoff_blocks_admin_student_and_commit():
    w = open_workspace()
    admin = w["session_token"]
    rows, slots = chain(datetime.now(UTC)+timedelta(minutes=25))
    status, current = save(admin, 0, rows, slots)
    assert status == 200
    _, plan = call("GET", "/api/v1/demo/optimize", admin)
    p = plan["proposals"][0]["proposal_id"]
    _, proposal = call("POST", "/api/v1/demo/proposals", admin, {"proposal_id":p})
    for invite in proposal["invitations"].values():
        assert call("POST", "/api/v1/demo/review", invite, {"decision":"approved"})[0] == 200
    _, linked = call("POST", "/api/v1/demo/student-link", admin, {"revision":current["revision"],"participant_id":"p0"})
    status, policy = call("POST", "/api/v1/demo/policy", admin, {"revision":linked["revision"],"cutoff_minutes":30})
    assert status == 200 and policy["schedule"]["cutoff_minutes"] == 30
    assert call("POST", "/api/v1/demo/commit", admin, {"proposal_id":p})[0] == 409
    student = linked["access_token"]
    _, view = call("GET", "/api/v1/demo/student", student)
    assert view["cutoff_minutes"] == 30
    assert call("POST", "/api/v1/demo/student", student, {"cancel":True,"version":view["appointment"]["version"]})[0] == 409
    assert save(admin, policy["revision"], rows[1:], slots)[0] == 409
    assert call("GET", "/api/v1/demo/optimize", admin)[1]["proposals"] == []


def test_cutoff_boundary_is_inclusive():
    now = datetime.now(UTC)
    rows, slots = chain(now+timedelta(minutes=15))
    schedule = Schedule.model_validate({"schedule_id":"t","appointments":rows,"available_slots":slots})
    assert optimize(schedule,now)[0] == []
    assert optimize(schedule,now-timedelta(seconds=1))[0]


def test_simulator_reproducible_and_optimizer_dominates():
    data = {"count":60,"seed":42,"disruption":25,"open_count":3}
    first, second = simulate(data), simulate(data)
    for a,b in zip(first["results"], second["results"]):
        assert {k:v for k,v in a.items() if k!="runtime_ms"} == {k:v for k,v in b.items() if k!="runtime_ms"}
    assert first["results"][-1]["recovered"] >= max(r["recovered"] for r in first["results"][:-1])


def test_waitlist_reserves_first_eligible_slot_and_releases_after_withdrawal():
    w = open_workspace()
    start = datetime.now(UTC)+timedelta(days=1)
    request={"student_name":"First","student_id":"first","service":"verification","earliest":(start-timedelta(hours=1)).isoformat(),"latest":(start+timedelta(hours=1)).isoformat()}
    _, first = call("POST","/api/v1/demo/waitlist",w["booking_token"],request)
    _, second = call("POST","/api/v1/demo/waitlist",w["booking_token"],{**request,"student_name":"Second","student_id":"second"})
    _, state = call("GET","/api/v1/demo/session",w["session_token"])
    assert len(state["waitlist"]) == 2
    assert "secret_hash" not in state["waitlist"][0]
    assert save(w["session_token"],state["revision"],[],[slot("open",start)])[0] == 200
    assert call("GET","/api/v1/demo/booking",w["booking_token"])[1]["available_slots"] == []
    assert len(call("GET","/api/v1/demo/booking",first["waitlist_token"])[1]["available_slots"]) == 1
    assert call("GET","/api/v1/demo/booking",second["waitlist_token"])[1]["available_slots"] == []
    assert call("POST","/api/v1/demo/waitlist",first["waitlist_token"],{"withdraw":True})[0] == 200
    assert len(call("GET","/api/v1/demo/booking",second["waitlist_token"])[1]["available_slots"]) == 1
    status, booked = call("POST","/api/v1/demo/booking",second["waitlist_token"],{"slot_id":"open","allow_exchange":True})
    assert status == 201 and booked["appointment"]["student_id"] == "second"
    assert call("GET","/api/v1/demo/booking",second["waitlist_token"])[0] == 401
