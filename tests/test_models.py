import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from backend.models import Schedule


@pytest.fixture
def schedule_data():
    path = Path(__file__).resolve().parents[1]
    return json.loads((path / "fixtures/fog_disruption.json").read_text())


def test_disrupted_appointment(schedule_data):
    schedule = Schedule.model_validate(schedule_data)

    assert schedule.appointments[0].is_disrupted
    assert not schedule.appointments[1].is_disrupted
    assert not schedule.appointments[2].is_disrupted


def test_compatible_slots(schedule_data):
    schedule = Schedule.model_validate(schedule_data)
    a, b, c = schedule.appointments

    assert a.can_accept(c.slot)
    assert c.can_accept(b.slot)
    assert b.can_accept(a.slot)


def test_invalid_direct_swap(schedule_data):
    schedule = Schedule.model_validate(schedule_data)
    a, _, c = schedule.appointments

    assert not c.can_accept(a.slot)


def test_duplicate_slot_rejected(schedule_data):
    schedule_data["appointments"][1]["slot"]["slot_id"] = "S1"

    with pytest.raises(ValidationError):
        Schedule.model_validate(schedule_data)


@pytest.mark.parametrize("offset", [0, 10])
def test_overlap_with_distinct_slot_ids_rejected(schedule_data, offset):
    from datetime import datetime, timedelta

    first, second, _ = schedule_data["appointments"]
    start = datetime.fromisoformat(first["slot"]["starts_at"])
    second["slot"]["starts_at"] = (start + timedelta(minutes=offset)).isoformat()
    with pytest.raises(ValidationError, match="Overlapping bookings"):
        Schedule.model_validate(schedule_data)


def test_parallel_resources_can_have_same_start(schedule_data):
    first, second, _ = schedule_data["appointments"]
    second["slot"]["starts_at"] = first["slot"]["starts_at"]
    second["slot"]["resource_id"] = "desk-2"
    assert len(Schedule.model_validate(schedule_data).appointments) == 3


def test_adjacent_bookings_are_allowed(schedule_data):
    assert len(Schedule.model_validate(schedule_data).appointments) == 3
