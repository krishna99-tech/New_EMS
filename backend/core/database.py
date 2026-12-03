import os
import json
import glob
import sqlite3
import datetime
import threading

import bcrypt

from core.config import SQLITE_DB_PATH, BASE_DIR, ADMIN_USERNAME, ADMIN_PASSWORD

# Serializes in-process writers to prevent SQLite DEFERRED lock-upgrade deadlocks
db_write_lock = threading.RLock()


def _dict_factory(cursor, row):
    return {col[0]: row[idx] for idx, col in enumerate(cursor.description)}


def get_db_connection():
    """Return a new SQLite connection configured with safe pragmas."""
    db_dir = os.path.dirname(SQLITE_DB_PATH)
    if db_dir:
        os.makedirs(db_dir, exist_ok=True)
    conn = sqlite3.connect(SQLITE_DB_PATH, timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA busy_timeout=15000;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA temp_store=MEMORY;")
    return conn


def checkpoint_wal():
    """Run a passive WAL checkpoint so the -wal file stays bounded."""
    conn = get_db_connection()
    try:
        conn.execute("PRAGMA wal_checkpoint(PASSIVE);")
    finally:
        conn.close()


def backup_database(keep_days: int = 7) -> str:
    """Create a live online SQLite backup in backup/ and rotate old backups."""
    backup_dir = os.path.join(BASE_DIR, "backup")
    os.makedirs(backup_dir, exist_ok=True)
    date_str = datetime.date.today().isoformat()
    dest_path = os.path.join(backup_dir, f"ems_{date_str}.db")

    src = get_db_connection()
    dst = sqlite3.connect(dest_path, timeout=15.0)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()

    # Rotate older daily backups beyond keep_days
    pattern = os.path.join(backup_dir, "ems_*.db")
    backups = sorted(glob.glob(pattern), reverse=True)
    for old_file in backups[keep_days:]:
        try:
            os.remove(old_file)
        except OSError:
            pass
    return dest_path


def get_dict_cursor(conn):
    """Return a cursor whose rows are plain dicts (equivalent to RealDictCursor)."""
    cur = conn.cursor()
    cur.row_factory = _dict_factory
    return cur


def _get_existing_columns(cur, table_name: str) -> set[str]:
    cur.execute(f"PRAGMA table_info({table_name})")
    return {row[1] for row in cur.fetchall()}


def init_db():
    """Create tables, add missing columns, create indexes, and seed from meter_map.json."""
    with db_write_lock:
        _init_db_impl()


def _init_db_impl():
    conn = get_db_connection()
    conn.execute("PRAGMA journal_mode=WAL;")
    cur = conn.cursor()

    # ── users table (merged users + user_settings) ─────────────────────────────
    cur.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            username       TEXT UNIQUE NOT NULL,
            password_hash  TEXT NOT NULL,
            role           TEXT DEFAULT 'admin',
            theme          TEXT DEFAULT 'light',
            color_preset   TEXT DEFAULT 'blue',
            custom_primary TEXT DEFAULT '#4f46e5',
            custom_sub     TEXT DEFAULT '#6366f1',
            created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)

    # ── Seed admin user if users table is empty ────────────────────────────────
    cur.execute("SELECT COUNT(*) FROM users")
    if cur.fetchone()[0] == 0:
        try:
            admin_hash = bcrypt.hashpw(
                ADMIN_PASSWORD.encode("utf-8"), bcrypt.gensalt()
            ).decode("utf-8")
            cur.execute(
                "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
                (ADMIN_USERNAME, admin_hash, "admin"),
            )
        except Exception as e:
            print("Error seeding initial admin user:", e)

    # ── meter_data table ───────────────────────────────────────────────────────
    cur.execute("""
        CREATE TABLE IF NOT EXISTS meter_data (
            id                   INTEGER PRIMARY KEY AUTOINCREMENT,
            plant                TEXT,
            meter_id             INTEGER,
            meter_name           TEXT,
            meter_type           TEXT,
            status               TEXT,
            freq                 REAL,
            volt                 REAL,
            curr                 REAL,
            pf                   REAL,
            kw                   REAL,
            kva                  REAL,
            kwh                  REAL,
            line_voltage         REAL,
            line_to_line_voltage REAL,
            avg_voltage          REAL,
            voltage_unbalance    REAL,
            line_current         REAL,
            current_l1           REAL,
            current_l2           REAL,
            current_l3           REAL,
            avg_current          REAL,
            neutral_line_current REAL,
            kw_l1                REAL,
            kw_l2                REAL,
            kw_l3                REAL,
            kw_total             REAL,
            kva_l1               REAL,
            kva_l2               REAL,
            kva_l3               REAL,
            kva_total            REAL,
            kva_max_demand       REAL,
            is_offline           INTEGER DEFAULT 0,
            timestamp            TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)

    # ── Add any columns that may be missing (migration safety) ─────────────────
    existing_columns = _get_existing_columns(cur, "meter_data")
    required_columns = [
        ("line_voltage",         "REAL"),
        ("line_to_line_voltage", "REAL"),
        ("avg_voltage",          "REAL"),
        ("voltage_unbalance",    "REAL"),
        ("line_current",         "REAL"),
        ("current_l1",           "REAL"),
        ("current_l2",           "REAL"),
        ("current_l3",           "REAL"),
        ("avg_current",          "REAL"),
        ("neutral_line_current", "REAL"),
        ("kw_l1",                "REAL"),
        ("kw_l2",                "REAL"),
        ("kw_l3",                "REAL"),
        ("kw_total",             "REAL"),
        ("kva_l1",               "REAL"),
        ("kva_l2",               "REAL"),
        ("kva_l3",               "REAL"),
        ("kva_total",            "REAL"),
        ("kva_max_demand",       "REAL"),
        ("is_offline",           "INTEGER DEFAULT 0"),
    ]
    for col_name, col_type in required_columns:
        if col_name not in existing_columns:
            cur.execute(f"ALTER TABLE meter_data ADD COLUMN {col_name} {col_type}")

    # ── meter_config table ─────────────────────────────────────────────────────
    cur.execute("""
        CREATE TABLE IF NOT EXISTS meter_config (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            plant    TEXT,
            meter_id INTEGER,
            name     TEXT,
            type     TEXT
        )
    """)

    # ── locations table ────────────────────────────────────────────────────────
    cur.execute("""
        CREATE TABLE IF NOT EXISTS locations (
            id   INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE
        )
    """)

    # ── plants table ───────────────────────────────────────────────────────────
    cur.execute("""
        CREATE TABLE IF NOT EXISTS plants (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            name        TEXT UNIQUE,
            location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL
        )
    """)
    if "location_id" not in _get_existing_columns(cur, "plants"):
        cur.execute("ALTER TABLE plants ADD COLUMN location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL")

    # ── devices table (merged device_configs + device_heartbeats) ──────────────
    # Maps hardware PLANT_ID -> plant name and tracks live UDP heartbeats.
    cur.execute("""
        CREATE TABLE IF NOT EXISTS devices (
            device_id     TEXT PRIMARY KEY,
            plant         TEXT,
            label         TEXT DEFAULT '',
            last_seen     TIMESTAMP,
            ip_addr       TEXT,
            meter_count   INTEGER DEFAULT 0,
            meter_ids     TEXT,
            is_configured INTEGER DEFAULT 0
        )
    """)

    # ── device_sync_logs table ─────────────────────────────────────────────────
    cur.execute("""
        CREATE TABLE IF NOT EXISTS device_sync_logs (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id      TEXT NOT NULL,
            sync_time      TIMESTAMP DEFAULT (datetime('now', 'localtime')),
            data_timestamp TIMESTAMP,
            meter_count    INTEGER DEFAULT 0,
            meter_ids      TEXT,
            ip_addr        TEXT,
            is_offline     INTEGER DEFAULT 0,
            status         TEXT DEFAULT 'OK'
        )
    """)

    # ── meter_groups table ─────────────────────────────────────────────────────
    cur.execute("""
        CREATE TABLE IF NOT EXISTS meter_groups (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            name        TEXT UNIQUE,
            location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL
        )
    """)
    if "location_id" not in _get_existing_columns(cur, "meter_groups"):
        cur.execute("ALTER TABLE meter_groups ADD COLUMN location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL")

    # ── meter_group_members table ──────────────────────────────────────────────
    cur.execute("""
        CREATE TABLE IF NOT EXISTS meter_group_members (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            group_id INTEGER REFERENCES meter_groups(id) ON DELETE CASCADE,
            plant    TEXT NOT NULL,
            meter_id INTEGER NOT NULL,
            UNIQUE (group_id, plant, meter_id)
        )
    """)

    # ── group_daily_summary table ──────────────────────────────────────────────
    cur.execute("""
        CREATE TABLE IF NOT EXISTS group_daily_summary (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            group_id   INTEGER REFERENCES meter_groups(id) ON DELETE CASCADE,
            date       DATE NOT NULL,
            total_kwh  REAL NOT NULL,
            UNIQUE (group_id, date)
        )
    """)

    # ── Database Indexes ───────────────────────────────────────────────────────
    db_indexes = [
        "CREATE INDEX IF NOT EXISTS idx_meter_data_plant_meter_ts_desc ON meter_data (plant, meter_id, timestamp DESC)",
        "CREATE INDEX IF NOT EXISTS idx_meter_data_plant_ts_desc ON meter_data (plant, timestamp DESC)",
        "CREATE INDEX IF NOT EXISTS idx_meter_data_ts_desc ON meter_data (timestamp DESC)",
        "CREATE INDEX IF NOT EXISTS idx_meter_data_status ON meter_data (status)",
        "CREATE INDEX IF NOT EXISTS idx_meter_config_plant ON meter_config (plant)",
        "CREATE INDEX IF NOT EXISTS idx_meter_config_plant_meter ON meter_config (plant, meter_id)",
        "CREATE INDEX IF NOT EXISTS idx_meter_config_plant_type ON meter_config (plant, type)",
        "CREATE INDEX IF NOT EXISTS idx_plants_location_id ON plants (location_id)",
        "CREATE INDEX IF NOT EXISTS idx_meter_groups_location_id ON meter_groups (location_id)",
        "CREATE INDEX IF NOT EXISTS idx_meter_group_members_group_id ON meter_group_members (group_id)",
        "CREATE INDEX IF NOT EXISTS idx_meter_group_members_plant_meter ON meter_group_members (plant, meter_id)",
        "CREATE INDEX IF NOT EXISTS idx_group_daily_summary_date ON group_daily_summary (date)",
        "CREATE INDEX IF NOT EXISTS idx_devices_plant ON devices (plant)",
        "CREATE INDEX IF NOT EXISTS idx_devices_last_seen ON devices (last_seen DESC)",
        "CREATE INDEX IF NOT EXISTS idx_device_sync_logs_sync_time ON device_sync_logs (sync_time DESC)",
        "CREATE INDEX IF NOT EXISTS idx_device_sync_logs_device_id ON device_sync_logs (device_id)",
    ]
    for idx_sql in db_indexes:
        cur.execute(idx_sql)

    # ── Seed from meter_map.json (first run only) ──────────────────────────────
    cur.execute("SELECT COUNT(*) FROM meter_config")
    if cur.fetchone()[0] == 0:
        json_path = os.path.join(BASE_DIR, "meter_map.json")
        if os.path.exists(json_path):
            with open(json_path, "r") as f:
                try:
                    meter_map = json.load(f)
                    for plant, meters in meter_map.items():
                        cur.execute(
                            "INSERT OR IGNORE INTO plants (name) VALUES (?)",
                            (plant,),
                        )
                        for m_id, m_info in meters.items():
                            cur.execute(
                                "INSERT INTO meter_config (plant, meter_id, name, type) "
                                "VALUES (?, ?, ?, ?)",
                                (plant, int(m_id), m_info.get("name"), m_info.get("type")),
                            )
                except Exception as e:
                    print("Error migrating meter_map.json:", e)

    try:
        cur.execute(
            "INSERT OR IGNORE INTO plants (name) SELECT DISTINCT plant FROM meter_config"
        )
    except Exception as e:
        print("Warning: Could not seed plants from meter_config:", e)

    # ── vw_group_live_status view ──────────────────────────────────────────────
    cur.execute("DROP VIEW IF EXISTS vw_group_live_status")
    cur.execute("""
        CREATE VIEW vw_group_live_status AS
        WITH ranked_md AS (
            SELECT
                plant,
                meter_id,
                kw,
                kwh,
                timestamp,
                ROW_NUMBER() OVER (PARTITION BY plant, meter_id ORDER BY timestamp DESC, id DESC) AS rn
            FROM meter_data
        )
        SELECT
            g.id AS group_id,
            g.name AS group_name,
            SUM(latest_md.kw) AS total_kw,
            SUM(latest_md.kwh) AS total_kwh,
            MAX(latest_md.timestamp) AS last_updated
        FROM meter_groups g
        JOIN meter_group_members gm ON g.id = gm.group_id
        JOIN ranked_md latest_md
            ON gm.plant = latest_md.plant
           AND gm.meter_id = latest_md.meter_id
           AND latest_md.rn = 1
        GROUP BY g.id, g.name;
    """)

    conn.commit()
    conn.close()
