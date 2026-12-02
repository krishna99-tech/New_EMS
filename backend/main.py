"""
main.py — application entry point.

Start with:
    uvicorn main:app --reload --port 10012
    uvicorn main:app --reload --host 0.0.0.0 --port 10012
"""

import os
import threading
import asyncio
import datetime
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.sessions import SessionMiddleware

from core.config import SESSION_SECRET, TEMPLATES_DIR, STATIC_DIR, IS_PRODUCTION, SESSION_COOKIE_HTTPS
from core.database import init_db, get_db_connection
from core.udp_server import udp_server

from api.auth import require_login_page, template_context
from api import auth, telemetry, admin, analytics, export, reports, ws, metrics

# ── App setup ──────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        init_db()
    except Exception as e:
        print(f"Warning: Database initialization failed. Check your Postgres connection. Error: {e}")

    try:
        loop = asyncio.get_running_loop()
        loop.create_task(scheduled_daily_rollup())
        loop.create_task(monitor_device_heartbeats())
    except RuntimeError:
        loop = None

    t = threading.Thread(target=udp_server, args=(loop,), daemon=True, name="udp_server")
    t.start()
    yield

app = FastAPI(
    title="EMS Fuso",
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
)

app.add_middleware(
    SessionMiddleware,
    secret_key=SESSION_SECRET,
    same_site="lax",
    https_only=SESSION_COOKIE_HTTPS,
)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

templates = Jinja2Templates(directory=TEMPLATES_DIR)

# ── Include routers ────────────────────────────────────────────────────────────

app.include_router(auth.router)
app.include_router(telemetry.router)
app.include_router(admin.router)
app.include_router(analytics.router)
app.include_router(export.router)
app.include_router(reports.router)
app.include_router(ws.router)
app.include_router(metrics.router)

# ── Top-level routes ───────────────────────────────────────────────────────────

from fastapi.responses import RedirectResponse

@app.get("/health", include_in_schema=False)
def health_check():
    conn = get_db_connection()
    try:
        conn.execute("SELECT 1").fetchone()
    finally:
        conn.close()
    return {"status": "ok"}


@app.get("/plants", include_in_schema=False)
def redirect_plants_to_admin():
    # The old /plants route was moved into the new /admin#plants view.
    return RedirectResponse(url="/admin#plants", status_code=301)

@app.get("/index.html", include_in_schema=False)
def redirect_index_html():
    return RedirectResponse(url="/", status_code=301)

@app.get("/", response_class=HTMLResponse)
def index(request: Request, plant: str = None):
    if plant:
        from urllib.parse import quote
        return RedirectResponse(url=f"/dashboard/{quote(plant)}", status_code=302)
    return templates.TemplateResponse(
        "dashboard/index.html",
        template_context(request, active_nav="dashboard", initial_plant=None),
    )


@app.get("/dashboard/{plant_name}", response_class=HTMLResponse)
def plant_dashboard(request: Request, plant_name: str):
    return templates.TemplateResponse(
        "dashboard/index.html",
        template_context(request, active_nav="dashboard", initial_plant=plant_name),
    )


@app.get("/group_dashboards", response_class=HTMLResponse)
def view_group_dashboards(request: Request, group: int = None):
    redirect = require_login_page(request)
    if redirect:
        return redirect
    return templates.TemplateResponse(
        "dashboard/group.html",
        template_context(request, active_nav="group_dashboards", initial_group_id=group)
    )

@app.get("/favicon.ico", response_class=FileResponse)
def favicon():
    return FileResponse(
        os.path.join(STATIC_DIR, "images", "logo.svg"),
        media_type="image/svg+xml",
    )


async def monitor_device_heartbeats():
    """Push WebSocket updates from backend whenever any device transitions online/offline."""
    from api.ws import manager
    from services import device_service

    last_states = None
    while True:
        await asyncio.sleep(15)
        if not manager.active_connections:
            continue
        try:
            heartbeats = await asyncio.to_thread(device_service.get_all_device_heartbeats)
            current_states = {h["device_id"]: bool(h["online"]) for h in heartbeats}
            if last_states is not None and current_states != last_states:
                await manager.broadcast('{"event": "heartbeat_updated"}')
            last_states = current_states
        except Exception as e:
            print(f"Heartbeat monitor error: {e}")


# ── Background Tasks ────────────────────────────────────────────────────────
async def scheduled_daily_rollup():
    """Runs daily group rollup, WAL checkpoint, and online SQLite backup at 06:01."""
    while True:
        now = datetime.datetime.now()
        if now.hour == 6 and now.minute == 1:
            try:
                from services.analytics_service import perform_daily_rollup
                from core.database import checkpoint_wal, backup_database
                # Run in thread so it doesn't block the async event loop
                await asyncio.to_thread(perform_daily_rollup)
                await asyncio.to_thread(checkpoint_wal)
                backup_path = await asyncio.to_thread(backup_database, 7)
                print(f"[{datetime.datetime.now()}] SQLite online backup saved: {backup_path}")
            except Exception as e:
                print(f"Rollup/Backup Error: {e}")
            # sleep to avoid running twice in the same minute
            await asyncio.sleep(60)
        else:
            await asyncio.sleep(30)

# ── Startup ────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    import sys
    import uvicorn
    from core.config import APP_PORT

    if getattr(sys, "frozen", False):
        uvicorn.run(app, host="0.0.0.0", port=APP_PORT, reload=False)
    else:
        dev_reload = os.environ.get("DEV_RELOAD", "false").lower() == "true"
        uvicorn.run("main:app", host="0.0.0.0", port=APP_PORT, reload=dev_reload)
