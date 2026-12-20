
import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
from dataclasses import asdict
from datetime import UTC, datetime, timedelta
from pathlib import Path

import boto3
from botocore.exceptions import ClientError
from pydantic import ValidationError

from backend.database import (
    ConflictError,
    DynamoStore,
    RecordNotFoundError,
)
from backend.matching_engine import recommend_exchanges
from backend.models import MAX_REQUEST_BYTES, Appointment, Schedule
from backend.travel import EstimateThrottled, EstimateUnavailable, get_estimate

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

    if len(body.encode("utf-8")) > MAX_REQUEST_BYTES * 2:
        raise DemoError(413, "BODY_TOO_LARGE", "Request is too large")

    try:
        if event.get("isBase64Encoded"):
            body = base64.b64decode(
                body, validate=True
            ).decode("utf-8")

        if len(body.encode("utf-8")) > MAX_REQUEST_BYTES:
            raise DemoError(413, "BODY_TOO_LARGE", "Request is too large")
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


def proposal_view(record: dict, store=None, schedule_id=None) -> dict:
    status = record["status"]
    if store and status in ("pending", "approved"):
        current = store.schedule_record(schedule_id)
        if current.get("mode") == "workspace":
            try:
                store.proposal_schedule(record, Schedule.model_validate_json(current["document"]), datetime.now(UTC))
            except (ConflictError, ValidationError):
                status = "expired"
    return {
        "proposal": json.loads(record["proposal_json"]),
        "status": status,
        "decisions": record["decisions"],
        "revision": int(record["revision"]),
        "created_at": record.get("created_at"),
        "committed_at": record.get("committed_at"),
        "decision_audit": record.get("decision_audit", {}),
    }


def session_view(store: DynamoStore, schedule_id: str, offset: int = 0) -> dict:
    record = store.schedule_record(schedule_id)
    schedule = Schedule.model_validate_json(record["document"])
    revision = int(record["revision"])
    mode = record.get("mode", "simulation")
    proposals = recommend_exchanges(schedule, datetime.now(UTC) if mode == "workspace" else None)
    if mode == "workspace" and proposals:
        rejected = store.rejected_proposals(schedule_id, revision)
        proposals = [p for p in proposals if p.proposal_id not in rejected]

    return {
        "mode": mode,
        "simulated_time": DEMO_TIME.isoformat() if mode == "simulation" else None,
        "schedule": schedule.model_dump(mode="json"),
        "revision": revision,
        "booking_history": record.get("booking_history", []),
        "disrupted_count": sum(
            appointment.is_disrupted
            for appointment in schedule.appointments
        ),
        "proposal_count": len(proposals),
        "recommendations_offset": offset,
        "recommendations_next": offset + 30 if offset + 30 < len(proposals) else None,
        "recommendations": [
            asdict(proposal)
            for proposal in proposals[offset:offset+30]
        ],
    }


def create_session(store: DynamoStore, arrival_delay_minutes: int = 40) -> dict:
    token = secrets.token_urlsafe(32)
    schedule_id = session_id_from_token(token)

    root = Path(__file__).resolve().parents[1]

    schedule = Schedule.model_validate_json(
        (root / "fixtures/fog_disruption.json").read_text()
    )

    # The demo models a reported arrival, not a weather-derived prediction.
    # Preserve the same booked slots; only the first student's window changes.
    first = schedule.appointments[0]
    arrival = first.slot.starts_at + timedelta(minutes=arrival_delay_minutes)
    first.earliest_start = arrival
    first.latest_start = max(arrival, schedule.appointments[-1].slot.starts_at)
    schedule.schedule_id = schedule_id
    schedule = Schedule.model_validate(schedule.model_dump())

    store.create_schedule(schedule)

    return {
        "session_token": token,
        **session_view(store, schedule_id),
    }


def create_workspace(store: DynamoStore) -> dict:
    token = secrets.token_urlsafe(32)
    schedule_id = session_id_from_token(token)
    booking_secret = secrets.token_urlsafe(32)
    store.create_schedule(
        Schedule(schedule_id=schedule_id, appointments=[]),
        mode="workspace",
        booking_hash=hashlib.sha256(booking_secret.encode()).hexdigest(),
    )
    return {
        "session_token": token,
        "booking_token": f"{schedule_id}.{booking_secret}",
        **session_view(store, schedule_id),
    }


def workspace_record(store: DynamoStore, schedule_id: str) -> tuple[dict, Schedule]:
    record = store.schedule_record(schedule_id)
    if record.get("mode") != "workspace":
        raise DemoError(403, "WORKSPACE_REQUIRED", "Open a custom workspace first")
    return record, Schedule.model_validate_json(record["document"])


def capability(event: dict) -> tuple[str, str]:
    headers = {key.lower(): value for key, value in (event.get("headers") or {}).items()}
    match = re.fullmatch(r"Bearer ([a-f0-9]{64})\.([A-Za-z0-9_-]{43})", headers.get("authorization", ""))
    if not match:
        raise DemoError(401, "INVALID_LINK", "A valid access link is required")
    return match[1], hashlib.sha256(match[2].encode()).hexdigest()


def public_booking(store: DynamoStore, event: dict, method: str, retries: int = 2) -> tuple[int, dict]:
    schedule_id, digest = capability(event)
    record, schedule = workspace_record(store, schedule_id)
    if not hmac.compare_digest(record.get("booking_hash") or "", digest):
        raise DemoError(401, "INVALID_LINK", "Invalid booking link")
    slots = sorted((slot for slot in schedule.available_slots if slot.starts_at > datetime.now(UTC)),
                   key=lambda slot: (slot.starts_at, slot.resource_id))
    if method == "GET":
        return 200, {"available_slots": [slot.model_dump(mode="json") for slot in slots]}
    if method != "POST":
        raise DemoError(405, "METHOD_NOT_ALLOWED", "Unsupported method")
    data = parse_body(event)
    name = data.get("student_name")
    allow = data.get("allow_exchange", False)
    student_id = data.get("student_id")
    if student_id is not None and (not isinstance(student_id, str) or not 1 <= len(student_id.strip()) <= 80):
        raise DemoError(400, "INVALID_BOOKING", "Enter a valid student ID")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80 or type(allow) is not bool:
        raise DemoError(400, "INVALID_BOOKING", "Enter a name and exchange preference")
    slot = next((slot for slot in slots if slot.slot_id == data.get("slot_id")), None)
    if slot is None:
        raise ConflictError("Slot is no longer available")
    identity = student_id.strip() if student_id else name.strip().casefold()
    if any((a.student_id or a.student_name or "").strip().casefold() == identity.casefold()
           and a.slot.service_id.strip().casefold() == slot.service_id.strip().casefold()
           and a.slot.starts_at > datetime.now(UTC) for a in schedule.appointments):
        raise ConflictError("An appointment for this student and service already exists")
    participant = secrets.token_hex(12)
    secret = secrets.token_urlsafe(32)
    appointment = Appointment(
        appointment_id=secrets.token_hex(12),
        participant_id=participant,
        student_name=name.strip(),
        student_id=identity,
        travel_zone=data.get("travel_zone"),
        travel_via=data.get("travel_via"),
        travel_destination=data.get("travel_destination"),
        travel_minutes=data.get("travel_minutes", 60),
        slot=slot,
        earliest_start=slot.starts_at,
        latest_start=slot.starts_at,
        allow_exchange=allow,
    )
    schedule.available_slots = [item for item in schedule.available_slots if item.slot_id != slot.slot_id]
    schedule.appointments.append(appointment)
    hashes = dict(record.get("student_hashes", {}))
    hashes[participant] = hashlib.sha256(secret.encode()).hexdigest()
    try:
        saved = store.replace_schedule(schedule, record, hashes)
    except ConflictError:
        if retries and int(store.schedule_record(schedule_id)["revision"]) != int(record["revision"]):
            return public_booking(store, event, method, retries-1)
        raise
    appointment = next(a for a in saved.appointments if a.participant_id == participant)
    return 201, {"access_token": f"{schedule_id}.{secret}", "appointment": appointment.model_dump(mode="json")}


def student_portal(store: DynamoStore, event: dict, method: str) -> tuple[int, dict]:
    schedule_id, digest = capability(event)
    record, schedule = workspace_record(store, schedule_id)
    participant = next(
        (key for key, value in record.get("student_hashes", {}).items()
         if hmac.compare_digest(value, digest)), None
    )
    if participant is None:
        raise DemoError(401, "INVALID_LINK", "Invalid or revoked student link")
    appointment = next(a for a in schedule.appointments if a.participant_id == participant)
    if method == "POST":
        data = parse_body(event)
        if data.get("cancel") is True:
            if type(data.get("version")) is not int or data["version"] != appointment.version:
                raise ConflictError("Appointment changed; reload before cancelling")
            if appointment.slot.starts_at <= datetime.now(UTC):
                raise ConflictError("Appointment already started")
            schedule.appointments = [a for a in schedule.appointments if a.participant_id != participant]
            schedule.available_slots.append(appointment.slot)
            store.replace_schedule(schedule, record)
            return 200, {"cancelled": True}
        if not {"earliest_start", "latest_start", "allow_exchange", "version"} <= set(data) or set(data) - {"earliest_start", "latest_start", "allow_exchange", "version", "travel_zone", "travel_via", "travel_destination", "travel_minutes"}:
            raise DemoError(400, "INVALID_REPORT", "Provide your availability and exchange preference")
        if type(data["allow_exchange"]) is not bool:
            raise DemoError(400, "INVALID_REPORT", "Invalid exchange preference")
        version = data.pop("version", None)
        if type(version) is not int or version != appointment.version:
            raise ConflictError("Appointment changed; reload before saving")
        updated = Appointment.model_validate({**appointment.model_dump(), **data})
        schedule.appointments = [
            updated if a.participant_id == participant else a for a in schedule.appointments
        ]
        saved = store.replace_schedule(schedule, record)
        appointment = next(a for a in saved.appointments if a.participant_id == participant)
    elif method != "GET":
        raise DemoError(405, "METHOD_NOT_ALLOWED", "Unsupported method")
    return 200, {"appointment": appointment.model_dump(mode="json")}


def student_review(store: DynamoStore, event: dict, method: str) -> tuple[int, dict]:
    headers = {key.lower(): value for key, value in (event.get("headers") or {}).items()}
    auth = headers.get("authorization", "")
    match = re.fullmatch(r"Bearer ([a-f0-9]{64})\.([a-f0-9]{64})\.([A-Za-z0-9_-]{43})", auth)
    if not match:
        raise DemoError(401, "INVALID_INVITE", "Valid student invite required")
    schedule_id, proposal_id, secret = match.groups()
    record = store.get_proposal(schedule_id, proposal_id)
    schedule, _ = store.get_schedule(schedule_id)
    digest = hashlib.sha256(secret.encode()).hexdigest()
    participant = next(
        (key for key, value in record.get("invitation_hashes", {}).items()
         if hmac.compare_digest(value, digest)),
        None,
    )
    if participant is None:
        raise DemoError(401, "INVALID_INVITE", "Invalid student invite")
    if method == "POST":
        data = parse_body(event)
        if set(data) != {"decision"} or data["decision"] not in ("approved", "rejected"):
            raise DemoError(400, "INVALID_DECISION", "Choose approve or decline")
        record = store.record_decision(schedule_id, proposal_id, participant, data["decision"])
    elif method != "GET":
        raise DemoError(404, "NOT_FOUND", "Endpoint not found")
    move = next(
        move for move in json.loads(record["proposal_json"])["moves"]
        if move["participant_id"] == participant
    )
    return 200, {
        "participant_id": participant,
        "student_name": next((a.student_name for a in schedule.appointments if a.participant_id == participant), None),
        "from_start": move["from_start"],
        "to_start": move["to_start"],
        "decision": record["decisions"][participant],
        "proposal_status": proposal_view(record, store, schedule_id)["status"],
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
            data = parse_body(event) if event.get("body") else {}
            if data == {"workspace": True}:
                return 201, create_workspace(store)
            delay = data.get("arrival_delay_minutes", 40)
            if type(delay) is not int or delay not in (0, 20, 40, 60):
                raise DemoError(
                    400, "INVALID_ARRIVAL", "Arrival delay must be 0, 20, 40 or 60 minutes"
                )
            if set(data) - {"arrival_delay_minutes"}:
                raise DemoError(400, "INVALID_BODY", "Unexpected session fields")
            return 201, create_session(store, delay)

        if path == "/api/v1/demo/review":
            return student_review(store, event, method)
        if path == "/api/v1/demo/booking":
            return public_booking(store, event, method)
        if path == "/api/v1/demo/student-travel":
            if method != "POST":
                raise DemoError(405, "METHOD_NOT_ALLOWED", "Unsupported method")
            _, view = student_portal(store, event, "GET")
            try:
                return 200, get_estimate(Appointment.model_validate(view["appointment"]))
            except EstimateThrottled as exc:
                raise DemoError(429, "ESTIMATE_THROTTLED", str(exc)) from exc
            except EstimateUnavailable as exc:
                raise DemoError(503, "ESTIMATE_UNAVAILABLE", str(exc)) from exc
            except (OSError, ValueError, KeyError, IndexError, TypeError, ClientError) as exc:
                raise DemoError(503, "ESTIMATE_UNAVAILABLE", "Driving estimate provider unavailable") from exc

        if path == "/api/v1/demo/student":
            return student_portal(store, event, method)

        schedule_id = authenticated_session(event)

        if method == "GET" and path == "/api/v1/demo/session":
            offset = int((event.get("queryStringParameters") or {}).get("offset", "0"))
            if offset < 0:
                raise DemoError(400, "INVALID_OFFSET", "Invalid recommendation page")
            return 200, session_view(store, schedule_id, offset)

        if method == "GET" and path == "/api/v1/demo/proposal":
            query = event.get("queryStringParameters") or {}

            proposal_id = validate_proposal_id(
                query.get("proposal_id")
            )

            record = store.get_proposal(schedule_id, proposal_id)

            return 200, proposal_view(record, store, schedule_id)

        if method == "GET" and path == "/api/v1/demo/history":
            records = sorted(store.history(schedule_id), key=lambda p: p.get("created_at", ""), reverse=True)
            offset = max(0, int((event.get("queryStringParameters") or {}).get("offset", "0")))
            return 200, {"proposals": [proposal_view(p, store, schedule_id) for p in records[offset:offset+50]],
                         "next_offset": offset+50 if offset+50 < len(records) else None}

        if method == "POST" and path == "/api/v1/demo/schedule":
            data = parse_body(event)
            record, previous = workspace_record(store, schedule_id)
            if type(data.get("revision")) is not int or data["revision"] != int(record["revision"]):
                raise ConflictError("Schedule changed; refresh before editing")
            if set(data) != {"revision", "appointments", "available_slots"}:
                raise DemoError(400, "INVALID_SCHEDULE", "Provide appointments and available slots")
            if not isinstance(data["appointments"], list) or not isinstance(data["available_slots"], list):
                raise DemoError(400, "INVALID_SCHEDULE", "Expected appointment and slot lists")
            schedule = Schedule.model_validate({
                "schedule_id": schedule_id,
                "appointments": data["appointments"],
                "available_slots": data["available_slots"],
            })
            if any(not a.student_name or not a.student_name.strip() for a in schedule.appointments):
                raise DemoError(400, "INVALID_SCHEDULE", "Every booking needs a student name")
            existing = {s.slot_id: s for s in previous.available_slots + [a.slot for a in previous.appointments]}
            for current in schedule.available_slots + [a.slot for a in schedule.appointments]:
                if current.starts_at <= datetime.now(UTC) and existing.get(current.slot_id) != current:
                    raise DemoError(422, "PAST_SLOT", "New or changed appointments must be in the future")
            store.replace_schedule(schedule, record)
            return 200, session_view(store, schedule_id)

        if method == "POST" and path == "/api/v1/demo/booking-link":
            data = parse_body(event)
            record, _ = workspace_record(store, schedule_id)
            if data.get("revision") != int(record["revision"]):
                raise ConflictError("Schedule changed; refresh first")
            secret = secrets.token_urlsafe(32)
            revision = int(record["revision"])
            record.update(booking_hash=hashlib.sha256(secret.encode()).hexdigest(), revision=revision+1)
            record.pop("expires_at", None)
            store.conditional_put(record, ConditionExpression="#rev = :expected",
                                  ExpressionAttributeNames={"#rev": "revision"},
                                  ExpressionAttributeValues={":expected": {"N": str(revision)}})
            return 200, {"booking_token": f"{schedule_id}.{secret}", **session_view(store, schedule_id)}

        if method == "POST" and path == "/api/v1/demo/student-link":
            data = parse_body(event)
            record, schedule = workspace_record(store, schedule_id)
            if type(data.get("revision")) is not int or data["revision"] != int(record["revision"]):
                raise ConflictError("Schedule changed; refresh before creating a student link")
            participant = data.get("participant_id")
            if not isinstance(participant, str) or not any(a.participant_id == participant for a in schedule.appointments):
                raise DemoError(404, "NOT_FOUND", "Student not found")
            secret = secrets.token_urlsafe(32)
            hashes = dict(record.get("student_hashes", {}))
            hashes[participant] = hashlib.sha256(secret.encode()).hexdigest()
            store.replace_schedule(schedule, record, hashes)
            return 200, {"access_token": f"{schedule_id}.{secret}", **session_view(store, schedule_id)}

        if method == "POST":
            data = parse_body(event)

            proposal_id = validate_proposal_id(
                data.get("proposal_id")
            )

            if path == "/api/v1/demo/proposals":
                # Only the administrative session receives unguessable invite secrets.
                schedule, _ = store.get_schedule(schedule_id)
                secrets_by_participant = {
                    appointment.participant_id: secrets.token_urlsafe(32)
                    for appointment in schedule.appointments
                }
                hashes = {
                    key: hashlib.sha256(value.encode()).hexdigest()
                    for key, value in secrets_by_participant.items()
                }
                if data.get("reissue") is True:
                    record = store.reissue_invites(schedule_id, proposal_id, hashes)
                else:
                    record = store.create_proposal(schedule_id, proposal_id, hashes)
                return 201, {
                    **proposal_view(record),
                    "invitations": {
                        key: f"{schedule_id}.{proposal_id}.{secrets_by_participant[key]}"
                        for key in record["decisions"]
                    },
                }

            if path == "/api/v1/demo/cancel-proposal":
                return 200, proposal_view(store.cancel_proposal(schedule_id, proposal_id))

            if path == "/api/v1/demo/decisions":
                if store.schedule_record(schedule_id).get("mode") == "workspace":
                    raise DemoError(403, "STUDENT_CONSENT_REQUIRED", "Students must decide through their review links")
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
                    decision, actor="demo-admin",
                )

                return 200, proposal_view(record)

            if path == "/api/v1/demo/commit":
                store.commit_exchange(
                    schedule_id,
                    proposal_id,
                    now=DEMO_TIME if store.schedule_record(schedule_id).get("mode", "simulation") == "simulation" else None,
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

    except ValidationError as exc:
        issue = exc.errors(include_input=False, include_context=False)[0]
        return 422, {"error": {"code": "VALIDATION_ERROR", "message": issue["msg"]}}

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
