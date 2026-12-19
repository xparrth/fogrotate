
import base64
import json
from pathlib import Path

from backend.handler import lambda_handler


def make_event(method, path, body=None):
    return {
        "version": "2.0",
        "rawPath": path,
        "requestContext": {
            "http": {
                "method": method,
            }
        },
        "body": body,
        "isBase64Encoded": False,
    }


def load_fixture():
    root = Path(__file__).resolve().parents[1]

    return (
        root / "fixtures/fog_disruption.json"
    ).read_text()


def test_health_endpoint():
    event = make_event("GET", "/api/v1/health")

    result = lambda_handler(event, None)
    body = json.loads(result["body"])

    assert result["statusCode"] == 200
    assert body["status"] == "healthy"


def test_recommendations_endpoint():
    event = make_event(
        "POST",
        "/api/v1/recommendations",
        load_fixture(),
    )

    result = lambda_handler(event, None)
    body = json.loads(result["body"])

    assert result["statusCode"] == 200
    assert body["proposal_count"] == 1
    assert body["disrupted_count"] == 1
    assert body["proposals"][0]["recovered_count"] == 1


def test_invalid_json():
    event = make_event(
        "POST",
        "/api/v1/recommendations",
        "invalid json",
    )

    result = lambda_handler(event, None)

    assert result["statusCode"] == 400


def test_invalid_schedule():
    event = make_event(
        "POST",
        "/api/v1/recommendations",
        "{}",
    )

    result = lambda_handler(event, None)

    assert result["statusCode"] == 422


def test_unknown_endpoint():
    event = make_event("GET", "/unknown")

    result = lambda_handler(event, None)

    assert result["statusCode"] == 404


def test_unsupported_method():
    event = make_event("DELETE", "/api/v1/health")

    result = lambda_handler(event, None)

    assert result["statusCode"] == 405


def test_missing_body():
    event = make_event(
        "POST",
        "/api/v1/recommendations",
    )

    result = lambda_handler(event, None)

    assert result["statusCode"] == 400


def test_base64_encoded_request():
    event = make_event(
        "POST",
        "/api/v1/recommendations",
        base64.b64encode(
            load_fixture().encode()
        ).decode(),
    )

    event["isBase64Encoded"] = True

    result = lambda_handler(event, None)

    assert result["statusCode"] == 200


def test_request_size_limit():
    data = json.loads(load_fixture())
    data["padding"] = "x" * (513 * 1024)

    event = make_event(
        "POST",
        "/api/v1/recommendations",
        json.dumps(data),
    )

    result = lambda_handler(event, None)

    assert result["statusCode"] == 413

    body = json.loads(result["body"])
    assert body["error"]["code"] == "BODY_TOO_LARGE"
