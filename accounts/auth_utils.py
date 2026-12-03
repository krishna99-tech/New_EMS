"""Authentication, password hashing, and session guard utilities."""

from functools import wraps
import bcrypt
from django.conf import settings
from django.http import JsonResponse
from django.shortcuts import redirect

from .models import EmsUser


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False


def is_logged_in(request) -> bool:
    return bool(request.session.get("logged_in"))


def require_login_api(view_func):
    @wraps(view_func)
    def _wrapped(request, *args, **kwargs):
        if not is_logged_in(request):
            return JsonResponse({"detail": "Unauthorized", "error": "Unauthorized"}, status=401)
        return view_func(request, *args, **kwargs)
    return _wrapped


def require_admin_api(view_func):
    @wraps(view_func)
    def _wrapped(request, *args, **kwargs):
        if not is_logged_in(request):
            return JsonResponse({"detail": "Unauthorized", "error": "Unauthorized"}, status=401)
        if request.session.get("role") != "admin":
            return JsonResponse({"detail": "Forbidden: Admin access required"}, status=403)
        return view_func(request, *args, **kwargs)
    return _wrapped


def require_login_page(view_func):
    @wraps(view_func)
    def _wrapped(request, *args, **kwargs):
        if not is_logged_in(request):
            return redirect("/login")
        return view_func(request, *args, **kwargs)
    return _wrapped


def seed_default_admin():
    if EmsUser.objects.count() == 0:
        EmsUser.objects.create(
            username=settings.ADMIN_USERNAME,
            password_hash=hash_password(settings.ADMIN_PASSWORD),
            role="admin",
        )
