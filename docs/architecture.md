# Architecture

```mermaid
flowchart LR
    S[Student booking / availability / consent] --> API
    UI[React office dashboard] --> API[API Gateway HTTP API / SAM Local]
    API --> L[Python Lambda]
    L --> G[Directed graph / BFS]
    L --> D[(DynamoDB / DynamoDB Local)]
    G --> L
```

1. A demo session loads a synthetic three-person schedule and applies the reported arrival delay (20, 40 or 60 minutes) to the first appointment.
2. An edge means a participant can attend another participant's existing compatible slot.
3. The backend uses reverse BFS from each disrupted appointment to find shortest feasible return paths from its outgoing neighbors. Longer cycles are supported without exhaustive cycle enumeration. It retains up to eight candidates per anchor, removes rotational duplicates, and ranks by disruptions recovered, then fewer moves, then total shift.
4. The selected proposal stores decisions and hashes of unique participant invite secrets in DynamoDB. The administrator session token is separate; a student link can retrieve and decide only its assigned move.
5. The final exchange uses a DynamoDB transaction with revision and state checks. Stale, rejected or partially approved proposals cannot commit.
6. The returned schedule is displayed by the frontend. An independent read-back verifies proposal status, schedule revision, consent, feasibility and uniqueness. No appointments are added; all slot IDs remain unique.

## Dynamic workspace

The administrator creates a workspace record with a revision, booked appointments and open slots. The office can replace the validated inventory at the expected revision. A booking capability can read only future open slots and make a conditional claim; a personal appointment capability can read and update only its participant's availability. Capability secrets are hashed in DynamoDB. Cancellation revokes the corresponding private link. Any schedule edit invalidates earlier uncommitted proposals, and consent writes transactionally check the current schedule revision. Declined proposals are excluded at the same revision. The existing graph and consent/commit engine then operates on the new schedule without a separate database or server. Unlike quick-demo sessions, workspace time checks use the actual current time.

The workspace has no fixed appointment count; it conservatively bounds encoded records to 300 KiB (below the DynamoDB 400 KB item limit) and request bodies to 512 KiB. It uses the same session-scoped database model, not a production multi-tenant identity or registration system.

Local mode uses AWS SAM to execute the same Lambda code with DynamoDB Local. Cloud mode uses the original SAM template and its AWS resources. The weather indicator is contextual; the demo schedule uses a fixed simulated disruption.
