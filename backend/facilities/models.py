from django.db import models


class Location(models.Model):
    name = models.CharField(max_length=255, unique=True)

    class Meta:
        db_table = "locations"
        ordering = ["name"]

    def __str__(self):
        return self.name


class Plant(models.Model):
    name = models.CharField(max_length=255, unique=True)
    location = models.ForeignKey(
        Location,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column="location_id",
        related_name="plants",
    )

    class Meta:
        db_table = "plants"
        ordering = ["name"]

    def __str__(self):
        return self.name


class MeterConfig(models.Model):
    plant = models.CharField(max_length=255, db_index=True)
    meter_id = models.IntegerField()
    name = models.CharField(max_length=255)
    type = models.CharField(max_length=32, default="submeter")

    class Meta:
        db_table = "meter_config"
        indexes = [
            models.Index(fields=["plant", "meter_id"], name="idx_mc_plant_meter"),
            models.Index(fields=["plant", "type"], name="idx_mc_plant_type"),
        ]

    def __str__(self):
        return f"{self.plant} - {self.meter_id} ({self.name})"


class MeterGroup(models.Model):
    name = models.CharField(max_length=255, unique=True)
    location = models.ForeignKey(
        Location,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column="location_id",
        related_name="meter_groups",
    )

    class Meta:
        db_table = "meter_groups"
        ordering = ["name"]

    def __str__(self):
        return self.name


class MeterGroupMember(models.Model):
    group = models.ForeignKey(
        MeterGroup,
        on_delete=models.CASCADE,
        db_column="group_id",
        related_name="members",
    )
    plant = models.CharField(max_length=255)
    meter_id = models.IntegerField()

    class Meta:
        db_table = "meter_group_members"
        unique_together = (("group", "plant", "meter_id"),)
        indexes = [
            models.Index(fields=["plant", "meter_id"], name="idx_mgm_plant_meter"),
        ]

    def __str__(self):
        return f"Group {self.group_id}: {self.plant}/{self.meter_id}"
