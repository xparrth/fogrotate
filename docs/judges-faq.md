# Technical questions and honest answers

## Why not cancel or directly swap a booking?
Cancelling leaves a student without an appointment; a direct swap is not always feasible for both sides. A three-way cycle can preserve every booked slot even when no two-way swap can recover the disruption.

## Is the recovery hardcoded?
No. The dashboard uses a repeatable three-student fixture, with a variable reported arrival time. The recommendation endpoint accepts a validated custom schedule of up to 60 slots. The matching engine constructs edges from availability, duration, service, resource and exchange eligibility and enumerates feasible cycles. It does not return a prewritten set of moves.

Try a request against the running SAM Local backend:

```bash
curl -sS http://127.0.0.1:3000/api/v1/recommendations \
  -H 'Content-Type: application/json' \
  --data-binary @fixtures/fog_disruption.json
```

This endpoint returns recommendations without changing bookings. The database-backed quick demo uses synthetic sessions; **Manage appointments** provides a separate editable workspace.

## Can real users enter appointments, and what happens with 60 students?
The office creates a workspace, publishes open slots and may add, edit or cancel bookings. The shared booking link allows a student to claim an available slot and receive a private appointment link. The student can update only their own availability and exchange eligibility. All writes go through Lambda and conditional DynamoDB operations; concurrent claims for one slot cannot both succeed. An office can load 10, 30, 50 or 60 synthetic bookings or enter their own. The 60-appointment integration test recovers six disruptions by six successive three-way exchanges, retaining every booked slot. This is a functional capacity test, not a concurrent traffic benchmark.

## How is the best proposal selected?
The engine sorts by most disrupted appointments recovered, then fewest exchanges, then smallest total time shift, with a deterministic tie-break. Building the graph takes quadratic pair comparisons. Restricting cycles to length two or three bounds the number of candidate cycles to cubic in the number of appointments; sorting the proposals adds ranking overhead. This is a local recommendation algorithm, not a claim of global optimization of an entire university timetable.

## What happens if a student declines or no solution exists?
The proposal is rejected and the original schedule is unchanged. A later arrival may be outside every remaining compatible slot; the system explicitly reports that there is no safe exchange instead of pretending to recover it.

## How do you prevent double booking and concurrent writes?
Schedule validation rejects duplicate slot identifiers, duplicate participants and overlapping appointments for the same physical resource. Moves reuse the original slots. At commit the server recomputes feasibility, checks consent, schedule revisions and appointment times, validates the new schedule, and writes the schedule and proposal in one conditional DynamoDB transaction. Two conflicting transactions cannot both succeed against the same schedule revision.

## Is the weather predicting actual train delays?
No. Open-Meteo supplies weather context; the delay is reported by the student or simulated for the demonstration. Transport feed integration and automated arrival prediction are future work.

## Are students authenticated?
The demo creates participant-scoped, hashed, expiring bearer invitations. An invitation cannot access other students' decisions or commit the exchange. Real identity verification, automatic notification delivery and university staff authorization are not implemented. The office's individual approve/decline buttons are labelled demo shortcuts.

## Why DynamoDB rather than a frontend-only swap?
A shared source of truth is necessary when several independent actors decide at different times. DynamoDB conditional writes protect each revision and the transaction commits all slot changes with proposal state together. Lambda runs the validation and matching logic; the frontend renders the returned state and can independently verify the saved records.

## Is it deployed to AWS?
The original workflow was verified through AWS SAM Local and Amazon DynamoDB Local. The expanded workflow has automated and HTTP integration coverage using Moto and can be run using the same AWS local stack. The cloud infrastructure is defined in SAM but is not live-deployment verified because account activation is pending. No claims of live cloud usage or production adoption are made.

## What remains before production?
Connect to a real university scheduling system, authenticate identities and staff, deliver consent notifications, increase capacity beyond the 60-slot workspace limit, handle operational workloads and add monitoring/expiry policies suited to real bookings. These are beyond the hackathon prototype.
