import os
import uvicorn
from django.conf import settings
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Run the EMS Django ASGI server (HTTP, WebSockets, SSE, and UDP telemetry listener)."

    def add_arguments(self, parser):
        parser.add_argument("--host", default="0.0.0.0")
        parser.add_argument("--port", type=int, default=settings.APP_PORT)
        parser.add_argument("--reload", action="store_true")

    def handle(self, *args, **options):
        dev_reload = options["reload"] or os.environ.get("DEV_RELOAD", "false").lower() == "true"
        uvicorn.run(
            "ems_project.asgi:application",
            host=options["host"],
            port=options["port"],
            reload=dev_reload,
            lifespan="on",
        )
