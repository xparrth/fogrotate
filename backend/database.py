import json
from dataclasses import asdict
from datetime import UTC, datetime

from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError

from backend.matching_engine import fingerprint, recommend_exchanges
from backend.models import MAX_RECORD_BYTES, Schedule, locked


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

        if item.get("mode") != "workspace" and expires_at is not None and int(expires_at) <= int(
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

        if mode == "workspace":
            item.pop("expires_at", None)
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
        previous = Schedule.model_validate_json(record["document"])
        old = {a.appointment_id: a for a in previous.appointments}
        now = datetime.now(UTC)
        new = {a.appointment_id: a for a in schedule.appointments}
        for prior in previous.appointments:
            current = new.get(prior.appointment_id)
            if locked(prior.slot, now, previous.cutoff_minutes) and (
                current is None or current.model_dump(exclude={"version", "move_count"}) != prior.model_dump(exclude={"version", "move_count"})
            ):
                raise ConflictError(f"Booking locked within {previous.cutoff_minutes} minutes of its start")
        for prior in previous.available_slots:
            if locked(prior, now, previous.cutoff_minutes) and prior not in schedule.available_slots:
                raise ConflictError("Open slot is locked")
        for appointment in schedule.appointments:
            prior = old.get(appointment.appointment_id)
            appointment.move_count = prior.move_count if prior else 0
            if (not prior or appointment.slot != prior.slot) and locked(appointment.slot, now, previous.cutoff_minutes):
                raise ConflictError("Destination slot is locked")
            equal = prior and prior.model_dump(exclude={"version"}) == appointment.model_dump(exclude={"version"})
            appointment.version = prior.version if equal else revision + 1
        live = {a.participant_id for a in schedule.appointments}
        hashes = student_hashes if student_hashes is not None else record.get("student_hashes", {})
        hashes = {key: value for key, value in hashes.items() if key in live}
        if schedule == previous and hashes == record.get("student_hashes", {}) and "expires_at" not in record:
            return schedule
        removed = [a for a in previous.appointments if a.appointment_id not in {b.appointment_id for b in schedule.appointments}]
        audit = list(record.get("booking_history", []))
        if removed:
            audit.extend({"appointment_id": a.appointment_id, "student_name": a.student_name,
                          "starts_at": a.slot.starts_at.isoformat(), "status": "removed",
                          "at": datetime.now(UTC).isoformat()} for a in removed)
        updated = {
            **record, "revision": revision + 1, "document": schedule.model_dump_json(),
            "booking_history": audit[-50:],
            "student_hashes": hashes,
        }
        updated.pop("expires_at", None)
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
            "FilterExpression": "#state IN (:rejected, :cancelled)",
            "ProjectionExpression": "sk",
            "ExpressionAttributeNames": {"#state": "status"},
            "ExpressionAttributeValues": encode({
                ":pk": self.key(schedule_id, "META")["pk"], ":prefix": "PROPOSAL#",
                ":rejected": "rejected", ":cancelled": "cancelled",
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

        if proposal is None and mode == "workspace":
            from backend.optimizer import optimize
            proposal = next((p for p in optimize(schedule, datetime.now(UTC))[0] if p.proposal_id == proposal_id), None)
        if proposal is None or proposal_id in self.rejected_proposals(schedule_id, revision):
            raise ConflictError("Proposal is no longer valid")

        item = {
            **self.key(schedule_id, f"PROPOSAL#{proposal_id}"),
            "revision": 0,
            "schedule_revision": revision,
            "status": "pending",
            "proposal_json": json.dumps(asdict(proposal)),
            "created_at": datetime.now(UTC).isoformat(),
            "decisions": {move.participant_id: "pending" for move in proposal.moves},
            "invitation_hashes": {
                move.participant_id: invitation_hashes[move.participant_id]
                for move in proposal.moves
                if invitation_hashes and move.participant_id in invitation_hashes
            },
            "expires_at": expiry_timestamp(),
        }

        if mode == "workspace":
            item.pop("expires_at", None)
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

    def proposal_schedule(self, item: dict, schedule: Schedule, now: datetime | None = None) -> Schedule:
        """Revalidate the stored move set, not the current recommendation shortlist."""
        proposal = json.loads(item["proposal_json"])
        moves = proposal["moves"]
        appointments = {a.appointment_id: a for a in schedule.appointments}
        slots = {a.slot.slot_id: a.slot for a in schedule.appointments}
        open_slots = {s.slot_id: s for s in schedule.available_slots}
        slots.update(open_slots)
        source_ids = {m["from_slot_id"] for m in moves}
        target_ids = {m["to_slot_id"] for m in moves}
        if len(source_ids) != len(moves) or len(target_ids) != len(moves):
            raise ConflictError("Invalid exchange")
        if not moves or not (target_ids - source_ids) <= set(open_slots):
            raise ConflictError("Exchange does not conserve slots")
        replacements = {}
        for move in moves:
            appointment = appointments.get(move["appointment_id"])
            target = slots.get(move["to_slot_id"])
            if (not appointment or not target or appointment.participant_id != move["participant_id"]
                    or appointment.version != move["expected_version"]
                    or appointment.slot.slot_id != move["from_slot_id"]
                    or appointment.slot.starts_at.isoformat() != move["from_start"]
                    or target.starts_at.isoformat() != move["to_start"]
                    or (move.get("target_fingerprint") and fingerprint(target) != move["target_fingerprint"])
                    or not appointment.can_accept(target)):
                raise ConflictError("A participating booking changed; generate a new proposal")
            if locked(target, now, schedule.cutoff_minutes) or locked(appointment.slot, now, schedule.cutoff_minutes):
                raise ConflictError(f"Exchange deadline passed ({schedule.cutoff_minutes}-minute cutoff)")
            replacements[appointment.appointment_id] = target
        updated = schedule.model_copy(deep=True)
        for appointment in updated.appointments:
            if appointment.appointment_id in replacements:
                appointment.slot = replacements[appointment.appointment_id]
                appointment.version += 1
                appointment.move_count += 1
        updated.available_slots = [s for s in updated.available_slots if s.slot_id not in target_ids]
        updated.available_slots.extend(slots[s] for s in sorted(source_ids - target_ids))
        return Schedule.model_validate(updated.model_dump())

    def history(self, schedule_id: str) -> list[dict]:
        records = []
        params = {"TableName": self.table_name,
                  "KeyConditionExpression": "pk = :pk AND begins_with(sk, :prefix)",
                  "ExpressionAttributeValues": encode({":pk": self.key(schedule_id, "META")["pk"], ":prefix": "PROPOSAL#"}),
                  "ConsistentRead": True}
        while True:
            result = self.client.query(**params)
            records.extend(decode(item) for item in result["Items"])
            if "LastEvaluatedKey" not in result:
                break
            params["ExclusiveStartKey"] = result["LastEvaluatedKey"]
        return records

    def record_decision(self, schedule_id: str, proposal_id: str, participant_id: str,
                        decision: str, actor: str = "student") -> dict:
        if decision not in ("approved", "rejected"):
            raise ValueError("Invalid decision")
        item = self.get_proposal(schedule_id, proposal_id)
        record = self.schedule_record(schedule_id)
        schedule = Schedule.model_validate_json(record["document"])
        revision = int(item["revision"])
        if participant_id not in item["decisions"]:
            raise ValueError("Participant is not part of this proposal")
        if item["status"] not in ("pending", "approved"):
            if item["decisions"][participant_id] == decision:
                return item
            raise ConflictError("Decision can no longer be changed")
        self.proposal_schedule(item, schedule, datetime.now(UTC) if record.get("mode") == "workspace" else None)
        if item["decisions"][participant_id] == decision:
            return item
        item["decisions"][participant_id] = decision
        item.setdefault("decision_audit", {})[participant_id] = {"actor": actor, "decision": decision, "at": datetime.now(UTC).isoformat()}
        decisions = item["decisions"].values()
        item["status"] = "rejected" if "rejected" in decisions else "approved" if all(v == "approved" for v in decisions) else "pending"
        item["revision"] = revision + 1
        self.transaction([
            {"ConditionCheck": {"TableName": self.table_name, "Key": encode(self.key(schedule_id, "META")),
                                "ConditionExpression": "#rev = :expected", "ExpressionAttributeNames": {"#rev": "revision"},
                                "ExpressionAttributeValues": encode({":expected": int(record["revision"])})}},
            {"Put": {"TableName": self.table_name, "Item": encode(item), "ConditionExpression": "#rev = :expected",
                     "ExpressionAttributeNames": {"#rev": "revision"}, "ExpressionAttributeValues": encode({":expected": revision})}},
        ])
        return item

    def cancel_proposal(self, schedule_id: str, proposal_id: str) -> dict:
        item = self.get_proposal(schedule_id, proposal_id)
        if item["status"] == "cancelled":
            return item
        if item["status"] not in ("pending", "approved"):
            raise ConflictError("Proposal is already closed")
        revision = int(item["revision"])
        item.update(status="cancelled", revision=revision+1)
        self.conditional_put(item, ConditionExpression="#rev = :expected",
                             ExpressionAttributeNames={"#rev": "revision"},
                             ExpressionAttributeValues=encode({":expected": revision}))
        return item

    def reissue_invites(self, schedule_id: str, proposal_id: str, hashes: dict) -> dict:
        item = self.get_proposal(schedule_id, proposal_id)
        if item["status"] not in ("pending", "approved"):
            raise ConflictError("Proposal is already closed")
        schedule, _ = self.get_schedule(schedule_id)
        self.proposal_schedule(item, schedule, datetime.now(UTC))
        revision = int(item["revision"])
        item["invitation_hashes"] = {p: hashes[p] for p in item["decisions"]}
        item["revision"] = revision + 1
        self.conditional_put(item, ConditionExpression="#rev = :expected",
                             ExpressionAttributeNames={"#rev": "revision"},
                             ExpressionAttributeValues=encode({":expected": revision}))
        return item

    def commit_exchange(self, schedule_id: str, proposal_id: str, now: datetime | None = None) -> Schedule:
        now = now if now is not None else datetime.now(UTC)
        if now.utcoffset() is None:
            raise ValueError("Current time must be timezone-aware")
        item = self.get_proposal(schedule_id, proposal_id)
        current_record = self.schedule_record(schedule_id)
        schedule = Schedule.model_validate_json(current_record["document"])
        revision = int(current_record["revision"])
        if item["status"] == "committed":
            return schedule
        if item["status"] != "approved" or not all(v == "approved" for v in item["decisions"].values()):
            raise ConflictError("All participants must approve")
        if set(item["decisions"]) != {m["participant_id"] for m in json.loads(item["proposal_json"])["moves"]}:
            raise ConflictError("Approval participants do not match")
        updated = self.proposal_schedule(item, schedule, now)
        moved_ids = {m["appointment_id"] for m in json.loads(item["proposal_json"])["moves"]}
        if current_record.get("mode") == "workspace":
            for appointment in updated.appointments:
                if appointment.appointment_id in moved_ids:
                    appointment.version = revision + 1
        updated_schedule = {**current_record, "revision": revision + 1, "document": updated.model_dump_json()}
        if current_record.get("mode") == "workspace":
            updated_schedule.pop("expires_at", None)
        else:
            updated_schedule["expires_at"] = expiry_timestamp()
        proposal_revision = int(item["revision"])
        item.update(status="committed", revision=proposal_revision + 1, committed_at=now.isoformat())
        self.transaction([
            {"Put": {"TableName": self.table_name, "Item": encode(updated_schedule), "ConditionExpression": "#rev = :expected",
                     "ExpressionAttributeNames": {"#rev": "revision"}, "ExpressionAttributeValues": encode({":expected": revision})}},
            {"Put": {"TableName": self.table_name, "Item": encode(item),
                     "ConditionExpression": "#rev = :expected AND #state = :approved",
                     "ExpressionAttributeNames": {"#rev": "revision", "#state": "status"},
                     "ExpressionAttributeValues": encode({":expected": proposal_revision, ":approved": "approved"})}},
        ])
        return updated
