# EMS Fuso — Energy Monitoring System

A FastAPI-based Energy Monitoring System (EMS) for tracking live telemetry, shift-wise consumption, and custom meter groups across multiple manufacturing plants.

The application receives JSON telemetry packets over UDP from ESP32 Modbus gateways, stores readings in a local **SQLite (WAL mode)** database (`data/ems.db`), and serves a web dashboard, REST API, Server-Sent Events (SSE), and Prometheus metrics.

---

## Key Features

- **UDP Telemetry Listener (`10011/udp`)**: Ingests live telemetry and SD-card offline backlog sync packets via an in-memory queue and atomic SQLite transactions.
- **FastAPI + Uvicorn (`10012/tcp`)**: Serves the plant dashboard, group dashboards, admin portal, REST APIs, SSE live streams, and WebSockets.
- **SQLite Persistence (WAL Mode)**: Zero-install embedded database at `data/ems.db` with serialized in-process writes (`db_write_lock`), automatic schema/index initialization, daily `06:01` group rollups, WAL checkpointing, and 7-day online backups in `backup/`.
- **Backend-Routed Plant Dashboards**: Dedicated URLs per plant (`/dashboard/{plant_name}`).
- **Shift & Historical Analytics**: Shift A/B/C analysis (`06:00–06:00` production day), custom date-time ranges, incomer power-quality charts, and CSV/PDF exports.
- **Admin Portal**: Manage locations, plants, meter configurations, discovered ESP32 devices, custom meter groups (with priority indicators), users, and admin appearance themes.

---

## Project Structure

```text
EMS_Fuso/
├── backend/
│   ├── main.py              # FastAPI app, lifespan, scheduler, Uvicorn entry point
│   ├── config.py            # Paths & environment configuration
│   ├── database.py          # SQLite WAL connection, schema, checkpoint & online backup
│   ├── helpers.py           # Meter lookups, shift windows, DB query helpers
│   ├── udp_server.py        # Background UDP listener & worker queue
│   ├── routers/             # FastAPI route handlers (auth, meters, analytics, admin, export, reports, metrics, overview, ws)
│   ├── services/            # Business logic & SQLite data access
│   ├── requirements.txt     # Python dependencies
│   ├── .env                 # Environment configuration (optional)
│   └── .env.example         # Example environment variables
├── frontend/
│   ├── templates/
│   │   ├── layouts/         # base.html, app.html, admin.html
│   │   ├── dashboard/       # index.html (plant), group.html (meter groups)
│   │   ├── admin/           # index.html, users.html, theme_settings.html, reports.html
│   │   ├── auth/            # login.html
│   │   └── partials/        # filter_bar.html, icons.html, admin_modals.html, login_modal.html
│   └── static/
│       ├── css/             # Stylesheets
│       ├── images/          # Vector SVG logos (logo.svg, logo-reflection.svg)
│       └── js/              # admin.js, admin-shell.js, ems-shell.js, group-dashboard.js, plant-dashboard.js
├── data/                    # SQLite database (ems.db) created at runtime
├── backup/                  # Automated daily SQLite online backups (7-day rotation)
├── logs/                    # Background stdout/stderr logs
├── start.bat                # Start EMS Fuso in background on Windows
└── stop.bat                 # Stop background EMS Fuso process
```

---

## Installation

1. Create and activate a Python virtual environment:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

2. Install dependencies:

```powershell
pip install -r backend\requirements.txt
```

3. (Optional) Copy `backend\.env.example` to `backend\.env` and set your environment variables (`ADMIN_USERNAME`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `APP_PORT`, `UDP_PORT`, `SQLITE_DB_PATH`).

---

## Running the App

From the repository root:

```powershell
py backend\main.py
```

Or run in the background on Windows:

```powershell
.\start.bat
```

> **Production note:** `backend/main.py` runs with `reload=False` and `workers=1` by default so the UDP listener (`10011/udp`) and SQLite `db_write_lock` stay in a single process. Set `DEV_RELOAD=true` only during local development.

This starts:
- **HTTP Web UI & API:** `http://0.0.0.0:10012`
- **UDP Telemetry Listener:** `0.0.0.0:10011`

---

## UDP Payload Format

The app expects JSON payloads over UDP with this structure:

```json
{
  "device": "20236",
  "timestamp": "YYYY-MM-DD HH:MM:SS",
  "is_offline": false,
  "meters": [
    {
      "id": 1,
      "status": "OK",
      "kwh": 123.45,
      "kw": 12.3,
      "kva": 13.4,
      "pf": 0.98,
      "volt": 230.0,
      "curr": 15.2,
      "freq": 50.0,
      "line_voltage": 400.0,
      "line_to_line_voltage": 398.0,
      "avg_voltage": 399.0,
      "voltage_unbalance": 0.5,
      "line_current": 27.5,
      "current_l1": 9.1,
      "current_l2": 9.0,
      "current_l3": 9.4,
      "avg_current": 9.17,
      "neutral_line_current": 0.2,
      "kw_l1": 4.0,
      "kw_l2": 4.1,
      "kw_l3": 4.2,
      "kw_total": 12.3,
      "kva_l1": 4.5,
      "kva_l2": 4.6,
      "kva_l3": 4.7,
      "kva_total": 13.8,
      "kva_max_demand": 14.0
    }
  ]
}
```

- `incomer` meters store the full electrical parameter set.
- `submeter` meters store `kwh` and status/timestamp metadata.

---

## Key HTTP Routes

### Web Pages
- `GET /` — Landing page (plant selector)
- `GET /dashboard/{plant_name}` — Plant live monitoring & historical analysis dashboard
- `GET /group_dashboards` — Custom meter group dashboards (login required)
- `GET /admin` — Admin portal (locations, plants, meter groups, discovered devices)
- `GET /login` — Admin login page

### Data & Analytics APIs
- `GET /api/plants` — List configured plants
- `GET /api/meters?plant=<plant>` — List meters for a plant
- `GET /api/latest?plant=<plant>&meter=<meter|all>` — Latest meter reading(s)
- `GET /api/stream_latest?plant=<plant>&meter=<meter|all>` — Server-Sent Events (SSE) live stream
- `GET /api/energy_summary` — Shift-wise or custom-range energy consumption summary
- `GET /api/incomer_shift_summary` — Incomer power-quality & energy series
- `GET /api/export_csv` — Download CSV report
- `GET /metrics/groups` — Prometheus-formatted group metrics

---

## Shift Logic

- **Shift A:** `06:00–14:00`
- **Shift B:** `14:00–22:00`
- **Shift C:** `22:00–06:00`
- **Production Day:** `06:00` to next day `06:00` (daily group rollup and SQLite backup run automatically at `06:01`)
