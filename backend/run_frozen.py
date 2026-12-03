"""
Frozen PyInstaller entry point for EMS_Fuso.exe (Django 5 ASGI).
"""

import os
import sys
from pathlib import Path

if getattr(sys, "frozen", False):
    _meipass = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    if str(_meipass) not in sys.path:
        sys.path.insert(0, str(_meipass))
else:
    _backend = Path(__file__).resolve().parent
    if str(_backend) not in sys.path:
        sys.path.insert(0, str(_backend))

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "ems_project.settings")

import django  # noqa: E402
django.setup()

import uvicorn  # noqa: E402
from django.conf import settings  # noqa: E402
from django.core.management import call_command  # noqa: E402
from django.db import connection  # noqa: E402
from ems_project.asgi import application  # noqa: E402


def _ensure_migrations():
    try:
        with connection.cursor() as cur:
            cur.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='django_migrations'"
            )
            has_django_migrations = cur.fetchone() is not None
            cur.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='users'"
            )
            has_existing_tables = cur.fetchone() is not None

        if not has_django_migrations and has_existing_tables:
            call_command("migrate", "--fake-initial", verbosity=0)
        else:
            call_command("migrate", verbosity=0)
    except Exception as e:
        print(f"Warning: Auto-migration check failed: {e}")


if __name__ == "__main__":
    _ensure_migrations()
    uvicorn.run(
        application,
        host="0.0.0.0",
        port=settings.APP_PORT,
        reload=False,
        lifespan="on",
    )
