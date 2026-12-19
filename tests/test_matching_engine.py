
from pathlib import Path

from backend.matching_engine import (
    build_graph,
    find_cycles,
    recommend_exchanges,
)
from backend.models import Schedule


def load_schedule() -> Schedule:
    root = Path(__file__).resolve().parents[1]

    return Schedule.model_validate_json(
        (root / "fixtures/fog_disruption.json").read_text()
    )


def test_graph_construction():
    schedule = load_schedule()
    graph = build_graph(schedule)

    assert "A3" in graph["A1"]
    assert "A2" in graph["A3"]
    assert "A1" in graph["A2"]


def test_three_way_cycle():
    schedule = load_schedule()
    cycles = find_cycles(build_graph(schedule))

    assert ("A1", "A3", "A2") in cycles
    assert len(cycles) == 1


def test_recommendation_recovers_appointment():
    schedule = load_schedule()
    proposals = recommend_exchanges(schedule)

    assert len(proposals) == 1

    proposal = proposals[0]

    assert proposal.recovered_count == 1
    assert len(proposal.moves) == 3

    assignments = {
        move.appointment_id: move.to_slot_id
        for move in proposal.moves
    }

    assert assignments == {
        "A1": "S3",
        "A2": "S1",
        "A3": "S2",
    }


def test_opt_out_prevents_exchange():
    schedule = load_schedule()

    schedule.appointments[2].allow_exchange = False

    assert recommend_exchanges(schedule) == []


def test_two_way_exchange_preferred():
    schedule = load_schedule()

    a, b, _ = schedule.appointments

    a.earliest_start = b.slot.starts_at

    proposals = recommend_exchanges(schedule)

    assert proposals[0].cycle == ("A1", "A2")
    assert len(proposals[0].moves) == 2


def test_no_disruption_no_recommendation():
    schedule = load_schedule()

    a = schedule.appointments[0]
    a.earliest_start = a.slot.starts_at

    assert recommend_exchanges(schedule) == []


def test_recommendations_do_not_modify_schedule():
    schedule = load_schedule()

    original = schedule.model_dump_json()

    recommend_exchanges(schedule)

    assert schedule.model_dump_json() == original


def test_deterministic_proposal_id():
    schedule = load_schedule()

    first = recommend_exchanges(schedule)
    second = recommend_exchanges(schedule)

    assert first[0].proposal_id == second[0].proposal_id
