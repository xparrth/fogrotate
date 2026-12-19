import base64
import binascii
import json
from dataclasses import asdict

from pydantic import ValidationError

from backend.demo_api import handle_demo
from backend.matching_engine import recommend_exchanges
from backend.models import MAX_SLOTS, Schedule

MAX_BODY_BYTES = 64 * 1024
MAX_APPOINTMENTS = MAX_SLOTS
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

    if isinstance(data, dict):
        appointments = data.get("appointments")

        if isinstance(appointments, list) and len(appointments) > MAX_APPOINTMENTS:
            return error(
                422,
                "SCHEDULE_TOO_LARGE",
                f"Maximum {MAX_APPOINTMENTS} appointments allowed",
            )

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

    if path in ("/api/v1/health", "/api/v1/recommendations"):
        return error(
            405,
            "METHOD_NOT_ALLOWED",
            "Unsupported HTTP method",
        )

    return error(404, "NOT_FOUND", "Endpoint not found")
