"""
facility_service.py — Locations, Plants, and Meter Configuration CRUD.
"""

import sqlite3
from fastapi import HTTPException
from core.database import get_db_connection, get_dict_cursor


# ── Locations ──────────────────────────────────────────────────────────────────

def get_locations():
    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute("SELECT id, name FROM locations ORDER BY name ASC")
    rows = cur.fetchall()
    conn.close()
    return [{"id": row[0], "name": row[1]} for row in rows]


def create_location(name: str):
    if not name:
        raise HTTPException(status_code=400, detail="Location name is required")

    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("INSERT INTO locations (name) VALUES (?)", (name,))
        new_id = cur.lastrowid
        conn.commit()
    except sqlite3.IntegrityError:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=400, detail="Location already exists")
    conn.close()
    return {"success": True, "location_id": new_id, "name": name}


def rename_location(location_id: int, name: str):
    clean_name = (name or "").strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Location name is required")

    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("UPDATE locations SET name=? WHERE id=?", (clean_name, location_id))
        if cur.rowcount == 0:
            conn.close()
            raise HTTPException(status_code=404, detail="Location not found")
        conn.commit()
    except sqlite3.IntegrityError:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=400, detail="Location already exists")
    conn.close()
    return {"success": True, "location_id": location_id, "name": clean_name}


def delete_location(location_id: int):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("DELETE FROM locations WHERE id=?", (location_id,))
        conn.commit()
    except Exception as e:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=500, detail=str(e))
    conn.close()
    return {"success": True}


# ── Plants ─────────────────────────────────────────────────────────────────────

def create_plant(plant_name: str, location_id: int = None):
    if not plant_name:
        raise HTTPException(status_code=400, detail="Plant name is required")

    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("INSERT INTO plants (name, location_id) VALUES (?, ?)", (plant_name, location_id))
        conn.commit()
    except sqlite3.IntegrityError:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=400, detail="Plant already exists")
    conn.close()
    return {"success": True}


def get_all_plants_detailed():
    """Return plant dictionaries including location_id and location_name."""
    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute("""
        SELECT p.name, p.location_id, l.name as location_name
        FROM plants p
        LEFT JOIN locations l ON p.location_id = l.id
        ORDER BY p.name ASC
    """)
    rows = cur.fetchall()
    conn.close()
    return [{"name": row[0], "location_id": row[1], "location_name": row[2]} for row in rows]


def delete_plant(plant_name: str, do_delete: bool):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("DELETE FROM plants WHERE name=?", (plant_name,))
        cur.execute("DELETE FROM meter_config WHERE plant=?", (plant_name,))
        if do_delete:
            cur.execute("DELETE FROM meter_data WHERE plant=?", (plant_name,))
        conn.commit()
    except Exception as e:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=500, detail=str(e))
    conn.close()
    return {"success": True}


def update_plant_location(plant_name: str, location_id: int = None):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("UPDATE plants SET location_id = ? WHERE name = ?", (location_id, plant_name))
        conn.commit()
    except Exception as e:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=500, detail=str(e))
    conn.close()
    return {"success": True}


# ── Meter Configuration ────────────────────────────────────────────────────────

def get_all_meter_configs():
    conn = get_db_connection()
    cur = get_dict_cursor(conn)
    cur.execute("SELECT id, plant, meter_id, name, type FROM meter_config ORDER BY plant, meter_id")
    rows = cur.fetchall()
    conn.close()
    return [dict(r) for r in rows]


def save_meter_config(config_id: int, plant: str, meter_id: int, name: str, m_type: str = "submeter"):
    if not plant or not meter_id or not name:
        raise HTTPException(status_code=400, detail="Missing fields")

    conn = get_db_connection()
    cur = conn.cursor()

    if m_type == "incomer":
        cur.execute(
            "SELECT id FROM meter_config WHERE plant=? AND type='incomer' AND meter_id!=?",
            (plant, meter_id),
        )
        if cur.fetchone():
            conn.close()
            raise HTTPException(status_code=400, detail="Only one incomer is allowed per plant")

    if config_id:
        cur.execute("SELECT id FROM meter_config WHERE id=?", (config_id,))
        existing = cur.fetchone()
    else:
        cur.execute("SELECT id FROM meter_config WHERE plant=? AND meter_id=?", (plant, meter_id))
        existing = cur.fetchone()

    if existing:
        cur.execute(
            "UPDATE meter_config SET plant=?, meter_id=?, name=?, type=? WHERE id=?",
            (plant, meter_id, name, m_type, existing[0]),
        )
    else:
        cur.execute(
            "INSERT INTO meter_config (plant, meter_id, name, type) VALUES (?, ?, ?, ?)",
            (plant, meter_id, name, m_type),
        )

    conn.commit()
    conn.close()
    return {"success": True}


def delete_meter_config(config_id: int):
    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute("DELETE FROM meter_config WHERE id=?", (config_id,))
    conn.commit()
    conn.close()
    return {"success": True}


def export_config_data():
    conn = get_db_connection()
    cur = get_dict_cursor(conn)
    cur.execute("SELECT plant, meter_id, name, type FROM meter_config ORDER BY plant, meter_id")
    rows = cur.fetchall()
    conn.close()

    config = {}
    for row in rows:
        plant = row["plant"]
        meter_id = str(row["meter_id"])
        if plant not in config:
            config[plant] = {}
        config[plant][meter_id] = {"name": row["name"], "type": row["type"]}
    return config


def import_config_data(data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    plants_added = 0
    meters_upserted = 0
    errors = []

    try:
        for plant, meters in data.items():
            if not isinstance(plant, str) or not plant.strip():
                errors.append(f"Skipped invalid plant key: {plant!r}")
                continue
            plant = plant.strip()

            cur.execute("INSERT OR IGNORE INTO plants (name) VALUES (?)", (plant,))
            if cur.rowcount:
                plants_added += 1

            if not isinstance(meters, dict):
                errors.append(f"Skipped plant '{plant}': meters must be an object")
                continue

            for meter_id_str, info in meters.items():
                try:
                    meter_id = int(meter_id_str)
                except ValueError:
                    errors.append(f"Skipped meter '{meter_id_str}' in '{plant}': ID must be an integer")
                    continue

                name = (info.get("name") or "").strip() if isinstance(info, dict) else ""
                m_type = (info.get("type") or "submeter").strip() if isinstance(info, dict) else "submeter"
                if not name:
                    errors.append(f"Skipped meter {meter_id} in '{plant}': name is required")
                    continue
                if m_type not in ("incomer", "submeter"):
                    m_type = "submeter"

                cur.execute("SELECT id FROM meter_config WHERE plant=? AND meter_id=?", (plant, meter_id))
                existing = cur.fetchone()
                if existing:
                    cur.execute("UPDATE meter_config SET name=?, type=? WHERE id=?", (name, m_type, existing[0]))
                else:
                    cur.execute("INSERT INTO meter_config (plant, meter_id, name, type) VALUES (?,?,?,?)", (plant, meter_id, name, m_type))
                meters_upserted += 1

        conn.commit()
    except Exception as e:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=500, detail=str(e))

    conn.close()
    return {
        "success": True,
        "plants_added": plants_added,
        "meters_upserted": meters_upserted,
        "errors": errors,
    }
