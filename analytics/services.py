"""Django ORM analytics, rollup, system overview, and SQLite backup services."""

import glob
import os
import sqlite3
from datetime import datetime, timedelta
from django.conf import settings
from django.db import connection
from django.db.models import Avg, Max

from facilities.models import Location, MeterConfig, MeterGroup, MeterGroupMember, Plant
from facilities.services import get_all_groups, get_group_with_members
from telemetry.helpers import (
    compute_live_status,
    get_meter_config,
    get_production_day_key,
    get_shift_name,
    get_shift_start,
)
from telemetry.models import Device, MeterData
from .models import GroupDailySummary


def fetch_latest_value_at_or_before(plant: str, meter_id: int, dt: datetime, column: str):
    row = (
        MeterData.objects.filter(
            plant=plant,
            meter_id=meter_id,
            timestamp__lte=dt,
            **{f"{column}__isnull": False},
        )
        .order_by("-timestamp")
        .values(column, "timestamp")
        .first()
    )
    if not row:
        return None
    return {"val": row[column], "timestamp": row["timestamp"]}


def fetch_value_bounds_in_window(
    plant: str, meter_id: int, start_dt: datetime, end_dt: datetime, column: str
):
    base_qs = MeterData.objects.filter(
        plant=plant,
        meter_id=meter_id,
        timestamp__gte=start_dt,
        timestamp__lte=end_dt,
        **{f"{column}__isnull": False},
    )
    first_row = base_qs.order_by("timestamp").values(column, "timestamp").first()
    last_row = base_qs.order_by("-timestamp").values(column, "timestamp").first()
    return (
        ({"val": first_row[column], "timestamp": first_row["timestamp"]} if first_row else None),
        ({"val": last_row[column], "timestamp": last_row["timestamp"]} if last_row else None),
    )


def fetch_avg_value_in_window(
    plant: str, meter_id: int, start_dt: datetime, end_dt: datetime, column: str
):
    agg = MeterData.objects.filter(
        plant=plant,
        meter_id=meter_id,
        timestamp__gte=start_dt,
        timestamp__lte=end_dt,
        **{f"{column}__isnull": False},
    ).aggregate(avg_val=Avg(column))
    return agg


def get_production_day_start(dt: datetime) -> datetime:
    if dt.hour >= 6:
        return datetime.combine(dt.date(), datetime.min.time()).replace(hour=6)
    return datetime.combine(dt.date() - timedelta(days=1), datetime.min.time()).replace(hour=6)


def compute_meter_consumption(plant: str, meter_id: int, from_dt: datetime, to_dt: datetime):
    in_window_start, in_window_end = fetch_value_bounds_in_window(
        plant, meter_id, from_dt, to_dt, "kwh"
    )
    if not in_window_end:
        return None

    start_row = fetch_latest_value_at_or_before(plant, meter_id, from_dt, "kwh")
    if not start_row:
        start_row = in_window_start
    if not start_row:
        return None

    start_kwh = float(start_row["val"])
    end_kwh = float(in_window_end["val"])
    return {
        "start_kwh": round(start_kwh, 2),
        "end_kwh": round(end_kwh, 2),
        "consumption": round(max(0, end_kwh - start_kwh), 2),
    }


def get_report_consumption_summary(plant: str, start_date: str, end_date: str):
    start_dt = datetime.fromisoformat(str(start_date).strip().replace(" ", "T"))
    end_dt = datetime.fromisoformat(str(end_date).strip().replace(" ", "T"))
    configs = MeterConfig.objects.filter(plant=plant).order_by("type", "name", "meter_id").values(
        "meter_id", "name", "type"
    )
    rows = []
    for cfg in configs:
        cons = compute_meter_consumption(plant, int(cfg["meter_id"]), start_dt, end_dt)
        if cons is None:
            continue
        rows.append({
            "meter_name": cfg["name"] or f"Meter {cfg['meter_id']}",
            "meter_type": cfg["type"] or "submeter",
            "start_kwh": cons["start_kwh"],
            "end_kwh": cons["end_kwh"],
        })
    return rows


def get_raw_meter_data(plant: str, meter_id: int, from_dt: str, to_dt: str):
    start_dt = datetime.fromisoformat(str(from_dt).strip().replace(" ", "T"))
    end_dt = datetime.fromisoformat(str(to_dt).strip().replace(" ", "T"))
    fields = [
        "timestamp", "plant", "meter_id", "meter_name", "meter_type", "status",
        "kwh", "kw", "kva", "pf", "volt", "curr", "freq",
        "line_voltage", "line_to_line_voltage", "avg_voltage", "voltage_unbalance",
        "line_current", "current_l1", "current_l2", "current_l3", "avg_current",
        "neutral_line_current", "kw_l1", "kw_l2", "kw_l3", "kw_total",
        "kva_l1", "kva_l2", "kva_l3", "kva_total", "kva_max_demand",
    ]
    rows = list(
        MeterData.objects.filter(
            plant=plant, meter_id=meter_id, timestamp__gte=start_dt, timestamp__lte=end_dt
        )
        .order_by("timestamp")
        .values(*fields)
    )
    for r in rows:
        if isinstance(r.get("timestamp"), datetime):
            r["timestamp"] = r["timestamp"].strftime("%Y-%m-%d %H:%M:%S")
    return rows


def get_member_breakdown(members, from_dt: datetime, to_dt: datetime):
    breakdown = []
    for member in members:
        plant = member["plant"]
        meter_id = int(member["meter_id"])
        cfg = get_meter_config(plant, meter_id)
        meter_name = cfg.get("name") or f"Meter {meter_id}"
        cons = compute_meter_consumption(plant, meter_id, from_dt, to_dt)
        if cons:
            breakdown.append({"plant": plant, "meter_id": str(meter_id), "meter_name": meter_name, **cons})
        else:
            breakdown.append({
                "plant": plant,
                "meter_id": str(meter_id),
                "meter_name": meter_name,
                "start_kwh": None,
                "end_kwh": None,
                "consumption": None,
            })
    return breakdown


def get_yesterday_kwh(group_id: int, members, yesterday_start: datetime, yesterday_end: datetime):
    summary = GroupDailySummary.objects.filter(
        group_id=group_id, date=yesterday_start.date()
    ).values("total_kwh").first()
    if summary and summary.get("total_kwh") is not None:
        return float(summary["total_kwh"])

    total = 0.0
    has_data = False
    for member in members:
        cons = compute_meter_consumption(
            member["plant"], int(member["meter_id"]), yesterday_start, yesterday_end
        )
        if cons:
            total += cons["consumption"]
            has_data = True
    return round(total, 2) if has_data else None


def get_group_live_kpis(group_id: int):
    group_data = get_group_with_members(group_id)
    if not group_data:
        return None

    members = group_data["members"]
    now = datetime.now()
    shift_start = get_shift_start(now)
    prod_day_start = get_production_day_start(now)
    yesterday_start = prod_day_start - timedelta(days=1)
    yesterday_end = prod_day_start

    register_total = 0.0
    online_count = 0
    current_shift_kwh = 0.0
    today_kwh = 0.0
    has_shift_data = False
    has_today_data = False
    last_updated = None

    meter_snapshots = []
    for member in members:
        plant = member["plant"]
        meter_id = int(member["meter_id"])
        cfg = get_meter_config(plant, meter_id)

        row = (
            MeterData.objects.filter(plant=plant, meter_id=meter_id)
            .order_by("-timestamp", "-id")
            .values("kwh", "timestamp")
            .first()
        )
        if not row:
            meter_snapshots.append({
                "plant": plant,
                "meter_id": str(meter_id),
                "meter_name": cfg.get("name") or f"Meter {meter_id}",
                "kwh": None,
                "timestamp": None,
                "status": "Offline",
            })
            continue

        kwh_val = float(row.get("kwh") or 0)
        register_total += kwh_val
        ts = row.get("timestamp")
        ts_str = ts.strftime("%Y-%m-%d %H:%M:%S") if isinstance(ts, datetime) else (str(ts) if ts else None)
        status = compute_live_status({"timestamp": ts_str})
        if status == "OK":
            online_count += 1
        if ts_str and (last_updated is None or ts_str > last_updated):
            last_updated = ts_str

        shift_cons = compute_meter_consumption(plant, meter_id, shift_start, now)
        if shift_cons:
            current_shift_kwh += shift_cons["consumption"]
            has_shift_data = True

        today_cons = compute_meter_consumption(plant, meter_id, prod_day_start, now)
        if today_cons:
            today_kwh += today_cons["consumption"]
            has_today_data = True

        meter_snapshots.append({
            "plant": plant,
            "meter_id": str(meter_id),
            "meter_name": cfg.get("name") or f"Meter {meter_id}",
            "kwh": round(kwh_val, 2),
            "timestamp": ts_str,
            "status": status,
        })

    yesterday_kwh = (
        get_yesterday_kwh(group_id, members, yesterday_start, yesterday_end)
        if members
        else None
    )

    delta_pct = None
    if yesterday_kwh and yesterday_kwh > 0 and has_today_data:
        delta_pct = round(((today_kwh - yesterday_kwh) / yesterday_kwh) * 100, 1)

    return {
        "group_id": group_id,
        "name": group_data["name"],
        "production_day": get_production_day_key(now),
        "current_shift_name": get_shift_name(now),
        "current_shift_start": shift_start.strftime("%Y-%m-%d %H:%M:%S"),
        "register_total_kwh": round(register_total, 2),
        "current_shift_consumption_kwh": round(current_shift_kwh, 2) if has_shift_data else None,
        "today_consumption_kwh": round(today_kwh, 2) if has_today_data else None,
        "yesterday_consumption_kwh": yesterday_kwh,
        "today_vs_yesterday_pct": delta_pct,
        "member_count": len(members),
        "online_count": online_count,
        "last_updated": last_updated,
        "meters": meter_snapshots,
    }


def perform_daily_rollup():
    now = datetime.now()
    yesterday = now - timedelta(days=1)
    window_start = yesterday.replace(hour=6, minute=0, second=0, microsecond=0)
    window_end = now.replace(hour=5, minute=59, second=59, microsecond=999999)
    target_date = yesterday.date()

    for group in get_all_groups():
        group_id = group["id"]
        group_data = get_group_with_members(group_id)
        if not group_data or not group_data.get("members"):
            continue
        total_kwh_for_group = 0.0
        for member in group_data["members"]:
            start_row, end_row = fetch_value_bounds_in_window(
                member["plant"], int(member["meter_id"]), window_start, window_end, "kwh"
            )
            if start_row and end_row:
                total_kwh_for_group += max(0.0, float(end_row["val"] or 0) - float(start_row["val"] or 0))
        GroupDailySummary.objects.update_or_create(
            group_id=group_id,
            date=target_date,
            defaults={"total_kwh": round(total_kwh_for_group, 2)},
        )
    print(f"[{datetime.now()}] Daily group rollup completed for {target_date}.")


def checkpoint_wal():
    with connection.cursor() as cursor:
        cursor.execute("PRAGMA wal_checkpoint(PASSIVE);")


def backup_database(keep_days: int = 7) -> str:
    backup_dir = settings.BASE_DIR / "backup"
    backup_dir.mkdir(parents=True, exist_ok=True)
    dest_path = backup_dir / f"ems_{datetime.today().date().isoformat()}.db"

    src = sqlite3.connect(str(settings.SQLITE_DB_PATH), timeout=15.0)
    dst = sqlite3.connect(str(dest_path), timeout=15.0)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()

    pattern = str(backup_dir / "ems_*.db")
    for old_file in sorted(glob.glob(pattern), reverse=True)[keep_days:]:
        try:
            os.remove(old_file)
        except OSError:
            pass
    return str(dest_path)


def get_system_overview():
    cutoff_dt = datetime.now() - timedelta(seconds=settings.OFFLINE_THRESHOLD_SECONDS)

    location_count = Location.objects.count()
    plant_count = Plant.objects.count()
    group_count = MeterGroup.objects.count()
    group_member_count = MeterGroupMember.objects.count()
    meter_count = MeterConfig.objects.count()
    last_reading = MeterData.objects.aggregate(m=Max("timestamp"))["m"]

    configured_devices = Device.objects.filter(is_configured=1)
    device_count = configured_devices.count()
    online_device_count = configured_devices.filter(
        last_seen__isnull=False, last_seen__gte=cutoff_dt
    ).count()

    online_plants = set(
        configured_devices.filter(last_seen__isnull=False, last_seen__gte=cutoff_dt)
        .values_list("plant", flat=True)
    )
    online_meter_pairs = set(
        MeterData.objects.filter(
            plant__in=online_plants, timestamp__gte=cutoff_dt, status="OK"
        ).values_list("plant", "meter_id")
    )
    configured_pairs = set(MeterConfig.objects.values_list("plant", "meter_id"))
    online_count = len(online_meter_pairs & configured_pairs)

    if isinstance(last_reading, datetime):
        last_reading = last_reading.strftime("%Y-%m-%d %H:%M:%S")

    return {
        "location_count": location_count,
        "plant_count": plant_count,
        "group_count": group_count,
        "device_count": device_count,
        "online_device_count": online_device_count,
        "offline_device_count": max(0, device_count - online_device_count),
        "meter_count": meter_count,
        "online_meter_count": online_count,
        "offline_meter_count": max(0, meter_count - online_count),
        "group_member_count": group_member_count,
        "last_reading": last_reading,
        "production_day_note": "Production day: 06:00 → 06:00",
    }
