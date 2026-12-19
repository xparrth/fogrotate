
import json

import boto3
import pytest
from moto import mock_aws

from backend.handler import lambda_handler


@pytest.fixture
def demo_environment(monkeypatch):
    monkeypatch.setenv("FOGROTATE_TABLE", "fogrotate")
    monkeypatch.setenv("AWS_DEFAULT_REGION", "ap-south-1")

    with mock_aws():
        client = boto3.client("dynamodb")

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

        yield


def call(method, path, token=None, body=None):
    event = {
        "rawPath": path,
        "requestContext": {
            "http": {"method": method}
        },
        "headers": (
            {"authorization": f"Bearer {token}"}
            if token else {}
        ),
        "body": json.dumps(body) if body is not None else None,
    }

    result = lambda_handler(event, None)

    return result["statusCode"], json.loads(result["body"])


def start_session():
    status, data = call("POST", "/api/v1/demo/sessions")

    assert status == 201

    return data


def test_complete_demo_workflow(demo_environment):
    session = start_session()

    token = session["session_token"]
    proposal = session["recommendations"][0]
    proposal_id = proposal["proposal_id"]

    status, data = call(
        "POST",
        "/api/v1/demo/proposals",
        token,
        {"proposal_id": proposal_id},
    )

    assert status == 201
    assert data["status"] == "pending"

    for move in proposal["moves"]:
        status, data = call(
            "POST",
            "/api/v1/demo/decisions",
            token,
            {
                "proposal_id": proposal_id,
                "participant_id": move["participant_id"],
                "decision": "approved",
            },
        )

        assert status == 200

    assert data["status"] == "approved"

    status, data = call(
        "POST",
        "/api/v1/demo/commit",
        token,
        {"proposal_id": proposal_id},
    )

    assert status == 200
    assert data["disrupted_count"] == 0
    assert data["exchange"]["status"] == "committed"


def test_missing_token(demo_environment):
    status, _ = call("GET", "/api/v1/demo/session")

    assert status == 401


def test_session_isolation(demo_environment):
    first = start_session()
    second = start_session()

    proposal_id = first["recommendations"][0]["proposal_id"]

    status, _ = call(
        "POST",
        "/api/v1/demo/proposals",
        second["session_token"],
        {"proposal_id": proposal_id},
    )

    assert status == 409


def test_rejected_proposal(demo_environment):
    session = start_session()
    token = session["session_token"]

    proposal = session["recommendations"][0]
    proposal_id = proposal["proposal_id"]

    call(
        "POST",
        "/api/v1/demo/proposals",
        token,
        {"proposal_id": proposal_id},
    )

    status, data = call(
        "POST",
        "/api/v1/demo/decisions",
        token,
        {
            "proposal_id": proposal_id,
            "participant_id": proposal["moves"][0]["participant_id"],
            "decision": "rejected",
        },
    )

    assert status == 200
    assert data["status"] == "rejected"

    status, _ = call(
        "POST",
        "/api/v1/demo/commit",
        token,
        {"proposal_id": proposal_id},
    )

    assert status == 409


def test_local_endpoint_passed_to_dynamodb(monkeypatch, demo_environment):
    from unittest.mock import patch

    monkeypatch.setenv("FOGROTATE_DYNAMODB_ENDPOINT", "http://dynamodb:8000")
    client = boto3.client("dynamodb")
    with patch("backend.demo_api.boto3.client", return_value=client) as factory:
        session = start_session()
        assert session["disrupted_count"] == 1
        factory.assert_called_once_with(
            "dynamodb", endpoint_url="http://dynamodb:8000"
        )


@pytest.mark.parametrize(
    "delay,expected_moves,disrupted",
    [(0, 0, 0), (20, 2, 1), (40, 3, 1), (60, 0, 1)],
)
def test_reported_arrival_controls_recovery(demo_environment, delay, expected_moves, disrupted):
    status, session = call("POST", "/api/v1/demo/sessions", body={"arrival_delay_minutes": delay})
    assert status == 201
    assert session["disrupted_count"] == disrupted
    proposals = session["recommendations"]
    assert (len(proposals[0]["moves"]) if proposals else 0) == expected_moves
    slots_before = [a["slot"]["slot_id"] for a in session["schedule"]["appointments"]]
    assert len(set(slots_before)) == 3
    if not proposals:
        return
    token = session["session_token"]
    pid = proposals[0]["proposal_id"]
    assert call("POST", "/api/v1/demo/proposals", token, {"proposal_id": pid})[0] == 201
    assert call("POST", "/api/v1/demo/commit", token, {"proposal_id": pid})[0] == 409
    for move in proposals[0]["moves"]:
        assert call("POST", "/api/v1/demo/decisions", token, {
            "proposal_id": pid,
            "participant_id": move["participant_id"],
            "decision": "approved",
        })[0] == 200
    status, committed = call("POST", "/api/v1/demo/commit", token, {"proposal_id": pid})
    assert status == 200
    assert committed["disrupted_count"] == 0
    status, saved = call("GET", "/api/v1/demo/session", token)
    assert status == 200
    assert saved["revision"] == 1
    assert saved["schedule"] == committed["schedule"]
    slots_after = [a["slot"]["slot_id"] for a in saved["schedule"]["appointments"]]
    assert sorted(slots_after) == sorted(slots_before)


@pytest.mark.parametrize("delay", [-20, 15, 80, True, "40", None])
def test_invalid_reported_arrival(demo_environment, delay):
    status, _ = call("POST", "/api/v1/demo/sessions", body={"arrival_delay_minutes": delay})
    assert status == 400


def test_scoped_student_review(demo_environment):
    session = start_session()
    admin = session["session_token"]
    pid = session["recommendations"][0]["proposal_id"]
    status, proposal = call("POST", "/api/v1/demo/proposals", admin, {"proposal_id": pid})
    assert status == 201
    invites = proposal["invitations"]
    assert len(invites) == 3
    assert len(set(invites.values())) == 3
    first = next(iter(invites))
    student_token = invites[first]
    status, view = call("GET", "/api/v1/demo/review", student_token)
    assert status == 200
    assert view["participant_id"] == first
    assert "invitations" not in view and "decisions" not in view
    assert call("GET", "/api/v1/demo/session", student_token)[0] == 401
    assert call("POST", "/api/v1/demo/commit", student_token, {"proposal_id": pid})[0] == 401
    assert call("POST", "/api/v1/demo/review", student_token, {
        "participant_id": "P2", "decision": "approved",
    })[0] == 400
    assert call("GET", "/api/v1/demo/review", student_token[:-43] + "A" * 43)[0] == 401
    for invite in invites.values():
        assert call("POST", "/api/v1/demo/review", invite, {"decision": "approved"})[0] == 200
    assert call("POST", "/api/v1/demo/commit", admin, {"proposal_id": pid})[0] == 200
    status, view = call("GET", "/api/v1/demo/review", student_token)
    assert status == 200
    assert view["proposal_status"] == "committed"
    assert view["decision"] == "approved"


def test_student_rejection_prevents_commit(demo_environment):
    session = start_session()
    admin = session["session_token"]
    pid = session["recommendations"][0]["proposal_id"]
    _, proposal = call("POST", "/api/v1/demo/proposals", admin, {"proposal_id": pid})
    token = next(iter(proposal["invitations"].values()))
    assert call("POST", "/api/v1/demo/review", token, {"decision": "rejected"})[0] == 200
    assert call("POST", "/api/v1/demo/commit", admin, {"proposal_id": pid})[0] == 409
