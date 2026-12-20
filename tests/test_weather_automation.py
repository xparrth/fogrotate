import json
from datetime import UTC, datetime, timedelta
from io import BytesIO

import boto3
import pytest

from backend import travel, weather_archive
from tests.test_demo_api import call, demo_environment  # noqa: F401
from tests.test_workspace import open_workspace, save, slot

pytestmark = pytest.mark.usefixtures("demo_environment")


def regional_forecast(now):
    hour = now.replace(minute=0, second=0, microsecond=0)
    return {"fetched_at": now.isoformat(), "zones": [{
        "id": "noida", "name": "Noida",
        "hours": [{"time": hour.isoformat(), "visibility_m": 180, "weather_code": 45}],
    }, {
        "id": "central", "name": "Central Delhi",
        "hours": [{"time": hour.isoformat(), "visibility_m": 8000, "weather_code": 0}],
    }]}


def test_snapshot_and_regional_alert_dedup(monkeypatch):
    now = datetime.now(UTC)
    forecast = regional_forecast(now)
    monkeypatch.setattr(weather_archive, "_saved_hour", None)
    weather_archive.snapshot(forecast, now)
    weather_archive.snapshot(forecast, now)
    history = weather_archive.history(now)["snapshots"]
    assert len(history) == 1 and history[0]["zones"][0]["visibility_m"] == 180
    assert call("GET", "/api/v1/weather/history")[0] == 200
    sns = boto3.client("sns")
    topic = sns.create_topic(Name="regional-weather-test")["TopicArn"]
    monkeypatch.setenv("FOGROTATE_WEATHER_TOPIC", topic)
    assert weather_archive.publish_advisories(forecast, now)["sent"] == 1
    assert weather_archive.publish_advisories(forecast, now)["sent"] == 0
    # Stale weather never sends an advisory.
    with pytest.raises(ValueError):
        weather_archive.publish_advisories(forecast, now + timedelta(hours=1))


def test_no_topic_no_publish(monkeypatch):
    monkeypatch.delenv("FOGROTATE_WEATHER_TOPIC", raising=False)
    assert weather_archive.publish_advisories(regional_forecast(datetime.now(UTC))) == {"sent": 0, "enabled": False}


def test_private_route_estimate_and_rate_limit(monkeypatch):
    w = open_workspace()
    start = datetime.now(UTC) + timedelta(days=1)
    assert save(w["session_token"], 0, [], [slot("route", start)])[0] == 200
    status, booked = call("POST", "/api/v1/demo/booking", w["booking_token"], {
        "student_name": "Test commuter", "student_id": "E1", "slot_id": "route",
        "allow_exchange": True, "travel_zone": "noida", "travel_via": "south",
        "travel_destination": "central", "travel_minutes": 90,
    })
    assert status == 201 and booked["appointment"]["travel_minutes"] == 90
    assert call("POST", "/api/v1/demo/student-travel", w["booking_token"])[0] == 401
    token = booked["access_token"]
    monkeypatch.delenv("FOGROTATE_ROUTES_API_KEY", raising=False)
    monkeypatch.delenv("FOGROTATE_ROUTES_SECRET_ARN", raising=False)
    assert call("POST", "/api/v1/demo/student-travel", token)[0] == 503
    monkeypatch.setenv("FOGROTATE_ROUTES_API_KEY", "test-only-key")
    seen = []

    def fake(req, timeout):
        seen.append(json.loads(req.data))
        assert req.full_url == "https://routes.googleapis.com/directions/v2:computeRoutes"
        return BytesIO(json.dumps({"routes": [{"duration": "3600s", "staticDuration": "2700s", "distanceMeters": 20000}]}).encode())

    monkeypatch.setattr(travel, "urlopen", fake)
    status, estimate = call("POST", "/api/v1/demo/student-travel", token)
    assert status == 200 and estimate["traffic_difference_seconds"] == 900
    assert seen[0]["routingPreference"] == "TRAFFIC_AWARE" and len(seen[0]["intermediates"]) == 1
    assert call("POST", "/api/v1/demo/student-travel", token)[0] == 429
    assert len(seen) == 1
    # An ETA never alters the booking or the consent flow.
    _, current = call("GET", "/api/v1/demo/student", token)
    assert current["appointment"] == booked["appointment"]


def test_invalid_route_fields():
    w = open_workspace()
    start = datetime.now(UTC) + timedelta(days=1)
    assert save(w["session_token"], 0, [], [slot("route-invalid", start)])[0] == 200
    request = {"student_name": "Test", "slot_id": "route-invalid", "student_id": "T"}
    for fields in ({"travel_minutes": 2}, {"travel_destination": "central"},
                   {"travel_zone": "noida", "travel_via": "noida"}):
        assert call("POST", "/api/v1/demo/booking", w["booking_token"], {**request, **fields})[0] == 422
    _, view = call("GET", "/api/v1/demo/booking", w["booking_token"])
    assert len(view["available_slots"]) == 1
