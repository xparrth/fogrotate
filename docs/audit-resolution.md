# Pre-submission audit resolution

This is the disposition of the original 86-point independent review. It distinguishes implemented fixes from controls that mitigate risk and deliberately deferred production architecture. The local verification uses the Lambda handler with Moto, not a live AWS account. Workspaces are independent, and identities are self-reported; do not store real institutional records in this prototype.

**Status:** Fixed = implemented in code; Improved = partial mitigation with a stated boundary; Deferred = deliberately not claimed as implemented.

| # | Finding | Disposition |
|---:|---|---|
| 1 | Longer alternative missed | Fixed for reproduced case; bounded cycle enumeration supplements BFS. |
| 2 | Lower recovery count | Fixed for reproduced counterexample and randomized six-student oracle cases; not an unlimited global optimum. |
| 3 | 24-hour schedule expiry | Fixed for new workspaces; legacy in-memory/TTL data cannot be guaranteed to migrate. |
| 4 | Admin impersonates student consent | Fixed: admin decisions allowed only in quick demo. |
| 5 | Repeated bookings | Improved: self-reported normalized student ID, duplicate active service booking check, overlapping identity constraint. No verified identity. |
| 6 | Same resource across workspaces | Deferred: schedules are independent; global institution-wide inventory requires tenant identity and resource model. |
| 7 | Open slot ignored | Fixed: consented single move returns original slot to inventory. |
| 8 | Rejected offer reappears | Fixed for unchanged participating data; proposal IDs remain excluded regardless of unrelated revision. |
| 9 | Unrelated booking invalidates approvals | Fixed: validate participating appointment versions, not overall revision alone. |
| 10 | Link generation invalidates proposal | Fixed: unchanged appointment versions retained. |
| 11 | Identical availability | Fixed: unchanged schedule writes retain versions; no-op returns current revision. |
| 12 | Cannot withdraw approval | Fixed before commit: student may decline an approved pending exchange. |
| 13 | Expired proposal | Fixed: derived closed status and server validation. |
| 14 | Cancel proposal | Fixed: office cancellation API and control. |
| 15 | Retry commit | Fixed: committed proposal is idempotent. |
| 16 | Hidden recommendation page | Fixed: 30-item pages and explicit next/previous controls. |
| 17 | Eight candidate restriction | Improved: BFS baseline plus bounded enumeration; explicit search limits remain. |
| 18 | Global optimization | Deferred: ranking candidates is not global timetable optimization. |
| 19 | Missing exchange history | Fixed: persistent proposal records and paged history. |
| 20 | Case-variant resource names | Fixed: normalized case and whitespace for overlap/compatibility. |
| 21 | New past appointments | Fixed: new/changed slot times must be future. |
| 22 | Past slots included in open count | Fixed: future count and elapsed slot labels. |
| 23 | Stale student update | Fixed: required appointment version. |
| 24 | Link replaced silently | Fixed: explicit warning before replacement. |
| 25 | Lost personal link | Improved: office may reissue; no independent identity-based retrieval. |
| 26 | Concurrent unrelated claims | Improved: bounded server retry after conflicting revision; shared item still contended. |
| 27 | Input validation | Improved: bounded IDs, nonblank resources, student/slot validation. |
| 28 | Duration bounds | Fixed: API matches 1–240 minutes. |
| 29 | Undo destructive edits | Improved: explicit confirmation, schedule export and removal audit; no silent restoration of revoked links. |
| 30 | Cancellation history | Improved: last 50 removal records; no full archival system. |
| 31 | Stale appointment screen | Improved: focus refresh, periodic refresh when not editing, and explicit refresh. |
| 32 | Stale consent screen | Improved: periodic and focus refresh. |
| 33 | Manual office refresh | Improved: periodic and focus sync, paused during edits. |
| 34 | Appointment sorting | Fixed: chronological order. |
| 35 | Recovered status | Improved: distinguish recovered bookings when current proposal/history is loaded. |
| 36 | Past status | Fixed: report elapsed, not falsely assume completion or no-show. |
| 37 | Search empty state | Fixed. |
| 38 | Date-less graph | Improved: full dates in movement rows and SVG titles. |
| 39 | Truncated names | Improved: full names in accessible SVG titles and movement rows. |
| 40 | Large cycle display | Improved: scrollable graph through 40 nodes; ordered list for larger cycles. |
| 41 | Missing appointment duration | Fixed: duration printed in booking choices. |
| 42 | Booking list pagination | Fixed: 12 bookings per page. |
| 43 | Restore loading state | Improved: busy state on restore, controls blocked during request. |
| 44 | Backend endpoint lost | Fixed: explicit endpoint passed to workspace. |
| 45 | Invalid JSON error | Improved: readable HTTP errors and timeout for workspace requests. |
| 46 | Stale verified status | Fixed: clear before verification and on data revision change. |
| 47 | Overnight sample appointments | Fixed: sample times spread across business-hour blocks. |
| 48 | UI filler copy | Improved: concise office labels, required consent and recovery-key warnings retained. |
| 49 | Low API throttling | Improved: 25 requests/sec and 50 burst configured per route; not a load guarantee. |
| 50 | Retry handling | Improved: bounded GET retries and server claim retries; no unsafe blind POST retries. |
| 51 | Single-item contention | Deferred: same atomic two-record design; sharding requires a storage redesign. |
| 52 | Record-size ceiling | Retained deliberately: conservative byte ceiling protects DynamoDB's item limit. |
| 53 | Pairwise graph build | Improved: search has deterministic budgets; quadratic graph construction remains. |
| 54 | Lambda capacity | Improved: 512 MB/25 sec; live performance unverified. |
| 55 | Misleading health | Fixed: explicit database readiness route; liveness remains separate. |
| 56 | In-memory local DB | Fixed in Compose configuration: named persistent volume; Docker execution not validated in this environment. |
| 57 | Unpinned DynamoDB image | Improved: image override; default official latest remains until a tested digest is available. |
| 58 | Cloud frontend hosting | Deferred: no live account/deployment authorization; existing SAM API remains deployable separately from frontend. |
| 59 | CORS origin | Improved: documented configurable exact origin and frontend API endpoint. |
| 60 | Premature startup message | Fixed: says starting, not ready. |
| 61 | Student identity | Deferred: ID is self-reported, not institutional authentication. |
| 62 | Staff identity | Deferred: scoped admin capability, not verified staff authentication. |
| 63 | Link abuse | Improved: duplicate ID checks and throttling; anonymous reservation abuse still possible. |
| 64 | Revoke booking link | Fixed: explicit link rotation. |
| 65 | Office access recovery | Improved: private recovery-key export/restore; no password/account recovery. |
| 66 | Decision actor history | Fixed: actor kind and decision timestamp recorded; identity not verified. |
| 67 | Institutional directory | Deferred: no institution integration or source of truth. |
| 68 | Automatic notifications | Deferred: explicit links, no email/SMS service or paid resources. |
| 69 | Student cancellation | Fixed: cancel future appointment returns slot. |
| 70 | Student history | Deferred: private link is appointment-scoped, not an account-level history. |
| 71 | Multiple schedule management | Improved: separate recovery keys, not a central account dashboard. |
| 72 | Point-in-time recovery | Improved: optional SAM parameter, off by default to avoid added charges. |
| 73 | Weather not driving algorithm | Retained intentionally: weather context is not evidence of an individual's arrival; matching uses reported availability. |
| 74 | No office weather | Fixed: displayed weather context in office workspace. |
| 75 | Fixed Delhi location | Retained intentionally: original Delhi NCR winter scenario, no location tracking. |
| 76 | Weather never refreshes | Fixed: refresh every five minutes on both dashboards. |
| 77 | Disruption reason | Deferred: availability is the authoritative recovery input; no transport integration. |
| 78 | Incompatible demonstration purposes | Fixed: quick-demo labels match verification service. |
| 79 | Full browser E2E | Deferred: browser executable unavailable in current environment; SSR and HTTP tests run. |
| 80 | Algorithm alternative test gap | Fixed: regression for short decline/long feasible alternative. |
| 81 | Concurrency benchmark | Deferred: conditional operations are tested; no real multi-user load benchmark. |
| 82 | Only forced-cycle test | Improved: counterexamples and randomized small matching schedules. |
| 83 | Exact small-graph comparison | Fixed: seeded random oracle test. |
| 84 | Legacy duplicate backend | Fixed: removed unused demo module and empty weather module. |
| 85 | Old DFS helper | Retained deliberately as exhaustive small-graph test oracle; runtime uses bounded search. |
| 86 | CI | Implemented GitHub Actions workflow in source; remote CI execution must be verified separately. |

## Verification and limits

The regression suite includes the original 59 tests plus 11 additional audit tests. HTTP smoke tests exercise the original quick demo, the 60-appointment workspace, and the actual React sample generator with a ten-person atomic exchange. Frontend type-checking, production build, lint and graph rendering are separate checks.

The existing DynamoDB snapshot/CAS transaction model is retained. A large or dense graph remains bounded, and booking records are subject to item-size limits; there is no claim of arbitrary scale, verified identity, institution-wide overlap prevention, or a live cloud deployment.
