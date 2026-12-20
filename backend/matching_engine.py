import hashlib
import json
from collections import deque
from dataclasses import asdict, dataclass
from datetime import datetime

from backend.models import Schedule, locked


@dataclass(frozen=True)
class ExchangeMove:
    appointment_id: str
    participant_id: str
    from_slot_id: str
    to_slot_id: str
    from_start: str
    to_start: str
    expected_version: int
    target_fingerprint: str = ""


@dataclass(frozen=True)
class ExchangeProposal:
    proposal_id: str
    schedule_id: str
    cycle: tuple[str, ...]
    moves: tuple[ExchangeMove, ...]
    recovered_count: int
    total_shift_seconds: int


def build_graph(schedule: Schedule) -> dict[str, set[str]]:
    graph = {appointment.appointment_id: set() for appointment in schedule.appointments}

    for source in schedule.appointments:
        for target in schedule.appointments:
            if source.appointment_id == target.appointment_id:
                continue

            if target.allow_exchange and source.can_accept(target.slot):
                graph[source.appointment_id].add(target.appointment_id)

    return graph


def find_cycles(
    graph: dict[str, set[str]],
    max_length: int = 3,
) -> list[tuple[str, ...]]:
    if max_length < 2:
        raise ValueError("A cycle must have at least two participants")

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


def recovery_cycles(graph: dict[str, set[str]], appointments) -> set[tuple[str, ...]]:
    """Find shortest return paths from disrupted students without enumerating
    exponentially many simple cycles. Keep up to eight alternatives per anchor.
    """
    reverse: dict[str, list[str]] = {node: [] for node in graph}
    for source in sorted(graph):
        for target in graph[source]:
            reverse[target].append(source)
    cycles = set()
    for anchor in sorted(graph):
        if not appointments[anchor].is_disrupted or not graph[anchor]:
            continue
        # A reverse BFS establishes a deterministic shortest return path to anchor.
        next_hop = {anchor: anchor}
        queue = deque([anchor])
        remaining = set(graph[anchor])
        while queue and remaining:
            node = queue.popleft()
            for predecessor in reverse[node]:
                if predecessor not in next_hop:
                    next_hop[predecessor] = node
                    queue.append(predecessor)
                    remaining.discard(predecessor)
        choices = []
        for neighbor in sorted(graph[anchor]):
            if neighbor not in next_hop:
                continue
            path = [anchor, neighbor]
            while next_hop[path[-1]] != anchor:
                path.append(next_hop[path[-1]])
            first = path.index(min(path))
            cycle = tuple(path[first:] + path[:first])
            recovered = sum(appointments[node].is_disrupted for node in cycle)
            shift = sum(abs((appointments[node].slot.starts_at -
                             appointments[cycle[(i + 1) % len(cycle)]].slot.starts_at
                             ).total_seconds()) for i, node in enumerate(cycle))
            choices.append((-recovered, len(cycle), shift, cycle))
        cycles.update(choice[-1] for choice in sorted(choices)[:8])
    # Enumerate simple alternatives in small connected groups, and bound work
    # per disrupted anchor for large/dense schedules. The BFS baseline above
    # remains available even when the enumeration budget is exhausted.
    budget = 24000
    for anchor in sorted(graph):
        if budget <= 0:
            break
        if not appointments[anchor].is_disrupted:
            continue
        stack = [(anchor, (anchor,))]
        explored = 0
        while stack and explored < 4000 and budget > 0:
            node, path = stack.pop()
            explored += 1
            budget -= 1
            if len(path) > 1 and anchor in graph[node]:
                first = path.index(min(path))
                cycles.add(path[first:] + path[:first])
            for neighbor in sorted(graph[node], reverse=True):
                if neighbor not in path and (len(path) < 12 or len(graph[node]) == 1):
                    stack.append((neighbor, path + (neighbor,)))
            if len(cycles) >= 4000:
                break
    return cycles


def fingerprint(slot) -> str:
    return hashlib.sha256(slot.model_dump_json().encode()).hexdigest()


def recommend_exchanges(
    schedule: Schedule, now: datetime | None = None,
) -> list[ExchangeProposal]:
    full_schedule = schedule
    if now is not None:
        schedule = schedule.model_copy(update={
            "appointments": [a for a in schedule.appointments if not locked(a.slot, now, schedule.cutoff_minutes)],
        })
    appointments = {a.appointment_id: a for a in schedule.appointments}
    if not any(a.is_disrupted and a.allow_exchange for a in full_schedule.appointments):
        return []
    graph = build_graph(schedule)
    cycles = recovery_cycles(graph, appointments)

    proposals = []
    identities = [a.student_id.strip().casefold() for a in full_schedule.appointments if a.student_id]
    shared_identity = len(identities) != len(set(identities))

    candidates = [(cycle, None) for cycle in cycles]
    appointments = {a.appointment_id: a for a in full_schedule.appointments}
    for a in appointments.values():
        if a.is_disrupted and not locked(a.slot, now, schedule.cutoff_minutes):
            candidates.extend(((a.appointment_id,), slot) for slot in schedule.available_slots
                              if not locked(slot, now, schedule.cutoff_minutes) and a.can_accept(slot))

    for cycle, open_target in candidates:
        recovered = sum(
            appointments[appointment_id].is_disrupted for appointment_id in cycle
        )

        if recovered == 0:
            continue

        moves = []
        total_shift = 0

        for index, appointment_id in enumerate(cycle):
            source = appointments[appointment_id]

            target_id = cycle[(index + 1) % len(cycle)]
            target = open_target or appointments[target_id].slot

            shift = abs((target.starts_at - source.slot.starts_at).total_seconds())

            total_shift += int(shift)

            moves.append(
                ExchangeMove(
                    appointment_id=source.appointment_id,
                    participant_id=source.participant_id,
                    from_slot_id=source.slot.slot_id,
                    to_slot_id=target.slot_id,
                    from_start=source.slot.starts_at.isoformat(),
                    to_start=target.starts_at.isoformat(),
                    expected_version=source.version,
                    target_fingerprint=fingerprint(target),
                )
            )

        identity = json.dumps(
            [
                schedule.schedule_id,
                [asdict(move) for move in moves],
            ],
            sort_keys=True,
        )

        proposal_id = hashlib.sha256(identity.encode()).hexdigest()

        # Do not present a cycle which creates a conflicting second booking
        # for a student with more than one appointment.
        if shared_identity:
            all_slots = {a.slot.slot_id: a.slot for a in full_schedule.appointments}
            all_slots.update({slot.slot_id: slot for slot in schedule.available_slots})
            replacements = {m.appointment_id: all_slots[m.to_slot_id] for m in moves}
            check = [a.model_copy(update={"slot": replacements.get(a.appointment_id, a.slot)})
                     for a in full_schedule.appointments]
            open_slots = schedule.available_slots
            if open_target:
                open_slots = [slot for slot in open_slots if slot.slot_id != open_target.slot_id] + [appointments[cycle[0]].slot]
            try:
                Schedule.model_validate({"schedule_id": schedule.schedule_id, "appointments": check, "available_slots": open_slots})
            except ValueError:
                continue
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
