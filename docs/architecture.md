# Architecture

```mermaid
flowchart LR
    S[Student booking / availability / consent] --> API
    UI[React office dashboard] --> API[API Gateway HTTP API / SAM Local]
    API --> L[Python Lambda]
    L --> G[Directed graph / bounded search]
    L --> D[(DynamoDB / DynamoDB Local)]
    G --> L
```

1. A demo session loads a synthetic three-person schedule and applies the reported arrival delay (20, 40 or 60 minutes) to the first appointment.
2. An edge means a participant can attend another participant's existing compatible slot.
3. The backend combines reverse BFS return paths with bounded simple-cycle enumeration for alternatives. It also considers compatible published open slots as one-person moves. Candidates are ranked by disruptions recovered, then fewer moves, then total shift. Search is bounded, so it is not a proof of a global optimum for large dense schedules.
4. The selected proposal stores decisions and hashes of unique participant invite secrets in DynamoDB. The administrator session token is separate; a student link can retrieve and decide only its assigned move.
5. The final exchange uses a DynamoDB transaction with revision and state checks. Stale, rejected or partially approved proposals cannot commit.
6. The returned schedule is displayed by the frontend. An independent read-back verifies proposal status, schedule revision, consent, feasibility and uniqueness. No appointments are added; all slot IDs remain unique.

## Dynamic workspace

The administrator creates a workspace record with a revision, booked appointments and open slots. The office can replace the validated inventory at the expected revision. Self-reported student IDs are checked for overlapping bookings within the workspace. Workspaces remain intentionally independent. A booking capability can read only future open slots and make a conditional claim; a personal appointment capability can read and update only its participant's availability. Capability secrets are hashed in DynamoDB. Cancellation revokes the corresponding private link. Only changes affecting a proposed move invalidate its approval; consent writes transactionally check the current schedule revision. Declined/cancelled proposal IDs remain excluded when unrelated bookings change. Commits are idempotent and revalidate the stored move set. Workspace records persist; quick-demo records expire. The existing graph and consent/commit engine then operates on the new schedule without a separate database or server. Unlike quick-demo sessions, workspace time checks use the actual current time.

The workspace has no fixed appointment count; it conservatively bounds encoded records to 300 KiB (below the DynamoDB 400 KB item limit) and request bodies to 512 KiB. It uses the same session-scoped database model, not a production multi-tenant identity or registration system.

Local mode uses AWS SAM to execute the same Lambda code with DynamoDB Local. Cloud mode uses the original SAM template and its AWS resources. The weather indicator is contextual; the demo schedule uses a fixed simulated disruption.
