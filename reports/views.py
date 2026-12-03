import base64
import csv
import io
import json
import os
from datetime import datetime, timedelta
from tempfile import NamedTemporaryFile

from django.http import FileResponse, HttpResponse, JsonResponse
from django.shortcuts import render
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods
from fpdf import FPDF
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from accounts.auth_utils import require_login_api, require_login_page
from analytics.services import (
    fetch_latest_value_at_or_before,
    fetch_value_bounds_in_window,
    get_raw_meter_data,
    get_report_consumption_summary,
)
from analytics.views import compute_group_energy_summary_data
from telemetry.helpers import get_all_meters, get_meter_config, get_shift_windows


def _add_excel_sheet(wb: Workbook, title: str, headers: list, rows: list):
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


@require_login_page
@require_http_methods(["GET"])
def reports_page(request):
    return render(request, "admin/reports.html", {"active_page": "reports"})


@require_login_api
@require_http_methods(["GET"])
def download_report(request):
    plant = request.GET.get("plant")
    start_date = request.GET.get("start_date")
    end_date = request.GET.get("end_date")
    if not plant or not start_date or not end_date:
        return JsonResponse({"detail": "Missing parameters (plant, start_date, end_date)"}, status=400)

    if len(start_date) == 10:
        start_date += " 00:00:00"
    if len(end_date) == 10:
        end_date += " 23:59:59"

    rows = get_report_consumption_summary(plant, start_date, end_date)

    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("helvetica", size=18, style="B")
    pdf.set_text_color(6, 78, 59)
    pdf.cell(0, 10, text="Energy Consumption Report", ln=1, align="C")

    pdf.set_font("helvetica", size=14, style="B")
    pdf.set_text_color(50, 50, 50)
    pdf.cell(0, 8, text=f"Plant: {plant}", ln=1, align="C")

    pdf.set_font("helvetica", size=11)
    pdf.set_text_color(100, 100, 100)
    pdf.cell(0, 8, text=f"Period: {start_date} to {end_date}", ln=1, align="C")
    pdf.ln(10)

    pdf.set_fill_color(16, 185, 129)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("helvetica", size=12, style="B")
    pdf.cell(80, 10, "Meter Name", border=1, fill=True)
    pdf.cell(45, 10, "Type", border=1, fill=True)
    pdf.cell(65, 10, "Consumption (kWh)", border=1, fill=True, ln=1)

    pdf.set_text_color(50, 50, 50)
    pdf.set_font("helvetica", size=11)
    total_consumption = 0.0
    fill = False
    pdf.set_fill_color(240, 253, 244)

    if not rows:
        pdf.cell(190, 10, "No data available for the selected period.", border=1, align="C", ln=1)
    else:
        for row in rows:
            s_kwh = row["start_kwh"] or 0
            e_kwh = row["end_kwh"] or 0
            consumption = float(e_kwh) - float(s_kwh)
            if consumption < 0:
                consumption = float(e_kwh)
            if row["meter_type"] != "incomer":
                total_consumption += consumption
            m_type = str(row["meter_type"]).capitalize()
            pdf.cell(80, 10, str(row["meter_name"]), border=1, fill=fill)
            pdf.cell(45, 10, m_type, border=1, fill=fill)
            pdf.cell(65, 10, f"{consumption:.2f}", border=1, align="R", fill=fill, ln=1)
            fill = not fill

    pdf.ln(10)
    pdf.set_font("helvetica", size=14, style="B")
    pdf.set_text_color(6, 78, 59)
    pdf.cell(0, 10, text=f"Total Submeter Consumption: {total_consumption:.2f} kWh", ln=1)

    pdf_bytes = bytes(pdf.output())
    resp = HttpResponse(pdf_bytes, content_type="application/pdf")
    resp["Content-Disposition"] = f'attachment; filename="{plant}_Energy_Report.pdf"'
    return resp


@require_login_api
@require_http_methods(["GET"])
def download_report_csv(request):
    plant = request.GET.get("plant")
    start_date = request.GET.get("start_date")
    end_date = request.GET.get("end_date")
    if not plant or not start_date or not end_date:
        return JsonResponse({"detail": "Missing parameters (plant, start_date, end_date)"}, status=400)

    if len(start_date) == 10:
        start_date += " 00:00:00"
    if len(end_date) == 10:
        end_date += " 23:59:59"

    rows = get_report_consumption_summary(plant, start_date, end_date)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Meter Name", "Type", "Consumption (kWh)"])

    total_consumption = 0.0
    for row in rows:
        s_kwh = row["start_kwh"] or 0
        e_kwh = row["end_kwh"] or 0
        consumption = float(e_kwh) - float(s_kwh)
        if consumption < 0:
            consumption = float(e_kwh)
        if row["meter_type"] != "incomer":
            total_consumption += consumption
        writer.writerow([str(row["meter_name"]), str(row["meter_type"]).capitalize(), f"{consumption:.2f}"])

    writer.writerow([])
    writer.writerow(["Total Submeter Consumption (kWh)", "", f"{total_consumption:.2f}"])

    resp = HttpResponse(output.getvalue(), content_type="text/csv")
    resp["Content-Disposition"] = f"attachment; filename={plant}_Energy_Report.csv"
    return resp


@csrf_exempt
@require_http_methods(["POST"])
def download_group_chart_pdf(request):
    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        return JsonResponse({"detail": "Invalid JSON"}, status=400)

    chart_image = payload.get("chart_image", "")
    img_data = chart_image.split(",")[1] if "," in chart_image else chart_image
    img_bytes = base64.b64decode(img_data)
    with NamedTemporaryFile(delete=False, suffix=".png") as img_file:
        img_file.write(img_bytes)
        img_path = img_file.name

    try:
        pdf = FPDF(orientation="L")
        pdf.add_page()
        pdf.set_font("helvetica", size=22, style="B")
        pdf.set_text_color(6, 78, 59)
        pdf.cell(0, 10, text="Fuso Energy Management System", ln=1, align="L")

        pdf.set_font("helvetica", size=14, style="B")
        pdf.set_text_color(50, 50, 50)
        pdf.cell(0, 8, text="Energy Consumption Analytics Report", ln=1, align="L")

        pdf.set_font("helvetica", size=9)
        pdf.set_text_color(120, 120, 120)
        pdf.cell(0, 6, text=f"Generated On: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}", ln=1, align="L")
        pdf.ln(5)

        pdf.set_fill_color(248, 250, 252)
        pdf.set_draw_color(203, 213, 225)
        data_points = payload.get("data_points") or []
        total_consumption = sum(float(pt.get("value", 0)) for pt in data_points)

        pdf.rect(10, pdf.get_y(), 277, 36, style="DF")
        pdf.set_y(pdf.get_y() + 4)

        pdf.set_font("helvetica", size=10, style="B")
        pdf.set_text_color(50, 50, 50)
        pdf.set_x(14)
        pdf.cell(25, 7, "Location:")
        pdf.set_font("helvetica", size=10)
        pdf.cell(75, 7, str(payload.get("location", "Unassigned")))

        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(25, 7, "Group Name:")
        pdf.set_font("helvetica", size=10)
        group_name = str(payload.get("group_name", "Group"))
        pdf.cell(65, 7, group_name)

        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(15, 7, "Shift:")
        pdf.set_font("helvetica", size=10)
        pdf.cell(50, 7, str(payload.get("shift", "All Shifts")), ln=1)

        pdf.set_x(14)
        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(25, 7, "Date Range:")
        pdf.set_font("helvetica", size=10)
        start_short = str(payload.get("start_date", "")).replace(":00:00", "")
        end_short = str(payload.get("end_date", "")).replace(":00:00", "")
        period_text = f"{start_short} to {end_short}" if (start_short and end_short) else (start_short or "Custom")
        pdf.cell(75, 7, period_text)

        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(32, 7, "Meters Included:")
        pdf.set_font("helvetica", size=9)
        meters_str = ", ".join(payload.get("meters_included") or [])
        if len(meters_str) > 80:
            meters_str = meters_str[:77] + "..."
        pdf.cell(100, 7, meters_str, ln=1)

        pdf.set_x(14)
        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(40, 7, "Total Consumption:")
        pdf.set_text_color(16, 185, 129)
        pdf.cell(50, 7, f"{total_consumption:.2f} kWh", ln=1)

        pdf.set_y(80)
        pdf.image(img_path, x="C", w=270, h=110, keep_aspect_ratio=True)
        pdf_bytes = bytes(pdf.output())
    finally:
        if os.path.exists(img_path):
            os.remove(img_path)

    safe_time = datetime.now().strftime("%Y%m%d_%H%M%S")
    resp = HttpResponse(pdf_bytes, content_type="application/pdf")
    resp["Content-Disposition"] = f'attachment; filename="{group_name}_Chart_Report_{safe_time}.pdf"'
    return resp


@csrf_exempt
@require_http_methods(["POST"])
def download_plant_chart_pdf(request):
    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        return JsonResponse({"detail": "Invalid JSON"}, status=400)

    chart_image = payload.get("chart_image", "")
    img_data = chart_image.split(",")[1] if "," in chart_image else chart_image
    img_bytes = base64.b64decode(img_data)
    with NamedTemporaryFile(delete=False, suffix=".png") as img_file:
        img_file.write(img_bytes)
        img_path = img_file.name

    def sanitize(text: str) -> str:
        return str(text or "").encode("latin-1", errors="ignore").decode("latin-1").strip()

    plant_name_clean = sanitize(payload.get("plant_name", "Plant"))
    meter_name_clean = sanitize(payload.get("meter_name", "Meter"))
    shift_clean = sanitize(payload.get("shift", "All Shifts"))
    location_clean = sanitize(payload.get("location", ""))

    try:
        pdf = FPDF(orientation="L")
        pdf.add_page()
        pdf.set_font("helvetica", size=22, style="B")
        pdf.set_text_color(6, 78, 59)
        pdf.cell(0, 10, text="Fuso Energy Management System", ln=1, align="L")

        pdf.set_font("helvetica", size=14, style="B")
        pdf.set_text_color(50, 50, 50)
        pdf.cell(0, 8, text="Meter Analysis Report", ln=1, align="L")

        pdf.set_font("helvetica", size=9)
        pdf.set_text_color(120, 120, 120)
        pdf.cell(0, 6, text=f"Generated On: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}", ln=1, align="L")
        pdf.ln(5)

        pdf.set_fill_color(248, 250, 252)
        pdf.set_draw_color(203, 213, 225)
        data_points = payload.get("data_points") or []
        total_consumption = sum(float(pt.get("value", 0)) for pt in data_points)

        pdf.rect(10, pdf.get_y(), 277, 50, style="DF")
        pdf.set_y(pdf.get_y() + 4)

        pdf.set_font("helvetica", size=10, style="B")
        pdf.set_text_color(50, 50, 50)
        pdf.set_x(14)
        pdf.cell(25, 7, "Plant Name:")
        pdf.set_font("helvetica", size=10)
        pdf.cell(75, 7, plant_name_clean)

        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(25, 7, "Meter Name:")
        pdf.set_font("helvetica", size=10)
        pdf.cell(65, 7, meter_name_clean)

        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(15, 7, "Shift:")
        pdf.set_font("helvetica", size=10)
        pdf.cell(50, 7, shift_clean, ln=1)

        pdf.set_x(14)
        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(25, 7, "Location:")
        pdf.set_font("helvetica", size=10)
        pdf.cell(75, 7, location_clean or "N/A")

        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(25, 7, "Date Range:")
        pdf.set_font("helvetica", size=10)
        start_short = str(payload.get("start_date", "")).replace(":00:00", "")
        end_short = str(payload.get("end_date", "")).replace(":00:00", "")
        period_text = f"{start_short} to {end_short}" if (start_short and end_short) else (start_short or "Custom")
        pdf.cell(100, 7, period_text, ln=1)

        pdf.set_x(14)
        pdf.set_font("helvetica", size=10, style="B")
        pdf.cell(40, 7, "Total Consumption:")
        pdf.set_text_color(16, 185, 129)
        pdf.cell(50, 7, f"{total_consumption:.2f} kWh", ln=1)

        pdf.set_y(88)
        pdf.image(img_path, x="C", w=270, h=95, keep_aspect_ratio=True)
        pdf_bytes = bytes(pdf.output())
    finally:
        if os.path.exists(img_path):
            os.remove(img_path)

    safe_time = datetime.now().strftime("%Y%m%d_%H%M%S")
    safe_meter = meter_name_clean.replace(" ", "_")
    resp = HttpResponse(pdf_bytes, content_type="application/pdf")
    resp["Content-Disposition"] = f'attachment; filename="{safe_meter}_Analysis_{safe_time}.pdf"'
    return resp


@require_http_methods(["GET"])
def export_csv(request):
    plant = request.GET.get("plant")
    meter = request.GET.get("meter")
    from_dt_raw = request.GET.get("from_dt")
    to_dt_raw = request.GET.get("to_dt")
    shift_analysis = request.GET.get("shift_analysis", "false")
    selected_shift = request.GET.get("shift", "all")
    shift_analysis_enabled = str(shift_analysis).strip().lower() in ("1", "true", "yes", "on")

    if not plant or not meter or not from_dt_raw or not to_dt_raw:
        return JsonResponse({"detail": "plant, meter, from_dt and to_dt are required"}, status=400)

    try:
        from_dt = datetime.fromisoformat(from_dt_raw)
        to_dt = datetime.fromisoformat(to_dt_raw)
    except ValueError:
        return JsonResponse({"detail": "Invalid datetime format"}, status=400)

    if to_dt <= from_dt:
        return JsonResponse({"detail": "to_dt must be greater than from_dt"}, status=400)

    wb = Workbook()
    wb.remove(wb.active)

    def get_windows_for_export():
        windows = get_shift_windows(from_dt, to_dt)
        if selected_shift != "all":
            windows = [w for w in windows if w[2].startswith(selected_shift)]
        return windows

    def get_submeter_consumption_for_windows(meter_id, windows):
        total = 0.0
        for window_start, window_end, _ in windows:
            w_start_row, w_end_row = fetch_value_bounds_in_window(
                plant, int(meter_id), window_start, window_end, "kwh"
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
        rows = []
        cursor = get_production_day_floor(from_dt)
        while cursor < to_dt:
            day_start = cursor
            day_end = day_start + timedelta(days=1)
            window_start = max(day_start, from_dt)
            window_end = min(day_end, to_dt)
            if window_end <= window_start:
                cursor = day_end
                continue
            w_start_row, w_end_row = fetch_value_bounds_in_window(
                plant, int(meter_id), window_start, window_end, "kwh"
            )
            if w_start_row and w_end_row:
                start_kwh = float(w_start_row["val"])
                end_kwh = float(w_end_row["val"])
                rows.append({
                    "production_day": day_start.strftime("%Y-%m-%d"),
                    "window_start": window_start.strftime("%Y-%m-%d %H:%M:%S"),
                    "window_end": window_end.strftime("%Y-%m-%d %H:%M:%S"),
                    "start_kwh": round(start_kwh, 2),
                    "end_kwh": round(end_kwh, 2),
                    "consumption_kwh": round(max(0.0, end_kwh - start_kwh), 2),
                })
            cursor = day_end
        return rows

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
                consumption = get_submeter_consumption_for_windows(meter_id, windows)
                grand_total += consumption
                submeter_rows.append([
                    plant, meter_id, meter_name, selected_shift,
                    from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"),
                    consumption,
                ])
            else:
                start_row = fetch_latest_value_at_or_before(plant, int(meter_id), from_dt, "kwh")
                end_row = fetch_latest_value_at_or_before(plant, int(meter_id), to_dt, "kwh")
                start_kwh = float(start_row["val"]) if start_row and start_row["val"] is not None else None
                end_kwh = float(end_row["val"]) if end_row and end_row["val"] is not None else None
                consumption = (
                    round(max(0.0, end_kwh - start_kwh), 2)
                    if start_kwh is not None and end_kwh is not None
                    else None
                )
                if consumption is not None:
                    grand_total += consumption
                submeter_rows.append([
                    plant, meter_id, meter_name,
                    from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"),
                    round(start_kwh, 2) if start_kwh is not None else "",
                    round(end_kwh, 2) if end_kwh is not None else "",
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
        filename = f"{plant}_all_submeters_total_kwh_{mode_label}_{from_dt.strftime('%Y%m%d_%H%M')}_to_{to_dt.strftime('%Y%m%d_%H%M')}.xlsx"
    else:
        try:
            meter_id = int(meter)
        except ValueError:
            return JsonResponse({"detail": "Invalid meter id"}, status=400)

        meter_cfg = get_meter_config(plant, str(meter_id))
        meter_type = meter_cfg.get("type", "submeter")

        if meter_type == "submeter":
            meter_name = meter_cfg.get("name", f"Meter {meter_id}")
            if shift_analysis_enabled:
                windows = get_windows_for_export()
                shift_rows = []
                total = 0.0
                for window_start, window_end, shift_name in windows:
                    w_start_row, w_end_row = fetch_value_bounds_in_window(
                        plant, meter_id, window_start, window_end, "kwh"
                    )
                    if not w_start_row or not w_end_row:
                        continue
                    start_kwh = float(w_start_row["val"])
                    end_kwh = float(w_end_row["val"])
                    consumption = round(max(0.0, end_kwh - start_kwh), 2)
                    total += consumption
                    shift_rows.append([
                        plant, meter_id, meter_name, shift_name,
                        window_start.strftime("%Y-%m-%d %H:%M:%S"), window_end.strftime("%Y-%m-%d %H:%M:%S"),
                        round(start_kwh, 2), round(end_kwh, 2), consumption,
                    ])
                _add_excel_sheet(
                    wb, "Summary",
                    ["Plant", "Meter_ID", "Meter_Name", "Shift_Filter", "From_DT", "To_DT", "Total_Consumption_KWH"],
                    [[plant, meter_id, meter_name, selected_shift, from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"), round(total, 2)]],
                )
                _add_excel_sheet(
                    wb, "Shift Wise",
                    ["Plant", "Meter_ID", "Meter_Name", "Shift_Name", "Window_Start", "Window_End", "Start_KWH", "End_KWH", "Consumption_KWH"],
                    shift_rows,
                )
            else:
                start_row = fetch_latest_value_at_or_before(plant, meter_id, from_dt, "kwh")
                end_row = fetch_latest_value_at_or_before(plant, meter_id, to_dt, "kwh")
                start_kwh = float(start_row["val"]) if start_row and start_row["val"] is not None else None
                end_kwh = float(end_row["val"]) if end_row and end_row["val"] is not None else None
                consumption = round(max(0.0, end_kwh - start_kwh), 2) if start_kwh is not None and end_kwh is not None else None
                _add_excel_sheet(
                    wb, "Summary",
                    ["Plant", "Meter_ID", "Meter_Name", "From_DT", "To_DT", "Start_KWH", "End_KWH", "Consumption_KWH"],
                    [[plant, meter_id, meter_name, from_dt.strftime("%Y-%m-%d %H:%M:%S"), to_dt.strftime("%Y-%m-%d %H:%M:%S"), round(start_kwh, 2) if start_kwh is not None else "", round(end_kwh, 2) if end_kwh is not None else "", consumption if consumption is not None else ""]],
                )

            daily_rows = get_submeter_daily_rows(meter_id)
            if daily_rows:
                _add_excel_sheet(
                    wb, "Production Day",
                    ["Production_Day", "Window_Start", "Window_End", "Start_KWH", "End_KWH", "Consumption_KWH"],
                    [[d["production_day"], d["window_start"], d["window_end"], d["start_kwh"], d["end_kwh"], d["consumption_kwh"]] for d in daily_rows],
                )
            filename = f"{plant}_submeter_{meter_id}_{'shiftwise' if shift_analysis_enabled else 'rangewise'}_{from_dt.strftime('%Y%m%d_%H%M')}_to_{to_dt.strftime('%Y%m%d_%H%M')}.xlsx"
        else:
            rows = get_raw_meter_data(
                plant, meter_id,
                from_dt.strftime("%Y-%m-%d %H:%M:%S"),
                to_dt.strftime("%Y-%m-%d %H:%M:%S"),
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
            filename = f"{plant}_incomer_{meter_id}_{from_dt.strftime('%Y%m%d_%H%M')}_to_{to_dt.strftime('%Y%m%d_%H%M')}.xlsx"

    output = io.BytesIO()
    wb.save(output)
    xlsx_data = output.getvalue()
    output.close()

    resp = HttpResponse(
        xlsx_data,
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    resp["Content-Disposition"] = f'attachment; filename="{filename}"'
    return resp


@require_login_api
@require_http_methods(["GET"])
def export_group_csv(request):
    raw_gid = request.GET.get("group_id")
    try:
        group_id = int(raw_gid) if raw_gid else None
    except ValueError:
        group_id = None
    if not group_id:
        return JsonResponse({"detail": "group_id is required"}, status=400)

    mode = request.GET.get("mode", "shiftwise")
    shift = request.GET.get("shift", "all")
    summary, err = compute_group_energy_summary_data(
        group_id, mode, shift, request.GET.get("from_dt"), request.GET.get("to_dt")
    )
    if err:
        return err

    wb = Workbook()
    wb.remove(wb.active)

    group_name = summary.get("meter_name") or f"Group_{group_id}"
    _add_excel_sheet(
        wb, "Summary",
        ["Group_ID", "Group_Name", "Mode", "Shift_Filter", "From_DT", "To_DT", "Total_Consumption_KWH"],
        [[summary.get("meter_id"), group_name, summary.get("mode"), summary.get("selected_shift"), summary.get("from_dt"), summary.get("to_dt"), summary.get("selected_total_kwh", 0)]],
    )
    _add_excel_sheet(
        wb, "Breakdown",
        ["Label", "Shift_Name", "Window_Start", "Window_End", "Start_KWH", "End_KWH", "Consumption_KWH"],
        [[b.get("label", ""), b.get("shift_name", ""), b.get("start", ""), b.get("end", ""), b.get("start_kwh", ""), b.get("end_kwh", ""), b.get("consumption", "")] for b in (summary.get("bars") or [])],
    )
    _add_excel_sheet(
        wb, "Member Meters",
        ["Plant", "Meter_ID", "Meter_Name", "Start_KWH", "End_KWH", "Consumption_KWH"],
        [[m.get("plant", ""), m.get("meter_id", ""), m.get("meter_name", ""), m.get("start_kwh") if m.get("start_kwh") is not None else "", m.get("end_kwh") if m.get("end_kwh") is not None else "", m.get("consumption") if m.get("consumption") is not None else ""] for m in (summary.get("members") or [])],
    )

    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in str(group_name))
    filename = f"{safe_name}_group_{mode}.xlsx"
    output = io.BytesIO()
    wb.save(output)
    xlsx_data = output.getvalue()
    output.close()

    resp = HttpResponse(
        xlsx_data,
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    resp["Content-Disposition"] = f'attachment; filename="{filename}"'
    return resp
