"""Exercise the live SAM HTTP API without real AWS credentials."""

import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3000"


def call(method, path, expected, token=None, body=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=90) as res:
            status, result = res.status, json.load(res)
    except urllib.error.HTTPError as exc:
        status, result = exc.code, json.load(exc)
    if status != expected:
        raise RuntimeError(f"{method} {path}: expected {expected}, got {status}: {result}")
    return result


def session(delay):
    return call("POST", "/api/v1/demo/sessions", 201, body={"arrival_delay_minutes": delay})


def recovery(delay, size):
    started = session(delay)
    token = started["session_token"]
    proposal = started["recommendations"][0]
    pid = proposal["proposal_id"]
    assert started["disrupted_count"] == 1
    assert len(proposal["moves"]) == size
    created = call("POST", "/api/v1/demo/proposals", 201, token, {"proposal_id": pid})
    invites = created["invitations"]
    assert len(invites) == size
    call("POST", "/api/v1/demo/commit", 409, token, {"proposal_id": pid})
    for participant, invite in invites.items():
        view = call("GET", "/api/v1/demo/review", 200, invite)
        assert view["participant_id"] == participant
        call("GET", "/api/v1/demo/session", 401, invite)
        call("POST", "/api/v1/demo/review", 200, invite, {"decision": "approved"})

    final = call("POST", "/api/v1/demo/commit", 200, token, {"proposal_id": pid})
    assert final["disrupted_count"] == 0
    assert final["exchange"]["status"] == "committed"
    saved = call("GET", "/api/v1/demo/session", 200, token)
    record = call("GET", f"/api/v1/demo/proposal?proposal_id={pid}", 200, token)
    assert record["status"] == "committed"
    assert saved["revision"] == final["revision"] == 1
    assert saved["schedule"] == final["schedule"]
    before = [a["slot"]["slot_id"] for a in started["schedule"]["appointments"]]
    after = [a["slot"]["slot_id"] for a in saved["schedule"]["appointments"]]
    assert len(set(after)) == len(after)
    assert sorted(before) == sorted(after)


def run():
    assert call("GET", "/api/v1/health", 200)["status"] == "healthy"
    recovery(40, 3)
    recovery(20, 2)
    no_solution = session(60)
    assert no_solution["disrupted_count"] == 1
    assert no_solution["recommendations"] == []
    rejected = session(40)
    token = rejected["session_token"]
    pid = rejected["recommendations"][0]["proposal_id"]
    proposal = call("POST", "/api/v1/demo/proposals", 201, token, {"proposal_id": pid})
    invite = next(iter(proposal["invitations"].values()))
    call("POST", "/api/v1/demo/review", 200, invite, {"decision": "rejected"})
    call("POST", "/api/v1/demo/commit", 409, token, {"proposal_id": pid})
    saved = call("GET", "/api/v1/demo/session", 200, token)
    assert saved["schedule"] == rejected["schedule"]
    print("PASS: 2/3-way recovery, scoped consent, blocked premature/rejected commit, no solution, read-back, unique slots")


if __name__ == "__main__":
    run()
