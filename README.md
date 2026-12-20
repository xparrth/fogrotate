# FogRotate

**Recover disrupted appointments without adding slots.**

Built for [Winter Hacks 2026](https://www.wemakedevs.org/aws/winter) — Bharat Builds Tour, WeMakeDevs × AWS Builder Center.

## The problem

It's a foggy winter morning. Aarav has a 9:00 AM university document-verification appointment, but his delayed train means he cannot reach the office until 9:40 AM. Every slot is already booked. Cancelling his appointment wastes a slot; a direct swap does not work because the student at 9:40 AM cannot attend at 9:00 AM.

FogRotate treats this as a coordination problem. Instead of opening more slots, it finds a **cycle of mutually feasible exchanges**, collects everyone's consent, and commits the entire rotation as one transaction.

## See it in action

The reproducible demo simulates dense fog (180 m visibility) and a fully booked, three-person schedule:

| Student | Original slot | Can attend | After recovery |
| --- | --- | --- | --- |
| Aarav | 9:00 AM | 9:40 AM | 9:40 AM |
| Diya | 9:20 AM | 9:00 or 9:20 AM | 9:00 AM |
| Kabir | 9:40 AM | 9:20 or 9:40 AM | 9:20 AM |

```mermaid
flowchart LR
    A["Aarav · 09:00"] -->|takes 09:40| C["Kabir · 09:40"]
    C -->|takes 09:20| B["Diya · 09:20"]
    B -->|takes 09:00| A
```

| Measured in the demo | Before | After |
| --- | ---: | ---: |
| Feasible appointments | 2/3 | **3/3** |
| Disrupted appointments | 1 | **0** |
| Total booked slots | 3 | 3 |
| New slots created | 0 | **0** |
| Duplicate bookings | 0 | **0** |

One disrupted appointment recovered through three voluntary moves. No additional capacity required.

## Try different outcomes

Report the student's expected arrival, rather than choosing a prewritten recovery. Lambda finds the result against the same three booked slots:

| Reported arrival | Observed result |
| --- | --- |
| 9:20 AM (+20 min) | Two-person exchange |
| 9:40 AM (+40 min) | Three-person exchange |
| 10:00 AM (+60 min) | No safe exchange; existing bookings remain untouched |

Each student can open a separate review link, accept or keep their slot, and return their decision to DynamoDB. The administrator refreshes consent and commits only when everybody agrees. After commitment, **Verify saved schedule** independently reads both stored records and checks the revision, committed state, unanimous approval, feasibility and unique slots. A JSON recovery receipt can be downloaded.

## Office workspace and student portal

For a custom schedule, open **Manage appointments** from the dashboard and create an office workspace.

- **Office:** create, edit and cancel appointments; publish available slots; assign a student to an open slot; search the schedule and refresh the shared database.
- **Student:** open the office's booking link, reserve a free slot, and keep the private appointment link. Students can report their arrival window and opt out of exchanges without changing their booking.
- **Recovery:** find safe exchanges using the actual saved schedule; send separate consent links, commit an approved cycle and verify the saved schedule. Recalculate before proceeding to the next disruption.

Open **Samples, backup and link settings**, choose **Sample bookings = 30**, **Exchange length = 10** and **Open slots = 3**, then click **Load sample schedule**. This creates one ten-person exchange, 20 unaffected bookings and three separate available slots. Change all three values to explore other schedules, including a fully booked schedule with zero open slots. The workspace has no fixed 60-slot count limit; request and serialized DynamoDB item sizes are bounded to protect the service.

The three-person quick demo remains available independently.

## What we built

- **Weather-aware dashboard:** Delhi NCR visibility and temperature from [Open-Meteo](https://open-meteo.com/), a labelled fog simulation, availability windows, recovery metrics and an event log.
- **Directed graph matching:** an edge A → B means A can attend B's current slot. The Python engine checks availability, service, resource, duration and exchange eligibility; reverse breadth-first search discovers feasible long return paths, supplemented by bounded simple-cycle enumeration to discover longer alternatives and higher-recovery cycles. Compatible existing open slots are also considered. The search is deterministic but bounded; it does not claim a global optimum for arbitrarily large schedules.
- **Ranked recommendations:** prioritise the number of disrupted appointments recovered, then fewer moves, then smaller total time shifts. Cycles that recover nobody are discarded.
- **Consent before commitment:** participant-scoped, expiring bearer invitations provide a separate student review screen. Only the assigned move is returned and only that participant can decide with the invitation. Secrets are stored as hashes. A rejection or incomplete approval blocks the exchange.
- **Atomic exchange:** the backend recomputes feasibility, checks appointment times, validates unique slots and non-overlapping resource bookings and uses DynamoDB conditional transactions to update the schedule and proposal together. Concurrent or stale changes cannot overwrite a newer revision.
- **Isolated demo sessions:** bearer tokens separate sessions; expiring records and a fixed synthetic fixture make demonstrations repeatable. The office workspace persists until explicitly removed from the database; only quick-demo records expire automatically. The office workspace and recommendation API accept user-defined schedules. Workspace records include bookings, open slots and hashed access capabilities.

### Review and manage a schedule

- The office can export a private recovery key, restore a workspace, rotate the booking link, cancel proposals and view recent exchange/removal history. Student links can be reissued explicitly.
- Students can cancel future bookings or update availability with a version check. An unrelated edit no longer revokes valid approvals; a change to a participating appointment still does.
- A compatible open slot is a one-person recovery proposal. It requires consent and moves the original slot back into inventory, without creating capacity.

## How it runs on AWS

```mermaid
flowchart LR
    W["Open-Meteo"] --> UI["React + TypeScript dashboard"]
    UI --> API["API Gateway HTTP API"]
    API --> L["AWS Lambda · Python 3.12"]
    L --> G["Graph recovery engine"]
    L --> D[("Amazon DynamoDB")]
    L -.-> CW["CloudWatch Logs"]
    API -.-> CW
```

| AWS component | Purpose |
| --- | --- |
| Amazon API Gateway | HTTP endpoints for matching, sessions, proposals, decisions and commits |
| AWS Lambda | Schedule validation, deterministic graph search and consent/commit logic |
| Amazon DynamoDB | Composite-key session and proposal records, conditional writes, atomic transactions and TTL configuration |
| AWS SAM / CloudFormation | Reproducible serverless infrastructure in [template.yaml](template.yaml) |
| Amazon CloudWatch | API and Lambda logging configured in the cloud template |
| AWS SAM CLI + DynamoDB Local | Executes the same backend and transaction code locally, using Docker |

The recovery engine is deterministic and tested independently of AWS. DynamoDB, not the browser, is the authority for consent and commit in API mode.

## Run it locally

**No active AWS cloud account is required.** Install Python 3.12, Node.js 22.12+ (or 24), AWS CLI v2, AWS SAM CLI and Docker Desktop. Start Docker before running the backend.

Terminal 1 — from the repository root:

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
bash scripts/start_local.sh
```

On macOS the startup script detects Docker Desktop’s context socket. If SAM still cannot detect running Docker, run `export DOCKER_HOST="unix://$HOME/.docker/run/docker.sock"` before starting the script again.

Terminal 2:

```bash
cd frontend
npm ci
VITE_API_BASE_URL=/ npm run dev
```

Open **http://localhost:5173**; the header should say **AWS SAM Local**.

1. Select **09:40 AM** and click **Report fog delay**.
2. Click **Find safe exchange** to generate the three-way proposal.
3. Open a student's review link in a new tab, accept the move, then refresh consent in the office dashboard. Repeat for each student, or use the explicitly labelled administrator shortcuts in the quick demo only. Ordinary office workspaces require student review links.
4. Click **Commit atomic exchange**, then **Verify saved schedule** and download the receipt.
5. Reset and try 09:20 AM for a two-way exchange or 10:00 AM for the safe no-match outcome.

The script packages the Lambda, starts DynamoDB Local and creates the table; SAM listens on port 3000 and Vite proxies API requests. The first run pulls container images. Dummy credentials keep the local runner separate from your AWS account. To stop, press Ctrl+C in both terminals and run `docker compose -f compose.local.yaml down` from the root. Local database data persists in a named Docker volume. Do not run `docker compose down -v` unless you intend to delete it. Upgrading from the previous in-memory container starts a new local database; old in-memory records do not migrate automatically.

## Verification

**70 backend tests passed**, covering schedule validation, matching, proposal/consent state, stale revisions and transaction behaviour. Frontend production build and lint also passed.

The original three-way end-to-end smoke test passed on AWS SAM Local and DynamoDB Local. The expanded smoke test below exercises the upgraded workflow; it also passed against the Lambda handler served over HTTP with Moto-backed DynamoDB. Run it against SAM Local on your machine:

```bash
python3 scripts/smoke_local.py
python3 scripts/smoke_workspace.py
(cd frontend && node scripts/test-workspace.mjs --api)
```

```text
PASS: 2/3-way recovery, scoped consent, blocked premature/rejected commit, no solution, read-back, unique slots
PASS: self-booking, duplicate claim blocked, student delay, 60 appointments, 6 atomic cycles, zero disruptions, no lost or duplicate slots
PASS: configurable samples, open slots, 2/3/10/17-person cycle rendering
PASS: actual frontend sample through HTTP API, 10-person atomic recovery, student claims open slot
```

The backend integration suite also covers schedule sizes above 60 (125 appointments), exchanges of 10, 17 and 80 participants, stale approval races, and rejected-cycle suppression. This is functional verification, not a concurrent load benchmark.

The additional audit regressions cover a three-person alternative after refusal, a six-student optimum counterexample, randomized small-schedule comparisons against exhaustive enumeration, persistent workspaces, idempotent commit, readiness checks and student-only consent. The HTTP smoke test can also run against a test-only Moto adapter: `PYTHONPATH=. python scripts/test_http_moto.py`. Do not expose the adapter publicly.

Run the automated suite:

```bash
python -m pip install pytest moto ruff
python -m pytest -q
python -m ruff check backend tests scripts
(cd frontend && npm ci && npm run build && npm run lint && node scripts/test-workspace.mjs)
```

## Repository map

| Path | Purpose |
| --- | --- |
| [backend/](backend/) | Python Lambda, models, graph engine and DynamoDB persistence |
| [frontend/](frontend/) | React office dashboard, student booking portal, cycle visualizer and consent workflow |
| [fixtures/](fixtures/) | Reproducible winter disruption scenario |
| [tests/](tests/) | Automated tests, including Moto-backed DynamoDB tests |
| [scripts/](scripts/) | Lambda packaging, local runtime and smoke test |
| [docs/architecture.md](docs/architecture.md) | Architecture and transaction flow |

## Cloud deployment and current limits

The original core workflow was verified on **AWS SAM Local + Amazon DynamoDB Local**. The expanded workflow has automated and HTTP integration coverage using Moto and can be rerun on SAM Local with the smoke script. The cloud stack is defined in the SAM template, but live cloud deployment remains unverified: AWS service access is pending account activation/support.

After activation, authenticate using `aws login`, select your AWS Region, and run from the root:

```bash
bash scripts/build_lambda.sh
sam deploy --guided
```

Set the frontend backend URL to the stack's `ApiUrl` and configure the actual frontend origin. `EnableBackups=true` enables optional DynamoDB point-in-time recovery; it is off by default because it may incur additional charges. The template uses cloud DynamoDB by default; cloud usage may incur charges.

This is a hackathon prototype, not a live university booking integration. The quick demo intentionally uses three synthetic participants and a simulated disruption; the office workspace supports user-entered synthetic bookings, open-slot inventory and reported availability. The live weather feed provides context rather than predicting individual travel delays. Booking, appointment and review links are scoped capabilities, not verified institutional identity or notification delivery. Student IDs are self-reported. Administrator demo shortcuts are available only in the quick demo; ordinary office workspaces require participant review links. Protect recovery-key files and private links; replace a link to revoke the old one. No real students or production records are used. The browser-only mode is available separately and does not use AWS.


## Submission notes

- [Audit resolution and remaining boundaries](docs/audit-resolution.md)

- [Three-minute demonstration outline](docs/demo.md)
- [Technical questions and limitations](docs/judges-faq.md)
- AI-assisted coding and documentation: ChatGPT. The recovery logic runs deterministically, without an LLM.
- Weather context: [Open-Meteo](https://open-meteo.com/); fallback values are labelled.

## Weather-aware recovery (Delhi NCR)

The office workspace now includes a visibility outlook at eight representative locations
(Rohini, Shahdara, Dwarka, Central Delhi, South Delhi, Noida, Gurugram and Ghaziabad).
The Lambda `GET /api/v1/weather` endpoint queries Open-Meteo's hourly visibility
and WMO weather-code forecast in one multi-location request, normalizes the next
48 hours and caches successful responses for five minutes per warm process.
The frontend refreshes periodically and offers a manual refresh. Missing or
failed forecasts are marked unavailable; the monitor never substitutes simulated
values for live weather data. [Open-Meteo API documentation](https://open-meteo.com/en/docs).

Students or office staff optionally select a broad travel area (no GPS or home
address). The office sees upcoming bookings flagged for reduced visibility during
their configured travel planning window (one hour by default); the student sees a matching advisory and can
opt into browser notifications while their appointment tab is open. The student
can report their revised availability; this triggers the existing graph recovery
recommendations without automatically moving or cancelling any appointment.

Visibility below 500 m is flagged as very low; below 1,500 m or a forecast fog
code (45/48) is flagged as reduced. These are application advisory thresholds,
not official weather warnings. The map plots discrete coordinates, not continuous
fog boundaries or street-level sensors. Forecast grid cells can overlap and
reduced visibility can result from haze or other conditions. No ETA or transit
delay is inferred from weather. Optional regional SNS email advisories are described below; no subscription is configured by default.
The quick demo remains a separately labelled synthetic scenario.

Run using the same SAM Local/DynamoDB Local commands; outbound internet access
is required for live forecast retrieval. Mocked forecast and risk regression
tests run without internet access. Live cloud deployment is still unverified.

### Route planning, forecast history and scheduled advisories

An office or student may select an origin, one optional intermediate locality,
destination and a 15–180 minute travel planning window. The risk monitor checks
the forecast for every selected locality over that time window, highlights the
worst forecast point, and marks incomplete or stale coverage as unknown. Selecting
a booking highlights its ordered area samples on the office plot. The route
samples are user-selected areas, not a navigation route or a claim of road-level
weather coverage. No weather or traffic estimate mutates a booking.

The weather API also archives the first current-hour model estimate in DynamoDB,
with seven-day TTL in the cloud. The office can inspect up to 48 hours of collected
history for any selected locality. This is **archived forecast data**, not historical
sensor observations. History starts accumulating once the updated app is running.
Missing samples are not interpolated. The UI rejects forecasts fetched more than
15 minutes ago for new advisories.

#### Optional AWS background notifications

The SAM template includes an optional separate Lambda, EventBridge rule
(`rate(15 minutes)`) and regional SNS topic. By default they are disabled.
After AWS account activation, deploy with `EnableWeatherAutomation=true` only
if you want the cloud monitor and accept possible AWS usage charges. The scheduled
function archives weather without a browser and publishes reduced-visibility
advisories for the next three hours. Each zone/severity is suppressed within a
six-hour UTC bucket via a conditional DynamoDB claim. Standard SNS delivery and
retry uncertainty can still produce duplicates.

The topic output is `WeatherTopicArn`. A recipient subscribes to it using the
AWS SNS console, confirms the subscription email, and may set a subscription
filter policy such as `{"zone":["noida","central"]}` with message-attribute
scope. Messages contain a locality, forecast visibility and timestamp only.
They do not expose student names, route profiles, appointment links, or
booking data. There is no public email-collection or subscription endpoint.
The private portal continues to offer browser advisories while open.
No actual cloud subscriber or paid notification was configured by this project.

#### Optional traffic-aware driving estimates

The student portal can request a driving estimate between the saved origin and
destination (with optional intermediate area) for appointments within 48 hours.
The backend calls Google Routes API with `TRAFFIC_AWARE`, returning distance,
traffic-aware duration, baseline duration and the estimated difference.
These are representative locality-to-locality **driving** estimates, not
rail/bus delays or proof that fog caused the difference. The button is explicit
and the backend limits paid requests per participant to one per five-minute
bucket across Lambda instances. Configure provider-side daily quotas as well:
anonymous booking capabilities alone are not a production identity system.

The provider is disabled by default. To enable cloud estimates, provision an
AWS Secrets Manager secret containing a raw Google Routes API key, then deploy
with the optional `RoutesApiSecretArn` parameter. The key is fetched server-side
using narrowly scoped IAM. The Google Routes API requires billing and a key;
no key is included, and no live paid provider request has been made. Local
testing can inject `FOGROTATE_ROUTES_API_KEY` into the Lambda environment privately
(do not edit or commit the checked-in SAM environment file with secrets).
The mock tests exercise request construction and throttling without paid calls.
See [Google Routes API](https://developers.google.com/maps/documentation/routes/compute_route_directions),
[AWS SAM Schedule](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-property-function-schedule.html)
and [SNS subscription filters](https://docs.aws.amazon.com/sns/latest/dg/sns-subscription-filter-policies.html).

## Schedule-wide optimization and mobile access

**Default 15-minute rescheduling cutoff.** The office can configure 5–120 minutes.
The server closes changes, cancellation, assignment to open slots and exchange
consent/commit at the earliest affected source or destination deadline. Publishing
new slots must stay outside that window. The student portal shows the deadline in IST.
The quick demo uses its fixed simulation clock independently of the office workspace.

### Global recovery

Choose **Optimize all bookings** in the office workspace. The Hungarian assignment
algorithm evaluates compatible slots and existing open capacity across each service,
resource and duration group in O(n²m) time (n eligible bookings, m eligible slots).
It first minimizes unresolved disruptions, then prioritizes urgent disruptions,
minimizes moves, avoids repeatedly moving the same students, and minimizes total
time shift. The output is decomposed into independent cycles and chains ending at
existing open slots. Every component still requires unanimous consent and a
DynamoDB transaction. Re-run after each successful exchange or schedule revision.

The assignment is exact for the stated grouped matching objective within the
implemented group bounds (160 rows, 320 columns); shared student overlap constraints
and declined proposals can reduce feasible recovery. The UI identifies such
limited plans. The original bounded graph recommendations are also available.

**Compare recovery strategies** runs a reproducible, non-writing simulation
with configurable size, seed, disruption probability and open capacity. For
60 synthetic bookings, seed 42, 25% disruption probability and 3 open slots:
15 are disrupted; the two-way/open strategy recovers 10, the graph strategy 12,
and global assignment 14. These are simulated outcomes assuming consent, not
measured real-world outcomes. Runtime is measured on each run, not hardcoded.

### Office workflows

- Import bookings using the downloadable CSV template (explicit timezone required).
  The server validates the complete batch and writes it only on a matching revision.
- Publish consecutive slots, assign resources, specify a recovery priority and
  maximum tolerated movement. Previous exchange counts persist in the database.
- Students may join a service-specific waiting list with a date/time window and
  receive a private status/booking link. Compatible public slots are reserved
  for the oldest eligible outstanding request until it claims, withdraws or
  expires; claiming a slot removes the request in the same conditional write.
  The office sees active requests and retains control over manual scheduling
  and recovery. Students must revisit the link; no personal push notification
  is implied.
- Existing search, booking URLs, revision checks and independent consent links remain.

### Install the mobile web app

The production frontend includes a PWA manifest, app icons and a service worker
that only caches a generic offline notice. Private data and API responses are not
cached. Start the SAM backend, then run:

```bash
cd frontend
npm install
npm run build
npm run preview
```

Open the preview on localhost, or serve it over HTTPS with the configured AWS
API. On Android Chrome choose **Install app** / **Add to Home screen**; on iOS
Safari use Share → Add to Home Screen. Students can open booking, appointment and
consent links on mobile, or paste a link using **Student portal** from the app
home. A physical phone cannot reach the Mac's localhost: use a reachable HTTPS
deployment and share links generated from that deployment.

This is an installable responsive web app, not a native APK or iOS binary.
Existing local and AWS SAM deployment paths remain; live cloud deployment,
physical-device install and external SNS delivery need verification in an active
AWS account and on the target phone.
