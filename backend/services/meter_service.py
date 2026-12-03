from datetime import datetime
from core.config import OFFLINE_THRESHOLD_SECONDS
from core.database import get_db_connection, get_dict_cursor, db_write_lock
from core.helpers import get_all_meters, compute_live_status


def upsert_heartbeat(device_id: str, ip_addr: str, meters: list, cur=None):
    """Update the devices row for this device_id (INSERT or UPDATE)."""
    responding = [str(m.get("id")) for m in meters if m.get("status") == "OK"]
    meter_ids_str = ",".join(responding)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    own_conn = cur is None
    if own_conn:
        conn = get_db_connection()
        cur = conn.cursor()

    cur.execute(
        """
        INSERT INTO devices (device_id, last_seen, ip_addr, meter_count, meter_ids, is_configured)
        VALUES (?, ?, ?, ?, ?, 0)
        ON CONFLICT(device_id) DO UPDATE SET
            last_seen   = excluded.last_seen,
            ip_addr     = excluded.ip_addr,
            meter_count = excluded.meter_count,
            meter_ids   = excluded.meter_ids
        """,
        (device_id, now, ip_addr, len(responding), meter_ids_str)
    )
    if own_conn:
        conn.commit()
        conn.close()


def _resolve_reading_timestamp(raw_ts: str, is_offline: bool, server_now: datetime) -> str:
    """Return raw hardware RTC for SD backlog or healthy live clocks; clamp skewed live RTCs (>10m) to server_now."""
    now_str = server_now.strftime("%Y-%m-%d %H:%M:%S")
    if not raw_ts:
        return now_str
    if is_offline:
        return raw_ts
    try:
        parsed = datetime.fromisoformat(str(raw_ts).strip().replace("Z", ""))
        if abs((server_now - parsed).total_seconds()) > 600:
            return now_str
    except ValueError:
        return now_str
    return raw_ts


def log_device_sync(device_id: str, ip_addr: str, data_ts: str, meters: list, is_offline: bool, cur=None, sync_ts: str = None):
    """Log an incoming packet event into device_sync_logs for admin auditing."""
    responding = [str(m.get("id")) for m in meters if m.get("status") == "OK"]
    meter_ids_str = ",".join(responding)
    server_ts = sync_ts or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    now_ts = data_ts or server_ts

    own_conn = cur is None
    if own_conn:
        conn = get_db_connection()
        cur = conn.cursor()

    cur.execute(
        """
        INSERT INTO device_sync_logs (device_id, sync_time, data_timestamp, meter_count, meter_ids, ip_addr, is_offline, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'OK')
        """,
        (device_id, server_ts, now_ts, len(responding), meter_ids_str, ip_addr, 1 if is_offline else 0)
    )
    # Maintain last 1000 sync logs
    cur.execute("DELETE FROM device_sync_logs WHERE id NOT IN (SELECT id FROM device_sync_logs ORDER BY id DESC LIMIT 1000)")
    if own_conn:
        conn.commit()
        conn.close()


def process_reading(payload: dict, ip_addr: str):
    """Process a single UDP JSON payload in one atomic SQLite transaction."""
    raw_device_id = payload.get("device", "Unknown")
    meters_list = payload.get("meters", [])
    is_heartbeat_only = (payload.get("type") == "heartbeat")
    is_offline = bool(payload.get("is_offline", False) or payload.get("offline", False))

    with db_write_lock:
        conn = get_db_connection()
        try:
            cur = conn.cursor()
            if is_heartbeat_only:
                now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                cur.execute(
                    """
                    INSERT INTO devices (device_id, last_seen, ip_addr, is_configured)
                    VALUES (?, ?, ?, 0)
                    ON CONFLICT(device_id) DO UPDATE SET
                        last_seen = excluded.last_seen,
                        ip_addr   = excluded.ip_addr
                    """,
                    (raw_device_id, now, ip_addr),
                )
                conn.commit()
                return True

            server_now = datetime.now()
            server_now_str = server_now.strftime("%Y-%m-%d %H:%M:%S")
            upsert_heartbeat(raw_device_id, ip_addr, meters_list, cur=cur)
            try:
                log_device_sync(raw_device_id, ip_addr, payload.get("timestamp"), meters_list, is_offline, cur=cur, sync_ts=server_now_str)
            except Exception as e:
                print(f"Error logging device sync: {e}")

            cur.execute("SELECT plant FROM devices WHERE device_id=? AND is_configured=1", (raw_device_id,))
            row = cur.fetchone()
            plant = row[0] if row else None

            if plant is None:
                conn.commit()
                return False  # Device not configured, heartbeat saved, but no data to store

            # Fetch plant meter configs once per packet instead of per-meter queries
            cur.execute("SELECT meter_id, name, type FROM meter_config WHERE plant=?", (plant,))
            cfg_rows = cur.fetchall()
            meter_cfgs = {str(r[0]): {"name": r[1], "type": r[2]} for r in cfg_rows}
            configured_incomer_id = next(
                (str(r[0]) for r in cfg_rows if r[2] == "incomer"), None
            )

            for meter in meters_list:
                if not isinstance(meter, dict):
                    continue
                raw_id = meter.get("id")
                try:
                    parsed_meter_id = int(raw_id)
                except (TypeError, ValueError):
                    continue
                meter_id = str(parsed_meter_id)
                config = meter_cfgs.get(meter_id, {})
                meter_name = config.get("name", f"Meter {meter_id}")
                meter_type = config.get("type", "submeter")

                is_incomer = (configured_incomer_id is not None and meter_id == configured_incomer_id)
                if not is_incomer:
                    meter_type = "submeter"

                raw_row_ts = payload.get("timestamp") or meter.get("timestamp")
                row_ts = _resolve_reading_timestamp(raw_row_ts, is_offline, server_now)

                if is_incomer:
                    cur.execute(
                        """
                        INSERT INTO meter_data (
                            plant, meter_id, meter_name, meter_type, status,
                            freq, volt, curr, pf, kw, kva, kwh,
                            line_voltage, line_to_line_voltage, avg_voltage, voltage_unbalance,
                            line_current, current_l1, current_l2, current_l3, avg_current,
                            neutral_line_current, kw_l1, kw_l2, kw_l3, kw_total,
                            kva_l1, kva_l2, kva_l3, kva_total, kva_max_demand,
                            timestamp, is_offline
                        )
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                        """,
                        (
                            plant, parsed_meter_id, meter_name, meter_type, meter.get("status"),
                            meter.get("freq"), meter.get("volt"), meter.get("curr"), meter.get("pf"),
                            meter.get("kw"), meter.get("kva"), meter.get("kwh"),
                            meter.get("line_voltage"), meter.get("line_to_line_voltage"),
                            meter.get("avg_voltage"), meter.get("voltage_unbalance"),
                            meter.get("line_current"), meter.get("current_l1"),
                            meter.get("current_l2"), meter.get("current_l3"), meter.get("avg_current"),
                            meter.get("neutral_line_current"),
                            meter.get("kw_l1"), meter.get("kw_l2"), meter.get("kw_l3"), meter.get("kw_total"),
                            meter.get("kva_l1"), meter.get("kva_l2"), meter.get("kva_l3"),
                            meter.get("kva_total"), meter.get("kva_max_demand"),
                            row_ts, 1 if is_offline else 0
                        ),
                    )
                else:
                    cur.execute(
                        """
                        INSERT INTO meter_data (plant, meter_id, meter_name, meter_type, status, kwh, timestamp, is_offline)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (plant, parsed_meter_id, meter_name, meter_type, meter.get("status"), meter.get("kwh"), row_ts, 1 if is_offline else 0),
                    )

            conn.commit()
            return True
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


def _normalize_meter_param(meter):
    """Treat missing/invalid meter as 'all' for plant-wide latest rows."""
    if meter is None:
        return "all"
    s = str(meter).strip()
    if not s or s.lower() in ("none", "null", "undefined", "all"):
        return "all"
    return s


def fetch_latest_rows(plant, meter, conn=None):
    """
    Return the most-recent meter_data row(s) for the given plant/meter.
    Pass an open connection to reuse it (e.g. inside a long-lived SSE stream).
  When meter is omitted, returns latest row for every meter in the plant.
    """
    if not plant:
        return []

    meter = _normalize_meter_param(meter)

    own_conn = conn is None
    if own_conn:
        conn = get_db_connection()

    cur = get_dict_cursor(conn)

    if meter == "all":
        meters_dict = get_all_meters(str(plant))
        rows = []
        for meter_id, meta in meters_dict.items():
            cur.execute(
                "SELECT * FROM meter_data WHERE plant=? AND meter_id=? "
                "ORDER BY timestamp DESC, id DESC LIMIT 1",
                (str(plant), int(meter_id)),
            )
            row = cur.fetchone()
            if not row:
                continue
            normalized = dict(row)
            if isinstance(normalized.get("timestamp"), datetime):
                normalized["timestamp"] = normalized["timestamp"].strftime("%Y-%m-%d %H:%M:%S")
            normalized["meter_name"] = meta.get("name", normalized.get("meter_name"))
            normalized["meter_type"] = meta.get("type", normalized.get("meter_type"))
            normalized["status"] = compute_live_status(normalized)
            rows.append(normalized)
        rows.sort(key=lambda r: (r.get("meter_name") or ""))
        if own_conn:
            conn.close()
        return rows

    # Single meter
    try:
        meter_id = int(meter)
    except (ValueError, TypeError):
        if own_conn:
            conn.close()
        return []

    query = "SELECT * FROM meter_data WHERE plant=? AND meter_id=? ORDER BY timestamp DESC, id DESC LIMIT 1"
    cur.execute(query, (str(plant), meter_id))
    rows = []
    for r in cur.fetchall():
        normalized = dict(r)
        if isinstance(normalized.get("timestamp"), datetime):
            normalized["timestamp"] = normalized["timestamp"].strftime("%Y-%m-%d %H:%M:%S")
        normalized["status"] = compute_live_status(normalized)
        rows.append(normalized)

    if own_conn:
        conn.close()
    return rows


def get_plant_connection_status(plant: str, rows: list = None, conn=None) -> dict:
    """
    Compute 3-state connection status for a plant:
      - 'live'         : at least one meter has status == 'OK'
      - 'gateway_only' : ESP32 gateway heartbeat <= 130s, but all meters offline/error
      - 'offline'      : no recent gateway heartbeat and no 'OK' meters
    """
    if not plant:
        return {"state": "offline", "gateway_online": False, "meters_ok": 0, "meter_count": 0, "last_seen": None, "seconds_ago": None}

    own_conn = conn is None
    if own_conn:
        conn = get_db_connection()

    try:
        if rows is None:
            rows = fetch_latest_rows(plant, "all", conn=conn)

        cur = get_dict_cursor(conn)
        cur.execute(
            """
            SELECT
                last_seen,
                (julianday('now', 'localtime') - julianday(last_seen)) * 86400.0 AS seconds_ago
            FROM devices
            WHERE plant = ? AND is_configured = 1 AND last_seen IS NOT NULL
            ORDER BY last_seen DESC
            LIMIT 1
            """,
            (str(plant),),
        )
        dev_row = cur.fetchone()
    finally:
        if own_conn:
            conn.close()

    seconds_ago = None
    last_seen = None
    if dev_row and dev_row.get("last_seen"):
        last_seen = str(dev_row["last_seen"])[:19]
        if dev_row.get("seconds_ago") is not None:
            seconds_ago = max(0, round(float(dev_row["seconds_ago"])))

    gateway_online = seconds_ago is not None and seconds_ago <= OFFLINE_THRESHOLD_SECONDS
    meters_ok = sum(1 for r in (rows or []) if r.get("status") == "OK")

    if meters_ok > 0:
        state = "live"
    elif gateway_online:
        state = "gateway_only"
    else:
        state = "offline"

    return {
        "state": state,
        "gateway_online": gateway_online,
        "meters_ok": meters_ok,
        "meter_count": len(rows or []),
        "last_seen": last_seen,
        "seconds_ago": seconds_ago,
    }

