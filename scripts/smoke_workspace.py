"""HTTP smoke test for a dynamic workspace; runs against SAM Local."""

from datetime import UTC, datetime, timedelta

from smoke_local import call


def run():
    prefix = "/api/v1/demo/"
    workspace = call("POST", prefix + "sessions", 201, body={"workspace": True})
    admin, booking = workspace["session_token"], workspace["booking_token"]
    start = datetime.now(UTC) + timedelta(days=2)

    def time(index):
        return (start + timedelta(minutes=index * 20)).isoformat()

    def slot(i, desk, index):
        return {
            "slot_id": f"s{i}", "service_id": "verification", "resource_id": desk,
            "starts_at": time(index), "duration_minutes": 20,
        }

    open_slot = slot("open", "desk-extra", 0)
    call("POST", prefix + "schedule", 200, admin, {
        "revision": 0, "appointments": [], "available_slots": [open_slot],
    })
    booked = call("POST", prefix + "booking", 201, booking, {
        "student_name": "Synthetic student", "slot_id": open_slot["slot_id"],
        "allow_exchange": True,
    })
    call("POST", prefix + "booking", 409, booking, {
        "student_name": "Duplicate claim", "slot_id": open_slot["slot_id"],
        "allow_exchange": True,
    })
    call("POST", prefix + "student", 200, booked["access_token"], {
        "earliest_start": time(1), "latest_start": time(2), "allow_exchange": True, "version": booked["appointment"]["version"],
    })
    current = call("GET", prefix + "session", 200, admin)
    assert current["disrupted_count"] == 1
    rows = []
    for i in range(60):
        desk, j = divmod(i, 10)
        rows.append({
            "appointment_id": f"a{i}", "participant_id": f"p{i}",
            "student_name": f"Sample student {i+1}", "slot": slot(i, f"desk-{desk}", j),
            "earliest_start": time(2 if j == 0 else 0 if j == 1 else 1 if j == 2 else j),
            "latest_start": time(2 if j == 0 else j), "allow_exchange": True, "version": 0,
        })
    current = call("POST", prefix + "schedule", 200, admin, {
        "revision": current["revision"], "appointments": rows, "available_slots": [],
    })
    assert current["disrupted_count"] == 6
    for remaining in range(6, 0, -1):
        pid = current["recommendations"][0]["proposal_id"]
        proposal = call("POST", prefix + "proposals", 201, admin, {"proposal_id": pid})
        call("POST", prefix + "commit", 409, admin, {"proposal_id": pid})
        for invitation in proposal["invitations"].values():
            call("POST", prefix + "review", 200, invitation, {"decision": "approved"})
        current = call("POST", prefix + "commit", 200, admin, {"proposal_id": pid})
        assert current["disrupted_count"] == remaining - 1
    saved = call("GET", prefix + "session", 200, admin)
    assert saved["schedule"] == current["schedule"]
    assert len(saved["schedule"]["appointments"]) == 60
    assert {a["slot"]["slot_id"] for a in saved["schedule"]["appointments"]} == {
        a["slot"]["slot_id"] for a in rows
    }
    print("PASS: self-booking, duplicate claim blocked, student delay, 60 appointments, 6 atomic cycles, zero disruptions, no lost or duplicate slots")


if __name__ == "__main__":
    run()
