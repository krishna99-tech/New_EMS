"""Django ORM services for Locations, Plants, MeterConfig, and MeterGroups."""

from django.db import IntegrityError, transaction

from telemetry.models import MeterData
from .models import Location, MeterConfig, MeterGroup, MeterGroupMember, Plant


class ServiceError(Exception):
    def __init__(self, detail: str, status_code: int = 400):
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


# ── Locations ──────────────────────────────────────────────────────────────────

def get_locations():
    return list(Location.objects.order_by("name").values("id", "name"))


def create_location(name: str):
    clean_name = (name or "").strip()
    if not clean_name:
        raise ServiceError("Location name is required", 400)
    try:
        loc = Location.objects.create(name=clean_name)
    except IntegrityError:
        raise ServiceError("Location already exists", 400)
    return {"success": True, "location_id": loc.id, "name": loc.name}


def rename_location(location_id: int, name: str):
    clean_name = (name or "").strip()
    if not clean_name:
        raise ServiceError("Location name is required", 400)
    loc = Location.objects.filter(id=location_id).first()
    if not loc:
        raise ServiceError("Location not found", 404)
    loc.name = clean_name
    try:
        loc.save(update_fields=["name"])
    except IntegrityError:
        raise ServiceError("Location already exists", 400)
    return {"success": True, "location_id": location_id, "name": clean_name}


def delete_location(location_id: int):
    Location.objects.filter(id=location_id).delete()
    return {"success": True}


# ── Plants ─────────────────────────────────────────────────────────────────────

def create_plant(plant_name: str, location_id: int = None):
    clean_name = (plant_name or "").strip()
    if not clean_name:
        raise ServiceError("Plant name is required", 400)
    try:
        Plant.objects.create(name=clean_name, location_id=location_id)
    except IntegrityError:
        raise ServiceError("Plant already exists", 400)
    return {"success": True}


def get_all_plants_detailed():
    rows = (
        Plant.objects.select_related("location")
        .order_by("name")
        .values("name", "location_id", "location__name")
    )
    return [
        {
            "name": r["name"],
            "location_id": r["location_id"],
            "location_name": r["location__name"],
        }
        for r in rows
    ]


@transaction.atomic
def delete_plant(plant_name: str, do_delete: bool):
    Plant.objects.filter(name=plant_name).delete()
    MeterConfig.objects.filter(plant=plant_name).delete()
    if do_delete:
        MeterData.objects.filter(plant=plant_name).delete()
    return {"success": True}


def update_plant_location(plant_name: str, location_id: int = None):
    Plant.objects.filter(name=plant_name).update(location_id=location_id)
    return {"success": True}


# ── Meter Configuration ────────────────────────────────────────────────────────

def get_all_meter_configs():
    return list(
        MeterConfig.objects.order_by("plant", "meter_id").values(
            "id", "plant", "meter_id", "name", "type"
        )
    )


def save_meter_config(config_id, plant: str, meter_id: int, name: str, m_type: str = "submeter"):
    if not plant or meter_id is None or not name:
        raise ServiceError("Missing fields", 400)

    if m_type == "incomer":
        conflict = MeterConfig.objects.filter(plant=plant, type="incomer").exclude(
            meter_id=meter_id
        )
        if conflict.exists():
            raise ServiceError("Only one incomer is allowed per plant", 400)

    existing = None
    if config_id:
        existing = MeterConfig.objects.filter(id=config_id).first()
    else:
        existing = MeterConfig.objects.filter(plant=plant, meter_id=meter_id).first()

    if existing:
        existing.plant = plant
        existing.meter_id = meter_id
        existing.name = name
        existing.type = m_type
        existing.save()
    else:
        MeterConfig.objects.create(
            plant=plant, meter_id=meter_id, name=name, type=m_type
        )
    return {"success": True}


def delete_meter_config(config_id: int):
    MeterConfig.objects.filter(id=config_id).delete()
    return {"success": True}


def export_config_data():
    rows = MeterConfig.objects.order_by("plant", "meter_id").values(
        "plant", "meter_id", "name", "type"
    )
    config = {}
    for row in rows:
        plant = row["plant"]
        meter_id = str(row["meter_id"])
        config.setdefault(plant, {})[meter_id] = {
            "name": row["name"],
            "type": row["type"],
        }
    return config


@transaction.atomic
def import_config_data(data: dict):
    plants_added = 0
    meters_upserted = 0
    errors = []

    for plant, meters in data.items():
        if not isinstance(plant, str) or not plant.strip():
            errors.append(f"Skipped invalid plant key: {plant!r}")
            continue
        plant = plant.strip()
        _, created = Plant.objects.get_or_create(name=plant)
        if created:
            plants_added += 1

        if not isinstance(meters, dict):
            errors.append(f"Skipped plant '{plant}': meters must be an object")
            continue

        for meter_id_str, info in meters.items():
            try:
                meter_id = int(meter_id_str)
            except ValueError:
                errors.append(
                    f"Skipped meter '{meter_id_str}' in '{plant}': ID must be an integer"
                )
                continue

            name = (info.get("name") or "").strip() if isinstance(info, dict) else ""
            m_type = (
                (info.get("type") or "submeter").strip()
                if isinstance(info, dict)
                else "submeter"
            )
            if not name:
                errors.append(f"Skipped meter {meter_id} in '{plant}': name is required")
                continue
            if m_type not in ("incomer", "submeter"):
                m_type = "submeter"

            MeterConfig.objects.update_or_create(
                plant=plant,
                meter_id=meter_id,
                defaults={"name": name, "type": m_type},
            )
            meters_upserted += 1

    return {
        "success": True,
        "plants_added": plants_added,
        "meters_upserted": meters_upserted,
        "errors": errors,
    }


# ── Meter Groups ───────────────────────────────────────────────────────────────

def _compute_group_priority(group: dict) -> tuple[str, int]:
    member_count = len(group.get("members") or [])
    if member_count == 0:
        return "needs_meters", 1
    if not group.get("location_name"):
        return "no_location", 2
    return "active", 3


def get_all_groups(group_id: int = None, priority: str = None):
    qs = MeterGroup.objects.select_related("location").order_by("name")
    if group_id is not None:
        qs = qs.filter(id=group_id)

    groups = list(qs.values("id", "name", "location_id", "location__name"))
    cfg_map = {
        (c["plant"], c["meter_id"]): c["name"]
        for c in MeterConfig.objects.values("plant", "meter_id", "name")
    }

    members_qs = MeterGroupMember.objects.order_by("plant", "meter_id")
    if group_id is not None:
        members_qs = members_qs.filter(group_id=group_id)

    groups_dict = {
        g["id"]: {
            "id": g["id"],
            "name": g["name"],
            "location_id": g["location_id"],
            "location_name": g["location__name"],
            "members": [],
        }
        for g in groups
    }
    for m in members_qs.values("id", "group_id", "plant", "meter_id"):
        if m["group_id"] in groups_dict:
            groups_dict[m["group_id"]]["members"].append({
                "id": m["id"],
                "group_id": m["group_id"],
                "plant": m["plant"],
                "meter_id": m["meter_id"],
                "meter_name": cfg_map.get((m["plant"], int(m["meter_id"]))),
            })

    result = list(groups_dict.values())
    for g in result:
        prio_key, prio_rank = _compute_group_priority(g)
        g["priority"] = prio_key
        g["priority_rank"] = prio_rank

    if priority and priority != "all":
        result = [g for g in result if g["priority"] == priority]

    result.sort(key=lambda g: (g["priority_rank"], (g["name"] or "").lower()))
    return result


@transaction.atomic
def create_group(name: str, location_id: int = None, members: list = None):
    if not name:
        raise ServiceError("Group name is required", 400)
    try:
        group = MeterGroup.objects.create(name=name, location_id=location_id)
    except IntegrityError:
        raise ServiceError("Group with this name already exists", 400)

    seen = set()
    for plant, meter_id in (members or []):
        key = (str(plant), int(meter_id))
        if not key[0] or key in seen:
            continue
        seen.add(key)
        MeterGroupMember.objects.create(group=group, plant=key[0], meter_id=key[1])

    return get_all_groups(group_id=group.id)[0]


def rename_group(group_id: int, new_name: str, location_id: int = None, update_location: bool = False):
    clean_name = (new_name or "").strip()
    if not clean_name:
        raise ServiceError("Group name is required", 400)
    group = MeterGroup.objects.filter(id=group_id).first()
    if not group:
        raise ServiceError("Group not found", 404)
    group.name = clean_name
    fields = ["name"]
    if update_location:
        group.location_id = location_id
        fields.append("location")
    try:
        group.save(update_fields=fields)
    except IntegrityError:
        raise ServiceError("Group with this name already exists", 400)
    return {"success": True, "id": group_id, "name": clean_name}


@transaction.atomic
def set_group_members(group_id: int, members: list):
    group = MeterGroup.objects.filter(id=group_id).first()
    if not group:
        raise ServiceError("Group not found", 404)
    MeterGroupMember.objects.filter(group=group).delete()
    seen = set()
    for plant, meter_id in (members or []):
        key = (str(plant), int(meter_id))
        if not key[0] or key in seen:
            continue
        seen.add(key)
        MeterGroupMember.objects.create(group=group, plant=key[0], meter_id=key[1])
    return {"success": True, "count": len(seen)}


def update_group_location(group_id: int, location_id: int = None):
    MeterGroup.objects.filter(id=group_id).update(location_id=location_id)
    return {"success": True}


def delete_group(group_id: int):
    deleted, _ = MeterGroup.objects.filter(id=group_id).delete()
    if deleted == 0:
        raise ServiceError("Group not found", 404)


def add_group_member(group_id: int, plant: str, meter_id):
    group = MeterGroup.objects.filter(id=group_id).first()
    if not group:
        raise ServiceError("Group not found", 404)
    try:
        member = MeterGroupMember.objects.create(
            group=group, plant=plant, meter_id=int(meter_id)
        )
    except IntegrityError:
        raise ServiceError("Meter is already in this group", 400)
    return {"id": member.id, "group_id": group_id, "plant": plant, "meter_id": meter_id}


def remove_group_member(group_id: int, member_id: int):
    deleted, _ = MeterGroupMember.objects.filter(id=member_id, group_id=group_id).delete()
    if deleted == 0:
        raise ServiceError("Member not found in this group", 404)


def get_group_with_members(group_id: int):
    group = MeterGroup.objects.filter(id=group_id).first()
    if not group:
        return None
    members = list(
        MeterGroupMember.objects.filter(group=group).values("plant", "meter_id")
    )
    return {"name": group.name, "members": members}


PRESET_DEFINITIONS = {
    "all_incomers": {
        "label": "All Incomers (cross-plant)",
        "name": "All Incomers",
        "meter_type": "incomer",
        "plant": None,
    },
    "all_submeters": {
        "label": "All Submeters (cross-plant)",
        "name": "All Submeters",
        "meter_type": "submeter",
        "plant": None,
    },
}


def list_presets():
    plants = list(
        MeterConfig.objects.values_list("plant", flat=True).distinct().order_by("plant")
    )
    presets = [
        {"id": k, "label": v["label"], "requires_plant": False}
        for k, v in PRESET_DEFINITIONS.items()
    ]
    for plant in plants:
        presets.append({
            "id": "plant_submeters",
            "label": f"{plant} — Submeters",
            "requires_plant": True,
            "plant": plant,
        })
        presets.append({
            "id": "plant_all",
            "label": f"{plant} — All Meters",
            "requires_plant": True,
            "plant": plant,
        })
    return presets


def create_preset_group(preset_id: str, plant: str = None):
    if preset_id in PRESET_DEFINITIONS:
        cfg = PRESET_DEFINITIONS[preset_id]
        group_name = cfg["name"]
        meter_type = cfg["meter_type"]
        plant_filter = None
    elif preset_id == "plant_submeters" and plant:
        group_name = f"{plant} — Submeters"
        meter_type = "submeter"
        plant_filter = plant
    elif preset_id == "plant_all" and plant:
        group_name = f"{plant} — All Meters"
        meter_type = None
        plant_filter = plant
    else:
        raise ServiceError("Invalid preset or missing plant", 400)

    qs = MeterConfig.objects.all()
    if plant_filter:
        qs = qs.filter(plant=plant_filter)
    if meter_type:
        qs = qs.filter(type=meter_type)
    rows = list(qs.order_by("plant", "meter_id").values("plant", "meter_id"))
    if not rows:
        raise ServiceError("No meters match this preset", 400)

    group, created = MeterGroup.objects.get_or_create(name=group_name)
    added = 0
    skipped = 0
    for r in rows:
        _, mem_created = MeterGroupMember.objects.get_or_create(
            group=group, plant=r["plant"], meter_id=r["meter_id"]
        )
        if mem_created:
            added += 1
        else:
            skipped += 1

    total_members = MeterGroupMember.objects.filter(group=group).count()
    return {
        "group_id": group.id,
        "name": group_name,
        "created": created,
        "members_added": added,
        "members_skipped": skipped,
        "total_members": total_members,
    }
