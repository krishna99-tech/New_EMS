"""Template context processor injecting EMS session & theme settings."""

from .auth_utils import is_logged_in
from .models import EmsUser


def ems_user_context(request):
    ctx = {
        "logged_in": is_logged_in(request),
        "username": request.session.get("username"),
        "role": request.session.get("role", "operator"),
        "user_settings": None,
    }
    user_id = request.session.get("user_id")
    if user_id:
        user = EmsUser.objects.filter(id=user_id).values(
            "theme", "color_preset", "custom_primary", "custom_sub"
        ).first()
        if user:
            ctx["user_settings"] = user
    return ctx
