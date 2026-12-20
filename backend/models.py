from datetime import datetime, timedelta
from typing import Literal, Self

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    model_validator,
)

MAX_REQUEST_BYTES = 512 * 1024
MAX_RECORD_BYTES = 300 * 1024
ZoneId = Literal["north", "north-east", "west", "central", "south", "noida", "gurugram", "ghaziabad"]


class Slot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slot_id: str = Field(min_length=1, max_length=128)
    service_id: str = Field(min_length=1, max_length=100)
    resource_id: str = Field(min_length=1, max_length=100)
    starts_at: AwareDatetime
    duration_minutes: int = Field(gt=0, le=240)


class Appointment(BaseModel):
    model_config = ConfigDict(extra="forbid")

    appointment_id: str = Field(min_length=1, max_length=128)
    participant_id: str = Field(min_length=1, max_length=128)
    student_id: str | None = Field(default=None, min_length=1, max_length=80)
    student_name: str | None = Field(default=None, min_length=1, max_length=80)
    travel_zone: ZoneId | None = None
    travel_via: ZoneId | None = None
    travel_destination: ZoneId | None = None
    travel_minutes: int = Field(default=60, ge=15, le=180, strict=True)
    slot: Slot

    earliest_start: AwareDatetime
    latest_start: AwareDatetime

    allow_exchange: bool = False
    priority: int = Field(default=1, ge=1, le=3, strict=True)
    move_count: int = Field(default=0, ge=0)
    max_shift_minutes: int | None = Field(default=None, ge=1, le=1440, strict=True)
    version: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def validate_availability(self) -> Self:
        if not self.travel_zone and (self.travel_via or self.travel_destination):
            raise ValueError("Choose a travel origin before route areas")
        if self.travel_via and self.travel_via in (self.travel_zone, self.travel_destination):
            raise ValueError("Intermediate area must differ from origin and destination")
        if self.earliest_start > self.latest_start:
            raise ValueError("Invalid availability window")

        return self

    @property
    def is_disrupted(self) -> bool:
        return not (self.earliest_start <= self.slot.starts_at <= self.latest_start)

    def can_accept(self, target: Slot) -> bool:
        return (
            self.allow_exchange
            and self.slot.service_id.strip().casefold() == target.service_id.strip().casefold()
            and self.slot.resource_id.strip().casefold() == target.resource_id.strip().casefold()
            and self.slot.duration_minutes == target.duration_minutes
            and self.earliest_start <= target.starts_at <= self.latest_start
            and (self.max_shift_minutes is None or abs((target.starts_at - self.slot.starts_at).total_seconds()) <= self.max_shift_minutes * 60)
        )


class Schedule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schedule_id: str
    appointments: list[Appointment]
    cutoff_minutes: int = Field(default=15, ge=5, le=120, strict=True)
    available_slots: list[Slot] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_unique_bookings(self) -> Self:
        appointments = [a.appointment_id for a in self.appointments]
        all_slots = [a.slot for a in self.appointments] + self.available_slots
        slots = [slot.slot_id for slot in all_slots]
        participants = [a.participant_id for a in self.appointments]

        if len(appointments) != len(set(appointments)):
            raise ValueError("Duplicate appointment IDs")

        if len(slots) != len(set(slots)):
            raise ValueError("Double-booked slots")

        if len(participants) != len(set(participants)):
            raise ValueError("Duplicate participants")

        last_end_by_student = {}
        for appointment in sorted(self.appointments, key=lambda a: a.slot.starts_at):
            if not appointment.appointment_id.strip() or not appointment.participant_id.strip():
                raise ValueError("Appointment identifiers cannot be blank")
            if appointment.student_id:
                key = appointment.student_id.strip().casefold()
                if not key:
                    raise ValueError("Student ID cannot be blank")
                start = appointment.slot.starts_at
                if key in last_end_by_student and start < last_end_by_student[key]:
                    raise ValueError("Overlapping bookings for the same student")
                last_end_by_student[key] = start + timedelta(minutes=appointment.slot.duration_minutes)

        # A unique slot ID alone does not prevent two appointments from
        # occupying the same physical desk at overlapping times.
        last_end_by_resource = {}
        for slot in sorted(all_slots, key=lambda item: item.starts_at):
            if not all(v.strip() for v in (slot.slot_id, slot.resource_id, slot.service_id)):
                raise ValueError("Slot identifiers cannot be blank")
            resource = slot.resource_id.strip().casefold()
            last_end = last_end_by_resource.get(resource)
            if last_end is not None and slot.starts_at < last_end:
                raise ValueError("Overlapping bookings for the same resource")
            try:
                last_end_by_resource[resource] = (
                    slot.starts_at + timedelta(minutes=slot.duration_minutes)
                )
            except OverflowError as exc:
                raise ValueError("Slot end time is outside the supported range") from exc

        return self


def locked(slot: Slot, now: datetime | None, cutoff_minutes: int) -> bool:
    return now is not None and slot.starts_at <= now + timedelta(minutes=cutoff_minutes)
