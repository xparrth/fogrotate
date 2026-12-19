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
