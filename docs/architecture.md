# Architecture

```mermaid
flowchart LR
    UI[React dashboard] --> API[API Gateway HTTP API / SAM Local]
    API --> L[Python Lambda]
    L --> G[Directed graph / DFS]
    L --> D[(DynamoDB / DynamoDB Local)]
    G --> L
```

1. A demo session loads a synthetic three-person schedule and applies the reported arrival delay (20, 40 or 60 minutes) to the first appointment.
2. An edge means a participant can attend another participant's existing compatible slot.
3. The backend searches feasible directed cycles of length two or three and ranks them by disruptions recovered, then fewer moves, then total shift.
4. The selected proposal stores decisions and hashes of unique participant invite secrets in DynamoDB. The administrator session token is separate; a student link can retrieve and decide only its assigned move.
5. The final exchange uses a DynamoDB transaction with revision and state checks. Stale, rejected or partially approved proposals cannot commit.
6. The returned schedule is displayed by the frontend. An independent read-back verifies proposal status, schedule revision, consent, feasibility and uniqueness. No appointments are added; all slot IDs remain unique.

Local mode uses AWS SAM to execute the same Lambda code with DynamoDB Local. Cloud mode uses the original SAM template and its AWS resources. The weather indicator is contextual; the demo schedule uses a fixed simulated disruption.
