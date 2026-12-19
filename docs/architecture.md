# Architecture

```mermaid
flowchart LR
    UI[React dashboard] --> API[API Gateway HTTP API / SAM Local]
    API --> L[Python Lambda]
    L --> G[Directed graph / DFS]
    L --> D[(DynamoDB / DynamoDB Local)]
    G --> L
```

1. A demo session loads a synthetic fog-disrupted three-person appointment schedule.
2. An edge means a participant can attend another participant's existing compatible slot.
3. The backend searches feasible directed cycles of length two or three and ranks them by disruptions recovered, then fewer moves, then total shift.
4. The selected proposal records each participant's consent in a DynamoDB item. Session tokens isolate separate demo sessions.
5. The final exchange uses a DynamoDB transaction with revision and state checks. Stale, rejected or partially approved proposals cannot commit.
6. The returned schedule is displayed by the frontend. No appointments are added; all slot IDs remain unique.

Local mode uses AWS SAM to execute the same Lambda code with DynamoDB Local. Cloud mode uses the original SAM template and its AWS resources. The weather indicator is contextual; the demo schedule uses a fixed simulated disruption.
