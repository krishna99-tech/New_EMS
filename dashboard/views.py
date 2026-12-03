from urllib.parse import quote
from django.conf import settings
from django.db import connection
from django.http import FileResponse, HttpResponsePermanentRedirect, JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.http import require_http_methods

from accounts.auth_utils import require_login_page


@require_http_methods(["GET"])
def health_check(request):
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1")
        cursor.fetchone()
    return JsonResponse({"status": "ok"})


@require_http_methods(["GET"])
def redirect_plants_to_admin(request):
    return HttpResponsePermanentRedirect("/admin#plants")


@require_http_methods(["GET"])
def redirect_index_html(request):
    return HttpResponsePermanentRedirect("/")


@require_http_methods(["GET"])
def index(request):
    plant = request.GET.get("plant")
    if plant:
        return redirect(f"/dashboard/{quote(plant)}")
    return render(
        request,
        "dashboard/index.html",
        {"active_nav": "dashboard", "initial_plant": None},
    )


@require_http_methods(["GET"])
def plant_dashboard(request, plant_name: str):
    return render(
        request,
        "dashboard/index.html",
        {"active_nav": "dashboard", "initial_plant": plant_name},
    )


@require_http_methods(["GET"])
def view_group_dashboards(request):
    raw_group = request.GET.get("group")
    try:
        group_id = int(raw_group) if raw_group else None
    except ValueError:
        group_id = None
    return render(
        request,
        "dashboard/group.html",
        {"active_nav": "group_dashboards", "initial_group_id": group_id},
    )


@require_login_page
@require_http_methods(["GET"])
def admin_home(request):
    return render(request, "admin/index.html", {"active_page": "devices"})


@require_login_page
@require_http_methods(["GET"])
def admin_theme_settings(request):
    return render(request, "admin/theme_settings.html", {"active_page": "theme_settings"})


@require_login_page
@require_http_methods(["GET"])
def admin_users(request):
    if request.session.get("role") != "admin":
        return redirect("/admin")
    return render(request, "admin/users.html", {"active_page": "users"})


@require_http_methods(["GET"])
def favicon(request):
    logo_path = settings.BASE_DIR / "frontend" / "static" / "images" / "logo.svg"
    return FileResponse(open(logo_path, "rb"), content_type="image/svg+xml")
