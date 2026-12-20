from datetime import UTC, datetime, timedelta

import boto3
import pytest

from backend.database import DynamoStore
from backend.demo_api import session_id_from_token
from backend.matching_engine import build_graph, find_cycles, recommend_exchanges
from backend.models import Schedule
from tests.test_demo_api import call, demo_environment  # noqa: F401
from tests.test_workspace import forced_cycle, open_workspace, save, slot

pytestmark = pytest.mark.usefixtures("demo_environment")
P = "/api/v1/demo/"


def get(w):
    return call("GET", P+"session", w["session_token"])[1]


def windows(values):
    start = datetime.now(UTC) + timedelta(days=2)
    def t(i):
        return start + timedelta(minutes=20*i)
    return [
        {"appointment_id": chr(65+i), "participant_id": chr(65+i), "student_name": "Student "+str(i),
         "slot": slot(str(i), t(i)), "earliest_start": t(lo).isoformat(),
         "latest_start": t(hi).isoformat(), "allow_exchange": True}
        for i, (lo, hi) in enumerate(values)
    ]


def proposal(w, current, index=0):
    pid = current["recommendations"][index]["proposal_id"]
    status, p = call("POST", P+"proposals", w["session_token"], {"proposal_id": pid})
    assert status == 201
    return pid, p


def approve(p):
    for invite in p["invitations"].values():
        assert call("POST", P+"review", invite, {"decision": "approved"})[0] == 200


def test_rejected_short_cycle_leaves_long_alternative():
    w = open_workspace()
    t = w["session_token"]
    _, current = save(t, 0, windows([(2,2),(0,1),(0,2)]), [])
    assert [len(p["moves"]) for p in current["recommendations"]] == [2,3]
    _, p = proposal(w,current)
    assert call("POST", P+"review", next(iter(p["invitations"].values())), {"decision":"rejected"})[0] == 200
    current = get(w)
    assert [len(p["moves"]) for p in current["recommendations"]] == [3]
    _, res = save(t,current["revision"],current["schedule"]["appointments"],[])
    assert res["revision"] == current["revision"]
    assert len(res["recommendations"]) == 1


def test_objective_counterexample():
    rows = windows([(2,4),(2,3),(1,5),(0,4),(4,5),(0,2)])
    schedule = Schedule.model_validate({"schedule_id":"test", "appointments":rows})
    assert recommend_exchanges(schedule)[0].recovered_count == 3


def test_small_random_schedules_against_exact_oracle():
    import random
    rng = random.Random(42)
    for _ in range(40):
        schedule = Schedule.model_validate({"schedule_id":"test", "appointments":windows([
            tuple(sorted(rng.sample(range(6),2))) for _ in range(6)
        ])})
        disrupted = {a.appointment_id for a in schedule.appointments if a.is_disrupted}
        expected = max((len(disrupted.intersection(c)) for c in find_cycles(build_graph(schedule),6)), default=0)
        actual = max((p.recovered_count for p in recommend_exchanges(schedule)), default=0)
        assert expected == actual


def test_open_slot_recovery_and_idempotent_commit():
    w = open_workspace()
    t = w["session_token"]
    rows = windows([(1,1)])
    future = datetime.fromisoformat(rows[0]["earliest_start"])
    _, current = save(t,0,rows,[slot("free",future)])
    pid,p = proposal(w,current)
    assert len(p["proposal"]["moves"]) == 1
    approve(p)
    status, committed = call("POST",P+"commit",t,{"proposal_id":pid})
    assert status == 200
    assert committed["disrupted_count"] == 0
    assert committed["schedule"]["available_slots"][0]["slot_id"] == "0"
    assert committed["schedule"]["appointments"][0]["slot"]["slot_id"] == "free"
    _, again = call("POST",P+"commit",t,{"proposal_id":pid})
    assert again["revision"] == committed["revision"]
    assert again["schedule"] == committed["schedule"]


def test_unrelated_edits_and_link_issue_preserve_consent():
    w=open_workspace()
    t=w["session_token"]
    rows=forced_cycle(4,3)
    _,current=save(t,0,rows,[])
    pid,p=proposal(w,current)
    invite=next(iter(p["invitations"].values()))
    assert call("POST",P+"review",invite,{"decision":"approved"})[0]==200
    current=get(w)
    updated=current["schedule"]["appointments"]
    updated[3]["student_name"]="Unrelated change"
    status,current=save(t,current["revision"],updated,[])
    assert status==200
    assert call("POST",P+"student-link",t,{"participant_id":updated[3]["participant_id"],"revision":current["revision"]})[0]==200
    approve(p)
    assert call("POST",P+"commit",t,{"proposal_id":pid})[0]==200


def test_workspace_admin_cannot_approve_and_student_can_withdraw():
    w=open_workspace()
    t=w["session_token"]
    _,current=save(t,0,forced_cycle(3,3),[])
    pid,p=proposal(w,current)
    participant=next(iter(p["decisions"]))
    assert call("POST",P+"decisions",t,{"proposal_id":pid,"participant_id":participant,"decision":"approved"})[0]==403
    approve(p)
    assert call("POST",P+"review",next(iter(p["invitations"].values())),{"decision":"rejected"})[0]==200
    assert call("POST",P+"commit",t,{"proposal_id":pid})[0]==409


def test_cancel_and_history():
    w=open_workspace()
    t=w["session_token"]
    _,current=save(t,0,forced_cycle(3,3),[])
    pid,p=proposal(w,current)
    assert call("POST",P+"cancel-proposal",t,{"proposal_id":pid})[1]["status"]=="cancelled"
    assert call("POST",P+"review",next(iter(p["invitations"].values())),{"decision":"approved"})[0]==409
    assert call("GET",P+"history",t)[1]["proposals"][0]["status"]=="cancelled"


def test_workspace_persistent_and_rotatable_booking_link():
    w=open_workspace()
    t=w["session_token"]
    store=DynamoStore(boto3.client("dynamodb"),"fogrotate")
    assert "expires_at" not in store.schedule_record(session_id_from_token(t))
    status,r=call("POST",P+"booking-link",t,{"revision":0})
    assert status==200
    assert call("GET",P+"booking",w["booking_token"])[0]==401
    assert call("GET",P+"booking",r["booking_token"])[0]==200


def test_conflicting_resources_and_past_slot():
    w=open_workspace()
    t=w["session_token"]
    future=datetime.now(UTC)+timedelta(days=1)
    assert save(t,0,[],[slot("a",future,"Desk 1"),slot("b",future,"desk 1")])[0]==422
    assert save(t,0,[],[slot("past",future-timedelta(days=2))])[0]==422


def test_stale_report_duplicate_identity_and_cancellation():
    w=open_workspace()
    t=w["session_token"]
    b=w["booking_token"]
    future=datetime.now(UTC)+timedelta(days=1)
    assert save(t,0,[],[slot("1",future,"Desk A"),slot("2",future,"Desk B")])[0]==200
    status,booking=call("POST",P+"booking",b,{"student_name":"Name","student_id":"ID-1","slot_id":"1","allow_exchange":True})
    assert status==201
    assert call("POST",P+"booking",b,{"student_name":"Name","student_id":"id-1","slot_id":"2","allow_exchange":True})[0]==409
    token=booking["access_token"]
    initial=booking["appointment"]
    report={"earliest_start":initial["earliest_start"],"latest_start":initial["latest_start"],"allow_exchange":False,"version":initial["version"]}
    status,updated=call("POST",P+"student",token,report)
    assert status==200
    assert call("POST",P+"student",token,{**report,"allow_exchange":True})[0]==409
    assert call("POST",P+"student",token,{"cancel":True,"version":updated["appointment"]["version"]})[0]==200
    assert call("GET",P+"student",token)[0]==401
    assert len(get(w)["schedule"]["available_slots"])==2


def test_readiness_checks_table():
    from backend.handler import lambda_handler

    event={"rawPath":"/api/v1/ready","requestContext":{"http":{"method":"GET"}}}
    assert lambda_handler(event,None)["statusCode"]==200
    boto3.client("dynamodb").delete_table(TableName="fogrotate")
    assert lambda_handler(event,None)["statusCode"]==503
