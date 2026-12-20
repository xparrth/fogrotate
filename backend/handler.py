import base64
import binascii
import json
import os
from dataclasses import asdict

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import ValidationError

from backend.demo_api import handle_demo
from backend.matching_engine import recommend_exchanges
from backend.models import MAX_REQUEST_BYTES, Schedule
from backend.weather import get_forecast
from backend.weather_archive import history, snapshot

MAX_BODY_BYTES = MAX_REQUEST_BYTES
MAX_PROPOSALS = 20


def response(status_code: int, body: dict) -> dict:
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
        },
        "body": json.dumps(body),
    }


def error(status_code: int, code: str, message: str) -> dict:
    return response(
        status_code,
        {
            "error": {
                "code": code,
                "message": message,
            }
        },
    )


def recommendations(event: dict) -> dict:
    body = event.get("body")

    if not isinstance(body, str):
        return error(400, "MISSING_BODY", "Request body is required")

    if len(body.encode("utf-8")) > MAX_BODY_BYTES * 2:
        return error(413, "BODY_TOO_LARGE", "Request is too large")

    if event.get("isBase64Encoded"):
        try:
            body = base64.b64decode(body, validate=True).decode("utf-8")
        except (binascii.Error, UnicodeError):
            return error(400, "INVALID_ENCODING", "Invalid request encoding")

    if len(body.encode("utf-8")) > MAX_BODY_BYTES:
        return error(413, "BODY_TOO_LARGE", "Request is too large")

    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return error(400, "INVALID_JSON", "Request body must be valid JSON")

    try:
        schedule = Schedule.model_validate(data)
    except ValidationError as exc:
        return response(
            422,
            {
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Invalid schedule",
                    "details": exc.errors(
                        include_url=False,
                        include_context=False,
                        include_input=False,
                    ),
                }
            },
        )

    proposals = recommend_exchanges(schedule)

    return response(
        200,
        {
            "schedule_id": schedule.schedule_id,
            "appointment_count": len(schedule.appointments),
            "disrupted_count": sum(a.is_disrupted for a in schedule.appointments),
            "proposal_count": len(proposals),
            "proposals": [asdict(proposal) for proposal in proposals[:MAX_PROPOSALS]],
            "truncated": len(proposals) > MAX_PROPOSALS,
        },
    )



def lambda_handler(event: dict, context) -> dict:
    method = (
        event.get("requestContext", {})
        .get("http", {})
        .get("method")
    )

    path = event.get("rawPath")

    # Route demo requests to the database-backed API.
    if isinstance(path, str) and path.startswith("/api/v1/demo/"):
        status, body = handle_demo(event, method, path)
        return response(status, body)

    if path == "/api/v1/weather" and method == "GET":
        try:
            forecast = get_forecast()
            try:
                snapshot(forecast)
            except (ClientError, BotoCoreError, KeyError):
                pass  # Weather remains available even when history storage is down.
            return response(200, forecast)
        except (OSError, ValueError, TypeError, AttributeError):
            return error(503, "FORECAST_UNAVAILABLE", "Live weather forecast is unavailable. Try again shortly.")

    if path == "/api/v1/weather/history" and method == "GET":
        try:
            return response(200, history())
        except (ClientError, BotoCoreError, KeyError):
            return error(503, "HISTORY_UNAVAILABLE", "Forecast history is unavailable")

    if path == "/api/v1/ready" and method == "GET":
        try:
            client = boto3.client("dynamodb", endpoint_url=os.getenv("FOGROTATE_DYNAMODB_ENDPOINT") or None)
            client.describe_table(TableName=os.environ["FOGROTATE_TABLE"])
            return response(200, {"status": "ready"})
        except (ClientError, BotoCoreError, KeyError):
            return error(503, "DATABASE_UNAVAILABLE", "Database is not ready")

    if path == "/api/v1/health" and method == "GET":
        return response(
            200,
            {
                "status": "healthy",
                "service": "fogrotate",
                "version": "1.0.0",
            },
        )

    if path == "/api/v1/recommendations" and method == "POST":
        return recommendations(event)

    if path in ("/api/v1/health", "/api/v1/ready", "/api/v1/recommendations", "/api/v1/weather", "/api/v1/weather/history"):
        return error(
            405,
            "METHOD_NOT_ALLOWED",
            "Unsupported HTTP method",
        )

    return error(404, "NOT_FOUND", "Endpoint not found")
