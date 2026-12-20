"""Coarse Open-Meteo model forecasts for fixed Delhi NCR sample locations.

Never infer a student's arrival time from weather. The feed contains no
personal data and never silently substitutes fabricated observations.
"""
import json
import math
import time
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode
from urllib.request import urlopen

# Representative locality centres, not road-level sensors.
ZONES = {
    "north": ("Rohini", 28.7383, 77.0822),
    "north-east": ("Shahdara", 28.6730, 77.2850),
    "west": ("Dwarka", 28.5921, 77.0460),
    "central": ("Central Delhi", 28.6328, 77.2197),
    "south": ("South Delhi", 28.5290, 77.2200),
    "noida": ("Noida", 28.5355, 77.3910),
    "gurugram": ("Gurugram", 28.4595, 77.0266),
    "ghaziabad": ("Ghaziabad", 28.6692, 77.4538),
}
_cache = None
_cached_at = 0.0


def _number(value):
    return value if type(value) in (int, float) and math.isfinite(value) and value >= 0 else None


def parse_forecast(payload, now):
    if not isinstance(payload, list) or len(payload) != len(ZONES):
        raise ValueError("Unexpected forecast response")
    zones = []
    for (zone_id, (name, lat, lon)), item in zip(ZONES.items(), payload, strict=True):
        hourly = item.get("hourly", {})
        times = hourly.get("time", [])
        visibility = hourly.get("visibility", [])
        codes = hourly.get("weather_code", [])
        if len(times) != len(visibility) or len(times) != len(codes):
            raise ValueError("Incomplete forecast response")
        points = []
        for when, vis, code in zip(times, visibility, codes, strict=True):
            instant = datetime.fromisoformat(when)
            instant = instant.replace(tzinfo=UTC) if instant.tzinfo is None else instant.astimezone(UTC)
            if now - timedelta(hours=1) <= instant <= now + timedelta(hours=48):
                points.append({"time": instant.isoformat(), "visibility_m": _number(vis),
                               "weather_code": _number(code)})
        points.sort(key=lambda point: point["time"])
        zones.append({"id": zone_id, "name": name, "lat": lat, "lon": lon,
                      "model_lat": item.get("latitude"), "model_lon": item.get("longitude"),
                      "hours": points})
    if not any(any(p["visibility_m"] is not None for p in z["hours"]) for z in zones):
        raise ValueError("Visibility unavailable")
    return {"source": "Open-Meteo forecast", "fetched_at": now.isoformat(), "zones": zones}


def get_forecast():
    global _cache, _cached_at
    if _cache is not None and time.monotonic() - _cached_at < 300:
        return _cache
    query = urlencode({
        "latitude": ",".join(str(z[1]) for z in ZONES.values()),
        "longitude": ",".join(str(z[2]) for z in ZONES.values()),
        "hourly": "visibility,weather_code", "timezone": "GMT", "forecast_days": 4,
    })
    with urlopen("https://api.open-meteo.com/v1/forecast?" + query, timeout=8) as result:
        raw = result.read(512_001)
        if len(raw) > 512_000:
            raise ValueError("Forecast response exceeds limit")
        parsed = parse_forecast(json.loads(raw), datetime.now(UTC))
    _cache, _cached_at = parsed, time.monotonic()
    return parsed
