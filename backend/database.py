import json
from dataclasses import asdict
from datetime import UTC, datetime

from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError

from backend.matching_engine import recommend_exchanges
from backend.models import MAX_RECORD_BYTES, Schedule


class ConflictError(Exception):
    pass


class RecordNotFoundError(Exception):
    pass


serializer = TypeSerializer()
deserializer = TypeDeserializer()


def encode(item: dict) -> dict:
    return {key: serializer.serialize(value) for key, value in item.items()}


def decode(item: dict) -> dict:
    return {key: deserializer.deserialize(value) for key, value in item.items()}


def expiry_timestamp() -> int:
    return int(datetime.now(UTC).timestamp()) + 86400


class DynamoStore:
    def __init__(self, client, table_name: str):
        self.client = client
        self.table_name = table_name

    @staticmethod
    def key(schedule_id: str, sort_key: str) -> dict:
        return {
            "pk": f"SCHEDULE#{schedule_id}",
            "sk": sort_key,
        }

    def read(self, key: dict) -> dict:
        result = self.client.get_item(
            TableName=self.table_name,
            Key=encode(key),
            ConsistentRead=True,
        )

        if "Item" not in result:
            raise RecordNotFoundError("Record not found")

        item = decode(result["Item"])

        expires_at = item.get("expires_at")

        if expires_at is not None and int(expires_at) <= int(
            datetime.now(UTC).timestamp()
        ):
            raise RecordNotFoundError("Session has expired")

        return item

    @staticmethod
    def validate_record(item: dict) -> None:
        # Conservative serialized size, including metadata and hashed capabilities.
        if len(json.dumps(encode(item), ensure_ascii=False).encode("utf-8")) > MAX_RECORD_BYTES:
            raise ConflictError("Schedule data is too large; split it into separate schedules")

    def conditional_put(self, item: dict, **conditions) -> None:
        self.validate_record(item)
        try:
            self.client.put_item(
                TableName=self.table_name,
                Item=encode(item),
                **conditions,
            )
        except ClientError as exc:
            code = exc.response["Error"]["Code"]

            if code == "ConditionalCheckFailedException":
                raise ConflictError("Record changed or already exists") from exc

            raise

    def transaction(self, operations: list[dict]) -> None:
        for operation in operations:
            if "Put" in operation:
                self.validate_record(decode(operation["Put"]["Item"]))
        try:
            self.client.transact_write_items(TransactItems=operations)
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "TransactionCanceledException":
                raise ConflictError("Transaction cancelled; retry or reload") from exc

            raise

    def create_schedule(
        self, schedule: Schedule, mode: str = "simulation", booking_hash: str | None = None
    ) -> None:
        document = schedule.model_dump_json()

        item = {
            **self.key(schedule.schedule_id, "META"),
            "revision": 0,
            "document": document,
            "mode": mode,
            "booking_hash": booking_hash,
            "student_hashes": {},
            "expires_at": expiry_timestamp(),
        }

        self.conditional_put(
            item,
            ConditionExpression="attribute_not_exists(pk)",
        )

    def schedule_record(self, schedule_id: str) -> dict:
        return self.read(self.key(schedule_id, "META"))

    def replace_schedule(
        self, schedule: Schedule, record: dict, student_hashes: dict | None = None
    ) -> Schedule:
        """Replace one workspace snapshot with compare-and-swap semantics."""
        if record.get("mode") != "workspace":
            raise ConflictError("Only custom workspaces can be edited")
        revision = int(record["revision"])
        schedule = Schedule.model_validate(schedule.model_dump())
        # Every new revision invalidates earlier recommendations, even if a
        # particular cycle's appointments were unchanged by the edit.
        for appointment in schedule.appointments:
            appointment.version = revision + 1
        document = schedule.model_dump_json()
        live = {a.participant_id for a in schedule.appointments}
        hashes = student_hashes if student_hashes is not None else record.get("student_hashes", {})
        updated = {
            **record,
            "revision": revision + 1,
            "document": document,
            "student_hashes": {key: value for key, value in hashes.items() if key in live},
            "expires_at": expiry_timestamp(),
        }
        self.conditional_put(
            updated,
            ConditionExpression="#rev = :expected",
            ExpressionAttributeNames={"#rev": "revision"},
            ExpressionAttributeValues=encode({":expected": revision}),
        )

        return schedule

    def get_schedule(self, schedule_id: str) -> tuple[Schedule, int]:
        item = self.read(self.key(schedule_id, "META"))

        schedule = Schedule.model_validate_json(item["document"])

        return schedule, int(item["revision"])

    def get_proposal(self, schedule_id: str, proposal_id: str) -> dict:
        return self.read(self.key(schedule_id, f"PROPOSAL#{proposal_id}"))

    def rejected_proposals(self, schedule_id: str, revision: int) -> set[str]:
        """A declined cycle must not be offered again for the same schedule."""
        params = {
            "TableName": self.table_name,
            "KeyConditionExpression": "pk = :pk AND begins_with(sk, :prefix)",
            "FilterExpression": "#state = :rejected AND schedule_revision = :revision",
            "ProjectionExpression": "sk",
            "ExpressionAttributeNames": {"#state": "status"},
            "ExpressionAttributeValues": encode({
                ":pk": self.key(schedule_id, "META")["pk"], ":prefix": "PROPOSAL#",
                ":rejected": "rejected", ":revision": revision,
            }),
            "ConsistentRead": True,
        }
        rejected = set()
        while True:
            result = self.client.query(**params)
            rejected.update(decode(item)["sk"].removeprefix("PROPOSAL#") for item in result["Items"])
            if "LastEvaluatedKey" not in result:
                return rejected
            params["ExclusiveStartKey"] = result["LastEvaluatedKey"]

    def create_proposal(
        self,
        schedule_id: str,
        proposal_id: str,
        invitation_hashes: dict[str, str] | None = None,
    ) -> dict:
        schedule, revision = self.get_schedule(schedule_id)
        mode = self.schedule_record(schedule_id).get("mode", "simulation")

        proposal = next(
            (p for p in recommend_exchanges(schedule, datetime.now(UTC) if mode == "workspace" else None)
             if p.proposal_id == proposal_id),
            None,
        )

        if proposal is None:
            raise ConflictError("Proposal is no longer valid")

        item = {
            **self.key(schedule_id, f"PROPOSAL#{proposal_id}"),
            "revision": 0,
            "schedule_revision": revision,
            "status": "pending",
            "proposal_json": json.dumps(asdict(proposal)),
            "decisions": {move.participant_id: "pending" for move in proposal.moves},
            "invitation_hashes": {
                move.participant_id: invitation_hashes[move.participant_id]
                for move in proposal.moves
                if invitation_hashes and move.participant_id in invitation_hashes
            },
            "expires_at": expiry_timestamp(),
        }

        self.transaction(
            [
                {
                    "ConditionCheck": {
                        "TableName": self.table_name,
                        "Key": encode(self.key(schedule_id, "META")),
                        "ConditionExpression": "#rev = :expected",
                        "ExpressionAttributeNames": {"#rev": "revision"},
                        "ExpressionAttributeValues": encode({":expected": revision}),
                    }
                },
                {
                    "Put": {
                        "TableName": self.table_name,
                        "Item": encode(item),
                        "ConditionExpression": "attribute_not_exists(pk)",
                    }
                },
            ]
        )

        return item

    def record_decision(
        self,
        schedule_id: str,
        proposal_id: str,
        participant_id: str,
        decision: str,
    ) -> dict:
        if decision not in ("approved", "rejected"):
            raise ValueError("Invalid decision")

        item = self.get_proposal(schedule_id, proposal_id)
        revision = int(item["revision"])
        if item["status"] != "committed":
            schedule_revision = int(self.schedule_record(schedule_id)["revision"])
            if schedule_revision != int(item["schedule_revision"]):
                raise ConflictError("Schedule changed; generate a new proposal")

        if participant_id not in item["decisions"]:
            raise ValueError("Participant is not part of this proposal")

        previous = item["decisions"][participant_id]

        if previous == decision:
            return item

        if item["status"] != "pending" or previous != "pending":
            raise ConflictError("Decision can no longer be changed")

        item["decisions"][participant_id] = decision

        decisions = item["decisions"].values()

        if "rejected" in decisions:
            item["status"] = "rejected"
        elif all(value == "approved" for value in decisions):
            item["status"] = "approved"

        item["revision"] = revision + 1

        self.transaction([
            {"ConditionCheck": {
                "TableName": self.table_name,
                "Key": encode(self.key(schedule_id, "META")),
                "ConditionExpression": "#rev = :expected",
                "ExpressionAttributeNames": {"#rev": "revision"},
                "ExpressionAttributeValues": encode({":expected": int(item["schedule_revision"])}),
            }},
            {"Put": {
                "TableName": self.table_name,
                "Item": encode(item),
                "ConditionExpression": "#rev = :expected",
                "ExpressionAttributeNames": {"#rev": "revision"},
                "ExpressionAttributeValues": encode({":expected": revision}),
            }},
        ])

        return item

    def commit_exchange(
        self,
        schedule_id: str,
        proposal_id: str,
        now: datetime | None = None,
    ) -> Schedule:
        now = now if now is not None else datetime.now(UTC)

        if now.utcoffset() is None:
            raise ValueError("Current time must be timezone-aware")

        item = self.get_proposal(schedule_id, proposal_id)

        if item["status"] != "approved":
            raise ConflictError("All participants must approve")

        if not all(value == "approved" for value in item["decisions"].values()):
            raise ConflictError("Incomplete approval")

        schedule, revision = self.get_schedule(schedule_id)

        if revision != int(item["schedule_revision"]):
            raise ConflictError("Schedule has changed")

        mode = self.schedule_record(schedule_id).get("mode", "simulation")
        proposal = next(
            (p for p in recommend_exchanges(schedule, now if mode == "workspace" else None)
             if p.proposal_id == proposal_id),
            None,
        )

        if proposal is None:
            raise ConflictError("Exchange is no longer feasible")

        expected_participants = {move.participant_id for move in proposal.moves}

        if set(item["decisions"]) != expected_participants:
            raise ConflictError("Approval participants do not match")

        original_appointments = {a.appointment_id: a for a in schedule.appointments}

        original_slots = {a.slot.slot_id: a.slot for a in schedule.appointments}

        for move in proposal.moves:
            source = original_appointments[move.appointment_id]
            target = original_slots[move.to_slot_id]

            if source.slot.starts_at <= now or target.starts_at <= now:
                raise ConflictError("An appointment has already started")

        updated = schedule.model_copy(deep=True)

        moves = {move.appointment_id: move for move in proposal.moves}

        for appointment in updated.appointments:
            move = moves.get(appointment.appointment_id)

            if move is not None:
                appointment.slot = original_slots[move.to_slot_id]
                appointment.version += 1

        updated = Schedule.model_validate(updated.model_dump())

        current_record = self.schedule_record(schedule_id)
        if int(current_record["revision"]) != revision:
            raise ConflictError("Schedule has changed")
        # Preserve workspace slot inventory and access-token hashes.
        if current_record.get("mode") == "workspace":
            for appointment in updated.appointments:
                appointment.version = revision + 1
        updated_schedule = {
            **current_record,
            "revision": revision + 1,
            "document": updated.model_dump_json(),
            "expires_at": expiry_timestamp(),
        }

        proposal_revision = int(item["revision"])

        item["status"] = "committed"
        item["revision"] = proposal_revision + 1
        item["committed_at"] = now.isoformat()

        self.transaction(
            [
                {
                    "Put": {
                        "TableName": self.table_name,
                        "Item": encode(updated_schedule),
                        "ConditionExpression": "#rev = :expected",
                        "ExpressionAttributeNames": {"#rev": "revision"},
                        "ExpressionAttributeValues": encode({":expected": revision}),
                    }
                },
                {
                    "Put": {
                        "TableName": self.table_name,
                        "Item": encode(item),
                        "ConditionExpression": (
                            "#rev = :expected AND #state = :approved"
                        ),
                        "ExpressionAttributeNames": {
                            "#rev": "revision",
                            "#state": "status",
                        },
                        "ExpressionAttributeValues": encode(
                            {
                                ":expected": proposal_revision,
                                ":approved": "approved",
                            }
                        ),
                    }
                },
            ]
        )

        return updated
