from django.db import models


class EmsUser(models.Model):
    username = models.CharField(max_length=150, unique=True)
    password_hash = models.TextField()
    role = models.CharField(max_length=50, default="admin")
    theme = models.CharField(max_length=32, default="light")
    color_preset = models.CharField(max_length=32, default="blue")
    custom_primary = models.CharField(max_length=32, default="#4f46e5")
    custom_sub = models.CharField(max_length=32, default="#6366f1")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "users"

    def __str__(self):
        return f"{self.username} ({self.role})"
