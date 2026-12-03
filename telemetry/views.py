import asyncio
import json
from datetime import datetime
from asgiref.sync import sync_to_async
from django.http import JsonResponse, StreamingHttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from accounts.auth_utils import require_admin_api, require_login_api
from facilities.services import ServiceError
from .helpers import get_all_meters, get_all_plants
from .services import (
    delete_device,
    fetch_latest_rows,
    get_all_device_configs,
    get_all_device_heartbeats,
    get_device_sync_logs,
    get_plant_connection_status,
    register_device,
    unregister_device,
)


def _parse_json(request):
    try:
        return json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        return {}


@require_http_methods(["GET"])
def api_plants(request):
    return JsonResponse(get_all_plants(), safe=False)


@require_http_methods(["GET"])
def api_meters(request):
    plant = request.GET.get("plant")
    data = [
        {"id": mid, "name": info["name"], "type": info.get("type", "submeter")}
        for mid, info in get_all_meters(plant).items()
    ]
    return JsonResponse(data, safe=False)


@require_http_methods(["GET"])
def api_latest(request):
    plant = request.GET.get("plant")
    meter = request.GET.get("meter")
    if not plant:
        return JsonResponse({"detail": "plant is required"}, status=400)
    return JsonResponse(fetch_latest_rows(plant, meter), safe=False)


@require_http_methods(["GET"])
def api_plant_status(request):
    plant = request.GET.get("plant")
    if not plant:
        return JsonResponse({"detail": "plant is required"}, status=400)
    return JsonResponse(get_plant_connection_status(plant))


async def api_stream_latest(request):
    plant = request.GET.get("plant")
    meter = request.GET.get("meter")
    if not plant or not meter:
        return JsonResponse({"detail": "plant and meter are required"}, status=400)

    async def generate():
        last_signature = None
        while True:
            try:
                rows = await sync_to_async(fetch_latest_rows)(plant, meter)
                status_info = await sync_to_async(get_plant_connection_status)(plant, rows)
                row_sig = (
                    "|".join(
                        f"{r.get('meter_id')}:{r.get('id')}:{r.get('status')}"
                        for r in rows
                    )
                    if rows
                    else "empty"
                )
                signature = f"{status_info['state']}#{row_sig}"
                if signature != last_signature:
                    payload = {
                        "plant": plant,
                        "meter": meter,
                        "rows": rows,
                        "plant_status": status_info,
                        "server_time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    }
                    yield f"event: latest\ndata: {json.dumps(payload)}\n\n"
                    last_signature = signature
                else:
                    yield "event: ping\ndata: {}\n\n"
            except Exception as e:
                err_payload = {"message": str(e)[:180]}
                yield f"event: error\ndata: {json.dumps(err_payload)}\n\n"
            await asyncio.sleep(2)

    resp = StreamingHttpResponse(generate(), content_type="text/event-stream")
    resp["Cache-Control"] = "no-cache"
    resp["X-Accel-Buffering"] = "no"
    return resp


@csrf_exempt
@require_login_api
@require_http_methods(["GET", "POST"])
def api_device_configs(request):
    if request.method == "GET":
        return JsonResponse(get_all_device_configs(), safe=False)

    data = _parse_json(request)
    device_id = (data.get("device_id") or "").strip()
    plant = (data.get("plant") or "").strip()
    label = (data.get("label") or "").strip()
    location_id = data.get("location_id")
    if location_id is not None:
        try:
            location_id = int(location_id)
        except (TypeError, ValueError):
            location_id = None
    try:
        return JsonResponse(register_device(device_id, plant, label, location_id))
    except ServiceError as exc:
        return JsonResponse({"detail": exc.detail}, status=exc.status_code)


@csrf_exempt
@require_login_api
@require_http_methods(["DELETE"])
def api_unregister_device(request, device_id: str):
    return JsonResponse(unregister_device(device_id))


@csrf_exempt
@require_admin_api
@require_http_methods(["DELETE"])
def api_delete_device(request, device_id: str):
    try:
        return JsonResponse(delete_device(device_id))
    except ServiceError as exc:
        return JsonResponse({"detail": exc.detail}, status=exc.status_code)


@require_login_api
@require_http_methods(["GET"])
def api_device_heartbeats(request):
    return JsonResponse(get_all_device_heartbeats(), safe=False)


@require_login_api
@require_http_methods(["GET"])
def api_device_sync_logs(request):
    try:
        limit = int(request.GET.get("limit", 50))
    except ValueError:
        limit = 50
    offline_only = request.GET.get("offline_only", "false").lower() == "true"
    return JsonResponse(get_device_sync_logs(limit, offline_only), safe=False)
