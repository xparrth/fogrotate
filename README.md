# FogRotate — Winter Hacks

FogRotate is an appointment recovery demo for university offices during dense winter fog. When travel delays make an appointment impossible, a directed graph finds a feasible two- or three-person exchange. Every participant must approve before the backend commits all moves as a single DynamoDB transaction. No additional slots are needed.

## Run locally with AWS tools

Requirements: Python 3.12, Node.js 22.12+ (or 24), AWS CLI v2, AWS SAM CLI, Docker Desktop running. An active AWS account is **not** required.

From the repository root, in terminal 1:

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
bash scripts/start_local.sh
```

The script starts Amazon DynamoDB Local, creates the composite-key table, packages the Python Lambda for its x86_64 runtime, and runs AWS SAM on port 3000. Database data is in-memory and is lost when the container stops. The first launch may take a few minutes to fetch the container images.

In terminal 2:

```bash
cd frontend
npm ci
VITE_API_BASE_URL=/ npm run dev
```

Open **http://localhost:5173**. The header should show **SAM Local API**. Vite proxies same-origin API calls to SAM, avoiding CORS issues. Click Simulate Dense Fog Delay → Run DFS Cycle Recovery → Approve All → Commit Atomic Exchange. The API uses a fixed three-person simulation; availability editing is only enabled in the separate browser-only simulator. The live weather indicator is contextual; the recovery demo is explicitly simulated, not a real appointment scheduling service.

To test the local API (in a third terminal at the repository root):

```bash
python3 scripts/smoke_local.py
```

This verifies health, a 3-way exchange, rejection of a premature commit, unanimous consent, successful commit and unique resulting slots.

To stop: press Ctrl+C in the two running terminals, then `docker compose -f compose.local.yaml down`. The script uses dummy credentials only; it does not create cloud resources or charge your AWS account.

## AWS architecture

React/Vite → Amazon API Gateway HTTP API → AWS Lambda (Python 3.12) → Amazon DynamoDB (conditional writes and transactions). AWS SAM CLI and the official DynamoDB Local image provide the local execution environment; the browser-only simulator is separate and does not call AWS.

## Cloud deployment (optional)

After your AWS account is activated, set the correct AWS Region and authenticate using `aws login`. From the root, run `bash scripts/build_lambda.sh`, then `sam deploy --guided`. Use the deployed stack's ApiUrl in the frontend backend setting. The cloud template uses AWS DynamoDB by default; local endpoint configuration is only applied by the local runner. Cloud deployment may incur AWS charges depending on your plan and usage.

## Tests

```bash
python -m pip install pytest moto ruff
python -m pytest -q
python -m ruff check backend tests scripts
cd frontend && npm ci && npm run build && npm run lint
```

Unit tests mock AWS DynamoDB using Moto. The HTTP smoke test is separate and should be run against the actual local AWS SAM endpoint.
