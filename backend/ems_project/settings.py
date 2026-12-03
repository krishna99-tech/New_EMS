"""
Django settings for EMS Fuso project.
"""

import os
import sys
from pathlib import Path

if getattr(sys, "frozen", False):
    BACKEND_DIR = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    BASE_DIR = Path(sys.executable).resolve().parent
    FRONTEND_DIR = BACKEND_DIR / "frontend"
else:
    BACKEND_DIR = Path(__file__).resolve().parent.parent
    BASE_DIR = BACKEND_DIR.parent
    FRONTEND_DIR = BASE_DIR / "frontend"


def _load_env_file():
    """Load key=value pairs from .env without overriding existing environment variables."""
    for env_path in (BASE_DIR / ".env", BACKEND_DIR / ".env"):
        if env_path.is_file():
            try:
                for raw in env_path.read_text(encoding="utf-8").splitlines():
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

SECRET_KEY = os.environ.get(
    "SESSION_SECRET",
    "d350bf03cf87c736e4ec666a83615b6e9235987dfb716e3765fc0b2de71c27be",
)

APP_ENV = os.environ.get(
    "APP_ENV",
    "production" if getattr(sys, "frozen", False) else "development",
).lower()
IS_PRODUCTION = APP_ENV == "production"
DEBUG = os.environ.get("DJANGO_DEBUG", "false" if IS_PRODUCTION else "true").lower() == "true"

ALLOWED_HOSTS = ["*"]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # EMS Apps
    "accounts",
    "facilities",
    "telemetry",
    "analytics",
    "reports",
    "dashboard",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "ems_project.urls"
APPEND_SLASH = False

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [FRONTEND_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
                "accounts.context_processors.ems_user_context",
            ],
        },
    },
]

WSGI_APPLICATION = "ems_project.wsgi.application"
ASGI_APPLICATION = "ems_project.asgi.application"

# Database
_raw_db_path = os.environ.get("SQLITE_DB_PATH", str(BASE_DIR / "data" / "ems.db"))
SQLITE_DB_PATH = Path(_raw_db_path) if os.path.isabs(_raw_db_path) else (BASE_DIR / _raw_db_path)
SQLITE_DB_PATH.parent.mkdir(parents=True, exist_ok=True)

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": str(SQLITE_DB_PATH),
        "OPTIONS": {
            "timeout": 15.0,
        },
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 4}},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = False

STATIC_URL = "/static/"
STATICFILES_DIRS = [FRONTEND_DIR / "static"]
STATIC_ROOT = BASE_DIR / "staticfiles"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Session settings
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = os.environ.get("SESSION_COOKIE_HTTPS", "false").lower() == "true"

# EMS-specific settings
ADMIN_USERNAME = os.environ.get("ADMIN_USERNAME", "admin")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "password123")
OFFLINE_THRESHOLD_SECONDS = int(os.environ.get("OFFLINE_THRESHOLD_SECONDS", 90))
APP_PORT = int(os.environ.get("APP_PORT", 10012))
UDP_IP = os.environ.get("UDP_IP", "0.0.0.0")
UDP_PORT = int(os.environ.get("UDP_PORT", 10011))
