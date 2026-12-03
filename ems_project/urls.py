from django.conf import settings
from django.contrib import admin as django_admin
from django.urls import path, re_path
from django.views.static import serve

from accounts import views as auth_views
from analytics import views as analytics_views
from dashboard import views as dashboard_views
from facilities import views as facility_views
from reports import views as report_views
from telemetry import views as telemetry_views

from django.views.decorators.csrf import csrf_exempt


@csrf_exempt
def api_plants_dispatch(request):
    if request.method == "POST":
        return facility_views.api_add_plant(request)
    return telemetry_views.api_plants(request)


urlpatterns = [
    path("django-admin/", django_admin.site.urls),

    # Health & Top-level pages
    path("health", dashboard_views.health_check),
    path("plants", dashboard_views.redirect_plants_to_admin),
    path("index.html", dashboard_views.redirect_index_html),
    path("", dashboard_views.index),
    path("dashboard/<str:plant_name>", dashboard_views.plant_dashboard),
    path("group_dashboards", dashboard_views.view_group_dashboards),
    path("favicon.ico", dashboard_views.favicon),

    # Admin pages
    path("admin", dashboard_views.admin_home),
    path("admin/theme_settings", dashboard_views.admin_theme_settings),
    path("admin/users", dashboard_views.admin_users),
    path("reports", report_views.reports_page),

    # Auth
    path("login", auth_views.login_page),
    path("api/login", auth_views.api_login),
    path("api/logout", auth_views.api_logout),
    path("api/auth_status", auth_views.api_auth_status),
    path("api/change_password", auth_views.api_change_password),
    path("api/users", auth_views.api_users),
    path("api/users/<int:user_id>", auth_views.api_delete_user),
    path("api/users/<int:user_id>/password", auth_views.api_update_user_password),
    path("api/user/settings", auth_views.api_user_settings),

    # Telemetry & Devices
    path("api/plants", api_plants_dispatch),
    path("api/meters", telemetry_views.api_meters),
    path("api/latest", telemetry_views.api_latest),
    path("api/plant_status", telemetry_views.api_plant_status),
    path("api/stream_latest", telemetry_views.api_stream_latest),
    path("api/device_configs", telemetry_views.api_device_configs),
    path("api/device_configs/<str:device_id>", telemetry_views.api_unregister_device),
    path("api/devices/<str:device_id>", telemetry_views.api_delete_device),
    path("api/device_heartbeats", telemetry_views.api_device_heartbeats),
    path("api/device_sync_logs", telemetry_views.api_device_sync_logs),

    # Facilities (Plants, Locations, Meter Config, Meter Groups)
    path("api/plants_detailed", facility_views.api_plants_detailed),
    path("api/plants/<str:plant_name>", facility_views.api_delete_plant),
    path("api/plants/<str:plant_name>/location", facility_views.api_update_plant_location),
    path("api/locations", facility_views.api_locations),
    path("api/locations/<int:location_id>", facility_views.api_location_detail),
    path("api/meter_config", facility_views.api_meter_config),
    path("api/meter_config/<int:config_id>", facility_views.api_delete_meter_config),
    path("api/meter_groups", facility_views.api_meter_groups),
    path("api/meter_groups/presets", facility_views.api_meter_group_presets),
    path("api/meter_groups/<int:group_id>", facility_views.api_meter_group_detail),
    path("api/meter_groups/<int:group_id>/location", facility_views.api_meter_group_location),
    path("api/meter_groups/<int:group_id>/members", facility_views.api_meter_group_members),
    path("api/meter_groups/<int:group_id>/members/<int:member_id>", facility_views.api_remove_meter_group_member),
    path("api/export_config", facility_views.api_export_config),
    path("api/import_config", facility_views.api_import_config),

    # Analytics & Metrics
    path("api/energy_summary", analytics_views.api_energy_summary),
    path("api/group_energy_summary", analytics_views.api_group_energy_summary),
    path("api/group_live_kpis", analytics_views.api_group_live_kpis),
    path("api/incomer_shift_summary", analytics_views.api_incomer_shift_summary),
    path("api/overview", analytics_views.api_overview),
    path("metrics/groups", analytics_views.metrics_groups),

    # Reports & Exports
    path("api/reports/download", report_views.download_report),
    path("api/reports/download_csv", report_views.download_report_csv),
    path("api/reports/download_group_chart_pdf", report_views.download_group_chart_pdf),
    path("api/reports/download_plant_chart_pdf", report_views.download_plant_chart_pdf),
    path("export_csv", report_views.export_csv),
    path("export_group_csv", report_views.export_group_csv),

    # Static files fallback for ASGI/Uvicorn
    re_path(r"^static/(?P<path>.*)$", serve, {"document_root": settings.BASE_DIR / "frontend" / "static"}),
]
