from django.db import models
from facilities.models import MeterGroup


class GroupDailySummary(models.Model):
    group = models.ForeignKey(
        MeterGroup,
        on_delete=models.CASCADE,
        db_column="group_id",
        related_name="daily_summaries",
    )
    date = models.DateField(db_index=True)
    total_kwh = models.FloatField()

    class Meta:
        db_table = "group_daily_summary"
        unique_together = (("group", "date"),)
