"""
routers/export.py — CSV and PDF export routes.

Route:
  GET /export_csv
  GET /export_group_csv
  GET /export_group_pdf
"""

import io
from datetime import datetime, timedelta
from tempfile import NamedTemporaryFile

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, Response
from fpdf import FPDF
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from api.analytics import group_energy_summary

from core.database import get_db_connection, get_dict_cursor
from core.helpers import (
    fetch_avg_value_in_window,
    fetch_latest_value_at_or_before,
    fetch_value_bounds_in_window,
    get_all_meters,
    get_meter_config,
    get_shift_windows,
)
from services.analytics_service import get_raw_meter_data

router = APIRouter()


def _add_excel_sheet(wb: Workbook, title: str, headers: list, rows: list):
    """Add a styled worksheet with bold headers, frozen top row, and auto-fitted column widths."""
    ws = wb.create_sheet(title=title[:31])

    header_font = Font(bold=True, color="FFFFFF")
    header_fill = PatternFill(start_color="1E3A5F", end_color="1E3A5F", fill_type="solid")
    header_align = Alignment(horizontal="center", vertical="center")

    ws.append(headers)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = header_align

    for row in rows:
        ws.append(list(row))

    ws.freeze_panes = "A2"
    for col_idx, header in enumerate(headers, start=1):
        max_len = len(str(header))
        for row in rows:
            if col_idx - 1 < len(row) and row[col_idx - 1] is not None:
                max_len = max(max_len, len(str(row[col_idx - 1])))
        ws.column_dimensions[get_column_letter(col_idx)].width = min(max_len + 4, 42)


@router.get("/export_csv")
def export_csv(
    plant: str = None,
    meter: str = None,
    from_dt: str = None,
    to_dt: str = None,
    shift_analysis: str = "false",
    shift: str = "all",
):
    selected_shift        = shift
    shift_analysis_enabled = str(shift_analysis).strip().lower() in ("1", "true", "yes", "on")

    if not plant or not meter or not from_dt or not to_dt:
        raise HTTPException(status_code=400, detail="plant, meter, from_dt and to_dt are required")

    try:
        from_dt = datetime.fromisoformat(from_dt)
        to_dt   = datetime.fromisoformat(to_dt)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid datetime format")

    if to_dt <= from_dt:
        raise HTTPException(status_code=400, detail="to_dt must be greater than from_dt")

    conn = get_db_connection()
    cur  = get_dict_cursor(conn)

    wb = Workbook()
    wb.remove(wb.active)

    # ── Shared helpers ─────────────────────────────────────────────────────────

    def get_windows_for_export():
        windows = get_shift_windows(from_dt, to_dt)
        if selected_shift != "all":
            windows = [w for w in windows if w[2].startswith(selected_shift)]
        return windows

    def get_submeter_consumption_for_windows(meter_id, windows):
        total = 0.0
        for window_start, window_end, _ in windows:
            w_start_row, w_end_row = fetch_value_bounds_in_window(
                cur, plant, meter_id, window_start, window_end, "kwh"
            )
            if not w_start_row or not w_end_row:
                continue
            total += max(0.0, float(w_end_row["val"]) - float(w_start_row["val"]))
        return round(total, 2)

    def get_production_day_floor(dt: datetime) -> datetime:
        day_6am = datetime.combine(dt.date(), datetime.min.time()).replace(hour=6)
        if dt < day_6am:
            day_6am -= timedelta(days=1)
        return day_6am

    def get_submeter_daily_rows(meter_id):
        rows   = []
        cursor = get_production_day_floor(from_dt)
        while cursor < to_dt:
            day_start    = cursor
            day_end      = day_start + timedelta(days=1)
            window_start = max(day_start, from_dt)
            window_end   = min(day_end, to_dt)
            if window_end <= window_start:
                cursor = day_end
                continue
            w_start_row, w_end_row = fetch_value_bounds_in_window(
                cur, plant, meter_id, window_start, window_end, "kwh"
            )
            if w_start_row and w_end_row:
                start_kwh = float(w_start_row["val"])
                end_kwh   = float(w_end_row["val"])
                rows.append({
                    "production_day":  day_start.strftime("%Y-%m-%d"),
                    "window_start":    window_start.strftime("%Y-%m-%d %H:%M:%S"),
                    "window_end":      window_end.strftime("%Y-%m-%d %H:%M:%S"),
                    "start_kwh":       round(start_kwh, 2),
                    "end_kwh":         round(end_kwh, 2),
                    "consumption_kwh": round(max(0.0, end_kwh - start_kwh), 2),
                })
            cursor = day_end
        return rows

    # ── Branch: all submeters ──────────────────────────────────────────────────

    if meter == "all":
        submeters = [
            (mid, meta.get("name", f"Meter {mid}"))
            for mid, meta in get_all_meters(plant).items()
            if meta.get("type", "submeter") == "submeter"
        ]

        windows = get_windows_for_export() if shift_analysis_enabled else []
        submeter_rows = []
        grand_total = 0.0
        for meter_id, meter_name in submeters:
            if shift_analysis_enabled:
                consumption  = get_submeter_consumption_for_windows(meter_id, windows)
                grand_total += consumption
                submeter_rows.append([
                    plant, meter_id, meter_name, selected_shift,
                    from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"),
                    consumption,
                ])
            else:
                start_row   = fetch_latest_value_at_or_before(cur, plant, meter_id, from_dt, "kwh")
                end_row     = fetch_latest_value_at_or_before(cur, plant, meter_id, to_dt,   "kwh")
                start_kwh   = float(start_row["val"]) if start_row and start_row["val"] is not None else None
                end_kwh     = float(end_row["val"])   if end_row   and end_row["val"]   is not None else None
                consumption = round(max(0.0, end_kwh - start_kwh), 2) if start_kwh is not None and end_kwh is not None else None
                if consumption is not None:
                    grand_total += consumption
                submeter_rows.append([
                    plant, meter_id, meter_name,
                    from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"),
                    round(start_kwh, 2) if start_kwh is not None else "",
                    round(end_kwh,   2) if end_kwh   is not None else "",
                    consumption if consumption is not None else "",
                ])

        if shift_analysis_enabled:
            _add_excel_sheet(
                wb, "Summary",
                ["Plant", "Shift_Filter", "From_DT", "To_DT", "Total_Submeters_Consumption_KWH"],
                [[plant, selected_shift, from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"), round(grand_total, 2)]],
            )
            _add_excel_sheet(
                wb, "Submeters",
                ["Plant", "Meter_ID", "Meter_Name", "Shift_Filter", "From_DT", "To_DT", "Consumption_KWH"],
                submeter_rows,
            )
        else:
            _add_excel_sheet(
                wb, "Summary",
                ["Plant", "From_DT", "To_DT", "Total_Submeters_Consumption_KWH"],
                [[plant, from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"), round(grand_total, 2)]],
            )
            _add_excel_sheet(
                wb, "Submeters",
                ["Plant", "Meter_ID", "Meter_Name", "From_DT", "To_DT", "Start_KWH", "End_KWH", "Consumption_KWH"],
                submeter_rows,
            )

        mode_label = "shiftwise" if shift_analysis_enabled else "rangewise"
        filename   = f"{plant}_all_submeters_total_kwh_{mode_label}_{from_dt.strftime('%Y%m%d_%H%M')}_to_{to_dt.strftime('%Y%m%d_%H%M')}.xlsx"

    # ── Branch: single meter ───────────────────────────────────────────────────

    else:
        try:
            meter_id = int(meter)
        except ValueError:
            conn.close()
            raise HTTPException(status_code=400, detail="Invalid meter id")

        meter_cfg  = get_meter_config(plant, str(meter_id))
        meter_type = meter_cfg.get("type", "submeter")

        if meter_type == "submeter":
            meter_name = meter_cfg.get("name", f"Meter {meter_id}")
            if shift_analysis_enabled:
                windows = get_windows_for_export()
                shift_rows = []
                total = 0.0
                for window_start, window_end, shift_name in windows:
                    w_start_row, w_end_row = fetch_value_bounds_in_window(
                        cur, plant, meter_id, window_start, window_end, "kwh"
                    )
                    if not w_start_row or not w_end_row:
                        continue
                    start_kwh   = float(w_start_row["val"])
                    end_kwh     = float(w_end_row["val"])
                    consumption = round(max(0.0, end_kwh - start_kwh), 2)
                    total      += consumption
                    shift_rows.append([
                        plant, meter_id, meter_name, shift_name,
                        window_start.strftime("%Y-%m-%d %H:%M:%S"), window_end.strftime("%Y-%m-%d %H:%M:%S"),
                        round(start_kwh, 2), round(end_kwh, 2), consumption,
                    ])
                _add_excel_sheet(
                    wb, "Summary",
                    ["Plant", "Meter_ID", "Meter_Name", "Shift_Filter", "From_DT", "To_DT", "Total_Consumption_KWH"],
                    [[
                        plant, meter_id, meter_name, selected_shift,
                        from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"), round(total, 2),
                    ]],
                )
                _add_excel_sheet(
                    wb, "Shift Wise",
                    [
                        "Plant", "Meter_ID", "Meter_Name", "Shift_Name",
                        "Window_Start", "Window_End", "Start_KWH", "End_KWH", "Consumption_KWH",
                    ],
                    shift_rows,
                )
            else:
                start_row   = fetch_latest_value_at_or_before(cur, plant, meter_id, from_dt, "kwh")
                end_row     = fetch_latest_value_at_or_before(cur, plant, meter_id, to_dt,   "kwh")
                start_kwh   = float(start_row["val"]) if start_row and start_row["val"] is not None else None
                end_kwh     = float(end_row["val"])   if end_row   and end_row["val"]   is not None else None
                consumption = round(max(0.0, end_kwh - start_kwh), 2) if start_kwh is not None and end_kwh is not None else None
                _add_excel_sheet(
                    wb, "Summary",
                    ["Plant", "Meter_ID", "Meter_Name", "From_DT", "To_DT", "Start_KWH", "End_KWH", "Consumption_KWH"],
                    [[
                        plant, meter_id, meter_name,
                        from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"),
                        round(start_kwh, 2) if start_kwh is not None else "",
                        round(end_kwh,   2) if end_kwh   is not None else "",
                        consumption if consumption is not None else "",
                    ]],
                )

            daily_rows = get_submeter_daily_rows(meter_id)
            if daily_rows:
                _add_excel_sheet(
                    wb, "Production Day",
                    ["Production_Day", "Window_Start", "Window_End", "Start_KWH", "End_KWH", "Consumption_KWH"],
                    [
                        [
                            drow["production_day"], drow["window_start"], drow["window_end"],
                            drow["start_kwh"], drow["end_kwh"], drow["consumption_kwh"],
                        ]
                        for drow in daily_rows
                    ],
                )

            filename = (
                f"{plant}_submeter_{meter_id}_"
                f"{'shiftwise' if shift_analysis_enabled else 'rangewise'}_"
                f"{from_dt.strftime('%Y%m%d_%H%M')}_to_{to_dt.strftime('%Y%m%d_%H%M')}.xlsx"
            )

        else:  # incomer
            rows = get_raw_meter_data(
                plant,
                meter_id,
                from_dt.strftime("%Y-%m-%d %H:%M:%S"),
                to_dt.strftime("%Y-%m-%d %H:%M:%S")
            )

            incomer_headers = [
                "Timestamp", "Plant", "Meter_ID", "Meter_Name", "Meter_Type", "Status",
                "KWH", "KW", "KVA", "PF", "Volt", "Curr", "Freq",
                "Line_Voltage", "Line_To_Line_Voltage", "Avg_Voltage", "Voltage_Unbalance",
                "Line_Current", "Current_L1", "Current_L2", "Current_L3", "Avg_Current",
                "Neutral_Line_Current", "KW_L1", "KW_L2", "KW_L3", "KW_Total",
                "KVA_L1", "KVA_L2", "KVA_L3", "KVA_Total", "KVA_Max_Demand",
            ]
            _add_excel_sheet(
                wb, "Incomer Data",
                incomer_headers,
                [[row[col] for col in row.keys()] for row in rows],
            )

            filename = (
                f"{plant}_incomer_{meter_id}_"
                f"{from_dt.strftime('%Y%m%d_%H%M')}_to_{to_dt.strftime('%Y%m%d_%H%M')}.xlsx"
            )

    conn.close()
    output = io.BytesIO()
    wb.save(output)
    xlsx_data = output.getvalue()
    output.close()

    return Response(
        content=xlsx_data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/export_group_csv")
def export_group_csv(
    request: Request,
    group_id: int = None,
    mode: str = "shiftwise",
    shift: str = "all",
    from_dt: str = None,
    to_dt: str = None,
):
    summary = group_energy_summary(
        request=request,
        group_id=group_id,
        mode=mode,
        shift=shift,
        from_dt=from_dt,
        to_dt=to_dt,
    )

    wb = Workbook()
    wb.remove(wb.active)

    group_name = summary.get("meter_name") or f"Group_{group_id}"
    _add_excel_sheet(
        wb,
        "Summary",
        ["Group_ID", "Group_Name", "Mode", "Shift_Filter", "From_DT", "To_DT", "Total_Consumption_KWH"],
        [[
            summary.get("meter_id"),
            group_name,
            summary.get("mode"),
            summary.get("selected_shift"),
            summary.get("from_dt"),
            summary.get("to_dt"),
            summary.get("selected_total_kwh", 0),
        ]],
    )

    bars = summary.get("bars") or []
    _add_excel_sheet(
        wb,
        "Breakdown",
        ["Label", "Shift_Name", "Window_Start", "Window_End", "Start_KWH", "End_KWH", "Consumption_KWH"],
        [
            [
                b.get("label", ""),
                b.get("shift_name", ""),
                b.get("start", ""),
                b.get("end", ""),
                b.get("start_kwh", ""),
                b.get("end_kwh", ""),
                b.get("consumption", ""),
            ]
            for b in bars
        ],
    )

    members = summary.get("members") or []
    _add_excel_sheet(
        wb,
        "Member Meters",
        ["Plant", "Meter_ID", "Meter_Name", "Start_KWH", "End_KWH", "Consumption_KWH"],
        [
            [
                m.get("plant", ""),
                m.get("meter_id", ""),
                m.get("meter_name", ""),
                m.get("start_kwh") if m.get("start_kwh") is not None else "",
                m.get("end_kwh") if m.get("end_kwh") is not None else "",
                m.get("consumption") if m.get("consumption") is not None else "",
            ]
            for m in members
        ],
    )

    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in str(group_name))
    filename = f"{safe_name}_group_{mode}.xlsx"

    output = io.BytesIO()
    wb.save(output)
    xlsx_data = output.getvalue()
    output.close()

    return Response(
        content=xlsx_data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


