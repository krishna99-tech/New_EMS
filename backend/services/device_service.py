from datetime import datetime
from fastapi import HTTPException
from core.database import get_db_connection, get_dict_cursor


def _fmt_ts(val):
    if isinstance(val, datetime):
        return val.strftime("%Y-%m-%d %H:%M:%S")
    return str(val)[:19] if val else None


def get_all_device_configs():
    conn = get_db_connection()
    cur = get_dict_cursor(conn)
    cur.execute("""
        SELECT d.device_id, d.plant, d.label, p.location_id, l.name AS location_name
        FROM devices d
        LEFT JOIN plants p ON d.plant = p.name
        LEFT JOIN locations l ON p.location_id = l.id
        WHERE d.is_configured = 1
        ORDER BY d.device_id
    """)
    rows = cur.fetchall()
    conn.close()
    return [dict(r) for r in rows]


def register_device(device_id: str, plant: str, label: str, location_id: int = None):
    if not device_id or not plant:
        raise HTTPException(status_code=400, detail="device_id and plant are required")

    conn = get_db_connection()
    cur = conn.cursor()

    # Verify plant exists
    cur.execute("SELECT id FROM plants WHERE name=?", (plant,))
    plant_row = cur.fetchone()
    if not plant_row:
        conn.close()
        raise HTTPException(status_code=400, detail=f"Plant '{plant}' does not exist. Create it first.")

    if location_id is not None:
        cur.execute("UPDATE plants SET location_id=? WHERE id=?", (location_id, plant_row[0]))

    cur.execute(
        """
        INSERT INTO devices (device_id, plant, label, is_configured)
        VALUES (?, ?, ?, 1)
        ON CONFLICT(device_id) DO UPDATE SET
            plant         = excluded.plant,
            label         = excluded.label,
            is_configured = 1
        """,
        (device_id, plant, label or "")
    )
    conn.commit()
    conn.close()
    return {"success": True}


def unregister_device(device_id: str):
    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute(
        "UPDATE devices SET plant=NULL, label='', is_configured=0 WHERE device_id=?",
        (device_id,)
    )
    conn.commit()
    conn.close()
    return {"success": True}


def get_all_device_heartbeats():
    conn = get_db_connection()
    cur = get_dict_cursor(conn)
    cur.execute("""
        SELECT
            d.device_id,
            d.last_seen,
            d.ip_addr,
            d.meter_count,
            d.meter_ids,
            d.is_configured,
            d.plant,
            p.location_id,
            l.name AS location_name,
            (julianday('now', 'localtime') - julianday(d.last_seen)) * 86400.0 AS seconds_ago
        FROM devices d
        LEFT JOIN plants p ON d.plant = p.name
        LEFT JOIN locations l ON p.location_id = l.id
        WHERE d.last_seen IS NOT NULL
        ORDER BY d.last_seen DESC
    """)
    rows = cur.fetchall()
    conn.close()

    ONLINE_THRESHOLD = 130  # ~2 minutes (allows 1 dropped packet max)

    result = []
    for row in rows:
        seconds_ago = float(row["seconds_ago"] if row["seconds_ago"] is not None else 9999)
        result.append({
            "device_id":     row["device_id"],
            "last_seen":     _fmt_ts(row["last_seen"]),
            "seconds_ago":   round(seconds_ago),
            "ip_addr":       row["ip_addr"],
            "meter_count":   row["meter_count"],
            "meter_ids":     row["meter_ids"].split(",") if row["meter_ids"] else [],
            "is_configured": bool(row["is_configured"]),
            "plant":         row["plant"],
            "location_id":   row.get("location_id"),
            "location_name": row.get("location_name"),
            "online":        seconds_ago <= ONLINE_THRESHOLD,
        })
    return result


def get_device_sync_logs(limit: int = 50, offline_only: bool = False):
    conn = get_db_connection()
    cur = get_dict_cursor(conn)
    query = """
        SELECT
            dsl.id,
            dsl.device_id,
            dsl.sync_time,
            dsl.data_timestamp,
            dsl.meter_count,
            dsl.meter_ids,
            dsl.ip_addr,
            dsl.is_offline,
            dsl.status,
            d.plant
        FROM device_sync_logs dsl
        LEFT JOIN devices d ON dsl.device_id = d.device_id
    """
    params = []
    if offline_only:
        query += " WHERE dsl.is_offline = 1"
    query += " ORDER BY dsl.id DESC LIMIT ?"
    params.append(limit)

    cur.execute(query, tuple(params))
    rows = cur.fetchall()
    conn.close()

    result = []
    for r in rows:
        row_dict = dict(r)
        row_dict["sync_time"] = _fmt_ts(row_dict.get("sync_time"))
        row_dict["data_timestamp"] = _fmt_ts(row_dict.get("data_timestamp"))
        row_dict["is_offline"] = bool(row_dict.get("is_offline"))
        row_dict["meter_ids"] = row_dict["meter_ids"].split(",") if row_dict["meter_ids"] else []
        result.append(row_dict)
    return result
