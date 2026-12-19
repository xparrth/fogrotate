"""Exercise the live local HTTP API without real AWS credentials."""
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


def run():
    health = call("GET", "/api/v1/health", 200)
    assert health["status"] == "healthy"
    session = call("POST", "/api/v1/demo/sessions", 201)
    token = session["session_token"]
    proposal = session["recommendations"][0]
    pid = proposal["proposal_id"]
    assert session["disrupted_count"] == 1
    assert len(proposal["moves"]) == 3
    call("POST", "/api/v1/demo/proposals", 201, token, {"proposal_id": pid})

    call("POST", "/api/v1/demo/commit", 409, token, {"proposal_id": pid})
    for move in proposal["moves"]:
        call("POST", "/api/v1/demo/decisions", 200, token, {
            "proposal_id": pid,
            "participant_id": move["participant_id"],
            "decision": "approved",
        })
    final = call("POST", "/api/v1/demo/commit", 200, token, {"proposal_id": pid})
    assert final["disrupted_count"] == 0
    assert final["exchange"]["status"] == "committed"
    slots = [a["slot"]["slot_id"] for a in final["schedule"]["appointments"]]
    assert len(set(slots)) == len(slots)
    print("PASS: health, 3-way recovery, premature commit blocked, approvals, atomic commit, no duplicate slots")


if __name__ == "__main__":
    run()
