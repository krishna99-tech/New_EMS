"""
routers/meters.py — plant / meter discovery and live-data routes.

Routes:
  GET /plants
  GET /meters
  GET /latest
  GET /stream_latest
"""

import asyncio
import json
from datetime import datetime

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from core.database import get_db_connection, get_dict_cursor

from core.helpers import (
    get_all_meters,
    get_all_plants,
)
from services.meter_service import fetch_latest_rows, get_plant_connection_status
from services.analytics_service import get_system_overview
router = APIRouter()


# ── Routes ─────────────────────────────────────────────────────────────────────

@router.get("/api/plants")
def plants():
    return get_all_plants()


@router.get("/api/meters")
def meters(plant: str = None):
    return [
        {"id": mid, "name": data["name"], "type": data.get("type", "submeter")}
        for mid, data in get_all_meters(plant).items()
    ]


@router.get("/api/latest")
def latest(plant: str = None, meter: str = None):
    if not plant:
        raise HTTPException(status_code=400, detail="plant is required")
    return fetch_latest_rows(plant, meter)


@router.get("/api/plant_status")
def plant_status(plant: str = None):
    if not plant:
        raise HTTPException(status_code=400, detail="plant is required")
    return get_plant_connection_status(plant)


@router.get("/api/overview")
def system_overview():
    return get_system_overview()


@router.get("/api/stream_latest")
async def stream_latest(plant: str = None, meter: str = None):
    if not plant or not meter:
        raise HTTPException(status_code=400, detail="plant and meter are required")

    async def generate():
        last_signature = None
        conn = get_db_connection()
        try:
            while True:
                try:
                    rows = await asyncio.to_thread(fetch_latest_rows, plant, meter, conn)
                    status_info = await asyncio.to_thread(get_plant_connection_status, plant, None, conn)
                    row_sig = (
                        "|".join(f"{r.get('meter_id')}:{r.get('id')}:{r.get('status')}" for r in rows)
                        if rows else "empty"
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
                    try:
                        conn.close()
                    except Exception:
                        pass
                    conn = get_db_connection()
                await asyncio.sleep(2)
        finally:
            try:
                conn.close()
            except Exception:
                pass

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
