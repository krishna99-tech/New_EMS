"""
analytics_service.py — Consumption reports, Group KPIs, Daily Rollups, and System Overview.
"""

from datetime import datetime, timedelta

from core.config import OFFLINE_THRESHOLD_SECONDS
from core.database import get_db_connection, get_dict_cursor, db_write_lock
from core.helpers import (
    compute_live_status,
    fetch_latest_value_at_or_before,
    fetch_value_bounds_in_window,
    get_all_plants,
    get_meter_config,
    get_production_day_key,
    get_shift_name,
    get_shift_start,
)
from services import group_service


# ── Report & Raw Export Queries ────────────────────────────────────────────────

def get_report_consumption_summary(plant: str, start_date: str, end_date: str):
    start_dt = datetime.fromisoformat(str(start_date).strip().replace(" ", "T"))
    end_dt = datetime.fromisoformat(str(end_date).strip().replace(" ", "T"))

    conn = get_db_connection()
    cur = get_dict_cursor(conn)
    cur.execute(
        """
        SELECT meter_id, name, type
        FROM meter_config
        WHERE plant = ?
        ORDER BY type ASC, name ASC, meter_id ASC
        """,
        (plant,),
    )
    configs = cur.fetchall()

    rows = []
    for cfg in configs:
        cons = compute_meter_consumption(cur, plant, int(cfg["meter_id"]), start_dt, end_dt)
        if cons is None:
            continue
        rows.append({
            "meter_name": cfg["name"] or f"Meter {cfg['meter_id']}",
            "meter_type": cfg["type"] or "submeter",
            "start_kwh": cons["start_kwh"],
            "end_kwh": cons["end_kwh"],
        })
    conn.close()
    return rows


def get_raw_meter_data(plant: str, meter_id: int, from_dt: str, to_dt: str):
    conn = get_db_connection()
    cur = get_dict_cursor(conn)
    cur.execute("""
        SELECT
            timestamp, plant, meter_id, meter_name, meter_type, status,
            kwh, kw, kva, pf, volt, curr, freq,
            line_voltage, line_to_line_voltage, avg_voltage, voltage_unbalance,
            line_current, current_l1, current_l2, current_l3, avg_current,
            neutral_line_current, kw_l1, kw_l2, kw_l3, kw_total,
            kva_l1, kva_l2, kva_l3, kva_total, kva_max_demand
        FROM meter_data
        WHERE plant=? AND meter_id=? AND timestamp>=? AND timestamp<=?
        ORDER BY timestamp ASC
    """, (plant, meter_id, from_dt, to_dt))
    rows = cur.fetchall()
    conn.close()
    return rows


# ── Group Live KPIs & Member Breakdown ─────────────────────────────────────────

def get_production_day_start(dt: datetime) -> datetime:
    if dt.hour >= 6:
        return datetime.combine(dt.date(), datetime.min.time()).replace(hour=6)
    return datetime.combine(dt.date() - timedelta(days=1), datetime.min.time()).replace(hour=6)


def compute_meter_consumption(cur, plant: str, meter_id: int, from_dt: datetime, to_dt: datetime):
    in_window_start, in_window_end = fetch_value_bounds_in_window(
        cur, plant, meter_id, from_dt, to_dt, "kwh"
    )
    if not in_window_end:
        return None

    start_row = fetch_latest_value_at_or_before(cur, plant, meter_id, from_dt, "kwh")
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


def get_member_breakdown(cur, members, from_dt: datetime, to_dt: datetime):
    breakdown = []
    for member in members:
        plant = member["plant"]
        meter_id = int(member["meter_id"])
        cfg = get_meter_config(plant, meter_id)
        meter_name = cfg.get("name") or f"Meter {meter_id}"

        cons = compute_meter_consumption(cur, plant, meter_id, from_dt, to_dt)
        if cons:
            breakdown.append({"plant": plant, "meter_id": str(meter_id), "meter_name": meter_name, **cons})
        else:
            breakdown.append({
                "plant": plant, "meter_id": str(meter_id), "meter_name": meter_name,
                "start_kwh": None, "end_kwh": None, "consumption": None,
            })
    return breakdown


def get_yesterday_kwh(cur, group_id: int, members, yesterday_start: datetime, yesterday_end: datetime):
    cur.execute(
        "SELECT total_kwh FROM group_daily_summary WHERE group_id=? AND date=?",
        (group_id, yesterday_start.date().isoformat()),
    )
    row = cur.fetchone()
    if row and row.get("total_kwh") is not None:
        return float(row["total_kwh"])

    total = 0.0
    has_data = False
    for member in members:
        cons = compute_meter_consumption(
            cur, member["plant"], int(member["meter_id"]), yesterday_start, yesterday_end
        )
        if cons:
            total += cons["consumption"]
            has_data = True
    return round(total, 2) if has_data else None


def get_group_live_kpis(group_id: int):
    group_data = group_service.get_group_with_members(group_id)
    if not group_data:
        return None

    members = group_data["members"]
    now = datetime.now()
    shift_start = get_shift_start(now)
    prod_day_start = get_production_day_start(now)
    yesterday_start = prod_day_start - timedelta(days=1)
    yesterday_end = prod_day_start

    conn = get_db_connection()
    cur = get_dict_cursor(conn)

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

        cur.execute(
            "SELECT kwh, timestamp FROM meter_data "
            "WHERE plant=? AND meter_id=? ORDER BY timestamp DESC, id DESC LIMIT 1",
            (plant, meter_id),
        )
        row = cur.fetchone()
        if not row:
            meter_snapshots.append({
                "plant": plant, "meter_id": str(meter_id),
                "meter_name": cfg.get("name") or f"Meter {meter_id}",
                "kwh": None, "timestamp": None, "status": "Offline",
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

        shift_cons = compute_meter_consumption(cur, plant, meter_id, shift_start, now)
        if shift_cons:
            current_shift_kwh += shift_cons["consumption"]
            has_shift_data = True

        today_cons = compute_meter_consumption(cur, plant, meter_id, prod_day_start, now)
        if today_cons:
            today_kwh += today_cons["consumption"]
            has_today_data = True

        meter_snapshots.append({
            "plant": plant, "meter_id": str(meter_id),
            "meter_name": cfg.get("name") or f"Meter {meter_id}",
            "kwh": round(kwh_val, 2), "timestamp": ts_str, "status": status,
        })

    yesterday_kwh = get_yesterday_kwh(cur, group_id, members, yesterday_start, yesterday_end) if members else None
    conn.close()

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


# ── Daily Group Rollup ─────────────────────────────────────────────────────────

def perform_daily_rollup():
    """Calculate total kWh per group for the previous production day and save to group_daily_summary."""
    now = datetime.now()
    yesterday = now - timedelta(days=1)
    window_start = yesterday.replace(hour=6, minute=0, second=0, microsecond=0)
    window_end = now.replace(hour=5, minute=59, second=59, microsecond=999999)
    date_str = yesterday.date().isoformat()

    conn = get_db_connection()
    cur = get_dict_cursor(conn)

    try:
        groups = group_service.get_all_groups()
        for group in groups:
            group_id = group["id"]
            group_data = group_service.get_group_with_members(group_id)
            if not group_data or not group_data.get("members"):
                continue

            total_kwh_for_group = 0.0
            for member in group_data["members"]:
                start_row, end_row = fetch_value_bounds_in_window(
                    cur, member["plant"], member["meter_id"], window_start, window_end, "kwh"
                )
                if start_row and end_row:
                    start_kwh = float(start_row["val"] or 0)
                    end_kwh = float(end_row["val"] or 0)
                    total_kwh_for_group += max(0, end_kwh - start_kwh)

            with db_write_lock:
                cur.execute(
                    """
                    INSERT INTO group_daily_summary (group_id, date, total_kwh)
                    VALUES (?, ?, ?)
                    ON CONFLICT(group_id, date) DO UPDATE
                    SET total_kwh = excluded.total_kwh
                    """,
                    (group_id, date_str, round(total_kwh_for_group, 2)),
                )

        with db_write_lock:
            conn.commit()
        print(f"[{datetime.now()}] Successfully completed daily group rollup for {date_str}.")
    except Exception as e:
        print(f"Error performing daily rollup: {e}")
        conn.rollback()
    finally:
        conn.close()


# ── System Overview ────────────────────────────────────────────────────────────

def get_system_overview():
    conn = get_db_connection()
    cur = get_dict_cursor(conn)
    cutoff = f"-{OFFLINE_THRESHOLD_SECONDS} seconds"

    cur.execute(
        """
        SELECT
            (SELECT COUNT(*) FROM locations) AS location_count,
            (SELECT COUNT(*) FROM plants) AS plant_count,
            (SELECT COUNT(*) FROM meter_groups) AS group_count,
            (SELECT COUNT(*) FROM meter_group_members) AS group_member_count,
            (SELECT COUNT(*) FROM meter_config) AS meter_count,
            (SELECT MAX(timestamp) FROM meter_data) AS last_reading
        """
    )
    summary = cur.fetchone()

    cur.execute(
        """
        SELECT
            COUNT(*) AS device_count,
            COALESCE(SUM(CASE WHEN last_seen IS NOT NULL AND last_seen >= datetime('now', 'localtime', ?) THEN 1 ELSE 0 END), 0) AS online_device_count
        FROM devices
        WHERE is_configured = 1
        """,
        (cutoff,),
    )
    dev_row = cur.fetchone()

    cur.execute(
        """
        SELECT COUNT(DISTINCT mc.plant || ':' || mc.meter_id) AS cnt
        FROM meter_config mc
        INNER JOIN devices d
            ON d.plant = mc.plant
           AND d.is_configured = 1
           AND d.last_seen IS NOT NULL
           AND d.last_seen >= datetime('now', 'localtime', ?)
        INNER JOIN meter_data md
            ON md.plant = mc.plant
           AND md.meter_id = mc.meter_id
           AND md.timestamp >= datetime('now', 'localtime', ?)
           AND md.status = 'OK'
        """,
        (cutoff, cutoff),
    )
    online_count = cur.fetchone()["cnt"]
    conn.close()

    device_count = dev_row["device_count"] or 0
    online_device_count = dev_row["online_device_count"] or 0
    meter_count = summary["meter_count"] or 0
    last_reading = summary["last_reading"]
    if isinstance(last_reading, datetime):
        last_reading = last_reading.strftime("%Y-%m-%d %H:%M:%S")

    return {
        "location_count": summary["location_count"] or 0,
        "plant_count": summary["plant_count"] or 0,
        "group_count": summary["group_count"] or 0,
        "device_count": device_count,
        "online_device_count": online_device_count,
        "offline_device_count": max(0, device_count - online_device_count),
        "meter_count": meter_count,
        "online_meter_count": online_count,
        "offline_meter_count": max(0, meter_count - online_count),
        "group_member_count": summary["group_member_count"] or 0,
        "last_reading": last_reading,
        "production_day_note": "Production day: 06:00 → 06:00",
    }
