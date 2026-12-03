import json
from django.db import IntegrityError
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from .auth_utils import (
    hash_password,
    is_logged_in,
    require_admin_api,
    require_login_api,
    verify_password,
)
from .models import EmsUser


def _parse_json(request):
    try:
        return json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        return {}


@require_http_methods(["GET"])
def login_page(request):
    if is_logged_in(request):
        return redirect("/admin")
    return render(request, "auth/login.html")


@csrf_exempt
@require_http_methods(["POST"])
def api_login(request):
    data = _parse_json(request)
    username = data.get("username")
    password = data.get("password") or ""

    user = EmsUser.objects.filter(username=username).first()
    if user and verify_password(password, user.password_hash):
        request.session["logged_in"] = True
        request.session["user_id"] = user.id
        request.session["username"] = user.username
        request.session["role"] = user.role
        return JsonResponse({"success": True})

    return JsonResponse({"error": "Invalid credentials"}, status=401)


@csrf_exempt
@require_http_methods(["POST"])
def api_logout(request):
    request.session.flush()
    response = JsonResponse({"success": True, "message": "Logged out successfully"})
    response.delete_cookie("session")
    return response


@require_http_methods(["GET"])
def api_auth_status(request):
    return JsonResponse({"logged_in": is_logged_in(request)})


@csrf_exempt
@require_http_methods(["POST"])
def api_change_password(request):
    if not is_logged_in(request):
        return JsonResponse({"error": "Session expired. Please log in again."}, status=401)

    data = _parse_json(request)
    old_pw = data.get("old_password") or ""
    new_pw = data.get("new_password") or ""
    confirm_pw = data.get("confirm_password") or ""

    user_id = request.session.get("user_id")
    user = EmsUser.objects.filter(id=user_id).first() if user_id else None
    if not user:
        return JsonResponse({"error": "User ID not found in session"}, status=401)

    if not verify_password(old_pw, user.password_hash):
        return JsonResponse({"error": "Current password is incorrect"}, status=400)

    if len(new_pw) < 4:
        return JsonResponse({"error": "New password must be at least 4 characters long"}, status=400)
    if new_pw != confirm_pw:
        return JsonResponse({"error": "New password and confirmation do not match"}, status=400)

    user.password_hash = hash_password(new_pw)
    user.save(update_fields=["password_hash"])
    return JsonResponse({"success": True, "message": "Password updated successfully"})


@csrf_exempt
@require_admin_api
@require_http_methods(["GET", "POST"])
def api_users(request):
    if request.method == "GET":
        users = list(
            EmsUser.objects.order_by("id").values("id", "username", "role", "created_at")
        )
        for u in users:
            if u.get("created_at") and hasattr(u["created_at"], "isoformat"):
                u["created_at"] = u["created_at"].isoformat()
        return JsonResponse(users, safe=False)

    data = _parse_json(request)
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""
    role = data.get("role", "admin")

    if not username or not password:
        return JsonResponse({"detail": "Username and password are required"}, status=400)

    try:
        user = EmsUser.objects.create(
            username=username,
            password_hash=hash_password(password),
            role=role,
        )
    except IntegrityError:
        return JsonResponse({"detail": "Username already exists"}, status=400)

    return JsonResponse({"success": True, "id": user.id, "message": "User created successfully"})


@csrf_exempt
@require_admin_api
@require_http_methods(["DELETE"])
def api_delete_user(request, user_id: int):
    if request.session.get("user_id") == user_id:
        return JsonResponse({"detail": "You cannot delete yourself"}, status=400)

    deleted, _ = EmsUser.objects.filter(id=user_id).delete()
    if not deleted:
        return JsonResponse({"detail": "User not found"}, status=404)
    return JsonResponse({"success": True, "message": "User deleted successfully"})


@csrf_exempt
@require_admin_api
@require_http_methods(["PUT"])
def api_update_user_password(request, user_id: int):
    data = _parse_json(request)
    new_password = data.get("password") or ""
    if len(new_password) < 4:
        return JsonResponse(
            {"detail": "New password must be at least 4 characters long"},
            status=400,
        )
    updated = EmsUser.objects.filter(id=user_id).update(
        password_hash=hash_password(new_password)
    )
    if not updated:
        return JsonResponse({"detail": "User not found"}, status=404)
    return JsonResponse({"success": True, "message": "Password updated successfully"})


@csrf_exempt
@require_login_api
@require_http_methods(["GET", "POST"])
def api_user_settings(request):
    user_id = request.session.get("user_id")
    user = EmsUser.objects.filter(id=user_id).first() if user_id else None
    if not user:
        return JsonResponse({"detail": "User ID not found in session"}, status=401)

    if request.method == "GET":
        return JsonResponse({
            "theme": user.theme,
            "color_preset": user.color_preset,
            "custom_primary": user.custom_primary,
            "custom_sub": user.custom_sub,
        })

    data = _parse_json(request)
    update_fields = []
    for field in ("theme", "color_preset", "custom_primary", "custom_sub"):
        if data.get(field) is not None:
            setattr(user, field, data[field])
            update_fields.append(field)
    if update_fields:
        user.save(update_fields=update_fields)
    return JsonResponse({"success": True, "message": "Settings updated"})
