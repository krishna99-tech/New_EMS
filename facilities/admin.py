from django.contrib import admin
from .models import Location, MeterConfig, MeterGroup, MeterGroupMember, Plant


@admin.register(Location)
class LocationAdmin(admin.ModelAdmin):
    list_display = ("id", "name")
    search_fields = ("name",)


@admin.register(Plant)
class PlantAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "location")
    search_fields = ("name",)
    list_filter = ("location",)


@admin.register(MeterConfig)
class MeterConfigAdmin(admin.ModelAdmin):
    list_display = ("id", "plant", "meter_id", "name", "type")
    search_fields = ("plant", "name")
    list_filter = ("plant", "type")


@admin.register(MeterGroup)
class MeterGroupAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "location")
    search_fields = ("name",)


@admin.register(MeterGroupMember)
class MeterGroupMemberAdmin(admin.ModelAdmin):
    list_display = ("id", "group", "plant", "meter_id")
    list_filter = ("group", "plant")
