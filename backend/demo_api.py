
import base64
import hashlib
import json
import logging
import os
import re
import secrets
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

from backend.database import (
    ConflictError,
    DynamoStore,
    RecordNotFoundError,
)
from backend.matching_engine import recommend_exchanges
from backend.models import Schedule

logger = logging.getLogger(__name__)
DEMO_TIME = datetime(2026, 12, 20, 2, 30, tzinfo=UTC)


class DemoError(Exception):
    def __init__(self, status, code, message):
        self.status = status
        self.code = code
        super().__init__(message)


def session_id_from_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def authenticated_session(event: dict) -> str:
    headers = {
        key.lower(): value
        for key, value in (event.get("headers") or {}).items()
    }

    authorization = headers.get("authorization", "")

    if not authorization.startswith("Bearer "):
        raise DemoError(401, "UNAUTHORIZED", "Session token required")

    token = authorization[7:]

    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise DemoError(401, "UNAUTHORIZED", "Invalid session token")

    return session_id_from_token(token)


def parse_body(event: dict) -> dict:
    body = event.get("body")

    if not isinstance(body, str):
        raise DemoError(400, "INVALID_BODY", "JSON body required")

    if len(body) > 16384:
        raise DemoError(413, "BODY_TOO_LARGE", "Request is too large")

    try:
        if event.get("isBase64Encoded"):
            body = base64.b64decode(
                body, validate=True
            ).decode("utf-8")

        data = json.loads(body)
    except (ValueError, UnicodeError):
        raise DemoError(400, "INVALID_JSON", "Invalid JSON body") from None

    if not isinstance(data, dict):
        raise DemoError(400, "INVALID_BODY", "JSON object required")

    return data


def validate_proposal_id(value) -> str:
    if not isinstance(value, str) or not re.fullmatch(
        r"[a-f0-9]{64}", value
    ):
        raise DemoError(400, "INVALID_PROPOSAL", "Invalid proposal ID")

    return value


def proposal_view(record: dict) -> dict:
    return {
        "proposal": json.loads(record["proposal_json"]),
        "status": record["status"],
        "decisions": record["decisions"],
        "revision": int(record["revision"]),
    }


def session_view(store: DynamoStore, schedule_id: str) -> dict:
    schedule, revision = store.get_schedule(schedule_id)

    proposals = recommend_exchanges(schedule)

    return {
        "mode": "simulation",
        "simulated_time": DEMO_TIME.isoformat(),
        "schedule": schedule.model_dump(mode="json"),
        "revision": revision,
        "disrupted_count": sum(
            appointment.is_disrupted
            for appointment in schedule.appointments
        ),
        "recommendations": [
            asdict(proposal)
            for proposal in proposals[:20]
        ],
    }


def create_session(store: DynamoStore) -> dict:
    token = secrets.token_urlsafe(32)
    schedule_id = session_id_from_token(token)

    root = Path(__file__).resolve().parents[1]

    schedule = Schedule.model_validate_json(
        (root / "fixtures/fog_disruption.json").read_text()
    )

    schedule = schedule.model_copy(
        update={"schedule_id": schedule_id}
    )

    store.create_schedule(schedule)

    return {
        "session_token": token,
        **session_view(store, schedule_id),
    }


def handle_demo(event: dict, method: str, path: str):
    try:
        store = DynamoStore(
            boto3.client(
                "dynamodb",
                endpoint_url=os.getenv("FOGROTATE_DYNAMODB_ENDPOINT") or None,
            ),
            os.environ["FOGROTATE_TABLE"],
        )

        if method == "POST" and path == "/api/v1/demo/sessions":
            return 201, create_session(store)

        schedule_id = authenticated_session(event)

        if method == "GET" and path == "/api/v1/demo/session":
            return 200, session_view(store, schedule_id)

        if method == "GET" and path == "/api/v1/demo/proposal":
            query = event.get("queryStringParameters") or {}

            proposal_id = validate_proposal_id(
                query.get("proposal_id")
            )

            record = store.get_proposal(schedule_id, proposal_id)

            return 200, proposal_view(record)

        if method == "POST":
            data = parse_body(event)

            proposal_id = validate_proposal_id(
                data.get("proposal_id")
            )

            if path == "/api/v1/demo/proposals":
                record = store.create_proposal(
                    schedule_id, proposal_id
                )

                return 201, proposal_view(record)

            if path == "/api/v1/demo/decisions":
                participant_id = data.get("participant_id")
                decision = data.get("decision")

                if not isinstance(participant_id, str):
                    raise DemoError(
                        400,
                        "INVALID_PARTICIPANT",
                        "Participant ID required",
                    )

                record = store.record_decision(
                    schedule_id,
                    proposal_id,
                    participant_id,
                    decision,
                )

                return 200, proposal_view(record)

            if path == "/api/v1/demo/commit":
                store.commit_exchange(
                    schedule_id,
                    proposal_id,
                    now=DEMO_TIME,
                )

                record = store.get_proposal(
                    schedule_id, proposal_id
                )

                return 200, {
                    **session_view(store, schedule_id),
                    "exchange": proposal_view(record),
                }

        raise DemoError(404, "NOT_FOUND", "Endpoint not found")

    except DemoError as exc:
        return exc.status, {
            "error": {
                "code": exc.code,
                "message": str(exc),
            }
        }

    except RecordNotFoundError as exc:
        return 404, {
            "error": {
                "code": "NOT_FOUND",
                "message": str(exc),
            }
        }

    except ConflictError as exc:
        return 409, {
            "error": {
                "code": "CONFLICT",
                "message": str(exc),
            }
        }

    except ValueError:
        return 400, {
            "error": {
                "code": "INVALID_REQUEST",
                "message": "Invalid request parameters",
            }
        }

    except ClientError as exc:
        logger.error(
            "DynamoDB operation failed: %s",
            exc.response["Error"]["Code"],
        )

        return 503, {
            "error": {
                "code": "DATABASE_UNAVAILABLE",
                "message": "Database temporarily unavailable",
            }
        }
