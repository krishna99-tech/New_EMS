from django.contrib import admin
from .models import EmsUser


@admin.register(EmsUser)
class EmsUserAdmin(admin.ModelAdmin):
    list_display = ("id", "username", "role", "theme", "color_preset", "created_at")
    search_fields = ("username", "role")
    list_filter = ("role", "theme")
