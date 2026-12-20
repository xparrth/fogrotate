from datetime import UTC, datetime, timedelta

import pytest

from backend import weather
from backend.handler import lambda_handler
from tests.test_demo_api import call, demo_environment  # noqa: F401
from tests.test_workspace import open_workspace, save, slot


def test_parse_location_samples():
    now = datetime(2026, 12, 20, 3, 15, tzinfo=UTC)
    payload = [{"latitude": lat, "longitude": lon, "hourly": {
        "time": ["2026-12-20T02:00", "2026-12-20T03:00", "2026-12-20T04:00"],
        "visibility": [800, 240, None], "weather_code": [0, 45, None]}}
        for _, lat, lon in weather.ZONES.values()]
    result = weather.parse_forecast(payload, now)
    assert len(result["zones"]) == 8
    assert result["zones"][0]["hours"][0]["visibility_m"] == 240
    assert result["zones"][0]["hours"][1]["visibility_m"] is None
    assert result["zones"][0]["hours"][0]["time"].endswith("+00:00")
    with pytest.raises(ValueError):
        weather.parse_forecast(payload[:1], now)


def test_weather_route_failure(monkeypatch):
    def down():
        raise OSError("provider unavailable")
    monkeypatch.setattr("backend.handler.get_forecast", down)
    event = {"rawPath": "/api/v1/weather", "requestContext": {"http": {"method": "GET"}}}
    assert lambda_handler(event, None)["statusCode"] == 503
    monkeypatch.setattr("backend.handler.get_forecast", lambda: {"source": "Open-Meteo forecast", "zones": []})
    assert lambda_handler(event, None)["statusCode"] == 200
    event["requestContext"]["http"]["method"] = "POST"
    assert lambda_handler(event, None)["statusCode"] == 405


@pytest.mark.usefixtures("demo_environment")
def test_travel_area_and_availability_workflow():
    w = open_workspace()
    t = datetime.now(UTC) + timedelta(days=1)
    assert save(w["session_token"], 0, [], [slot("s1", t)])[0] == 200
    status, r = call("POST", "/api/v1/demo/booking", w["booking_token"], {
        "student_name": "Travel student", "student_id": "student1", "slot_id": "s1",
        "allow_exchange": True, "travel_zone": "noida",
    })
    assert status == 201 and r["appointment"]["travel_zone"] == "noida"
    a = r["appointment"]
    token = r["access_token"]
    request = {"earliest_start": (t+timedelta(minutes=20)).isoformat(),
               "latest_start": (t+timedelta(minutes=40)).isoformat(),
               "allow_exchange": True, "version": a["version"], "travel_zone": "west"}
    assert call("POST", "/api/v1/demo/student", token, {**request, "travel_zone": "unknown"})[0] == 422
    assert call("POST", "/api/v1/demo/student", token, request)[0] == 200
    _, current = call("GET", "/api/v1/demo/session", w["session_token"])
    assert current["disrupted_count"] == 1
    assert current["schedule"]["appointments"][0]["travel_zone"] == "west"
    assert current["schedule"]["appointments"][0]["slot"] == a["slot"]
