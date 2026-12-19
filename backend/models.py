from datetime import timedelta
from typing import Self

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    model_validator,
)

MAX_SLOTS = 60


class Slot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slot_id: str
    service_id: str
    resource_id: str
    starts_at: AwareDatetime
    duration_minutes: int = Field(gt=0)


class Appointment(BaseModel):
    model_config = ConfigDict(extra="forbid")

    appointment_id: str
    participant_id: str
    student_name: str | None = Field(default=None, min_length=1, max_length=80)
    slot: Slot

    earliest_start: AwareDatetime
    latest_start: AwareDatetime

    allow_exchange: bool = False
    version: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def validate_availability(self) -> Self:
        if self.earliest_start > self.latest_start:
            raise ValueError("Invalid availability window")

        return self

    @property
    def is_disrupted(self) -> bool:
        return not (self.earliest_start <= self.slot.starts_at <= self.latest_start)

    def can_accept(self, target: Slot) -> bool:
        return (
            self.allow_exchange
            and self.slot.service_id == target.service_id
            and self.slot.resource_id == target.resource_id
            and self.slot.duration_minutes == target.duration_minutes
            and self.earliest_start <= target.starts_at <= self.latest_start
        )


class Schedule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schedule_id: str
    appointments: list[Appointment]
    available_slots: list[Slot] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_unique_bookings(self) -> Self:
        appointments = [a.appointment_id for a in self.appointments]
        all_slots = [a.slot for a in self.appointments] + self.available_slots
        slots = [slot.slot_id for slot in all_slots]
        if len(slots) > MAX_SLOTS:
            raise ValueError(f"Maximum {MAX_SLOTS} total slots allowed")
        participants = [a.participant_id for a in self.appointments]

        if len(appointments) != len(set(appointments)):
            raise ValueError("Duplicate appointment IDs")

        if len(slots) != len(set(slots)):
            raise ValueError("Double-booked slots")

        if len(participants) != len(set(participants)):
            raise ValueError("Duplicate participants")

        # A unique slot ID alone does not prevent two appointments from
        # occupying the same physical desk at overlapping times.
        last_end_by_resource = {}
        for slot in sorted(all_slots, key=lambda item: item.starts_at):
            last_end = last_end_by_resource.get(slot.resource_id)
            if last_end is not None and slot.starts_at < last_end:
                raise ValueError("Overlapping bookings for the same resource")
            try:
                last_end_by_resource[slot.resource_id] = (
                    slot.starts_at + timedelta(minutes=slot.duration_minutes)
                )
            except OverflowError as exc:
                raise ValueError("Slot end time is outside the supported range") from exc

        return self
