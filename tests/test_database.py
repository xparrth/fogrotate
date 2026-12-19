from datetime import UTC, datetime
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

from backend.database import ConflictError, DynamoStore
from backend.matching_engine import recommend_exchanges
from backend.models import Schedule

DEMO_TIME = datetime(2026, 12, 20, 2, 30, tzinfo=UTC)


@pytest.fixture
def store():
    with mock_aws():
        client = boto3.client(
            "dynamodb",
            region_name="ap-south-1",
        )

        client.create_table(
            TableName="fogrotate",
            KeySchema=[
                {"AttributeName": "pk", "KeyType": "HASH"},
                {"AttributeName": "sk", "KeyType": "RANGE"},
            ],
            AttributeDefinitions=[
                {"AttributeName": "pk", "AttributeType": "S"},
                {"AttributeName": "sk", "AttributeType": "S"},
            ],
            BillingMode="PAY_PER_REQUEST",
        )

        yield DynamoStore(client, "fogrotate")


def load_schedule():
    root = Path(__file__).resolve().parents[1]

    return Schedule.model_validate_json(
        (root / "fixtures/fog_disruption.json").read_text()
    )


def setup_proposal(store):
    schedule = load_schedule()
    store.create_schedule(schedule)

    proposal = recommend_exchanges(schedule)[0]

    store.create_proposal(
        schedule.schedule_id,
        proposal.proposal_id,
    )

    return schedule, proposal


def approve_all(store, schedule, proposal):
    for move in proposal.moves:
        store.record_decision(
            schedule.schedule_id,
            proposal.proposal_id,
            move.participant_id,
            "approved",
        )


def test_schedule_persistence(store):
    schedule = load_schedule()
    store.create_schedule(schedule)

    loaded, revision = store.get_schedule(schedule.schedule_id)

    assert loaded == schedule
    assert revision == 0


def test_duplicate_schedule_rejected(store):
    schedule = load_schedule()
    store.create_schedule(schedule)

    with pytest.raises(ConflictError):
        store.create_schedule(schedule)


def test_commit_requires_all_approvals(store):
    schedule, proposal = setup_proposal(store)

    with pytest.raises(ConflictError):
        store.commit_exchange(
            schedule.schedule_id,
            proposal.proposal_id,
            now=DEMO_TIME,
        )


def test_rejection_prevents_exchange(store):
    schedule, proposal = setup_proposal(store)

    record = store.record_decision(
        schedule.schedule_id,
        proposal.proposal_id,
        proposal.moves[0].participant_id,
        "rejected",
    )

    assert record["status"] == "rejected"

    with pytest.raises(ConflictError):
        store.commit_exchange(
            schedule.schedule_id,
            proposal.proposal_id,
            now=DEMO_TIME,
        )


def test_atomic_exchange(store):
    schedule, proposal = setup_proposal(store)
    approve_all(store, schedule, proposal)

    updated = store.commit_exchange(
        schedule.schedule_id,
        proposal.proposal_id,
        now=DEMO_TIME,
    )

    assignments = {a.appointment_id: a.slot.slot_id for a in updated.appointments}

    assert assignments == {
        "A1": "S3",
        "A2": "S1",
        "A3": "S2",
    }

    assert all(a.version == 1 for a in updated.appointments)
    assert not any(a.is_disrupted for a in updated.appointments)

    saved, revision = store.get_schedule(schedule.schedule_id)

    assert saved == updated
    assert revision == 1

    record = store.get_proposal(
        schedule.schedule_id,
        proposal.proposal_id,
    )

    assert record["status"] == "committed"


def test_stale_proposal_rejected(store):
    schedule = load_schedule()

    schedule.appointments[0].earliest_start = schedule.appointments[1].slot.starts_at

    store.create_schedule(schedule)

    proposals = recommend_exchanges(schedule)
    first, second = proposals[:2]

    for proposal in (first, second):
        store.create_proposal(
            schedule.schedule_id,
            proposal.proposal_id,
        )

        approve_all(store, schedule, proposal)

    store.commit_exchange(
        schedule.schedule_id,
        first.proposal_id,
        now=DEMO_TIME,
    )

    with pytest.raises(ConflictError):
        store.commit_exchange(
            schedule.schedule_id,
            second.proposal_id,
            now=DEMO_TIME,
        )
