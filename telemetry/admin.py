from django.contrib import admin
from .models import Device, DeviceSyncLog, MeterData


@admin.register(Device)
class DeviceAdmin(admin.ModelAdmin):
    list_display = ("device_id", "plant", "label", "ip_addr", "meter_count", "is_configured", "last_seen")
    search_fields = ("device_id", "plant", "label")
    list_filter = ("is_configured", "plant")


@admin.register(DeviceSyncLog)
class DeviceSyncLogAdmin(admin.ModelAdmin):
    list_display = ("id", "device_id", "sync_time", "data_timestamp", "meter_count", "is_offline", "status")
    list_filter = ("is_offline", "status")


@admin.register(MeterData)
class MeterDataAdmin(admin.ModelAdmin):
    list_display = ("id", "plant", "meter_id", "meter_name", "meter_type", "kwh", "kw", "status", "timestamp")
    list_filter = ("plant", "meter_type", "status")
    search_fields = ("plant", "meter_name")
