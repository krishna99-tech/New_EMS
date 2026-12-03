"""
ASGI config for EMS Fuso project.

Handles HTTP via Django ASGI, WebSocket /ws/heartbeats, and starts
background UDP listener, heartbeat monitor, and daily rollup/backup tasks.
"""

import asyncio
import datetime
import os

import django
from asgiref.sync import sync_to_async
from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "ems_project.settings")
django.setup()

django_http_app = get_asgi_application()

from accounts.auth_utils import seed_default_admin  # noqa: E402
from analytics.services import backup_database, checkpoint_wal, perform_daily_rollup  # noqa: E402
from telemetry.services import get_all_device_heartbeats  # noqa: E402
from telemetry.udp_server import start_udp_listener  # noqa: E402
from telemetry.ws import manager, websocket_heartbeats_app  # noqa: E402

_bg_started = False


async def _monitor_device_heartbeats():
    last_states = None
    while True:
        await asyncio.sleep(15)
        if not manager.active_connections:
            continue
        try:
            heartbeats = await sync_to_async(get_all_device_heartbeats)()
            current_states = {h["device_id"]: bool(h["online"]) for h in heartbeats}
            if last_states is not None and current_states != last_states:
                await manager.broadcast('{"event": "heartbeat_updated"}')
            last_states = current_states
        except Exception as e:
            print(f"Heartbeat monitor error: {e}")


async def _scheduled_daily_rollup():
    while True:
        now = datetime.datetime.now()
        if now.hour == 6 and now.minute == 1:
            try:
                await sync_to_async(perform_daily_rollup)()
                await sync_to_async(checkpoint_wal)()
                backup_path = await sync_to_async(backup_database)(7)
                print(f"[{datetime.datetime.now()}] SQLite online backup saved: {backup_path}")
            except Exception as e:
                print(f"Rollup/Backup Error: {e}")
            await asyncio.sleep(60)
        else:
            await asyncio.sleep(30)


async def _ensure_background_services():
    global _bg_started
    if _bg_started:
        return
    _bg_started = True
    try:
        await sync_to_async(seed_default_admin)()
    except Exception as e:
        print(f"Warning: seed_default_admin failed: {e}")

    try:
        loop = asyncio.get_running_loop()
        loop.create_task(_monitor_device_heartbeats())
        loop.create_task(_scheduled_daily_rollup())
    except RuntimeError:
        loop = None
    start_udp_listener(loop)


async def application(scope, receive, send):
    if scope["type"] == "lifespan":
        while True:
            message = await receive()
            if message["type"] == "lifespan.startup":
                await _ensure_background_services()
                await send({"type": "lifespan.startup.complete"})
            elif message["type"] == "lifespan.shutdown":
                await send({"type": "lifespan.shutdown.complete"})
                return
    elif scope["type"] == "websocket":
        if scope.get("path") == "/ws/heartbeats":
            await websocket_heartbeats_app(scope, receive, send)
        else:
            await send({"type": "websocket.close", "code": 4004})
    else:
        await _ensure_background_services()
        await django_http_app(scope, receive, send)
