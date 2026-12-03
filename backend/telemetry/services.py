"""Django ORM services for telemetry ingestion, live meter status, and device management."""

import threading
from datetime import datetime
from django.conf import settings
from django.db import transaction
from django.forms.models import model_to_dict

from facilities.models import Location, MeterConfig, Plant
from facilities.services import ServiceError
from .helpers import compute_live_status, get_all_meters
from .models import Device, DeviceSyncLog, MeterData

db_write_lock = threading.RLock()


def _fmt_ts(val):
    if isinstance(val, datetime):
        return val.strftime("%Y-%m-%d %H:%M:%S")
    return str(val)[:19] if val else None


def _parse_dt(val, fallback: datetime) -> datetime:
    if isinstance(val, datetime):
        return val
    if not val:
        return fallback
    try:
        return datetime.fromisoformat(str(val).strip().replace("Z", ""))
    except ValueError:
        return fallback


def _resolve_reading_timestamp(raw_ts: str, is_offline: bool, server_now: datetime) -> datetime:
    if not raw_ts:
        return server_now
    try:
        parsed = datetime.fromisoformat(str(raw_ts).strip().replace("Z", ""))
    except ValueError:
        return server_now
    if is_offline:
        return parsed
    if abs((server_now - parsed).total_seconds()) > 600:
        return server_now
    return parsed


def upsert_heartbeat(device_id: str, ip_addr: str, meters: list, now: datetime = None):
    responding = [str(m.get("id")) for m in meters if isinstance(m, dict) and m.get("status") == "OK"]
    meter_ids_str = ",".join(responding)
    now = now or datetime.now()

    dev, created = Device.objects.get_or_create(
        device_id=device_id,
        defaults={
            "last_seen": now,
            "ip_addr": ip_addr,
            "meter_count": len(responding),
            "meter_ids": meter_ids_str,
            "is_configured": 0,
        },
    )
    if not created:
        dev.last_seen = now
        dev.ip_addr = ip_addr
        dev.meter_count = len(responding)
        dev.meter_ids = meter_ids_str
        dev.save(update_fields=["last_seen", "ip_addr", "meter_count", "meter_ids"])


def log_device_sync(
    device_id: str,
    ip_addr: str,
    data_ts: str,
    meters: list,
    is_offline: bool,
    sync_dt: datetime = None,
):
    responding = [str(m.get("id")) for m in meters if isinstance(m, dict) and m.get("status") == "OK"]
    meter_ids_str = ",".join(responding)
    server_dt = sync_dt or datetime.now()
    data_dt = _parse_dt(data_ts, server_dt)

    DeviceSyncLog.objects.create(
        device_id=device_id,
        sync_time=server_dt,
        data_timestamp=data_dt,
        meter_count=len(responding),
        meter_ids=meter_ids_str,
        ip_addr=ip_addr,
        is_offline=1 if is_offline else 0,
        status="OK",
    )
    # Keep last 1000 sync logs
    keep_ids = list(DeviceSyncLog.objects.order_by("-id").values_list("id", flat=True)[:1000])
    if len(keep_ids) == 1000:
        DeviceSyncLog.objects.exclude(id__in=keep_ids).delete()


def process_reading(payload: dict, ip_addr: str) -> bool:
    raw_device_id = payload.get("device", "Unknown")
    meters_list = payload.get("meters", [])
    is_heartbeat_only = payload.get("type") == "heartbeat"
    is_offline = bool(payload.get("is_offline", False) or payload.get("offline", False))
    server_now = datetime.now()

    with db_write_lock:
        with transaction.atomic():
            if is_heartbeat_only:
                dev, created = Device.objects.get_or_create(
                    device_id=raw_device_id,
                    defaults={
                        "last_seen": server_now,
                        "ip_addr": ip_addr,
                        "is_configured": 0,
                    },
                )
                if not created:
                    dev.last_seen = server_now
                    dev.ip_addr = ip_addr
                    dev.save(update_fields=["last_seen", "ip_addr"])
                return True

            upsert_heartbeat(raw_device_id, ip_addr, meters_list, now=server_now)
            try:
                log_device_sync(
                    raw_device_id,
                    ip_addr,
                    payload.get("timestamp"),
                    meters_list,
                    is_offline,
                    sync_dt=server_now,
                )
            except Exception as e:
                print(f"Error logging device sync: {e}")

            dev = Device.objects.filter(device_id=raw_device_id, is_configured=1).first()
            plant = dev.plant if dev else None
            if plant is None:
                return False

            cfg_rows = list(MeterConfig.objects.filter(plant=plant).values("meter_id", "name", "type"))
            meter_cfgs = {str(r["meter_id"]): {"name": r["name"], "type": r["type"]} for r in cfg_rows}
            configured_incomer_id = next(
                (str(r["meter_id"]) for r in cfg_rows if r["type"] == "incomer"), None
            )

            to_insert = []
            for meter in meters_list:
                if not isinstance(meter, dict):
                    continue
                try:
                    parsed_meter_id = int(meter.get("id"))
                except (TypeError, ValueError):
                    continue
                meter_id = str(parsed_meter_id)
                config = meter_cfgs.get(meter_id, {})
                meter_name = config.get("name", f"Meter {meter_id}")
                meter_type = config.get("type", "submeter")

                is_incomer = (
                    configured_incomer_id is not None and meter_id == configured_incomer_id
                )
                if not is_incomer:
                    meter_type = "submeter"

                raw_row_ts = payload.get("timestamp") or meter.get("timestamp")
                row_dt = _resolve_reading_timestamp(raw_row_ts, is_offline, server_now)

                if is_incomer:
                    to_insert.append(
                        MeterData(
                            plant=plant,
                            meter_id=parsed_meter_id,
                            meter_name=meter_name,
                            meter_type=meter_type,
                            status=meter.get("status"),
                            freq=meter.get("freq"),
                            volt=meter.get("volt"),
                            curr=meter.get("curr"),
                            pf=meter.get("pf"),
                            kw=meter.get("kw"),
                            kva=meter.get("kva"),
                            kwh=meter.get("kwh"),
                            line_voltage=meter.get("line_voltage"),
                            line_to_line_voltage=meter.get("line_to_line_voltage"),
                            avg_voltage=meter.get("avg_voltage"),
                            voltage_unbalance=meter.get("voltage_unbalance"),
                            line_current=meter.get("line_current"),
                            current_l1=meter.get("current_l1"),
                            current_l2=meter.get("current_l2"),
                            current_l3=meter.get("current_l3"),
                            avg_current=meter.get("avg_current"),
                            neutral_line_current=meter.get("neutral_line_current"),
                            kw_l1=meter.get("kw_l1"),
                            kw_l2=meter.get("kw_l2"),
                            kw_l3=meter.get("kw_l3"),
                            kw_total=meter.get("kw_total"),
                            kva_l1=meter.get("kva_l1"),
                            kva_l2=meter.get("kva_l2"),
                            kva_l3=meter.get("kva_l3"),
                            kva_total=meter.get("kva_total"),
                            kva_max_demand=meter.get("kva_max_demand"),
                            timestamp=row_dt,
                            is_offline=1 if is_offline else 0,
                        )
                    )
                else:
                    to_insert.append(
                        MeterData(
                            plant=plant,
                            meter_id=parsed_meter_id,
                            meter_name=meter_name,
                            meter_type=meter_type,
                            status=meter.get("status"),
                            kwh=meter.get("kwh"),
                            timestamp=row_dt,
                            is_offline=1 if is_offline else 0,
                        )
                    )

            if to_insert:
                MeterData.objects.bulk_create(to_insert)
            return True


def _normalize_meter_param(meter):
    if meter is None:
        return "all"
    s = str(meter).strip()
    if not s or s.lower() in ("none", "null", "undefined", "all"):
        return "all"
    return s


def _serialize_meter_data(obj: MeterData) -> dict:
    d = model_to_dict(obj)
    if isinstance(d.get("timestamp"), datetime):
        d["timestamp"] = d["timestamp"].strftime("%Y-%m-%d %H:%M:%S")
    elif d.get("timestamp"):
        d["timestamp"] = str(d["timestamp"])[:19]
    return d


def fetch_latest_rows(plant, meter):
    if not plant:
        return []
    meter = _normalize_meter_param(meter)
    plant_str = str(plant)

    if meter == "all":
        meters_dict = get_all_meters(plant_str)
        rows = []
        for meter_id, meta in meters_dict.items():
            obj = (
                MeterData.objects.filter(plant=plant_str, meter_id=int(meter_id))
                .order_by("-timestamp", "-id")
                .first()
            )
            if not obj:
                continue
            normalized = _serialize_meter_data(obj)
            normalized["meter_name"] = meta.get("name", normalized.get("meter_name"))
            normalized["meter_type"] = meta.get("type", normalized.get("meter_type"))
            normalized["status"] = compute_live_status(normalized)
            rows.append(normalized)
        rows.sort(key=lambda r: (r.get("meter_name") or ""))
        return rows

    try:
        meter_id = int(meter)
    except (TypeError, ValueError):
        return []

    obj = (
        MeterData.objects.filter(plant=plant_str, meter_id=meter_id)
        .order_by("-timestamp", "-id")
        .first()
    )
    if not obj:
        return []
    normalized = _serialize_meter_data(obj)
    normalized["status"] = compute_live_status(normalized)
    return [normalized]


def get_plant_connection_status(plant: str, rows: list = None) -> dict:
    if not plant:
        return {
            "state": "offline",
            "gateway_online": False,
            "meters_ok": 0,
            "meter_count": 0,
            "last_seen": None,
            "seconds_ago": None,
        }

    if rows is None:
        rows = fetch_latest_rows(plant, "all")

    dev = (
        Device.objects.filter(plant=str(plant), is_configured=1, last_seen__isnull=False)
        .order_by("-last_seen")
        .first()
    )
    seconds_ago = None
    last_seen = None
    if dev and dev.last_seen:
        last_seen = _fmt_ts(dev.last_seen)
        seconds_ago = max(0, round((datetime.now() - dev.last_seen).total_seconds()))

    gateway_online = (
        seconds_ago is not None and seconds_ago <= settings.OFFLINE_THRESHOLD_SECONDS
    )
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


def get_all_device_configs():
    devices = Device.objects.filter(is_configured=1).order_by("device_id")
    plants_map = {
        p.name: p
        for p in Plant.objects.select_related("location").all()
    }
    result = []
    for d in devices:
        p = plants_map.get(d.plant)
        result.append({
            "device_id": d.device_id,
            "plant": d.plant,
            "label": d.label,
            "location_id": p.location_id if p else None,
            "location_name": p.location.name if (p and p.location) else None,
        })
    return result


def register_device(device_id: str, plant: str, label: str, location_id: int = None):
    if not device_id or not plant:
        raise ServiceError("device_id and plant are required", 400)
    plant_obj = Plant.objects.filter(name=plant).first()
    if not plant_obj:
        raise ServiceError(f"Plant '{plant}' does not exist. Create it first.", 400)
    if location_id is not None:
        plant_obj.location_id = location_id
        plant_obj.save(update_fields=["location"])

    Device.objects.update_or_create(
        device_id=device_id,
        defaults={
            "plant": plant,
            "label": label or "",
            "is_configured": 1,
        },
    )
    return {"success": True}


def unregister_device(device_id: str):
    Device.objects.filter(device_id=device_id).update(
        plant=None, label="", is_configured=0
    )
    return {"success": True}


@transaction.atomic
def delete_device(device_id: str):
    DeviceSyncLog.objects.filter(device_id=device_id).delete()
    deleted, _ = Device.objects.filter(device_id=device_id).delete()
    if deleted == 0:
        raise ServiceError("Device not found", 404)
    return {"success": True}


def get_all_device_heartbeats():
    devices = Device.objects.filter(last_seen__isnull=False).order_by("-last_seen")
    plants_map = {
        p.name: p
        for p in Plant.objects.select_related("location").all()
    }
    now = datetime.now()
    result = []
    for d in devices:
        seconds_ago = (now - d.last_seen).total_seconds() if d.last_seen else 9999.0
        p = plants_map.get(d.plant)
        result.append({
            "device_id": d.device_id,
            "label": d.label or "",
            "last_seen": _fmt_ts(d.last_seen),
            "seconds_ago": round(seconds_ago),
            "ip_addr": d.ip_addr,
            "meter_count": d.meter_count,
            "meter_ids": d.meter_ids.split(",") if d.meter_ids else [],
            "is_configured": bool(d.is_configured),
            "plant": d.plant,
            "location_id": p.location_id if p else None,
            "location_name": p.location.name if (p and p.location) else None,
            "online": seconds_ago <= settings.OFFLINE_THRESHOLD_SECONDS,
        })
    return result


def get_device_sync_logs(limit: int = 50, offline_only: bool = False):
    qs = DeviceSyncLog.objects.all()
    if offline_only:
        qs = qs.filter(is_offline=1)
    logs = list(qs.order_by("-id")[:limit])
    dev_plants = dict(Device.objects.values_list("device_id", "plant"))

    result = []
    for log in logs:
        sync_ts_str = _fmt_ts(log.sync_time)
        data_ts_str = _fmt_ts(log.data_timestamp)
        is_off = bool(log.is_offline)

        drift_sec = None
        has_drift = False
        if sync_ts_str and data_ts_str:
            try:
                dt_sync = datetime.fromisoformat(sync_ts_str)
                dt_data = datetime.fromisoformat(data_ts_str)
                drift_sec = round((dt_sync - dt_data).total_seconds())
                has_drift = (not is_off) and (abs(drift_sec) > 300)
            except ValueError:
                pass

        result.append({
            "id": log.id,
            "device_id": log.device_id,
            "sync_time": sync_ts_str,
            "data_timestamp": data_ts_str,
            "meter_count": log.meter_count,
            "meter_ids": log.meter_ids.split(",") if log.meter_ids else [],
            "ip_addr": log.ip_addr,
            "is_offline": is_off,
            "status": log.status,
            "plant": dev_plants.get(log.device_id),
            "clock_drift_seconds": drift_sec,
            "has_clock_drift": has_drift,
        })
    return result
