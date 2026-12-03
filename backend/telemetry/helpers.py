"""Shared telemetry, live-status, and shift-window helpers."""

from datetime import datetime, timedelta
from django.conf import settings
from facilities.models import MeterConfig, Plant


def get_incomer_meter_id_for_plant(plant: str):
    row = MeterConfig.objects.filter(plant=plant, type="incomer").values_list("meter_id", flat=True).first()
    return str(row) if row is not None else None


def get_all_meters(plant: str) -> dict:
    rows = MeterConfig.objects.filter(plant=plant).values("meter_id", "name", "type")
    return {str(r["meter_id"]): {"name": r["name"], "type": r["type"]} for r in rows}


def get_all_plants() -> list:
    return list(Plant.objects.order_by("name").values_list("name", flat=True))


def get_meter_config(plant: str, meter_id) -> dict:
    try:
        mid = int(meter_id)
    except (TypeError, ValueError):
        return {}
    row = MeterConfig.objects.filter(plant=plant, meter_id=mid).values("name", "type").first()
    return {"name": row["name"], "type": row["type"]} if row else {}


def compute_live_status(row: dict) -> str:
    raw_status = (row.get("status") or "").strip().upper()
    if raw_status in ("OFFLINE", "CRC_ERROR"):
        return row.get("status")

    ts_val = row.get("timestamp")
    if not ts_val:
        return "Offline"
    try:
        if isinstance(ts_val, datetime):
            ts = ts_val
        else:
            ts = datetime.strptime(str(ts_val)[:19], "%Y-%m-%d %H:%M:%S")
        age = (datetime.now() - ts).total_seconds()
        return "OK" if age <= settings.OFFLINE_THRESHOLD_SECONDS else "Offline"
    except Exception:
        return "Offline"


def get_shift_name(dt: datetime) -> str:
    hour = dt.hour
    if 6 <= hour < 14:
        return "Shift A (06:00-14:00)"
    if 14 <= hour < 22:
        return "Shift B (14:00-22:00)"
    return "Shift C (22:00-06:00)"


def get_shift_start(dt: datetime) -> datetime:
    day = dt.date()
    hour = dt.hour
    if 6 <= hour < 14:
        return datetime.combine(day, datetime.min.time()).replace(hour=6)
    if 14 <= hour < 22:
        return datetime.combine(day, datetime.min.time()).replace(hour=14)
    if hour >= 22:
        return datetime.combine(day, datetime.min.time()).replace(hour=22)
    return datetime.combine(day - timedelta(days=1), datetime.min.time()).replace(hour=22)


def get_shift_windows(start_dt: datetime, end_dt: datetime) -> list:
    windows = []
    cursor = get_shift_start(start_dt)
    while cursor < end_dt:
        next_cursor = cursor + timedelta(hours=8)
        if next_cursor > start_dt and cursor < end_dt:
            windows.append((cursor, next_cursor, get_shift_name(cursor)))
        cursor = next_cursor
    return windows


def get_production_day_key(dt: datetime) -> str:
    production_day = dt.date() if dt.hour >= 6 else (dt.date() - timedelta(days=1))
    return production_day.strftime("%Y-%m-%d")
