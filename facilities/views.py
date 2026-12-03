import json
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from accounts.auth_utils import require_admin_api, require_login_api
from . import services


def _parse_json(request):
    try:
        return json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        return None


def _parse_int(val):
    if not val:
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None


def _service_call(fn, *args, **kwargs):
    try:
        res = fn(*args, **kwargs)
        return JsonResponse(res, safe=False)
    except services.ServiceError as exc:
        return JsonResponse({"detail": exc.detail}, status=exc.status_code)


# ── Plants ─────────────────────────────────────────────────────────────────────

@csrf_exempt
@require_admin_api
@require_http_methods(["POST"])
def api_add_plant(request):
    data = _parse_json(request) or {}
    return _service_call(
        services.create_plant,
        data.get("name"),
        _parse_int(data.get("location_id")),
    )


@require_http_methods(["GET"])
def api_plants_detailed(request):
    return JsonResponse(services.get_all_plants_detailed(), safe=False)


@csrf_exempt
@require_admin_api
@require_http_methods(["DELETE"])
def api_delete_plant(request, plant_name: str):
    do_delete = request.GET.get("delete_data", "false").lower() == "true"
    return _service_call(services.delete_plant, plant_name, do_delete)


@csrf_exempt
@require_admin_api
@require_http_methods(["PUT"])
def api_update_plant_location(request, plant_name: str):
    data = _parse_json(request) or {}
    return _service_call(
        services.update_plant_location,
        plant_name,
        _parse_int(data.get("location_id")),
    )


# ── Locations ──────────────────────────────────────────────────────────────────

@csrf_exempt
@require_http_methods(["GET", "POST"])
def api_locations(request):
    if request.method == "GET":
        return require_login_api(lambda req: JsonResponse(services.get_locations(), safe=False))(request)
    return require_admin_api(
        lambda req: _service_call(services.create_location, (_parse_json(req) or {}).get("name"))
    )(request)


@csrf_exempt
@require_admin_api
@require_http_methods(["PUT", "DELETE"])
def api_location_detail(request, location_id: int):
    if request.method == "PUT":
        data = _parse_json(request) or {}
        return _service_call(services.rename_location, location_id, data.get("name"))
    return _service_call(services.delete_location, location_id)


# ── Meter Config ───────────────────────────────────────────────────────────────

@csrf_exempt
@require_http_methods(["GET", "POST"])
def api_meter_config(request):
    if request.method == "GET":
        return require_login_api(
            lambda req: JsonResponse(services.get_all_meter_configs(), safe=False)
        )(request)

    def _post(req):
        data = _parse_json(req) or {}
        raw_mid = data.get("meter_id")
        try:
            meter_id = int(raw_mid) if raw_mid is not None else None
        except (TypeError, ValueError):
            return JsonResponse({"detail": "Meter ID must be an integer"}, status=400)
        return _service_call(
            services.save_meter_config,
            data.get("id"),
            data.get("plant"),
            meter_id,
            data.get("name"),
            data.get("type", "submeter"),
        )

    return require_admin_api(_post)(request)


@csrf_exempt
@require_admin_api
@require_http_methods(["DELETE"])
def api_delete_meter_config(request, config_id: int):
    return _service_call(services.delete_meter_config, config_id)


# ── Meter Groups ───────────────────────────────────────────────────────────────

@csrf_exempt
@require_http_methods(["GET", "POST"])
def api_meter_groups(request):
    if request.method == "GET":
        gid = request.GET.get("group_id")
        priority = request.GET.get("priority")
        parsed_gid = _parse_int(gid) if (gid and gid != "all") else None
        return JsonResponse(
            services.get_all_groups(group_id=parsed_gid, priority=priority),
            safe=False,
        )

    def _post(req):
        data = _parse_json(req) or {}
        name = (data.get("name") or "").strip()
        loc_id = _parse_int(data.get("location_id"))
        raw_members = data.get("members") or []
        members = [
            (m.get("plant"), m.get("meter_id"))
            for m in raw_members
            if isinstance(m, dict) and m.get("plant") and m.get("meter_id") is not None
        ]
        return _service_call(services.create_group, name, loc_id, members=members)

    return require_login_api(_post)(request)


@csrf_exempt
@require_login_api
@require_http_methods(["PUT", "DELETE"])
def api_meter_group_detail(request, group_id: int):
    if request.method == "PUT":
        data = _parse_json(request) or {}
        name = (data.get("name") or "").strip()
        has_loc = "location_id" in data
        loc_id = _parse_int(data.get("location_id"))
        return _service_call(
            services.rename_group,
            group_id,
            name,
            location_id=loc_id,
            update_location=has_loc,
        )
    try:
        services.delete_group(group_id)
        return JsonResponse({"success": True})
    except services.ServiceError as exc:
        return JsonResponse({"detail": exc.detail}, status=exc.status_code)


@csrf_exempt
@require_login_api
@require_http_methods(["PUT"])
def api_meter_group_location(request, group_id: int):
    data = _parse_json(request) or {}
    return _service_call(
        services.update_group_location,
        group_id,
        _parse_int(data.get("location_id")),
    )


@csrf_exempt
@require_login_api
@require_http_methods(["POST", "PUT"])
def api_meter_group_members(request, group_id: int):
    data = _parse_json(request) or {}
    if request.method == "POST":
        plant = data.get("plant")
        meter_id = data.get("meter_id")
        if not plant or not meter_id:
            return JsonResponse({"detail": "Plant and meter_id are required"}, status=400)
        return _service_call(services.add_group_member, group_id, plant, meter_id)

    raw_members = data.get("members") or []
    members = [
        (m.get("plant"), m.get("meter_id"))
        for m in raw_members
        if isinstance(m, dict) and m.get("plant") and m.get("meter_id") is not None
    ]
    return _service_call(services.set_group_members, group_id, members)


@csrf_exempt
@require_login_api
@require_http_methods(["DELETE"])
def api_remove_meter_group_member(request, group_id: int, member_id: int):
    try:
        services.remove_group_member(group_id, member_id)
        return JsonResponse({"success": True})
    except services.ServiceError as exc:
        return JsonResponse({"detail": exc.detail}, status=exc.status_code)


@csrf_exempt
@require_login_api
@require_http_methods(["GET", "POST"])
def api_meter_group_presets(request):
    if request.method == "GET":
        return JsonResponse(services.list_presets(), safe=False)
    data = _parse_json(request) or {}
    preset_id = (data.get("preset_id") or "").strip()
    plant = (data.get("plant") or "").strip() or None
    return _service_call(services.create_preset_group, preset_id, plant)


# ── Export / Import Config ─────────────────────────────────────────────────────

@require_login_api
@require_http_methods(["GET"])
def api_export_config(request):
    config = services.export_config_data()
    json_bytes = json.dumps(config, indent=2, ensure_ascii=False).encode("utf-8")
    resp = HttpResponse(json_bytes, content_type="application/json")
    resp["Content-Disposition"] = 'attachment; filename="ems_config.json"'
    return resp


@csrf_exempt
@require_admin_api
@require_http_methods(["POST"])
def api_import_config(request):
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"detail": "Invalid JSON body"}, status=400)
    if not isinstance(data, dict):
        return JsonResponse({"detail": "Expected a JSON object at the top level"}, status=400)
    return _service_call(services.import_config_data, data)
