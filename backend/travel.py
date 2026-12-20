"""Optional traffic-aware driving estimate. Never infer fog-caused delays."""
import hashlib
import json
import os
import re
from datetime import UTC, datetime, timedelta
from urllib.request import Request, urlopen

import boto3

from backend.weather import ZONES
from backend.weather_archive import _claim, _table


class EstimateUnavailable(Exception):
    pass


class EstimateThrottled(Exception):
    pass


def configured():
    return bool(os.getenv("FOGROTATE_ROUTES_API_KEY") or os.getenv("FOGROTATE_ROUTES_SECRET_ARN"))


def _key():
    if key := os.getenv("FOGROTATE_ROUTES_API_KEY"):
        return key
    if arn := os.getenv("FOGROTATE_ROUTES_SECRET_ARN"):
        return boto3.client("secretsmanager").get_secret_value(SecretId=arn)["SecretString"]
    raise EstimateUnavailable("Driving estimate provider is not configured")


def _waypoint(zone):
    _, lat, lon = ZONES[zone]
    return {"location": {"latLng": {"latitude": lat, "longitude": lon}}}


def _seconds(text):
    if not isinstance(text, str) or not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?s", text):
        raise ValueError("Invalid duration")
    return round(float(text[:-1]))


def get_estimate(appointment, now=None):
    now = now or datetime.now(UTC)
    origin, destination = appointment.travel_zone, appointment.travel_destination
    if not configured():
        raise EstimateUnavailable("Driving estimate provider is not configured")
    if not origin or not destination or origin == destination:
        raise EstimateUnavailable("Choose different origin and destination areas")
    if appointment.slot.starts_at <= now:
        raise EstimateUnavailable("Appointment has started")
    if appointment.slot.starts_at > now + timedelta(hours=48):
        raise EstimateUnavailable("Driving estimates are available for appointments within 48 hours")
    depart = max(now + timedelta(minutes=1), appointment.slot.starts_at - timedelta(minutes=appointment.travel_minutes))
    # A shared table claim limits paid calls for a participant, even across warm Lambda instances.
    client, table = _table()
    bucket = int(now.timestamp()) // 300
    pk = "ROUTE#LIMIT"
    identity = hashlib.sha256(appointment.participant_id.encode()).hexdigest()
    if not _claim(client, table, {"pk": pk, "sk": f"{identity}#{bucket}",
                                  "expires_at": int((now + timedelta(hours=1)).timestamp())}):
        raise EstimateThrottled("Please wait until the next five-minute period before refreshing the driving estimate")
    request = {"origin": _waypoint(origin), "destination": _waypoint(destination),
               "travelMode": "DRIVE", "routingPreference": "TRAFFIC_AWARE",
               "departureTime": depart.isoformat().replace("+00:00", "Z")}
    if appointment.travel_via:
        request["intermediates"] = [_waypoint(appointment.travel_via)]
    req = Request("https://routes.googleapis.com/directions/v2:computeRoutes",
                  data=json.dumps(request).encode(), method="POST",
                  headers={"Content-Type": "application/json", "X-Goog-Api-Key": _key(),
                           "X-Goog-FieldMask": "routes.duration,routes.staticDuration,routes.distanceMeters"})
    with urlopen(req, timeout=8) as res:
        data = json.loads(res.read(100_000))
    route = data["routes"][0]
    seconds, baseline = _seconds(route["duration"]), _seconds(route["staticDuration"])
    return {"source": "Google Routes traffic-aware driving estimate", "departure_time": depart.isoformat(),
            "duration_seconds": seconds, "baseline_seconds": baseline,
            "traffic_difference_seconds": seconds - baseline, "distance_m": route["distanceMeters"]}
