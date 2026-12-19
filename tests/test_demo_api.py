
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
