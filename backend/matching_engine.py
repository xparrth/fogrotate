
import hashlib
import json
from dataclasses import asdict, dataclass

from backend.models import Schedule


@dataclass(frozen=True)
class ExchangeMove:
    appointment_id: str
    participant_id: str
    from_slot_id: str
    to_slot_id: str
    from_start: str
    to_start: str
    expected_version: int


@dataclass(frozen=True)
class ExchangeProposal:
    proposal_id: str
    schedule_id: str
    cycle: tuple[str, ...]
    moves: tuple[ExchangeMove, ...]
    recovered_count: int
    total_shift_seconds: int


def build_graph(schedule: Schedule) -> dict[str, set[str]]:
    graph = {
        appointment.appointment_id: set()
        for appointment in schedule.appointments
    }

    for source in schedule.appointments:
        for target in schedule.appointments:
            if source.appointment_id == target.appointment_id:
                continue

            if target.allow_exchange and source.can_accept(target.slot):
                graph[source.appointment_id].add(
                    target.appointment_id
                )

    return graph


def find_cycles(
    graph: dict[str, set[str]],
    max_length: int = 3,
) -> list[tuple[str, ...]]:
    if max_length not in (2, 3):
        raise ValueError("Supported cycle lengths are 2 and 3")

    cycles = []

    def dfs(start: str, path: list[str]) -> None:
        current = path[-1]

        if len(path) >= 2 and start in graph[current]:
            cycles.append(tuple(path))

        if len(path) == max_length:
            return

        for neighbor in sorted(graph[current]):
            # The smallest ID must start each cycle.
            # This removes rotational duplicates.
            if neighbor <= start or neighbor in path:
                continue

            dfs(start, path + [neighbor])

    for start in sorted(graph):
        dfs(start, [start])

    return cycles


def recommend_exchanges(
    schedule: Schedule,
) -> list[ExchangeProposal]:
    graph = build_graph(schedule)
    cycles = find_cycles(graph)

    appointments = {
        a.appointment_id: a
        for a in schedule.appointments
    }

    proposals = []

    for cycle in cycles:
        recovered = sum(
            appointments[appointment_id].is_disrupted
            for appointment_id in cycle
        )

        if recovered == 0:
            continue

        moves = []
        total_shift = 0

        for index, appointment_id in enumerate(cycle):
            source = appointments[appointment_id]

            target_id = cycle[(index + 1) % len(cycle)]
            target = appointments[target_id]

            shift = abs(
                (
                    target.slot.starts_at
                    - source.slot.starts_at
                ).total_seconds()
            )

            total_shift += int(shift)

            moves.append(
                ExchangeMove(
                    appointment_id=source.appointment_id,
                    participant_id=source.participant_id,
                    from_slot_id=source.slot.slot_id,
                    to_slot_id=target.slot.slot_id,
                    from_start=source.slot.starts_at.isoformat(),
                    to_start=target.slot.starts_at.isoformat(),
                    expected_version=source.version,
                )
            )

        identity = json.dumps(
            [
                schedule.schedule_id,
                [asdict(move) for move in moves],
            ],
            sort_keys=True,
        )

        proposal_id = hashlib.sha256(
            identity.encode()
        ).hexdigest()

        proposals.append(
            ExchangeProposal(
                proposal_id=proposal_id,
                schedule_id=schedule.schedule_id,
                cycle=cycle,
                moves=tuple(moves),
                recovered_count=recovered,
                total_shift_seconds=total_shift,
            )
        )

    proposals.sort(
        key=lambda proposal: (
            -proposal.recovered_count,
            len(proposal.moves),
            proposal.total_shift_seconds,
            proposal.cycle,
        )
    )

    return proposals
