"""Persist forecast snapshots and publish opt-in, non-personal regional advisories."""
import json
import logging
import os
from datetime import UTC, datetime, timedelta

import boto3
from botocore.exceptions import ClientError

from backend.database import decode, encode
from backend.weather import get_forecast

logger = logging.getLogger(__name__)
ARCHIVE = "WEATHER#NCR"
_saved_hour = None


def _table():
    return boto3.client("dynamodb", endpoint_url=os.getenv("FOGROTATE_DYNAMODB_ENDPOINT") or None), os.environ["FOGROTATE_TABLE"]


def _claim(client, table, item):
    try:
        client.put_item(TableName=table, Item=encode(item), ConditionExpression="attribute_not_exists(pk)")
        return True
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise


def _instant(text):
    return datetime.fromisoformat(text)


def risk_level(point):
    if point["visibility_m"] is None:
        return "unknown"
    if point["visibility_m"] < 500:
        return "high"
    if point["visibility_m"] < 1500 or point["weather_code"] in (45, 48):
        return "moderate"
    return "low"


def snapshot(forecast, now=None):
    """Archive first available model estimate of the current hourly bucket."""
    global _saved_hour
    now = now or datetime.now(UTC)
    hour = now.replace(minute=0, second=0, microsecond=0)
    sk = "SNAP#" + hour.isoformat()
    cache_key = (os.getenv("FOGROTATE_TABLE"), os.getenv("FOGROTATE_DYNAMODB_ENDPOINT"), sk)
    if _saved_hour == cache_key:
        return
    zones = []
    for zone in forecast["zones"]:
        current = next((p for p in zone["hours"] if _instant(p["time"]) == hour), None)
        if current:
            zones.append({"id": zone["id"], "visibility_m": current["visibility_m"],
                          "weather_code": current["weather_code"]})
    if not zones:
        return
    client, table = _table()
    _claim(client, table, {"pk": ARCHIVE, "sk": sk, "captured_at": now.isoformat(),
                           "document": json.dumps(zones), "expires_at": int((now + timedelta(days=7)).timestamp())})
    _saved_hour = cache_key


def history(now=None):
    now = now or datetime.now(UTC)
    client, table = _table()
    lower = "SNAP#" + (now - timedelta(hours=48)).isoformat()
    upper = "SNAP#" + now.isoformat()
    result = client.query(TableName=table, KeyConditionExpression="pk = :p AND sk BETWEEN :lo AND :hi",
                          ExpressionAttributeValues=encode({":p": ARCHIVE, ":lo": lower, ":hi": upper}),
                          Limit=48, ScanIndexForward=False)
    rows = [decode(item) for item in result.get("Items", [])]
    return {"source": "Archived Open-Meteo hourly model estimates", "snapshots": [
        {"time": item["sk"][5:], "captured_at": item["captured_at"], "zones": json.loads(item["document"])}
        for item in reversed(rows)]}


def publish_advisories(forecast, now=None):
    """Regional alerts, with at most one message per severity/zone per six-hour bucket."""
    topic = os.getenv("FOGROTATE_WEATHER_TOPIC")
    if not topic:
        return {"sent": 0, "enabled": False}
    now = now or datetime.now(UTC)
    if now - _instant(forecast["fetched_at"]) > timedelta(minutes=15):
        raise ValueError("Forecast is stale")
    client, table = _table()
    sns = boto3.client("sns")
    bucket = now.replace(hour=now.hour // 6 * 6, minute=0, second=0, microsecond=0)
    sent = 0
    for zone in forecast["zones"]:
        points = [p for p in zone["hours"] if _instant(p["time"]) + timedelta(hours=1) > now
                  and _instant(p["time"]) <= now + timedelta(hours=3)]
        point = next((p for p in points if risk_level(p) == "high"), None)
        point = point or next((p for p in points if risk_level(p) == "moderate"), None)
        if point is None:
            continue
        risk = risk_level(point)
        key = {"pk": "WEATHER#ALERTS", "sk": f"{bucket.isoformat()}#{zone['id']}#{risk}"}
        if not _claim(client, table, {**key, "expires_at": int((now + timedelta(days=2)).timestamp())}):
            continue
        try:
            sns.publish(TopicArn=topic, Subject="FogRotate regional visibility advisory",
                        Message=f"{zone['name']}: {point['visibility_m']:.0f} m forecast visibility at "
                                f"{point['time']} (UTC). Review your local travel plans and appointment availability. "
                                "Regional model forecast, not a personalized ETA or official warning.",
                        MessageAttributes={"zone": {"DataType": "String", "StringValue": zone["id"]},
                                           "severity": {"DataType": "String", "StringValue": risk}})
            sent += 1
        except ClientError:
            # Release the suppression claim so a later invocation can retry.
            # A transport timeout after delivery can still lead to duplicates.
            client.delete_item(TableName=table, Key=encode(key))
            raise
    return {"sent": sent, "enabled": True}


def scheduled_handler(event, context):
    forecast = get_forecast()
    snapshot(forecast)
    result = publish_advisories(forecast)
    logger.info("Regional advisories published: %d", result["sent"])
    return result
