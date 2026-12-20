"""Independent assignment optimizer: maximum recovery, then priority, moves and shift."""
import hashlib
import json
import random
from dataclasses import asdict
from datetime import UTC, datetime, timedelta
from time import perf_counter

from backend.matching_engine import (
    ExchangeMove,
    ExchangeProposal,
    fingerprint,
    recommend_exchanges,
)
from backend.models import Appointment, Schedule, Slot, locked


def hungarian(cost):
    """Rectangular minimum-cost assignment (rows <= columns), O(n²m)."""
    n, m = len(cost), len(cost[0])
    u, v, p, way = [0]*(n+1), [0]*(m+1), [0]*(m+1), [0]*(m+1)
    for i in range(1, n+1):
        p[0], j = i, 0
        dist, used = [float("inf")]*(m+1), [False]*(m+1)
        while True:
            used[j] = True
            row = p[j]
            delta, nxt = float("inf"), 0
            for k in range(1, m+1):
                if not used[k]:
                    cur = cost[row-1][k-1] - u[row] - v[k]
                    if cur < dist[k]:
                        dist[k], way[k] = cur, j
                    if dist[k] < delta:
                        delta, nxt = dist[k], k
            for k in range(m+1):
                if used[k]:
                    u[p[k]] += delta
                    v[k] -= delta
                else:
                    dist[k] -= delta
            j = nxt
            if not p[j]:
                break
        while j:
            k = way[j]
            p[j] = p[k]
            j = k
    result = [0]*n
    for j in range(1, m+1):
        if p[j]:
            result[p[j]-1] = j-1
    return result


def group(slot):
    return slot.service_id.strip().casefold(), slot.resource_id.strip().casefold(), slot.duration_minutes


def make_proposal(schedule, pairs):
    moves = tuple(ExchangeMove(a.appointment_id, a.participant_id, a.slot.slot_id, s.slot_id,
                a.slot.starts_at.isoformat(), s.starts_at.isoformat(), a.version, fingerprint(s))
                for a, s in pairs)
    ident = hashlib.sha256(json.dumps([schedule.schedule_id, [asdict(m) for m in moves]], sort_keys=True).encode()).hexdigest()
    return ExchangeProposal(ident, schedule.schedule_id, tuple(a.appointment_id for a,s in pairs),
                            moves, sum(a.is_disrupted for a,s in pairs),
                            sum(int(abs((a.slot.starts_at-s.starts_at).total_seconds())) for a,s in pairs))


def apply_preview(schedule, proposal):
    slots = {s.slot_id:s for s in schedule.available_slots + [a.slot for a in schedule.appointments]}
    sources = {m.from_slot_id for m in proposal.moves}
    targets = {m.to_slot_id for m in proposal.moves}
    mapping = {m.appointment_id: slots[m.to_slot_id] for m in proposal.moves}
    return Schedule.model_validate({**schedule.model_dump(),
        "appointments": [a.model_copy(update={"slot": mapping.get(a.appointment_id,a.slot)}) for a in schedule.appointments],
        "available_slots": [s for s in schedule.available_slots if s.slot_id not in targets]+[slots[s] for s in sorted(sources-targets)]})


def optimize(schedule, now=None):
    groups = {}
    for a in sorted(schedule.appointments, key=lambda a:a.appointment_id):
        if a.allow_exchange and not locked(a.slot, now, schedule.cutoff_minutes):
            groups.setdefault(group(a.slot), []).append(a)
    proposals, exact = [], True
    for key, rows in groups.items():
        if not any(a.is_disrupted for a in rows):
            continue
        cols = [a.slot for a in rows] + sorted([s for s in schedule.available_slots if group(s)==key and not locked(s,now,schedule.cutoff_minutes)],key=lambda s:s.slot_id)
        n = len(rows)
        if n > 160 or len(cols) > 320:
            exact = False
            continue
        span = max(1,int((max(s.starts_at for s in cols)-min(s.starts_at for s in cols)).total_seconds()))
        fairness = n*span+1
        move = n*(max(a.move_count for a in rows)*fairness+span)+1
        priority = n*move+1
        recovery = 3*n*priority+1
        forbidden = (n+1)*(recovery+3*priority+move)
        costs = [[(recovery+a.priority*priority if a.is_disrupted else 0) if s.slot_id==a.slot.slot_id
                  else move+a.move_count*fairness+int(abs((s.starts_at-a.slot.starts_at).total_seconds())) if a.can_accept(s) else forbidden
                  for s in cols] for a in rows]
        assignment = hungarian(costs)
        pairs = {a.slot.slot_id:(a,cols[j]) for a,j in zip(rows,assignment) if a.slot.slot_id!=cols[j].slot_id}
        targets = {s.slot_id for a,s in pairs.values()}
        starters = sorted(set(pairs)-targets)
        while pairs:
            start = starters.pop(0) if starters else min(pairs,key=lambda k:pairs[k][0].appointment_id)
            path = []
            while start in pairs:
                a,s = pairs.pop(start)
                path.append((a,s))
                start = s.slot_id
            if any(a.is_disrupted for a,s in path):
                proposals.append(make_proposal(schedule,path))
    # A shared student across desks adds a constraint beyond bipartite matching.
    result, preview = [], schedule
    for proposal in sorted(proposals,key=lambda p:(-p.recovered_count,len(p.moves),p.proposal_id)):
        try:
            preview = apply_preview(preview,proposal)
        except ValueError:
            exact = False
            continue
        result.append(proposal)
    return result, exact


def simulate(data):
    count, seed, disruption, open_count = (data.get("count",60),data.get("seed",42),data.get("disruption",25),data.get("open_count",3))
    if set(data)-{"count","seed","disruption","open_count"} or any(type(v) is not int for v in (count,seed,disruption,open_count)) or not (3<=count<=120 and 0<=seed<=1000000 and 0<=disruption<=100 and 0<=open_count<=20):
        raise ValueError("Invalid simulator parameters")
    rng = random.Random(seed)
    start = datetime(2030,1,1,3,tzinfo=UTC)
    slots = [Slot(slot_id=f"s{i}",service_id="Verification",resource_id="Desk 1",starts_at=start+timedelta(minutes=20*i),duration_minutes=20) for i in range(count+open_count)]
    appointments=[]
    for i in range(count):
        low = min(count+open_count-1,i+rng.randint(1,4)) if rng.randrange(100)<disruption and i<count+open_count-1 else max(0,i-rng.randint(0,5))
        high = min(count+open_count-1,max(i,low)+rng.randint(0,5))
        appointments.append(Appointment(appointment_id=f"a{i:03}",participant_id=f"p{i:03}",slot=slots[i],earliest_start=slots[low].starts_at,latest_start=slots[high].starts_at,allow_exchange=True))
    schedule = Schedule(schedule_id="sim",appointments=appointments,available_slots=slots[count:])
    baseline = sum(a.is_disrupted for a in appointments)
    results=[{"strategy":"No recovery","recovered":0,"moves":0,"shift_minutes":0,"runtime_ms":0}]
    for strategy in ("Two-way / open slot","Graph recommendations","Global assignment"):
        tick=perf_counter()
        if strategy=="Global assignment":
            accepted, exact = optimize(schedule)
        else:
            candidates=recommend_exchanges(schedule)
            accepted, claimed, preview = [], set(), schedule
            for p in candidates:
                if strategy.startswith("Two") and len(p.moves)>2:
                    continue
                involved={m.from_slot_id for m in p.moves}|{m.to_slot_id for m in p.moves}
                if involved & claimed:
                    continue
                try:
                    preview=apply_preview(preview,p)
                except ValueError:
                    continue
                accepted.append(p);claimed.update(involved)
            exact=False
        results.append({"strategy":strategy,"recovered":sum(p.recovered_count for p in accepted),"moves":sum(len(p.moves) for p in accepted),
                        "shift_minutes":sum(p.total_shift_seconds for p in accepted)/60,"runtime_ms":round((perf_counter()-tick)*1000,2),"exact":exact})
    return {"bookings":count,"disrupted":baseline,"seed":seed,"results":results}
