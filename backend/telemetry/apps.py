import os
import sys
from django.apps import AppConfig


class TelemetryConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "telemetry"

    def ready(self):
        # Start UDP listener automatically when running via `manage.py runserver`
        if "runserver" in sys.argv:
            is_reloader_child = os.environ.get("RUN_MAIN") == "true"
            noreload = "--noreload" in sys.argv
            if is_reloader_child or noreload:
                from accounts.auth_utils import seed_default_admin
                from telemetry.udp_server import start_udp_listener
                try:
                    seed_default_admin()
                except Exception:
                    pass
                start_udp_listener(None)
