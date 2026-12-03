import os
import sys

# ── Paths ──────────────────────────────────────────────────────────────────────
if getattr(sys, "frozen", False):
    # Running as PyInstaller executable:
    # - BASE_DIR (next to EMS_Fuso.exe): .env, data/ems.db, backup/, logs/
    # - FRONTEND_DIR (bundled inside PyInstaller _MEIPASS): templates/, static/
    BASE_DIR = os.path.dirname(os.path.abspath(sys.executable))
    BACKEND_DIR = BASE_DIR
    CORE_DIR = BASE_DIR
    FRONTEND_DIR = os.path.join(getattr(sys, "_MEIPASS", BASE_DIR), "frontend")
else:
    CORE_DIR = os.path.dirname(os.path.abspath(__file__))
    BACKEND_DIR = os.path.dirname(CORE_DIR)
    BASE_DIR = os.path.dirname(BACKEND_DIR)
    FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")

TEMPLATES_DIR = os.path.join(FRONTEND_DIR, "templates")
STATIC_DIR = os.path.join(FRONTEND_DIR, "static")


def _load_env_file():
    """Load key=value pairs from .env (next to .exe or in backend/) without overriding real env vars."""
    candidates = [
        os.path.join(BASE_DIR, ".env"),
        os.path.join(BACKEND_DIR, ".env"),
    ]
    for env_path in candidates:
        if os.path.isfile(env_path):
            try:
                with open(env_path, "r", encoding="utf-8") as f:
                    for raw in f:
                        line = raw.strip()
                        if not line or line.startswith("#") or "=" not in line:
                            continue
                        key, val = line.split("=", 1)
                        key = key.strip()
                        val = val.strip().strip('"').strip("'")
                        if key and key not in os.environ:
                            os.environ[key] = val
            except OSError:
                pass
            break


_load_env_file()

# ── Database ───────────────────────────────────────────────────────────────────
_raw_db_path = os.environ.get("SQLITE_DB_PATH", os.path.join("data", "ems.db"))
SQLITE_DB_PATH = _raw_db_path if os.path.isabs(_raw_db_path) else os.path.join(BASE_DIR, _raw_db_path)

# ── Authentication ─────────────────────────────────────────────────────────────
ADMIN_USERNAME = os.environ.get("ADMIN_USERNAME", "admin")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "password123")
SESSION_SECRET = os.environ.get("SESSION_SECRET", "d350bf03cf87c736e4ec666a83615b6e9235987dfb716e3765fc0b2de71c27be")

# ── Live-status threshold ──────────────────────────────────────────────────────
# Seconds without a heartbeat/telemetry before a device or meter is marked offline (3x 30s heartbeat)
OFFLINE_THRESHOLD_SECONDS = int(os.environ.get("OFFLINE_THRESHOLD_SECONDS", 90))

# ── App & UDP ports ────────────────────────────────────────────────────────────
APP_PORT = int(os.environ.get("APP_PORT", 10012))
UDP_IP   = os.environ.get("UDP_IP", "0.0.0.0")
UDP_PORT = int(os.environ.get("UDP_PORT", 10011))

# ── Runtime environment ────────────────────────────────────────────────────────
APP_ENV = os.environ.get("APP_ENV", "production" if getattr(sys, "frozen", False) else "development").lower()
IS_PRODUCTION = APP_ENV == "production"
SESSION_COOKIE_HTTPS = os.environ.get("SESSION_COOKIE_HTTPS", "false").lower() == "true"
