from django.contrib import admin
from .models import GroupDailySummary


@admin.register(GroupDailySummary)
class GroupDailySummaryAdmin(admin.ModelAdmin):
    list_display = ("id", "group", "date", "total_kwh")
    list_filter = ("group", "date")
