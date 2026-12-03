from datetime import datetime, timedelta
from django.http import HttpResponse, JsonResponse
from django.views.decorators.http import require_http_methods

from accounts.auth_utils import require_login_api
from facilities.models import MeterGroup, MeterGroupMember
from facilities.services import get_group_with_members
from telemetry.helpers import (
    get_meter_config,
    get_production_day_key,
    get_shift_name,
    get_shift_start,
    get_shift_windows,
)
from telemetry.models import MeterData
from .services import (
    fetch_avg_value_in_window,
    fetch_latest_value_at_or_before,
    fetch_value_bounds_in_window,
    get_group_live_kpis,
    get_member_breakdown,
    get_system_overview,
)

INCOMER_PARAMETERS = [
    ("Line Voltage",            "line_voltage",         "V"),
    ("Line-to-Line Voltage",    "line_to_line_voltage", "V"),
    ("Average Voltage",         "avg_voltage",          "V"),
    ("Voltage Unbalance",       "voltage_unbalance",    "%"),
    ("Line Current",            "line_current",         "A"),
    ("Phase-wise Current L1",   "current_l1",           "A"),
    ("Phase-wise Current L2",   "current_l2",           "A"),
    ("Phase-wise Current L3",   "current_l3",           "A"),
    ("Average Current",         "avg_current",          "A"),
    ("Neutral Line Current",    "neutral_line_current", "A"),
    ("Active Power kW L1",      "kw_l1",                "kW"),
    ("Active Power kW L2",      "kw_l2",                "kW"),
    ("Active Power kW L3",      "kw_l3",                "kW"),
    ("Cumulative kW",           "kw_total",             "kW"),
    ("Apparent Power kVA L1",   "kva_l1",               "kVA"),
    ("Apparent Power kVA L2",   "kva_l2",               "kVA"),
    ("Apparent Power kVA L3",   "kva_l3",               "kVA"),
    ("Cumulative kVA",          "kva_total",            "kVA"),
    ("Power Factor",            "pf",                   ""),
    ("Frequency",               "freq",                 "Hz"),
    ("kVA Maximum Demand",      "kva_max_demand",       "kVA"),
]


def _resolve_range(from_dt_raw, to_dt_raw, now: datetime):
    if from_dt_raw and to_dt_raw:
        try:
            from_dt = datetime.fromisoformat(from_dt_raw)
            to_dt = datetime.fromisoformat(to_dt_raw)
        except ValueError:
            return None, None, JsonResponse({"detail": "Invalid datetime format"}, status=400)
    else:
        today_6am = datetime.combine(now.date(), datetime.min.time()).replace(hour=6)
        if now < today_6am:
            today_6am -= timedelta(days=1)
        from_dt = today_6am - timedelta(days=1)
        to_dt = today_6am

    if to_dt <= from_dt:
        return None, None, JsonResponse({"detail": "to_dt must be greater than from_dt"}, status=400)
    return from_dt, to_dt, None


@require_http_methods(["GET"])
def api_energy_summary(request):
    plant = request.GET.get("plant")
    meter = request.GET.get("meter")
    mode = request.GET.get("mode", "shiftwise")
    selected_shift = request.GET.get("shift", "all")
    from_dt_raw = request.GET.get("from_dt")
    to_dt_raw = request.GET.get("to_dt")

    if not plant or not meter:
        return JsonResponse({"detail": "plant and meter are required"}, status=400)

    now = datetime.now()
    from_dt, to_dt, err = _resolve_range(from_dt_raw, to_dt_raw, now)
    if err:
        return err

    meter_config = get_meter_config(plant, meter)
    if not meter_config:
        return JsonResponse({"detail": "Meter not found"}, status=404)

    meter_id = int(meter)
    meter_type = meter_config.get("type", "submeter")
    value_column = "kwh"

    in_window_start, in_window_end = fetch_value_bounds_in_window(
        plant, meter_id, from_dt, to_dt, value_column
    )
    if not in_window_end:
        start_kwh = end_kwh = total_consumption = None
    else:
        start_row = fetch_latest_value_at_or_before(plant, meter_id, from_dt, value_column)
        start_kwh = float(start_row["val"]) if start_row else float(in_window_start["val"])
        end_kwh = float(in_window_end["val"])
        total_consumption = round(max(0, end_kwh - start_kwh), 2)

    shift_start_dt = get_shift_start(now)
    shift_end_dt = shift_start_dt + timedelta(hours=8)
    shift_in_start, shift_in_end = fetch_value_bounds_in_window(
        plant, meter_id, shift_start_dt, now, value_column
    )
    shift_start_row = fetch_latest_value_at_or_before(plant, meter_id, shift_start_dt, value_column) or shift_in_start
    current_shift_start_kwh = float(shift_start_row["val"]) if shift_start_row and shift_start_row["val"] is not None else None
    current_shift_end_kwh = float(shift_in_end["val"]) if shift_in_end and shift_in_end["val"] is not None else None
    current_shift_consumption = (
        round(max(0, current_shift_end_kwh - current_shift_start_kwh), 2)
        if current_shift_start_kwh is not None and current_shift_end_kwh is not None
        else None
    )

    bars = []
    windows = get_shift_windows(from_dt, to_dt)
    if mode == "totalshifts":
        for idx, (window_start, window_end, shift_name) in enumerate(windows, start=1):
            in_first, in_last = fetch_value_bounds_in_window(plant, meter_id, window_start, window_end, value_column)
            if not in_last:
                continue
            w_start_row = fetch_latest_value_at_or_before(plant, meter_id, window_start, value_column) or in_first
            if not w_start_row:
                continue
            cons = round(max(0, float(in_last["val"]) - float(w_start_row["val"])), 2)
            bars.append({
                "label": f"Shift {idx}",
                "shift_name": shift_name,
                "start": window_start.strftime("%Y-%m-%d %H:%M:%S"),
                "end": window_end.strftime("%Y-%m-%d %H:%M:%S"),
                "start_kwh": round(float(w_start_row["val"]), 2),
                "end_kwh": round(float(in_last["val"]), 2),
                "consumption": cons,
            })
    else:
        day_buckets = {}
        for window_start, window_end, shift_name in windows:
            if selected_shift != "all" and not shift_name.startswith(selected_shift):
                continue
            in_first, in_last = fetch_value_bounds_in_window(plant, meter_id, window_start, window_end, value_column)
            if not in_last:
                continue
            w_start_row = fetch_latest_value_at_or_before(plant, meter_id, window_start, value_column) or in_first
            if not w_start_row:
                continue
            cons = round(max(0, float(in_last["val"]) - float(w_start_row["val"])), 2)
            day_key = get_production_day_key(window_start)
            if day_key not in day_buckets:
                day_buckets[day_key] = {
                    "consumption": cons,
                    "start_kwh": float(w_start_row["val"]),
                    "end_kwh": float(in_last["val"]),
                }
            else:
                day_buckets[day_key]["consumption"] += cons
                day_buckets[day_key]["start_kwh"] = min(day_buckets[day_key]["start_kwh"], float(w_start_row["val"]))
                day_buckets[day_key]["end_kwh"] = max(day_buckets[day_key]["end_kwh"], float(in_last["val"]))

        label_shift = selected_shift if selected_shift != "all" else "All Shifts"
        for day_key in sorted(day_buckets.keys()):
            bars.append({
                "label": day_key,
                "shift_name": label_shift,
                "start": f"{day_key} 06:00:00",
                "end": (datetime.strptime(day_key, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d 06:00:00"),
                "start_kwh": round(day_buckets[day_key]["start_kwh"], 2),
                "end_kwh": round(day_buckets[day_key]["end_kwh"], 2),
                "consumption": round(day_buckets[day_key]["consumption"], 2),
            })

    if mode == "custom":
        selected_total_kwh = total_consumption
        selected_start_kwh = start_kwh
        selected_end_kwh = end_kwh
        valid_window_count = 1 if (start_kwh is not None and end_kwh is not None) else 0
    else:
        selected_total_kwh = round(sum((b.get("consumption") or 0) for b in bars), 2)
        selected_windows = get_shift_windows(from_dt, to_dt)
        if selected_shift != "all":
            selected_windows = [w for w in selected_windows if w[2].startswith(selected_shift)]
        first_start_row = None
        last_end_row = None
        valid_window_count = 0
        for window_start, window_end, _ in selected_windows:
            w_start_row = fetch_latest_value_at_or_before(plant, meter_id, window_start, value_column)
            if not w_start_row:
                w_start_row, _ = fetch_value_bounds_in_window(plant, meter_id, window_start, window_end, value_column)
            w_end_row = fetch_latest_value_at_or_before(plant, meter_id, window_end, value_column)
            if not w_start_row or not w_end_row:
                continue
            valid_window_count += 1
            if first_start_row is None:
                first_start_row = w_start_row
            last_end_row = w_end_row

        if first_start_row and last_end_row:
            selected_start_kwh = float(first_start_row["val"])
            selected_end_kwh = float(last_end_row["val"])
        else:
            selected_start_kwh = start_kwh if selected_shift == "all" else None
            selected_end_kwh = end_kwh if selected_shift == "all" else None

    return JsonResponse({
        "meter_id": meter,
        "meter_name": meter_config.get("name"),
        "meter_type": meter_type,
        "value_unit": "kWh",
        "metric_name": "Energy Consumption",
        "mode": mode,
        "selected_shift": selected_shift,
        "from_dt": from_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "to_dt": to_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "yesterday_total_kwh": total_consumption,
        "range_start_kwh": selected_start_kwh,
        "range_end_kwh": selected_end_kwh,
        "current_shift_name": get_shift_name(now),
        "current_shift_start": shift_start_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "current_shift_end": shift_end_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "current_shift_start_kwh": current_shift_start_kwh,
        "current_shift_end_kwh": current_shift_end_kwh,
        "current_shift_consumption_kwh": current_shift_consumption,
        "selected_total_kwh": selected_total_kwh,
        "has_shift_window_data": valid_window_count > 0,
        "bars": bars,
    })


def compute_group_energy_summary_data(group_id: int, mode: str, selected_shift: str, from_dt_raw: str, to_dt_raw: str):
    now = datetime.now()
    from_dt, to_dt, err = _resolve_range(from_dt_raw, to_dt_raw, now)
    if err:
        return None, err

    group_data = get_group_with_members(group_id)
    if not group_data:
        return None, JsonResponse({"detail": "Group not found"}, status=404)

    group_name = group_data["name"]
    members = group_data["members"]
    if not members:
        return {
            "meter_id": group_id,
            "meter_name": group_name,
            "meter_type": "group",
            "value_unit": "kWh",
            "metric_name": "Group Energy Consumption",
            "mode": mode,
            "selected_shift": selected_shift,
            "from_dt": from_dt.strftime("%Y-%m-%d %H:%M:%S"),
            "to_dt": to_dt.strftime("%Y-%m-%d %H:%M:%S"),
            "has_shift_window_data": False,
            "bars": [],
            "yesterday_total_kwh": 0,
            "selected_total_kwh": 0,
            "members": [],
        }, None

    value_column = "kwh"
    total_group_consumption = 0.0
    aggregated_bars = {}
    shift_start_dt = get_shift_start(now)
    shift_end_dt = shift_start_dt + timedelta(hours=8)
    current_shift_consumption_total = 0.0
    has_current_shift_data = False
    windows = get_shift_windows(from_dt, to_dt)

    for member in members:
        m_plant = member["plant"]
        m_meter = int(member["meter_id"])

        in_start, in_end = fetch_value_bounds_in_window(m_plant, m_meter, from_dt, to_dt, value_column)
        if in_end:
            start_row = fetch_latest_value_at_or_before(m_plant, m_meter, from_dt, value_column)
            s_kwh = float(start_row["val"]) if start_row else float(in_start["val"])
            e_kwh = float(in_end["val"])
            total_group_consumption += round(max(0, e_kwh - s_kwh), 2)

        s_in_start, s_in_end = fetch_value_bounds_in_window(m_plant, m_meter, shift_start_dt, now, value_column)
        if s_in_end and s_in_end["val"] is not None:
            s_start_row = fetch_latest_value_at_or_before(m_plant, m_meter, shift_start_dt, value_column) or s_in_start
            if s_start_row and s_start_row["val"] is not None:
                current_shift_consumption_total += round(max(0, float(s_in_end["val"]) - float(s_start_row["val"])), 2)
                has_current_shift_data = True

        if mode == "totalshifts":
            for idx, (window_start, window_end, shift_name) in enumerate(windows, start=1):
                bucket_key = f"Shift {idx}_{shift_name}_{window_start.strftime('%Y-%m-%d %H:%M:%S')}"
                in_first, in_last = fetch_value_bounds_in_window(m_plant, m_meter, window_start, window_end, value_column)
                if not in_last:
                    continue
                w_start_row = fetch_latest_value_at_or_before(m_plant, m_meter, window_start, value_column) or in_first
                if not w_start_row:
                    continue
                cons = round(max(0, float(in_last["val"]) - float(w_start_row["val"])), 2)
                if bucket_key not in aggregated_bars:
                    aggregated_bars[bucket_key] = {
                        "label": f"Shift {idx}",
                        "shift_name": shift_name,
                        "start": window_start.strftime("%Y-%m-%d %H:%M:%S"),
                        "end": window_end.strftime("%Y-%m-%d %H:%M:%S"),
                        "consumption": 0.0,
                        "start_kwh": 0.0,
                        "end_kwh": 0.0,
                    }
                aggregated_bars[bucket_key]["consumption"] += cons
                aggregated_bars[bucket_key]["start_kwh"] += float(w_start_row["val"])
                aggregated_bars[bucket_key]["end_kwh"] += float(in_last["val"])
        else:
            for window_start, window_end, s_name in windows:
                if selected_shift != "all" and not s_name.startswith(selected_shift):
                    continue
                in_first, in_last = fetch_value_bounds_in_window(m_plant, m_meter, window_start, window_end, value_column)
                if not in_last:
                    continue
                w_start_row = fetch_latest_value_at_or_before(m_plant, m_meter, window_start, value_column) or in_first
                if not w_start_row:
                    continue
                cons = round(max(0, float(in_last["val"]) - float(w_start_row["val"])), 2)
                day_key = get_production_day_key(window_start)
                if day_key not in aggregated_bars:
                    aggregated_bars[day_key] = {
                        "label": day_key,
                        "shift_name": selected_shift if selected_shift != "all" else "All Shifts",
                        "start": f"{day_key} 06:00:00",
                        "end": (datetime.strptime(day_key, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d 06:00:00"),
                        "consumption": 0.0,
                        "start_kwh": 0.0,
                        "end_kwh": 0.0,
                    }
                aggregated_bars[day_key]["consumption"] += cons
                aggregated_bars[day_key]["start_kwh"] += float(w_start_row["val"])
                aggregated_bars[day_key]["end_kwh"] += float(in_last["val"])

    bars = sorted(aggregated_bars.values(), key=lambda x: x["start"])
    for b in bars:
        b["consumption"] = round(b["consumption"], 2)
        b["start_kwh"] = round(b["start_kwh"], 2)
        b["end_kwh"] = round(b["end_kwh"], 2)

    selected_total_kwh = round(sum(b["consumption"] for b in bars), 2) if bars else round(total_group_consumption, 2)
    selected_start_kwh = round(sum(b["start_kwh"] for b in bars if "start_kwh" in b), 2)
    selected_end_kwh = round(sum(b["end_kwh"] for b in bars if "end_kwh" in b), 2)
    members_breakdown = get_member_breakdown(members, from_dt, to_dt)

    return {
        "meter_id": group_id,
        "meter_name": group_name,
        "meter_type": "group",
        "value_unit": "kWh",
        "metric_name": "Group Energy Consumption",
        "mode": mode,
        "selected_shift": selected_shift,
        "from_dt": from_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "to_dt": to_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "yesterday_total_kwh": round(total_group_consumption, 2),
        "range_start_kwh": selected_start_kwh,
        "range_end_kwh": selected_end_kwh,
        "current_shift_name": get_shift_name(now),
        "current_shift_start": shift_start_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "current_shift_end": shift_end_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "current_shift_consumption_kwh": round(current_shift_consumption_total, 2) if has_current_shift_data else None,
        "selected_total_kwh": selected_total_kwh,
        "has_shift_window_data": len(bars) > 0,
        "bars": bars,
        "members": members_breakdown,
    }, None


@require_login_api
@require_http_methods(["GET"])
def api_group_energy_summary(request):
    raw_gid = request.GET.get("group_id")
    try:
        group_id = int(raw_gid) if raw_gid else None
    except ValueError:
        group_id = None
    if not group_id:
        return JsonResponse({"detail": "group_id is required"}, status=400)

    data, err = compute_group_energy_summary_data(
        group_id,
        request.GET.get("mode", "shiftwise"),
        request.GET.get("shift", "all"),
        request.GET.get("from_dt"),
        request.GET.get("to_dt"),
    )
    if err:
        return err
    return JsonResponse(data)


@require_http_methods(["GET"])
def api_group_live_kpis(request):
    raw_gid = request.GET.get("group_id")
    try:
        group_id = int(raw_gid) if raw_gid else None
    except ValueError:
        group_id = None
    if not group_id:
        return JsonResponse({"detail": "group_id is required"}, status=400)

    result = get_group_live_kpis(group_id)
    if not result:
        return JsonResponse({"detail": "Group not found"}, status=404)
    return JsonResponse(result)


@require_http_methods(["GET"])
def api_incomer_shift_summary(request):
    plant = request.GET.get("plant")
    meter = request.GET.get("meter")
    selected_shift = request.GET.get("shift", "all")
    from_dt_raw = request.GET.get("from_dt")
    to_dt_raw = request.GET.get("to_dt")

    if not plant or not meter or not from_dt_raw or not to_dt_raw:
        return JsonResponse({"detail": "plant, meter, from_dt and to_dt are required"}, status=400)

    try:
        from_dt = datetime.fromisoformat(from_dt_raw)
        to_dt = datetime.fromisoformat(to_dt_raw)
    except ValueError:
        return JsonResponse({"detail": "Invalid datetime format"}, status=400)

    if to_dt <= from_dt:
        return JsonResponse({"detail": "to_dt must be greater than from_dt"}, status=400)

    meter_config = get_meter_config(plant, str(meter))
    if not meter_config:
        return JsonResponse({"detail": "Meter not found"}, status=404)
    if meter_config.get("type") != "incomer":
        return JsonResponse({"detail": "This endpoint is only for incomer meters"}, status=400)

    meter_id = int(meter)
    windows = get_shift_windows(from_dt, to_dt)
    if selected_shift != "all":
        windows = [w for w in windows if w[2].startswith(selected_shift)]

    series = []
    kwh_day_buckets = {}
    for window_start, window_end, _ in windows:
        in_first, in_last = fetch_value_bounds_in_window(plant, meter_id, window_start, window_end, "kwh")
        if not in_last:
            continue
        w_start_row = fetch_latest_value_at_or_before(plant, meter_id, window_start, "kwh") or in_first
        if not w_start_row:
            continue
        cons = round(max(0, float(in_last["val"]) - float(w_start_row["val"])), 2)
        day_key = get_production_day_key(window_start)
        kwh_day_buckets[day_key] = kwh_day_buckets.get(day_key, 0.0) + cons

    kwh_bars = [{"label": k, "value": round(v, 2)} for k, v in sorted(kwh_day_buckets.items())]
    if kwh_bars:
        series.append({"label": "Energy Consumption", "unit": "kWh", "bars": kwh_bars})

    for label, column, unit in INCOMER_PARAMETERS:
        day_buckets = {}
        day_counts = {}
        for window_start, window_end, _ in windows:
            avg_row = fetch_avg_value_in_window(plant, meter_id, window_start, window_end, column)
            if not avg_row or avg_row["avg_val"] is None:
                continue
            day_key = get_production_day_key(window_start)
            day_buckets[day_key] = day_buckets.get(day_key, 0.0) + float(avg_row["avg_val"])
            day_counts[day_key] = day_counts.get(day_key, 0) + 1
        param_bars = [
            {"label": k, "value": round(day_buckets[k] / max(day_counts.get(k, 1), 1), 2)}
            for k in sorted(day_buckets.keys())
        ]
        if param_bars:
            series.append({"label": label, "unit": unit, "bars": param_bars})

    return JsonResponse({
        "meter_id": meter,
        "meter_name": meter_config.get("name"),
        "meter_type": "incomer",
        "selected_shift": selected_shift,
        "from_dt": from_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "to_dt": to_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "series": series,
    })


@require_http_methods(["GET"])
def api_overview(request):
    return JsonResponse(get_system_overview())


@require_http_methods(["GET"])
def metrics_groups(request):
    lines = [
        "# HELP ems_group_energy_kwh Total aggregated energy consumed by the group in kWh",
        "# TYPE ems_group_energy_kwh counter",
    ]
    kw_lines = [
        "# HELP ems_group_active_power_kw Total aggregated active power for the group in kW",
        "# TYPE ems_group_active_power_kw gauge",
    ]

    for group in MeterGroup.objects.all():
        members = list(MeterGroupMember.objects.filter(group=group).values("plant", "meter_id"))
        total_kwh = 0.0
        total_kw = 0.0
        for m in members:
            latest = (
                MeterData.objects.filter(plant=m["plant"], meter_id=m["meter_id"])
                .order_by("-timestamp", "-id")
                .values("kw", "kwh")
                .first()
            )
            if latest:
                total_kwh += float(latest["kwh"] or 0.0)
                total_kw += float(latest["kw"] or 0.0)
        gname = (group.name or "Unknown").replace('"', '\\"')
        lines.append(f'ems_group_energy_kwh{{group_id="{group.id}",group_name="{gname}"}} {total_kwh}')
        kw_lines.append(f'ems_group_active_power_kw{{group_id="{group.id}",group_name="{gname}"}} {total_kw}')

    return HttpResponse("\n".join(lines + kw_lines) + "\n", content_type="text/plain")
