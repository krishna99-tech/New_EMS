from django.db import models


class Device(models.Model):
    device_id = models.CharField(max_length=255, primary_key=True)
    plant = models.CharField(max_length=255, null=True, blank=True, db_index=True)
    label = models.CharField(max_length=255, default="", blank=True)
    last_seen = models.DateTimeField(null=True, blank=True, db_index=True)
    ip_addr = models.CharField(max_length=64, null=True, blank=True)
    meter_count = models.IntegerField(default=0)
    meter_ids = models.TextField(null=True, blank=True)
    is_configured = models.IntegerField(default=0)

    class Meta:
        db_table = "devices"

    def __str__(self):
        return f"{self.device_id} ({self.plant or 'unconfigured'})"


class DeviceSyncLog(models.Model):
    device_id = models.CharField(max_length=255, db_index=True)
    sync_time = models.DateTimeField(null=True, blank=True, db_index=True)
    data_timestamp = models.DateTimeField(null=True, blank=True)
    meter_count = models.IntegerField(default=0)
    meter_ids = models.TextField(null=True, blank=True)
    ip_addr = models.CharField(max_length=64, null=True, blank=True)
    is_offline = models.IntegerField(default=0)
    status = models.CharField(max_length=32, default="OK")

    class Meta:
        db_table = "device_sync_logs"


class MeterData(models.Model):
    plant = models.CharField(max_length=255, null=True, blank=True)
    meter_id = models.IntegerField(null=True, blank=True)
    meter_name = models.CharField(max_length=255, null=True, blank=True)
    meter_type = models.CharField(max_length=32, null=True, blank=True)
    status = models.CharField(max_length=64, null=True, blank=True, db_index=True)
    freq = models.FloatField(null=True, blank=True)
    volt = models.FloatField(null=True, blank=True)
    curr = models.FloatField(null=True, blank=True)
    pf = models.FloatField(null=True, blank=True)
    kw = models.FloatField(null=True, blank=True)
    kva = models.FloatField(null=True, blank=True)
    kwh = models.FloatField(null=True, blank=True)
    line_voltage = models.FloatField(null=True, blank=True)
    line_to_line_voltage = models.FloatField(null=True, blank=True)
    avg_voltage = models.FloatField(null=True, blank=True)
    voltage_unbalance = models.FloatField(null=True, blank=True)
    line_current = models.FloatField(null=True, blank=True)
    current_l1 = models.FloatField(null=True, blank=True)
    current_l2 = models.FloatField(null=True, blank=True)
    current_l3 = models.FloatField(null=True, blank=True)
    avg_current = models.FloatField(null=True, blank=True)
    neutral_line_current = models.FloatField(null=True, blank=True)
    kw_l1 = models.FloatField(null=True, blank=True)
    kw_l2 = models.FloatField(null=True, blank=True)
    kw_l3 = models.FloatField(null=True, blank=True)
    kw_total = models.FloatField(null=True, blank=True)
    kva_l1 = models.FloatField(null=True, blank=True)
    kva_l2 = models.FloatField(null=True, blank=True)
    kva_l3 = models.FloatField(null=True, blank=True)
    kva_total = models.FloatField(null=True, blank=True)
    kva_max_demand = models.FloatField(null=True, blank=True)
    is_offline = models.IntegerField(default=0)
    timestamp = models.DateTimeField(null=True, blank=True, db_index=True)

    class Meta:
        db_table = "meter_data"
        indexes = [
            models.Index(fields=["plant", "meter_id", "-timestamp"], name="idx_md_plant_meter_ts"),
            models.Index(fields=["plant", "-timestamp"], name="idx_md_plant_ts"),
        ]
