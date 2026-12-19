from typing import Self

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    model_validator,
)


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

    @model_validator(mode="after")
    def validate_unique_bookings(self) -> Self:
        appointments = [a.appointment_id for a in self.appointments]
        slots = [a.slot.slot_id for a in self.appointments]
        participants = [a.participant_id for a in self.appointments]

        if len(appointments) != len(set(appointments)):
            raise ValueError("Duplicate appointment IDs")

        if len(slots) != len(set(slots)):
            raise ValueError("Double-booked slots")

        if len(participants) != len(set(participants)):
            raise ValueError("Duplicate participants")

        return self
