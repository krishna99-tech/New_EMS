window.gaugeViewMode = false;
window.echartsInstances = window.echartsInstances || {};
window.lastLiveData = null; // Cache last fetched live data for instant gauge toggle
document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const pSelect = document.getElementById("plantSelect");
        if (pSelect) {
            pSelect.focus();
            if (pSelect.showPicker) {
                try { pSelect.showPicker(); } catch (err) { }
            }
        }
    }
});

const plantSelect = document.getElementById("plantSelect");
const meterSelect = document.getElementById("meterSelect");

const cardsContainer =
    document.getElementById("cardsContainer");

const dashboardTitle =
    document.getElementById("dashboardTitle");

const navbar = document.querySelector(".navbar");

const themeToggle = document.getElementById("themeToggle");
const themeIcon = document.getElementById("themeIcon");
const shiftSelect = document.getElementById("shiftSelect");
const fromDateTime = document.getElementById("fromDateTime");
const toDateTime = document.getElementById("toDateTime");
const submitFiltersBtn = document.getElementById("submitFiltersBtn");
const exportCsvBtn = document.getElementById("exportCsvBtn");
const shiftAnalysisToggle = document.getElementById("shiftAnalysisToggle");
const customTimeToggle = document.getElementById("customTimeToggle");
const barGraphToggle = document.getElementById("barGraphToggle");
const shiftDisabledNote = document.getElementById("shiftDisabledNote");
const floatingHomeBtn = document.getElementById("floatingHomeBtn");
const historyFilterPanel = document.getElementById("historyFilterPanel");
const btnPlantLive = document.getElementById("btnPlantLive");
const btnPlantHistory = document.getElementById("btnPlantHistory");
const plantKpiStrip = document.getElementById("plantKpiStrip");
const plantContextBadge = document.getElementById("plantContextBadge");
let plantViewMode = "live";
const moonIcon = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
const sunIcon = '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="4.22" x2="19.78" y2="5.64"></line>';

const plantThemes = {
    "Architecture": {
        primaryColor: "#3b82f6", // Blue
        darkBgGradient: "linear-gradient(135deg, #0f172a 0%, #1e1b4b 50%, #1e293b 100%)",
        lightBgGradient: "linear-gradient(135deg, #f1f5f9 0%, #dbeafe 50%, #e0e7ff 100%)"
    },
    "Lamination": {
        primaryColor: "#06b6d4", // Cyan
        darkBgGradient: "linear-gradient(135deg, #0f172a 0%, #112a2a 50%, #1e293b 100%)",
        lightBgGradient: "linear-gradient(135deg, #f1f5f9 0%, #cffafe 50%, #e0e7ff 100%)"
    },
    "Machining": {
        primaryColor: "#059669", // Purple
        darkBgGradient: "linear-gradient(135deg, #0f172a 0%, #221c35 50%, #1e293b 100%)",
        lightBgGradient: "linear-gradient(135deg, #f1f5f9 0%, #f5f3ff 50%, #e0e7ff 100%)"
    },
    "IG Plant": {
        primaryColor: "#10b981", // Green
        darkBgGradient: "linear-gradient(135deg, #0f172a 0%, #0d221c 50%, #1e293b 100%)",
        lightBgGradient: "linear-gradient(135deg, #f1f5f9 0%, #d1fae5 50%, #e0e7ff 100%)"
    },
    "Foundry": {
        primaryColor: "#f59e0b", // Amber
        darkBgGradient: "linear-gradient(135deg, #0f172a 0%, #2b2211 50%, #1e293b 100%)",
        lightBgGradient: "linear-gradient(135deg, #f1f5f9 0%, #fef3c7 50%, #e0e7ff 100%)"
    }
};
let meterMetaById = {};
let liveEventSource = null;
let pendingStreamRefreshTimer = null;
let streamRefreshInProgress = false;
let lastVisualSignature = "";
let loadDataReqSeq = 0;
let loadBaseReqSeq = 0;
let plantLocations = {};

function buildVisualSignature(payload) {
    if (!payload) return "";
    const sanitizeRow = (row) => {
        if (!row) return row;
        const copy = { ...row };
        delete copy.id;
        return copy;
    };

    if (Array.isArray(payload)) {
        return JSON.stringify(payload.map(sanitizeRow));
    }
    return JSON.stringify(sanitizeRow(payload));
}

function hexToRgba(hex, alpha) {
    const safeHex = (hex || "").replace("#", "");
    if (safeHex.length !== 6) return `rgba(47, 124, 248, ${alpha})`;
    const r = parseInt(safeHex.substring(0, 2), 16);
    const g = parseInt(safeHex.substring(2, 4), 16);
    const b = parseInt(safeHex.substring(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyThemeState() {
    const plant = plantSelect.value;
    const isLightMode = document.body.classList.contains("light-mode");
    const plantTheme = plantThemes[plant];

    if (plantTheme) {
        plantSelect.style.color = plantTheme.primaryColor;
        dashboardTitle.style.color = plantTheme.primaryColor;
        dashboardTitle.style.setProperty("--title-glow", `0 0 15px ${plantTheme.primaryColor}88`);
        navbar?.style.setProperty("--nav-border-bottom-color", plantTheme.primaryColor);

        document.body.style.setProperty("--accent-1", hexToRgba(plantTheme.primaryColor, isLightMode ? 0.13 : 0.25));
        document.body.style.setProperty("--accent-2", hexToRgba(plantTheme.primaryColor, isLightMode ? 0.1 : 0.2));
        document.body.style.setProperty("--accent-primary", plantTheme.primaryColor);
    } else {
        plantSelect.style.color = "inherit";
        dashboardTitle.style.color = "var(--text-main)";
        dashboardTitle.style.removeProperty("--title-glow");
        navbar?.style.setProperty("--nav-border-bottom-color", "transparent");
        document.body.style.removeProperty("--accent-primary");
    }
}

// ================= TIME =================

const iconMap = {
    "Voltage": '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"></path>', // Bolt
    "Current": '<path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>', // Activity
    "Frequency": '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7zm10-3a3 3 0 100 6 3 3 0 000-6z"></path>', // Wave
    "PF": '<path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10zm0-2a8 8 0 100-16 8 8 0 000 16z"></path><path d="M12 8v4l3 3"></path>', // Gauge
    "KW": '<path d="M18.36 6.64a9 9 0 11-12.73 0M12 2v10"></path>', // Power
    "KVA": '<path d="M23 6l-9.5 9.5-5-5L1 18"></path>', // Trending Up
    "Line Voltage": '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"></path>',
    "Line-to-Line Voltage": '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"></path>',
    "Average Voltage": '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"></path>',
    "Voltage Unbalance": '<path d="M3 12h18M12 3v18"></path>',
    "Line Current": '<path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>',
    "Phase-wise Current L1": '<path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>',
    "Phase-wise Current L2": '<path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>',
    "Phase-wise Current L3": '<path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>',
    "Average Current": '<path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>',
    "Neutral Line Current": '<path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>',
    "Active Power kW L1": '<path d="M18.36 6.64a9 9 0 11-12.73 0M12 2v10"></path>',
    "Active Power kW L2": '<path d="M18.36 6.64a9 9 0 11-12.73 0M12 2v10"></path>',
    "Active Power kW L3": '<path d="M18.36 6.64a9 9 0 11-12.73 0M12 2v10"></path>',
    "Cumulative kW": '<path d="M18.36 6.64a9 9 0 11-12.73 0M12 2v10"></path>',
    "Apparent Power kVA L1": '<path d="M23 6l-9.5 9.5-5-5L1 18"></path>',
    "Apparent Power kVA L2": '<path d="M23 6l-9.5 9.5-5-5L1 18"></path>',
    "Apparent Power kVA L3": '<path d="M23 6l-9.5 9.5-5-5L1 18"></path>',
    "Cumulative kVA": '<path d="M23 6l-9.5 9.5-5-5L1 18"></path>',
    "Power Factor": '<path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10zm0-2a8 8 0 100-16 8 8 0 000 16z"></path><path d="M12 8v4l3 3"></path>',
    "Frequency": '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7zm10-3a3 3 0 100 6 3 3 0 000-6z"></path>',
    "kVA Maximum Demand": '<path d="M23 6l-9.5 9.5-5-5L1 18"></path>',
    "Energy Consumption": '<path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"></path>' // Database/Storage
};

/**
 * Helper to generate the HTML for a single parameter card
 */
function getCardHTML(label, value, unit, status, isEnergy = false, meterName = "", overrides = {}) {
    const icon = isEnergy ? iconMap["Energy Consumption"] : (iconMap[label] || iconMap["Voltage"]);
    const cardClass = status !== 'OK' ? 'card-container error-status' : 'card-container';
    const btnClass = status === 'OK' ? 'card-btn status-online' : 'card-btn status-offline';
    const dotColor = status === 'OK' ? 'var(--success)' : 'var(--danger)';
    const btnText = overrides.btnText || (status === 'OK' ? (isEnergy ? 'Operational' : 'Device Online') : 'Check Device');
    const btnHtml = `<span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:${dotColor}; margin-right:6px; box-shadow: 0 0 6px ${dotColor};"></span>${btnText}`;
    const normalizedMeterName = meterName || "Meter";
    const titleLabel = overrides.titleLabel || (isEnergy ? `${normalizedMeterName} - Operational` : `${normalizedMeterName} - Live Data`);
    const displayTitle = overrides.displayTitle || (isEnergy ? 'Energy Consumption' : label);
    const description = overrides.description || (isEnergy ? 'Cumulative meter reading' : 'Real-time monitoring active');

    return `
        <div class="${cardClass}">
            <div class="title-card">
                <p>${titleLabel}</p>
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    ${icon}
                </svg>
            </div>
            <div class="card-content">
                <p class="title">${displayTitle}</p>
                <p class="plain">
                    <span>${value ?? 0}</span>
                    <span>${unit}</span>
                </p>
                <p class="description">${description}</p>
                <button class="${btnClass}">${btnHtml}</button>
            </div>
        </div>`;
}

function updateTime() {
    const el = document.getElementById("currentTime");
    if (!el) return;
    const now = new Date();
    const shiftName = getShiftName(now);
    el.innerText = `${now.toLocaleString()} | ${shiftName}`;
}

// Clock handled by app-shell.js when present; keep fallback for legacy pages
if (!window.EMS) {
    setInterval(updateTime, 1000);
    updateTime();
}

function getShiftName(dt) {
    const hour = dt.getHours();
    if (hour >= 6 && hour < 14) return "Shift A";
    if (hour >= 14 && hour < 22) return "Shift B";
    return "Shift C";
}

function toLocalInputValue(dt, isDateOnly = false) {
    const pad = n => String(n).padStart(2, "0");
    const dateStr = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
    if (isDateOnly) return dateStr;
    return `${dateStr}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function setDefaultDateRange(force = false) {
    if (!fromDateTime || !toDateTime) return;
    if (!force && fromDateTime.value && toDateTime.value) return;

    const isDateOnly = shiftAnalysisToggle.checked;
    const now = new Date();
    const today6 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 6, 0, 0);
    if (now < today6) {
        today6.setDate(today6.getDate() - 1);
    }
    const start = new Date(today6);
    start.setDate(start.getDate() - 1);
    const end = new Date(today6);
    if (force || !fromDateTime.value) {
        fromDateTime.value = toLocalInputValue(start, isDateOnly);
    }
    if (force || !toDateTime.value) {
        toDateTime.value = toLocalInputValue(end, isDateOnly);
    }
}

function updateInsightCardsMeta(_extra = {}) { }

function setPlantViewMode(mode) {
    plantViewMode = mode;
    btnPlantLive?.classList.toggle("active-view-btn", mode === "live");
    btnPlantHistory?.classList.toggle("active-view-btn", mode === "history");
    if (historyFilterPanel) {
        historyFilterPanel.style.display = mode === "history" ? "block" : "none";
    }
    if (gaugeToggleContainer) {
        gaugeToggleContainer.style.display = mode === "live" ? "flex" : "none";
    }
    if (!plantSelect?.value || !meterSelect?.value) return;
    lastVisualSignature = "";
    if (mode === "history") {
        closeLiveStream();
        syncShiftUiForMeter();
        if (!shiftAnalysisToggle.checked && !customTimeToggle.checked && !barGraphToggle.checked) {
            shiftAnalysisToggle.checked = true;
            syncShiftUiForMeter();
            setDefaultDateRange();
        }
        loadData();
    } else {
        closeLiveStream();
        setupLiveStream();
        loadBaseCardsOnMeterSelection();
    }
}

async function updatePlantKpis(plant) {
    if (!plantKpiStrip) return;
    if (!plant) {
        plantKpiStrip.innerHTML = "";
        return;
    }
    try {
        const res = await fetch(`/api/latest?plant=${encodeURIComponent(plant)}`);
        if (!res.ok) throw new Error("latest failed");
        const rows = await res.json();
        const online = rows.filter(r => r.status === "OK").length;
        const incomer = rows.find(r => r.meter_type === "incomer");
        const totalKw = rows.reduce((s, r) => s + (parseFloat(r.kw) || 0), 0);
        plantKpiStrip.innerHTML = `
            <div class="card premium-card kpi-card"><label>Meters</label><div class="kpi-value">${rows.length}</div><span class="kpi-unit">${online} online</span></div>
            <div class="card premium-card kpi-card"><label>Plant Load</label><div class="kpi-value">${totalKw.toFixed(1)}</div><span class="kpi-unit">kW (sum)</span></div>
            <div class="card premium-card kpi-card"><label>Incomer kWh</label><div class="kpi-value">${incomer ? (parseFloat(incomer.kwh) || 0).toFixed(1) : "—"}</div><span class="kpi-unit">register reading</span></div>
            <div class="card premium-card kpi-card"><label>View Mode</label><div class="kpi-value" style="font-size:1rem;">${plantViewMode === "live" ? "Live" : "History"}</div><span class="kpi-unit">monitoring</span></div>
        `;
    } catch {
        plantKpiStrip.innerHTML = "";
    }
}

function renderPlantGridLanding(plants) {
    const grid = document.getElementById("plantGridLanding");
    if (!grid) return;
    if (!plants.length) {
        grid.innerHTML = "";
        return;
    }
    grid.innerHTML = plants.map(p => {
        const color = plantThemes[p]?.primaryColor || "var(--accent-primary)";
        return `<button type="button" class="glass-card plant-pick-card" data-plant="${p}" style="--plant-color: ${color}">
            <div class="plant-card-icon">
                <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path></svg>
            </div>
            <div class="plant-card-content">
                <h4>${p}</h4>
                <p>Live monitoring &amp; shift analysis</p>
                <div class="plant-card-action">View Dashboard <span>→</span></div>
            </div>
        </button>`;
    }).join("");
    grid.querySelectorAll(".plant-pick-card").forEach(btn => {
        btn.addEventListener("click", () => {
            plantSelect.value = btn.dataset.plant;
            plantSelect.dispatchEvent(new Event("change"));
        });
    });
}

function exportCsv() {
    if (exportCsvBtn?.disabled) {
        cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>Export is disabled when Shift Analysis controls are blocked.</div>`;
        return;
    }

    const plant = plantSelect.value;
    const meter = meterSelect.value;
    const fromValue = fromDateTime.value;
    const toValue = toDateTime.value;

    if (!plant || !meter) {
        cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>Please select Plant and Meter before exporting CSV.</div>`;
        return;
    }
    if (!fromValue || !toValue) {
        cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>Please select both From and To date-time before exporting CSV.</div>`;
        return;
    }

    const fromTs = new Date(fromValue).getTime();
    const toTs = new Date(toValue).getTime();
    if (Number.isNaN(fromTs) || Number.isNaN(toTs) || toTs <= fromTs) {
        cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>Invalid range: To date-time must be greater than From date-time.</div>`;
        return;
    }

    const shiftAnalysisEnabled = shiftAnalysisToggle.checked && !shiftSelect.disabled;
    const selectedShift = shiftSelect.value || "all";
    const url = `/export_csv?plant=${encodeURIComponent(plant)}&meter=${encodeURIComponent(meter)}&from_dt=${encodeURIComponent(fromValue)}&to_dt=${encodeURIComponent(toValue)}&shift_analysis=${encodeURIComponent(shiftAnalysisEnabled)}&shift=${encodeURIComponent(selectedShift)}`;
    const exportBtn = document.getElementById("exportCsvBtn");
    if (window.EMS?.downloadWithLoading) {
        window.EMS.downloadWithLoading(exportBtn, url, `${plant}_export.xlsx`);
    } else {
        window.open(url, "_blank");
    }
}

function closeLiveStream() {
    if (liveEventSource) {
        liveEventSource.close();
        liveEventSource = null;
    }
}

function scheduleRefreshFromStream() {
    if (pendingStreamRefreshTimer) return;
    pendingStreamRefreshTimer = setTimeout(async () => {
        pendingStreamRefreshTimer = null;
        if (streamRefreshInProgress) return;
        streamRefreshInProgress = true;
        try {
            if (!plantSelect.value || !meterSelect.value) return;
            if (plantViewMode === "history") return;
            const selectedMeta = meterMetaById[meterSelect.value];
            // If custom time is active, the range is fixed, no need to live-refresh and flash the screen.
            if (customTimeToggle.checked) return;

            // If shift analysis is active, re-run loadData() to keep the user's range results.
            if (shiftAnalysisToggle.checked) {
                await loadData();
                return;
            }
            await loadBaseCardsOnMeterSelection();
        } catch (_e) {
            // no-op: stream should continue even if one refresh fails
        } finally {
            streamRefreshInProgress = false;
        }
    }, 300);
}

function getIncomerParams(data) {
    return [
        ["Line Voltage", data.line_voltage ?? data.volt, "V"],
        ["Line-to-Line Voltage", data.line_to_line_voltage ?? data.volt, "V"],
        ["Average Voltage", data.avg_voltage ?? data.volt, "V"],
        ["Voltage Unbalance", data.voltage_unbalance, "%"],
        ["Line Current", data.line_current ?? data.curr, "A"],
        ["Phase-wise Current L1", data.current_l1, "A"],
        ["Phase-wise Current L2", data.current_l2, "A"],
        ["Phase-wise Current L3", data.current_l3, "A"],
        ["Average Current", data.avg_current ?? data.curr, "A"],
        ["Neutral Line Current", data.neutral_line_current, "A"],
        ["Active Power kW L1", data.kw_l1, "kW"],
        ["Active Power kW L2", data.kw_l2, "kW"],
        ["Active Power kW L3", data.kw_l3, "kW"],
        ["Cumulative kW", data.kw_total ?? data.kw, "kW"],
        ["Apparent Power kVA L1", data.kva_l1, "kVA"],
        ["Apparent Power kVA L2", data.kva_l2, "kVA"],
        ["Apparent Power kVA L3", data.kva_l3, "kVA"],
        ["Cumulative kVA", data.kva_total ?? data.kva, "kVA"],
        ["Power Factor", data.pf, ""],
        ["Frequency", data.freq, "Hz"],
        ["kVA Maximum Demand", data.kva_max_demand, "kVA"]
    ];
}

function applyLiveUpdateWithoutRerender(row) {
    if (!row || barGraphToggle.checked || shiftAnalysisToggle.checked || customTimeToggle.checked || meterSelect.value === "all") return false;
    const selectedMeta = meterMetaById[meterSelect.value];
    if (selectedMeta && selectedMeta.type === "submeter") {
        // Single submeter card is yesterday snapshot mode; do not live-update it.
        return false;
    }
    const cardContents = cardsContainer.querySelectorAll(".card-content");
    if (!cardContents.length) return false;

    const byTitle = {};
    cardContents.forEach(card => {
        const t = card.querySelector(".title")?.textContent?.trim();
        if (t) byTitle[t] = card;
    });

    if (row.meter_type === "submeter") {
        const energyCard = byTitle["Energy Consumption"] || byTitle["Energy"];
        if (!energyCard) return false;
        const spans = energyCard.querySelectorAll(".plain span");
        if (spans[0]) spans[0].textContent = `${row.kwh ?? 0}`;
        if (spans[1]) spans[1].textContent = "kWh";
    } else if (row.meter_type === "incomer") {
        getIncomerParams(row).forEach(([label, value, unit]) => {
            const card = byTitle[label];
            if (!card) return;
            const spans = card.querySelectorAll(".plain span");
            if (spans[0]) spans[0].textContent = `${value ?? 0}`;
            if (spans[1]) spans[1].textContent = unit;
        });
    } else {
        return false;
    }

    const timeNode = cardsContainer.querySelector(".last-updated-info p");
    if (timeNode) timeNode.textContent = `Last Updated: ${row.timestamp || "-"}`;
    return true;
}

function renderPlantLiveStatus(statusInfo) {
    const badge = document.getElementById("liveStatus");
    if (!badge) return;
    badge.style.display = "inline-flex";
    badge.classList.remove("state-live", "state-gateway", "state-offline");

    const state = statusInfo?.state || "offline";
    const labelEl = document.getElementById("liveStatusLabel");
    let text = "Offline";
    if (state === "live") {
        badge.classList.add("state-live");
        text = "Live";
    } else if (state === "gateway_only") {
        badge.classList.add("state-gateway");
        text = "Gateway Only";
    } else {
        badge.classList.add("state-offline");
        text = "Offline";
    }

    if (labelEl) {
        labelEl.textContent = text;
    } else {
        badge.innerHTML = `<span class="status-icon"></span> <span id="liveStatusLabel">${text}</span>`;
    }

    if (statusInfo?.last_seen) {
        const agoText = statusInfo.seconds_ago != null ? ` (${statusInfo.seconds_ago}s ago)` : "";
        badge.title = `Gateway last seen: ${statusInfo.last_seen}${agoText} | Meters OK: ${statusInfo.meters_ok}/${statusInfo.meter_count}`;
    } else {
        badge.title = "No gateway heartbeat recorded for this plant";
    }
}

async function refreshPlantLiveStatus(plant) {
    if (!plant) return;
    try {
        const res = await fetch(`/api/plant_status?plant=${encodeURIComponent(plant)}`);
        if (res.ok) {
            const info = await res.json();
            renderPlantLiveStatus(info);
        }
    } catch (_e) {
        // ignore transient network errors
    }
}

function setupLiveStream() {
    closeLiveStream();
    const plant = plantSelect.value;
    const meter = meterSelect.value;
    if (!plant || !meter) return;

    const streamUrl = `/api/stream_latest?plant=${encodeURIComponent(plant)}&meter=${encodeURIComponent(meter)}`;
    liveEventSource = new EventSource(streamUrl);

    liveEventSource.addEventListener("latest", async (event) => {
        try {
            const payload = JSON.parse(event.data || "{}");
            if (payload.plant_status) {
                renderPlantLiveStatus(payload.plant_status);
            }
            const rows = Array.isArray(payload.rows) ? payload.rows : [];
            if (rows.length === 1 && applyLiveUpdateWithoutRerender(rows[0])) {
                return;
            }
        } catch (_e) {
            // Fall back to existing refresh flow
        }
        scheduleRefreshFromStream();
    });

    liveEventSource.addEventListener("error", () => {
        // Browser auto-reconnects EventSource by default.
    });
}



function renderLiveOnlyNotice(message) {
    const notice = document.createElement("div");
    notice.style.gridColumn = "1 / -1";
    notice.className = "last-updated-info";
    notice.innerHTML = `<p>${message}</p>`;
    cardsContainer.appendChild(notice);
}

function syncShiftUiForMeter() {
    const meter = meterSelect.value;
    if (!meter) {
        shiftAnalysisToggle.checked = false;
        shiftAnalysisToggle.disabled = true;
        customTimeToggle.checked = false;
        customTimeToggle.disabled = true;
        barGraphToggle.checked = false;
        barGraphToggle.disabled = true;
        shiftAnalysisToggle.closest(".tick-card")?.classList.add("disabled-control");
        customTimeToggle.closest(".tick-card")?.classList.add("disabled-control");
        barGraphToggle.closest(".tick-card")?.classList.add("disabled-control");

        shiftSelect.disabled = true;
        fromDateTime.disabled = true;
        toDateTime.disabled = true;
        submitFiltersBtn.disabled = true;
        exportCsvBtn.disabled = true;
        shiftSelect.closest(".select-card")?.classList.toggle("disabled-control", true);
        fromDateTime.closest(".select-card")?.classList.toggle("disabled-control", true);
        toDateTime.closest(".select-card")?.classList.toggle("disabled-control", true);
        submitFiltersBtn.classList.toggle("disabled-control", true);
        exportCsvBtn.classList.toggle("disabled-control", true);

        shiftDisabledNote.textContent = "Please select a meter to enable shift analysis and export controls.";
        shiftDisabledNote.style.display = "block";
        return;
    }

    if (meter === "all") {
        shiftAnalysisToggle.checked = false;
        shiftAnalysisToggle.disabled = true;
        customTimeToggle.checked = false;
        customTimeToggle.disabled = true;
        barGraphToggle.checked = false;
        barGraphToggle.disabled = true;
        shiftAnalysisToggle.closest(".tick-card")?.classList.add("disabled-control");
        customTimeToggle.closest(".tick-card")?.classList.add("disabled-control");
        barGraphToggle.closest(".tick-card")?.classList.add("disabled-control");

        shiftSelect.disabled = true;
        fromDateTime.disabled = true;
        toDateTime.disabled = true;
        submitFiltersBtn.disabled = true;
        exportCsvBtn.disabled = true;
        shiftSelect.closest(".select-card")?.classList.toggle("disabled-control", true);
        fromDateTime.closest(".select-card")?.classList.toggle("disabled-control", true);
        toDateTime.closest(".select-card")?.classList.toggle("disabled-control", true);
        submitFiltersBtn.classList.toggle("disabled-control", true);
        exportCsvBtn.classList.toggle("disabled-control", true);

        shiftDisabledNote.textContent = "All Devices is live-only. Shift analysis, Custom Time, and bar graphs are disabled.";
        shiftDisabledNote.style.display = "block";
        return;
    }

    shiftAnalysisToggle.disabled = false;
    customTimeToggle.disabled = false;
    barGraphToggle.disabled = false;
    shiftAnalysisToggle.closest(".tick-card")?.classList.remove("disabled-control");
    customTimeToggle.closest(".tick-card")?.classList.remove("disabled-control");
    barGraphToggle.closest(".tick-card")?.classList.remove("disabled-control");
    const rangeModeEnabled = shiftAnalysisToggle.checked || customTimeToggle.checked || barGraphToggle.checked;
    const shiftDropdownEnabled = (shiftAnalysisToggle.checked || barGraphToggle.checked) && !customTimeToggle.checked;

    shiftSelect.disabled = !shiftDropdownEnabled;
    fromDateTime.disabled = !rangeModeEnabled;
    toDateTime.disabled = !rangeModeEnabled;
    submitFiltersBtn.disabled = !rangeModeEnabled;
    exportCsvBtn.disabled = !rangeModeEnabled;

    shiftSelect.closest(".select-card")?.classList.toggle("disabled-control", !shiftDropdownEnabled);
    fromDateTime.closest(".select-card")?.classList.toggle("disabled-control", !rangeModeEnabled);
    toDateTime.closest(".select-card")?.classList.toggle("disabled-control", !rangeModeEnabled);
    submitFiltersBtn.classList.toggle("disabled-control", !rangeModeEnabled);
    exportCsvBtn.classList.toggle("disabled-control", !rangeModeEnabled);

    const targetType = shiftAnalysisToggle.checked ? "date" : "datetime-local";
    if (window.EMSFilters) {
        window.EMSFilters.setInputTypePreservingDate(fromDateTime, targetType, "06:00");
        window.EMSFilters.setInputTypePreservingDate(toDateTime, targetType, "06:00");
    } else {
        fromDateTime.type = targetType;
        toDateTime.type = targetType;
    }
    shiftDisabledNote.style.display = "none";
}

function syncFloatingHomeBtn() {
    const landingView = document.getElementById("landingView");
    const showButton = !!(landingView && landingView.style.display === "none");
    if (floatingHomeBtn) {
        floatingHomeBtn.style.display = showButton ? "flex" : "none";
    }
}

// ================= LOAD PLANTS =================

async function loadPlants() {
    let detailedPlants = [];
    try {
        const res = await fetch("/api/plants_detailed");
        if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data)) detailedPlants = data;
        }
    } catch (e) {
        console.error("Failed to fetch detailed plants:", e);
    }

    if (detailedPlants.length === 0) {
        try {
            const fallbackRes = await fetch("/api/plants");
            if (fallbackRes.ok) {
                const names = await fallbackRes.json();
                if (Array.isArray(names)) {
                    detailedPlants = names.map(name => ({ name, location_name: null }));
                }
            }
        } catch (e) {
            console.error("Failed to fetch fallback plants:", e);
        }
    }

    const plants = [];
    detailedPlants.forEach(dp => {
        plantLocations[dp.name] = dp.location_name;
        plants.push(dp.name);
    });

    const locationFilterContainer = document.getElementById("locationFilterContainer");
    const locationFilterSelect = document.getElementById("locationFilterSelect");
    const landingPlantSelect = document.getElementById("landingPlantSelect");

    // Discover unique locations
    const locations = [...new Set(detailedPlants.map(dp => dp.location_name).filter(Boolean))].sort();
    const hasUnassigned = detailedPlants.some(dp => !dp.location_name);

    if (locationFilterContainer && locationFilterSelect && locations.length > 0) {
        locationFilterContainer.style.display = "block";
        locationFilterSelect.innerHTML = `<option value="all">All Locations (${locations.length})</option>`;
        
        locations.forEach(loc => {
            const count = detailedPlants.filter(dp => dp.location_name === loc).length;
            const opt = document.createElement("option");
            opt.value = loc;
            opt.textContent = `📍 ${loc} (${count})`;
            locationFilterSelect.appendChild(opt);
        });

        if (hasUnassigned && locations.length > 0) {
            const unassignedCount = detailedPlants.filter(dp => !dp.location_name).length;
            const opt = document.createElement("option");
            opt.value = "__unassigned__";
            opt.textContent = `Other / Unassigned (${unassignedCount})`;
            locationFilterSelect.appendChild(opt);
        }

        locationFilterSelect.onchange = () => {
            populatePlantSelect(locationFilterSelect.value);
            if (typeof populateLandingGroupSelect === "function") {
                populateLandingGroupSelect(locationFilterSelect.value);
            }
        };
    }

    function createPlantOption(p) {
        const option = document.createElement("option");
        option.value = p;
        const theme = plantThemes[p];
        if (theme) {
            option.innerHTML = `&#9679; ${p}`;
            option.style.color = theme.primaryColor;
        } else {
            option.innerHTML = `&#9679; ${p}`;
            option.style.color = "#059669";
        }
        return option;
    }

    function populatePlantSelect(filterLocation = "all") {
        const targets = [plantSelect, landingPlantSelect].filter(Boolean);
        targets.forEach(sel => {
            const currentVal = sel.value;
            sel.innerHTML = '<option value="">Choose a plant...</option>';

            if (filterLocation === "all") {
                // Group by location using optgroups
                if (locations.length > 0) {
                    locations.forEach(loc => {
                        const locPlants = detailedPlants.filter(dp => dp.location_name === loc);
                        if (locPlants.length > 0) {
                            const group = document.createElement("optgroup");
                            group.label = `📍 ${loc}`;
                            locPlants.forEach(dp => group.appendChild(createPlantOption(dp.name)));
                            sel.appendChild(group);
                        }
                    });

                    const unassigned = detailedPlants.filter(dp => !dp.location_name);
                    if (unassigned.length > 0) {
                        const group = document.createElement("optgroup");
                        group.label = "📍 General / Unassigned";
                        unassigned.forEach(dp => group.appendChild(createPlantOption(dp.name)));
                        sel.appendChild(group);
                    }
                } else {
                    plants.forEach(p => sel.appendChild(createPlantOption(p)));
                }
            } else {
                // Specific location selected
                const filtered = detailedPlants.filter(dp => {
                    if (filterLocation === "__unassigned__") return !dp.location_name;
                    return dp.location_name === filterLocation;
                });
                filtered.forEach(dp => sel.appendChild(createPlantOption(dp.name)));
            }

            if (currentVal && Array.from(sel.options).some(o => o.value === currentVal)) {
                sel.value = currentVal;
            }
        });
    }

    populatePlantSelect("all");

    if (landingPlantSelect) {
        landingPlantSelect.addEventListener('change', (e) => {
            if (e.target.value) {
                window.location.href = `/dashboard/${encodeURIComponent(e.target.value)}`;
            }
        });
    }
    renderPlantGridLanding(plants);
}

// ================= LOAD METERS =================

async function loadMeters(plant) {

    meterSelect.innerHTML =
        `<option value="">Select Meter</option>`;
    meterMetaById = {};

    const res =
        await fetch(`/api/meters?plant=${plant}`);

    const meters = await res.json();

    meters.forEach(m => {

        const option = document.createElement("option");

        option.value = m.id;
        option.textContent = m.name;
        meterMetaById[m.id] = m;

        meterSelect.appendChild(option);
    });

    // Add "All Devices" option
    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = "All Devices (Excluding Main Incomer)";
    meterSelect.appendChild(allOption);
}

// ================= BAR CHART HELPER =================

let globalEChartIdCounter = 0;

function getBarChartHTML(title, dataPoints, isFullWidth = false) {
    if (!dataPoints || dataPoints.length === 0) {
        const containerStyle = isFullWidth ? 'style="grid-column: 1 / -1; width: 100%;"' : '';
        return `<div class="graph-container" ${containerStyle}>
            <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; padding:48px 20px; color:var(--text-sub); text-align:center;">
                <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.35; margin-bottom:14px;"><rect x="3" y="12" width="4" height="8" rx="1"/><rect x="9" y="8" width="4" height="12" rx="1"/><rect x="15" y="4" width="4" height="16" rx="1"/></svg>
                <p style="margin:0 0 4px; font-size:0.95rem; font-weight:600; color:var(--text-main);">No Data Available</p>
                <p style="margin:0; font-size:0.82rem;">No readings found for the selected range or shift.</p>
            </div>
        </div>`;
    }

    const safePoints = dataPoints.map(p => ({
        label: p.label,
        value: Number(p.value) || 0,
        unit: p.unit || ""
    }));
    const rawMax = Math.max(...safePoints.map(b => b.value), 0);
    
    // ── Nice Y-axis calculation ──
    // Calculate a clean, rounded axis max and evenly-spaced tick values
    function niceNumber(range, round) {
        const exp = Math.floor(Math.log10(range));
        const f = range / Math.pow(10, exp);
        let nf;
        if (round) {
            if (f < 1.5) nf = 1;
            else if (f < 3) nf = 2;
            else if (f < 7) nf = 5;
            else nf = 10;
        } else {
            if (f <= 1) nf = 1;
            else if (f <= 2) nf = 2;
            else if (f <= 5) nf = 5;
            else nf = 10;
        }
        return nf * Math.pow(10, exp);
    }
    
    const NUM_TICKS = 5;
    const niceRange = niceNumber(rawMax <= 0 ? 1 : rawMax, false);
    const tickSpacing = niceNumber(niceRange / (NUM_TICKS - 1), true);
    const axisMax = tickSpacing * (NUM_TICKS - 1);
    
    // Build tick labels from axisMax down to 0
    const tickValues = [];
    for (let i = NUM_TICKS - 1; i >= 0; i--) {
        tickValues.push(tickSpacing * i);
    }
    
    const formatNum = n => (n >= 100 ? Math.round(n).toString() : n.toFixed(2).replace(/\.00$/, ""));
    const yAxisHtml = tickValues.map(v => `<span>${formatNum(v)}</span>`).join("");

    const barsHtml = safePoints.map(b => {
        const percent = Math.max(0, Math.min(100, (b.value / axisMax) * 100));
        return `
        <div class="industrial-bar-wrap">
            <div class="industrial-bar-value">${formatNum(b.value)} ${b.unit}</div>
            <div class="industrial-bar-track">
                <div class="industrial-bar-fill" style="height:${percent}%"></div>
            </div>
            <div class="industrial-bar-label" title="${b.label}">${b.label}</div>
        </div>`;
    }).join("");

    const containerStyle = isFullWidth ? 'style="grid-column: 1 / -1; width: 100%;"' : '';
    const chartId = `echart-history-${++globalEChartIdCounter}`;
    const dataStr = JSON.stringify(safePoints).replace(/"/g, '&quot;');
    const isLine = window.lineChartMode === true;

    return `
    <div class="graph-container echart-wrapper" ${containerStyle}>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; margin-top: 4px;">
            <h4 class="graph-title" style="margin: 0;">${title}</h4>
            <div style="display: flex; align-items: center; gap: 8px;">
                <button onclick="downloadPlantPdf(this)" class="btn-download-pdf" style="background:var(--bg-sub); border:1px solid var(--border-color); border-radius:6px; padding:6px 10px; cursor:pointer; color:var(--text-main); display:flex; align-items:center; gap:6px; font-size:0.8rem; font-weight:600; transition:all 0.2s; margin-right: 12px;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg> Download PDF
                </button>
                <div class="chart-type-icons" style="display: flex; gap: 4px; background: var(--bg-sub); padding: 4px; border-radius: 6px; border: 1px solid var(--border-color);">
                    <div title="Bar Chart" class="chart-icon bar-icon" style="cursor: pointer; padding: 4px; border-radius: 4px; color: ${!isLine ? 'var(--text-main)' : 'var(--text-sub)'}; background: ${!isLine ? 'var(--border-color)' : 'transparent'};" onclick="switchPlantChartType(this, 'bar')">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>
                    </div>
                    <div title="Line Chart" class="chart-icon line-icon" style="cursor: pointer; padding: 4px; border-radius: 4px; color: ${isLine ? 'var(--text-main)' : 'var(--text-sub)'}; background: ${isLine ? 'var(--border-color)' : 'transparent'};" onclick="switchPlantChartType(this, 'line')">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
                    </div>
                </div>
            </div>
        </div>
        
        <div class="industrial-chart-shell css-bar-chart" style="${isLine ? 'display: none;' : ''}">
            <div class="industrial-y-axis">
                ${yAxisHtml}
            </div>
            <div class="industrial-plot-area">
                <div class="industrial-grid-lines"></div>
                <div class="industrial-bars">
                    ${barsHtml}
                </div>
            </div>
        </div>
        
        <div class="industrial-chart-shell echart-line-chart" style="padding: 10px; ${isLine ? '' : 'display: none;'}">
            <div id="${chartId}" class="echart-container" data-title="${title}" data-points="${dataStr}" style="width: 100%; height: 300px;"></div>
        </div>
    </div>`;
}

function initEChartsInDOM() {
    const containers = document.querySelectorAll('.echart-container:not(.initialized)');
    containers.forEach(container => {
        container.classList.add('initialized');
        const rawData = container.getAttribute('data-points');
        if (!rawData) return;

        const dataPoints = JSON.parse(rawData);
        const xAxisData = dataPoints.map(p => p.label);
        const seriesData = dataPoints.map(p => ({
            value: p.value,
            unit: p.unit
        }));

        const chart = echarts.init(container);

        const option = {
            tooltip: {
                trigger: 'axis',
                formatter: function (params) {
                    const p = params[0];
                    const unit = p.data.unit || '';
                    return `<strong>${p.name}</strong><br/>${p.marker} ${p.value} ${unit}`;
                }
            },
            grid: { left: '3%', right: '4%', bottom: '3%', top: '8%', containLabel: true },
            xAxis: {
                type: 'category',
                data: xAxisData,
                axisLabel: { color: 'var(--text-sub)' }
            },
            yAxis: {
                type: 'value',
                axisLabel: { color: 'var(--text-sub)' },
                splitLine: { lineStyle: { color: 'var(--border-color)', type: 'dashed', opacity: 0.5 } }
            },
            series: [
                {
                    data: seriesData,
                    type: 'line',
                    itemStyle: { color: '#10b981' },
                    areaStyle: {
                        color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                            { offset: 0, color: 'rgba(16, 185, 129, 0.4)' },
                            { offset: 1, color: 'rgba(16, 185, 129, 0)' }
                        ])
                    },
                    smooth: true,
                    label: {
                        show: true,
                        position: 'top',
                        formatter: function (p) { return p.value + (p.data.unit ? ' ' + p.data.unit : ''); },
                        color: 'var(--text-main)',
                        fontSize: 11
                    }
                }
            ]
        };
        chart.setOption(option);

        // Handle window resize
        window.addEventListener('resize', () => chart.resize());
    });
}

function switchPlantChartType(iconBtn, type) {
    window.lineChartMode = (type === 'line');

    // Update all initialized charts on the page dynamically
    document.querySelectorAll('.echart-wrapper').forEach(wrapper => {
        const cssChart = wrapper.querySelector('.css-bar-chart');
        const echartShell = wrapper.querySelector('.echart-line-chart');
        if (cssChart && echartShell) {
            if (window.lineChartMode) {
                cssChart.style.display = 'none';
                echartShell.style.display = 'block';
                // Trigger resize to fix EChart rendering in previously hidden div
                const chartContainer = echartShell.querySelector('.echart-container');
                if (chartContainer) {
                    const chartInstance = echarts.getInstanceByDom(chartContainer);
                    if (chartInstance) chartInstance.resize();
                }
            } else {
                cssChart.style.display = 'flex'; // Or whatever default display is
                echartShell.style.display = 'none';
            }
        }
    });

    // Update all toggle icon styles
    document.querySelectorAll('.chart-type-icons').forEach(group => {
        const barIcon = group.querySelector('.bar-icon');
        const lineIcon = group.querySelector('.line-icon');

        if (window.lineChartMode) {
            barIcon.style.color = 'var(--text-sub)';
            barIcon.style.background = 'transparent';
            lineIcon.style.color = 'var(--text-main)';
            lineIcon.style.background = 'var(--border-color)';
        } else {
            barIcon.style.color = 'var(--text-main)';
            barIcon.style.background = 'var(--border-color)';
            lineIcon.style.color = 'var(--text-sub)';
            lineIcon.style.background = 'transparent';
        }
    });
}

async function downloadPlantPdf(btnElement) {
    // Find the container for this specific chart
    const wrapper = btnElement.closest('.echart-wrapper');
    const chartContainer = wrapper.querySelector('.echart-container');
    const isLine = window.lineChartMode === true;

    btnElement.innerHTML = "Generating...";
    btnElement.disabled = true;

    let chartImage = "";

    if (isLine) {
        const chartInstance = echarts.getInstanceByDom(chartContainer);
        if (!chartInstance) {
            alert("Chart is not fully loaded yet.");
            btnElement.disabled = false;
            return;
        }
        chartImage = chartInstance.getDataURL({
            type: 'png',
            pixelRatio: 2,
            backgroundColor: '#ffffff'
        });
    } else {
        const cssBarChart = wrapper.querySelector('.css-bar-chart');
        if (!cssBarChart) {
            alert("Bar chart not found.");
            btnElement.disabled = false;
            return;
        }
        try {
            // Give html2canvas a white background to prevent transparent black box
            const canvas = await html2canvas(cssBarChart, {
                backgroundColor: '#ffffff',
                scale: 2
            });
            chartImage = canvas.toDataURL("image/png");
        } catch (err) {
            console.error(err);
            alert("Failed to capture Bar chart screenshot.");
            btnElement.disabled = false;
            return;
        }
    }

    // Get metadata from DOM/State
    const title = chartContainer.getAttribute('data-title') || "Meter Analysis";
    const dataPointsRaw = JSON.parse(chartContainer.getAttribute('data-points') || "[]");
    const dataPoints = dataPointsRaw.map(p => ({
        label: p.label,
        value: parseFloat(p.value) || 0
    }));

    const shiftEl = document.getElementById("shiftSelect");
    const selectedShift = shiftEl ? shiftEl.options[shiftEl.selectedIndex].text : "All Shifts";

    const plantKey = plantSelect && plantSelect.value ? plantSelect.value : "";
    const plantName = plantSelect && plantSelect.options[plantSelect.selectedIndex] ? plantSelect.options[plantSelect.selectedIndex].text : "Plant";
    const meterName = meterSelect && meterSelect.options[meterSelect.selectedIndex] ? meterSelect.options[meterSelect.selectedIndex].text : "Meter";
    const locationName = (plantLocations && plantLocations[plantKey]) ? plantLocations[plantKey] : "";

    let from_dt = fromDateTime ? fromDateTime.value : "";
    let to_dt = toDateTime ? toDateTime.value : "";

    const payload = {
        meter_name: meterName,
        plant_name: plantName,
        location: locationName,
        shift: selectedShift,
        start_date: from_dt,
        end_date: to_dt,
        chart_image: chartImage,
        data_points: dataPoints
    };

    fetch('/api/reports/download_plant_chart_pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload)
    })
        .then(response => {
            if (!response.ok) throw new Error("Failed to generate PDF");
            return response.blob();
        })
        .then(blob => {
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            // Generate a timestamp for the filename
            const now = new Date();
            const timeStr = now.getFullYear().toString() +
                (now.getMonth() + 1).toString().padStart(2, '0') +
                now.getDate().toString().padStart(2, '0') + "_" +
                now.getHours().toString().padStart(2, '0') +
                now.getMinutes().toString().padStart(2, '0') +
                now.getSeconds().toString().padStart(2, '0');
            a.download = `${meterName}_Analysis_${timeStr}.pdf`.replace(/\s+/g, '_');
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
        })
        .catch(err => {
            console.error(err);
            alert("Failed to generate PDF: " + err.message);
        })
        .finally(() => {
            btnElement.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg> Download PDF`;
            btnElement.disabled = false;
        });
}


function getTableHTML(title, dataPoints, isFullWidth, isCustom = false, isAllShifts = false) {
    if (!dataPoints || dataPoints.length === 0) {
        const containerStyle = isFullWidth ? 'style="grid-column: 1 / -1; width: 100%;"' : '';
        return `<div class="graph-container" ${containerStyle}>
            <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; padding:48px 20px; color:var(--text-sub); text-align:center;">
                <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.35; margin-bottom:14px;"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/></svg>
                <p style="margin:0 0 4px; font-size:0.95rem; font-weight:600; color:var(--text-main);">No Data Available</p>
                <p style="margin:0; font-size:0.82rem;">No readings found for the selected date/shift range.</p>
            </div>
        </div>`;
    }

    const rowsHtml = dataPoints.map(p => {
        const startVal = p.start_kwh !== undefined && p.start_kwh !== null ? p.start_kwh.toFixed(2) : "N/A";
        const endVal = p.end_kwh !== undefined && p.end_kwh !== null ? p.end_kwh.toFixed(2) : "N/A";
        return `
            <tr style="border-bottom: 1px solid var(--border-color);">
                <td style="padding: 8px;">${p.label}</td>
                <td style="padding: 8px;">${startVal}</td>
                <td style="padding: 8px;">${endVal}</td>
                <td style="padding: 8px;">${p.value} ${p.unit || 'kWh'}</td>
            </tr>
        `;
    }).join("");

    const totalConsumption = dataPoints.reduce((sum, p) => sum + (Number(p.value) || 0), 0);
    const totalRowHtml = dataPoints.length > 1 ? `
        <tr style="border-top: 2px solid var(--border-color); font-weight: bold;">
            <td style="padding: 8px;" colspan="3">Total</td>
            <td style="padding: 8px;">${totalConsumption.toFixed(2)} ${dataPoints[0]?.unit || 'kWh'}</td>
        </tr>
    ` : "";

    const containerStyle = isFullWidth ? 'style="grid-column: 1 / -1; width: 100%;"' : '';

    return `
    <div class="graph-container" ${containerStyle}>
        <h4 class="graph-title">${title}</h4>
        <div class="table-container" style="overflow-x: auto;">
            <table style="width: 100%; border-collapse: collapse; text-align: left; color: var(--text-main);">
                <thead>
                    <tr style="border-bottom: 2px solid var(--border-color);">
                        <th style="padding: 8px;">${isCustom ? 'Time Range' : (isAllShifts ? 'Date' : 'Date / Shift')}</th>
                        <th style="padding: 8px;">${isCustom ? 'Start Reading' : (isAllShifts ? 'Day Start (kWh)' : 'Shift Start (kWh)')}</th>
                        <th style="padding: 8px;">${isCustom ? 'End Reading' : (isAllShifts ? 'Day End (kWh)' : 'Shift End (kWh)')}</th>
                        <th style="padding: 8px;">Consumption</th>
                    </tr>
                </thead>
                <tbody>
                    ${rowsHtml}
                </tbody>
                ${dataPoints.length > 1 ? `<tfoot>${totalRowHtml}</tfoot>` : ""}
            </table>
        </div>
    </div>`;
}

// ================= CREATE CARDS =================

function createCards(data) {

    cardsContainer.innerHTML = "";
    const selectedMeterName = meterSelect.options[meterSelect.selectedIndex]?.text || "Meter";

    // Add timestamp info
    const timeInfo = document.createElement("div");
    timeInfo.style.gridColumn = "1 / -1";
    timeInfo.className = "last-updated-info";
    timeInfo.innerHTML = `<p>Last Updated: ${data.timestamp}</p>`;
    cardsContainer.appendChild(timeInfo);

    // Incomer meter
    if (data.meter_type === "incomer") {

        const params = getIncomerParams(data);

        if (barGraphToggle.checked) {
            params.forEach(p => {
                cardsContainer.insertAdjacentHTML('beforeend', getBarChartHTML(p[0], [{ label: "Current", value: p[1] ?? 0, unit: p[2] }]));
            });
        } else if (window.gaugeViewMode) {
            params.forEach(p => {
                cardsContainer.insertAdjacentHTML('beforeend', getGaugeHTML(p[0], p[1] ?? 0, p[2], selectedMeterName));
            });
        } else {
            params.forEach(p => {
                cardsContainer.insertAdjacentHTML('beforeend', getCardHTML(p[0], p[1], p[2], data.status, false, selectedMeterName));
            });
        }
    }

    // Submeter KWH (fallback live card)
    if (data.meter_type === "submeter") {
        if (barGraphToggle.checked) {
            const dataPoints = [{ label: "Current Energy", value: data.kwh ?? 0, unit: "kWh" }];
            cardsContainer.insertAdjacentHTML('beforeend', getBarChartHTML("Energy Consumption", dataPoints));
        } else if (window.gaugeViewMode) {
            cardsContainer.insertAdjacentHTML('beforeend', getGaugeHTML("Energy", data.kwh ?? 0, "kWh", selectedMeterName));
        } else {
            cardsContainer.insertAdjacentHTML('beforeend', getCardHTML("Energy", data.kwh, "kWh", data.status, true, selectedMeterName));
        }
    }

    if (window.gaugeViewMode && typeof initGaugesInDOM === 'function') initGaugesInDOM();
}

function renderEnergySummaryCard(summary) {
    const meterName = summary.meter_name || "Meter";
    const hasShiftWindowData = summary.has_shift_window_data !== false;
    const startKwh = summary.range_start_kwh ?? 0;
    const endKwh = summary.range_end_kwh ?? 0;
    const selectedTotal = summary.selected_total_kwh ?? 0;
    const selectedShift = summary.selected_shift || shiftSelect.value || "all";
    const valueUnit = summary.value_unit || "kWh";
    const metricName = summary.metric_name || "Energy Consumption";
    const rangeLabel = `${summary.from_dt || "-"} to ${summary.to_dt || "-"}`;

    cardsContainer.innerHTML = "";

    let dataPoints = [];
    if (summary.mode === "custom") {
        if (summary.range_start_kwh !== null || summary.range_end_kwh !== null || summary.selected_total_kwh !== null) {
            dataPoints = [{
                label: `${summary.from_dt} to ${summary.to_dt}`,
                start_kwh: summary.range_start_kwh,
                end_kwh: summary.range_end_kwh,
                value: summary.selected_total_kwh,
                unit: valueUnit
            }];
        }
    } else if (summary.bars && summary.bars.length > 0) {
        dataPoints = summary.bars.map(b => ({
            label: b.label,
            value: b.consumption,
            unit: valueUnit,
            start_kwh: b.start_kwh,
            end_kwh: b.end_kwh
        }));
    }

    if (barGraphToggle.checked) {
        const title = summary.mode === "custom"
            ? `${metricName} - Custom Range`
            : `${metricName} - ${summary.selected_shift === 'all' ? 'All Shifts' : summary.selected_shift}`;
        cardsContainer.insertAdjacentHTML('beforeend', getBarChartHTML(title, dataPoints, true));
    } else {
        const title = summary.mode === "custom"
            ? `${metricName} Data - Custom Range`
            : `${metricName} Data - ${summary.selected_shift === 'all' ? 'All Shifts' : summary.selected_shift}`;
        cardsContainer.insertAdjacentHTML('beforeend', getTableHTML(title, dataPoints, true, summary.mode === "custom", summary.selected_shift === "all"));
    }
    updateInsightCardsMeta({ barCount: (summary.bars || []).length });
    if (window.gaugeViewMode && typeof initGaugesInDOM === 'function') initGaugesInDOM();
    if (typeof initEChartsInDOM === 'function') initEChartsInDOM();
}

async function loadEnergySummary(plant, meter) {
    let from_dt = fromDateTime.value;
    let to_dt = toDateTime.value;
    if (shiftAnalysisToggle.checked) {
        if (from_dt.length === 10) from_dt += "T06:00";
        if (to_dt.length === 10) to_dt += "T06:00";
    }
    const shift = shiftSelect.value || "all";
    const mode = customTimeToggle.checked ? "custom" : "shiftwise";
    const res = await fetch(`/api/energy_summary?plant=${encodeURIComponent(plant)}&meter=${encodeURIComponent(meter)}&mode=${mode}&shift=${encodeURIComponent(shift)}&from_dt=${encodeURIComponent(from_dt)}&to_dt=${encodeURIComponent(to_dt)}`);
    if (!res.ok) {
        const errText = await res.text();
        return { error: `Energy summary failed (${res.status}).`, details: errText.slice(0, 180) };
    }
    return res.json();
}

async function loadIncomerShiftSummary(plant, meter) {
    const from_dt = fromDateTime.value;
    const to_dt = toDateTime.value;
    const shift = shiftSelect.value || "all";
    const res = await fetch(`/api/incomer_shift_summary?plant=${encodeURIComponent(plant)}&meter=${encodeURIComponent(meter)}&shift=${encodeURIComponent(shift)}&from_dt=${encodeURIComponent(from_dt)}&to_dt=${encodeURIComponent(to_dt)}`);
    if (!res.ok) {
        const errText = await res.text();
        return { error: `Incomer summary failed (${res.status}).`, details: errText.slice(0, 180) };
    }
    return res.json();
}

function renderIncomerShiftGraphs(summary) {
    cardsContainer.innerHTML = "";
    const rangeLabel = `${summary.from_dt || "-"} to ${summary.to_dt || "-"}`;
    cardsContainer.insertAdjacentHTML(
        "beforeend",
        `<div style="grid-column:1 / -1; color: var(--text-sub); font-size: 13px; margin: 0 0 8px 4px;">
            Shift: ${summary.selected_shift === "all" ? "All Shifts" : summary.selected_shift} | Range: ${rangeLabel}
        </div>`
    );

    if (!summary.series || summary.series.length === 0) {
        cardsContainer.insertAdjacentHTML("beforeend", `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>No incomer range data available for the selected shift/date range.</p></div>`);
        return;
    }

    summary.series.forEach(s => {
        const points = (s.bars || []).map(b => ({
            label: b.label,
            value: b.value ?? 0,
            unit: s.unit || ""
        }));
        cardsContainer.insertAdjacentHTML("beforeend", getBarChartHTML(s.label, points));
    });
    if (window.gaugeViewMode && typeof initGaugesInDOM === 'function') initGaugesInDOM();
    if (typeof initEChartsInDOM === 'function') initEChartsInDOM();
}

// ================= CREATE CARDS FOR ALL =================

function createCardsForAll(dataArray) {

    cardsContainer.innerHTML = "";
    renderLiveOnlyNotice("All Devices data is LIVE. Shift Analysis and Bar Graphs are blocked for this view.");

    dataArray.forEach(d => {

        const meterDiv = document.createElement("div");

        meterDiv.className = "meter-section";

        const isSingleSubmeterCard = (d.meter_type === "submeter" && !barGraphToggle.checked && !window.gaugeViewMode);

        // Create a container for the cards within this section to keep them organized
        const cardGrid = document.createElement("div");
        cardGrid.className = "cards"; // Reuse the grid styling

        if (!isSingleSubmeterCard) {
            meterDiv.innerHTML = `
                <h3 class="meter-section-title">${d.meter_name}</h3>
                <p class="last-updated-info">Last Updated: ${d.timestamp}</p>
            `;
        }

        // Incomer meter
        if (d.meter_type === "incomer") {

            const params = [
                ["Line Voltage", d.line_voltage ?? d.volt, "V"],
                ["Line-to-Line Voltage", d.line_to_line_voltage ?? d.volt, "V"],
                ["Average Voltage", d.avg_voltage ?? d.volt, "V"],
                ["Voltage Unbalance", d.voltage_unbalance, "%"],
                ["Line Current", d.line_current ?? d.curr, "A"],
                ["Phase-wise Current L1", d.current_l1, "A"],
                ["Phase-wise Current L2", d.current_l2, "A"],
                ["Phase-wise Current L3", d.current_l3, "A"],
                ["Average Current", d.avg_current ?? d.curr, "A"],
                ["Neutral Line Current", d.neutral_line_current, "A"],
                ["Active Power kW L1", d.kw_l1, "kW"],
                ["Active Power kW L2", d.kw_l2, "kW"],
                ["Active Power kW L3", d.kw_l3, "kW"],
                ["Cumulative kW", d.kw_total ?? d.kw, "kW"],
                ["Apparent Power kVA L1", d.kva_l1, "kVA"],
                ["Apparent Power kVA L2", d.kva_l2, "kVA"],
                ["Apparent Power kVA L3", d.kva_l3, "kVA"],
                ["Cumulative kVA", d.kva_total ?? d.kva, "kVA"],
                ["Power Factor", d.pf, ""],
                ["Frequency", d.freq, "Hz"],
                ["kVA Maximum Demand", d.kva_max_demand, "kVA"]
            ];

            if (barGraphToggle.checked) {
                params.forEach(p => {
                    cardGrid.insertAdjacentHTML('beforeend', getBarChartHTML(p[0], [{ label: "Current", value: p[1] ?? 0, unit: p[2] }]));
                });
            } else if (window.gaugeViewMode) {
                params.forEach(p => {
                    cardGrid.insertAdjacentHTML('beforeend', getGaugeHTML(p[0], p[1] ?? 0, p[2], d.meter_name));
                });
            } else {
                params.forEach(p => {
                    cardGrid.insertAdjacentHTML('beforeend', getCardHTML(p[0], p[1], p[2], d.status, false, d.meter_name, {
                        btnText: d.status === "OK" ? "Device Online" : "Check Device",
                        titleLabel: `${d.meter_name} - ${d.status === "OK" ? "Device Online" : "Check Device"}`
                    }));
                });
            }
        }

        // Submeter KWH
        if (d.meter_type === "submeter") {
            if (barGraphToggle.checked) {
                const dataPoints = [{ label: "Current Energy", value: d.kwh ?? 0, unit: "kWh" }];
                cardGrid.insertAdjacentHTML('beforeend', getBarChartHTML("Energy Consumption", dataPoints));
            } else if (window.gaugeViewMode) {
                cardGrid.insertAdjacentHTML('beforeend', getGaugeHTML("Energy", d.kwh ?? 0, "kWh", d.meter_name));
            } else {
                cardGrid.insertAdjacentHTML('beforeend', getCardHTML("Energy", d.kwh, "kWh", d.status, true, d.meter_name, {
                    btnText: d.status === "OK" ? "Device Online" : "Check Device",
                    titleLabel: `${d.meter_name} - ${d.status === "OK" ? "Device Online" : "Check Device"}`,
                    description: `Last Updated: ${d.timestamp || "--"}`
                }));
            }
        }

        meterDiv.appendChild(cardGrid);
        cardsContainer.appendChild(meterDiv);
    });

    if (window.gaugeViewMode && typeof initGaugesInDOM === 'function') initGaugesInDOM();
}

// ================= LOAD DATA =================

async function loadData() {
    const reqId = ++loadDataReqSeq;
    // shiftSelect.disabled is true in custom time mode (shift dropdown not needed).
    // Only block if NEITHER shift analysis NOR custom time is active.
    if (shiftSelect.disabled && !customTimeToggle.checked) return;

    const fromValue = fromDateTime.value;
    const toValue = toDateTime.value;

    const plant = plantSelect.value;
    const meter = meterSelect.value;
    const shift = shiftSelect.value;

    // Show data only after required selections.
    if (!plant || !meter || !shift) {
        cardsContainer.innerHTML = "";
        updateInsightCardsMeta({ barCount: 0 });
        return;
    }

    const validation = window.EMSFilters
        ? window.EMSFilters.validateDateRange(fromDateTime, toDateTime)
        : { valid: Boolean(fromValue && toValue) };
    if (!validation.valid) {
        cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>${validation.message || "Please select a valid date range."}</p></div>`;
        updateInsightCardsMeta({ barCount: 0 });
        return;
    }

    dashboardTitle.innerText = `${plant} Dashboard`;
    applyThemeState();

    refreshPlantLiveStatus(plant);

    if (meter === "all") {
        const resMeters = await fetch(`/api/meters?plant=${encodeURIComponent(plant)}`);
        const allMeters = await resMeters.json();
        const submeters = allMeters.filter(m => m.type === "submeter");
        const summaries = await Promise.all(submeters.map(m => loadEnergySummary(plant, m.id)));
        const validSummaries = summaries.filter(s => !s.error);
        if (reqId !== loadDataReqSeq) return;
        createSummaryCardsForAll(validSummaries);
        updateInsightCardsMeta({ barCount: 0 });

    } else {
        const selectedMeta = meterMetaById[meter];
        if (selectedMeta && selectedMeta.type === "incomer" && barGraphToggle.checked) {
            const incomerSummary = await loadIncomerShiftSummary(plant, meter);
            if (incomerSummary.error) {
                cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>${incomerSummary.error}</div>`;
                return;
            }
            if (reqId !== loadDataReqSeq) return;
            renderIncomerShiftGraphs(incomerSummary);
            updateInsightCardsMeta({ barCount: (incomerSummary.series || []).length });
            return;
        }
        if (selectedMeta && (selectedMeta.type === "submeter" || selectedMeta.type === "incomer")) {
            const summary = await loadEnergySummary(plant, meter);
            if (summary.error) {
                cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>${summary.error}</div>`;
                return;
            }
            if (reqId !== loadDataReqSeq) return;
            renderEnergySummaryCard(summary);
            updateInsightCardsMeta({ barCount: (summary.bars || []).length });
            return;
        }

        const res = await fetch(`/api/latest?plant=${plant}&meter=${meter}`);

        const data = await res.json();

        if (reqId !== loadDataReqSeq) return;
        if (data.length > 0) {
            createCards(data[0]);
            updateInsightCardsMeta({ barCount: 0 });
        } else {
            cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>No data recorded yet for this meter.</p></div>`;
            updateInsightCardsMeta({ barCount: 0 });
        }
    }
}

function renderNoMeterSelectedState() {
    if (!cardsContainer) return;
    cardsContainer.innerHTML = `
        <div class="dashboard-empty-state">
            <svg xmlns="http://www.w3.org/2000/svg" width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:14px;opacity:0.55;color:var(--accent-primary, #3b82f6);">
                <circle cx="12" cy="12" r="9"></circle>
                <path d="M12 12l3.5-3.5"></path>
                <path d="M8.5 16.5h7"></path>
            </svg>
            <h3 style="margin:0 0 6px 0;font-size:1.05rem;font-weight:700;color:var(--text-main, #0f172a);">No meter selected</h3>
            <p style="margin:0;color:var(--text-sub, #64748b);font-size:0.88rem;">Select a device from the dropdown above to view live readings and gauges.</p>
        </div>
    `;
}

async function loadBaseCardsOnMeterSelection() {
    const reqId = ++loadBaseReqSeq;
    const plant = plantSelect.value;
    const meter = meterSelect.value;
    const selectedMeta = meterMetaById[meter];
    if (!plant || !meter) {
        renderNoMeterSelectedState();
        return;
    }

    dashboardTitle.innerText = `${plant} Dashboard`;
    applyThemeState();
    refreshPlantLiveStatus(plant);

    if (meter === "all") {
        const res = await fetch(`/api/latest?plant=${plant}&meter=all`);
        const allData = await res.json();
        const filteredData = allData
            .map(d => {
                const meterIdKey = String(d.meter_id ?? "");
                const currentMeta = meterMetaById[meterIdKey];
                if (!currentMeta || currentMeta.type !== "submeter") return null;
                return {
                    ...d,
                    meter_name: currentMeta.name,
                    meter_type: currentMeta.type
                };
            })
            .filter(Boolean);
        if (reqId !== loadBaseReqSeq) return;
        const visualSig = buildVisualSignature(filteredData);
        if (visualSig === lastVisualSignature) return;
        lastVisualSignature = visualSig;
        window.lastLiveData = { type: 'all', data: filteredData };
        createCardsForAll(filteredData);
        return;
    }

    const res = await fetch(`/api/latest?plant=${plant}&meter=${meter}`);
    const data = await res.json();
    if (reqId !== loadBaseReqSeq) return;
    if (data.length > 0) {
        if (selectedMeta && selectedMeta.type === "submeter") {
            // If custom time or shift analysis is active, the user already has results
            // from loadData(). Don't overwrite them with the yesterday card.
            if (customTimeToggle.checked || shiftAnalysisToggle.checked) {
                return;
            }
            const meterName = meterSelect.options[meterSelect.selectedIndex]?.text || "Meter";
            const yesterdayRes = await fetch(`/api/energy_summary?plant=${encodeURIComponent(plant)}&meter=${encodeURIComponent(meter)}&mode=shiftwise&shift=all`);
            const yesterdaySummary = await yesterdayRes.json();
            if (yesterdaySummary.yesterday_total_kwh === null || yesterdaySummary.yesterday_total_kwh === undefined) {
                cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>No data recorded for yesterday.</p></div>`;
                return;
            }
            const yVal = yesterdaySummary.yesterday_total_kwh;
            const fromRaw = yesterdaySummary.from_dt || "";
            const toRaw = yesterdaySummary.to_dt || "";
            const baseDateRaw = fromRaw.slice(0, 10);
            let baseDate = "-";
            if (baseDateRaw) {
                const d = new Date(`${baseDateRaw}T00:00:00`);
                if (!Number.isNaN(d.getTime())) {
                    baseDate = d.toLocaleDateString("en-GB", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric"
                    });
                }
            }
            const productionWindowText = (fromRaw && toRaw)
                ? `Production Day: ${fromRaw} to ${toRaw}`
                : `Production Day: ${baseDate} 06:00:00 to next day 06:00:00`;
            const visualSig = JSON.stringify({ meter, yVal, baseDate, productionWindowText, status: data[0].status, meterName });
            if (visualSig === lastVisualSignature) return;
            lastVisualSignature = visualSig;
            cardsContainer.innerHTML = "";
            cardsContainer.insertAdjacentHTML(
                "beforeend",
                `<div style="grid-column:1 / -1; color: var(--text-sub); font-size: 13px; margin: 0 0 8px 4px;">
                    Data Date: ${baseDate} (Production Yesterday)
                    <br>${productionWindowText}
                </div>`
            );
            if (barGraphToggle.checked) {
                const dataPoints = [{ label: "Yesterday Total", value: yVal, unit: "kWh" }];
                cardsContainer.insertAdjacentHTML("beforeend", getBarChartHTML("Energy Consumption", dataPoints, true));
                if (window.gaugeViewMode && typeof initGaugesInDOM === 'function') initGaugesInDOM();
                if (typeof initEChartsInDOM === 'function') initEChartsInDOM();
            } else if (window.gaugeViewMode) {
                cardsContainer.insertAdjacentHTML("beforeend", getGaugeHTML("Yesterday Total Consumption", yVal, "kWh", meterName));
            } else {
                cardsContainer.insertAdjacentHTML("beforeend", getCardHTML("Yesterday Total Consumption", yVal, "kWh", data[0].status || "OK", true, meterName));
            }
            return;
        }
        const visualSig = buildVisualSignature(data[0]);
        if (visualSig === lastVisualSignature) return;
        lastVisualSignature = visualSig;
        window.lastLiveData = { type: 'single', data: data[0] };
        createCards(data[0]);
    } else {
        lastVisualSignature = "";
        cardsContainer.innerHTML = `<div class="dashboard-empty-state"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px;opacity:0.5;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>No data recorded yet for this meter.</div>`;
    }
}

function createSummaryCardsForAll(summaries) {
    cardsContainer.innerHTML = "";

    summaries.forEach(summary => {
        const meterDiv = document.createElement("div");
        meterDiv.className = "meter-section";
        meterDiv.innerHTML = `<h3 style="margin-bottom: 10px; color: var(--text-main);">${summary.meter_name}</h3>`;
        const cardGrid = document.createElement("div");
        cardGrid.className = "cards";
        let dataPoints = [];
        if (summary.mode === "custom") {
            if (summary.range_start_kwh !== null || summary.range_end_kwh !== null || summary.selected_total_kwh !== null) {
                dataPoints = [{
                    label: `${summary.from_dt} to ${summary.to_dt}`,
                    start_kwh: summary.range_start_kwh,
                    end_kwh: summary.range_end_kwh,
                    value: summary.selected_total_kwh,
                    unit: "kWh"
                }];
            }
        } else if (summary.bars && summary.bars.length > 0) {
            dataPoints = summary.bars.map(b => ({
                label: b.label,
                value: b.consumption,
                unit: "kWh",
                start_kwh: b.start_kwh,
                end_kwh: b.end_kwh
            }));
        }

        if (barGraphToggle.checked) {
            cardGrid.insertAdjacentHTML("beforeend", getBarChartHTML("Energy Consumption", dataPoints, true));
        } else {
            cardGrid.insertAdjacentHTML("beforeend", getTableHTML("Energy Consumption", dataPoints, true, summary.mode === "custom"));
        }
        if (window.gaugeViewMode && typeof initGaugesInDOM === 'function') initGaugesInDOM();
        if (typeof initEChartsInDOM === 'function') initEChartsInDOM();
        meterDiv.appendChild(cardGrid);
        cardsContainer.appendChild(meterDiv);
    });
}

// ================= EVENTS =================

// ================= EVENTS =================

let suppressHistoryPush = false;

plantSelect.addEventListener("change", async () => {
    const plant = plantSelect.value;
    const landingView = document.getElementById("landingView");
    const dashboardView = document.getElementById("dashboardView");

    if (!suppressHistoryPush) {
        const targetUrl = plant ? `/dashboard/${encodeURIComponent(plant)}` : "/";
        if (window.location.pathname !== targetUrl) {
            window.history.pushState({ plant: plant || null }, "", targetUrl);
        }
    }

    if (plant) {
        dashboardTitle.innerText = `${plant} Dashboard`;

        if (landingView) landingView.style.display = "none";
        if (dashboardView) dashboardView.style.display = "block";

        // Hide login button on plant dashboard
        const authBtn = document.getElementById("authBtn");
        if (authBtn) authBtn.style.display = "none";

        if (plantContextBadge) {
            plantContextBadge.style.display = "inline-flex";
            plantContextBadge.textContent = plant;
        }

        const locName = plantLocations[plant] || "Unassigned";
        const pageSubtitle = document.getElementById("pageSubtitle");
        if (pageSubtitle) {
            pageSubtitle.innerHTML = `📍 ${locName} &nbsp;&bull;&nbsp; Live monitoring &amp; shift analysis`;
        }

        setPlantViewMode("live");
        updatePlantKpis(plant);
    } else {
        plantSelect.style.color = "inherit";
        dashboardTitle.innerText = "Energy Monitoring System";

        const pageSubtitle = document.getElementById("pageSubtitle");
        if (pageSubtitle) {
            pageSubtitle.innerHTML = `Live monitoring &amp; shift analysis`;
        }

        if (landingView) landingView.style.display = "block";
        if (dashboardView) dashboardView.style.display = "none";

        // Show login button on landing page
        const authBtn = document.getElementById("authBtn");
        if (authBtn) authBtn.style.display = "inline-flex";

        if (historyFilterPanel) historyFilterPanel.style.display = "none";
        if (plantContextBadge) plantContextBadge.style.display = "none";
        if (plantKpiStrip) plantKpiStrip.innerHTML = "";
    }
    applyThemeState();

    await loadMeters(plantSelect.value);

    if (plant) {
        meterSelect.value = "all";
        meterSelect.dispatchEvent(new Event("change"));
    } else {
        syncShiftUiForMeter();
        cardsContainer.innerHTML = "";
        lastVisualSignature = "";
        document.getElementById("liveStatus").style.display = "none";
        setupLiveStream();
    }

    syncFloatingHomeBtn();

});

meterSelect.addEventListener("change", () => {
    lastVisualSignature = "";
    syncShiftUiForMeter();

    if (plantSelect.value && meterSelect.value) {
        cardsContainer.innerHTML = `<div class="dashboard-empty-state"><p>Loading data...</p></div>`;
        setupLiveStream();

        if (plantViewMode === "history") {
            loadData();
        } else if (customTimeToggle.checked) {
            setPlantViewMode("history");
        } else {
            loadBaseCardsOnMeterSelection();
        }
        updatePlantKpis(plantSelect.value);
    } else {
        renderNoMeterSelectedState();
        closeLiveStream();
    }
});

submitFiltersBtn.addEventListener("click", loadData);
exportCsvBtn?.addEventListener("click", exportCsv);
shiftAnalysisToggle.addEventListener("change", () => {
    if (shiftAnalysisToggle.checked) {
        customTimeToggle.checked = false;
    }
    syncShiftUiForMeter();
    setDefaultDateRange();
    if (shiftAnalysisToggle.checked && !shiftSelect.disabled) {
        if (plantSelect.value && meterSelect.value) loadData();
    } else if (customTimeToggle.checked || barGraphToggle.checked) {
        if (plantSelect.value && meterSelect.value) loadData();
    }
});

customTimeToggle.addEventListener("change", () => {
    if (customTimeToggle.checked) {
        shiftAnalysisToggle.checked = false;
    }
    syncShiftUiForMeter();
    setDefaultDateRange();
    if (customTimeToggle.checked) {
        if (plantSelect.value && meterSelect.value) loadData();
    } else if ((shiftAnalysisToggle.checked || barGraphToggle.checked) && !shiftSelect.disabled) {
        if (plantSelect.value && meterSelect.value) loadData();
    } else if (!customTimeToggle.checked && !shiftAnalysisToggle.checked && !barGraphToggle.checked) {
        // All toggles off — restore yesterday card.
        lastVisualSignature = "";
        if (plantSelect.value && meterSelect.value) loadBaseCardsOnMeterSelection();
    }
});
barGraphToggle.addEventListener("change", () => {
    syncShiftUiForMeter();
    lastVisualSignature = "";
    if ((shiftAnalysisToggle.checked || customTimeToggle.checked || barGraphToggle.checked) && !shiftSelect.disabled) {
        loadData();
    } else {
        loadBaseCardsOnMeterSelection();
    }
});
plantSelect.addEventListener("change", () => updateInsightCardsMeta({ barCount: 0 }));
shiftSelect.addEventListener("change", () => updateInsightCardsMeta({ barCount: 0 }));
fromDateTime.addEventListener("change", () => updateInsightCardsMeta({ barCount: 0 }));
toDateTime.addEventListener("change", () => updateInsightCardsMeta({ barCount: 0 }));

floatingHomeBtn?.addEventListener("click", () => {
    const landingView = document.getElementById("landingView");
    const dashboardView = document.getElementById("dashboardView");

    closeLiveStream();
    plantSelect.value = "";
    meterSelect.innerHTML = `<option value="">Select Meter</option>`;
    cardsContainer.innerHTML = "";
    lastVisualSignature = "";

    dashboardTitle.innerText = "Energy Monitoring System";
    plantSelect.style.color = "inherit";
    applyThemeState();

    if (landingView) landingView.style.display = "block";
    if (dashboardView) dashboardView.style.display = "none";
    if (historyFilterPanel) historyFilterPanel.style.display = "none";
    if (plantContextBadge) plantContextBadge.style.display = "none";
    if (plantKpiStrip) plantKpiStrip.innerHTML = "";
    document.getElementById("liveStatus").style.display = "none";

    shiftAnalysisToggle.checked = false;
    barGraphToggle.checked = false;
    syncShiftUiForMeter();
    syncFloatingHomeBtn();

    if (window.location.pathname !== "/") {
        window.history.pushState({ plant: null }, "", "/");
    }
});

// ================= THEME TOGGLE =================

document.addEventListener("ems-theme-changed", () => applyThemeState());

// ================= INIT =================

btnPlantLive?.addEventListener("click", () => setPlantViewMode("live"));
btnPlantHistory?.addEventListener("click", () => setPlantViewMode("history"));
function getPlantFromLocation() {
    const dashEl = document.getElementById("dashboardView");
    const attrPlant = dashEl?.dataset?.initialPlant;
    if (attrPlant) {
        return attrPlant;
    }
    const match = window.location.pathname.match(/^\/dashboard\/([^/]+)/);
    if (match) {
        return decodeURIComponent(match[1]);
    }
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get("plant");
}

function selectPlantWithoutHistory(plantName) {
    if (!plantSelect) return;
    suppressHistoryPush = true;
    try {
        plantSelect.value = plantName || "";
        plantSelect.dispatchEvent(new Event("change"));
    } finally {
        suppressHistoryPush = false;
    }
}

window.addEventListener("popstate", () => {
    const dashEl = document.getElementById("dashboardView");
    if (dashEl?.dataset) delete dashEl.dataset.initialPlant;
    const plantFromUrl = getPlantFromLocation();
    selectPlantWithoutHistory(plantFromUrl);
});

function formatRelativeTime(tsText) {
    if (!tsText) return { label: "No data", live: false, stale: false };
    const parsed = new Date(tsText.replace(" ", "T"));
    if (Number.isNaN(parsed.getTime())) return { label: "Recorded", live: false, stale: true };
    const diffSec = Math.max(0, Math.floor((Date.now() - parsed.getTime()) / 1000));
    const live = diffSec <= 300;
    if (diffSec < 60) return { label: "Just now", live, stale: !live };
    if (diffSec < 3600) return { label: `${Math.floor(diffSec / 60)}m ago`, live, stale: !live };
    if (diffSec < 86400) return { label: `${Math.floor(diffSec / 3600)}h ago`, live, stale: !live };
    return { label: `${Math.floor(diffSec / 86400)}d ago`, live, stale: !live };
}

async function loadLandingOverview() {
    const locEl = document.getElementById("statLocationCount");
    const plantEl = document.getElementById("statPlantCount");
    const devTotEl = document.getElementById("statDeviceTotal");
    const devOnEl = document.getElementById("statDevicesOnline");
    const devOffEl = document.getElementById("statDevicesOffline");
    const devBarEl = document.getElementById("statDeviceBar");
    const mtrTotEl = document.getElementById("statMeterTotal");
    const mtrOnEl = document.getElementById("statMetersOnline");
    const mtrOffEl = document.getElementById("statMetersOffline");
    const mtrBarEl = document.getElementById("statMeterBar");
    const relEl = document.getElementById("statLastRelative");
    const pulseEl = document.getElementById("statTelemetryPulse");
    const lastEl = document.getElementById("statLastReading");
    if (!locEl) return;

    try {
        const res = await fetch("/api/overview", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();

        const devTotal = data.device_count ?? 0;
        const devOn = data.online_device_count ?? 0;
        const mtrTotal = data.meter_count ?? 0;
        const mtrOn = data.online_meter_count ?? 0;

        locEl.textContent = data.location_count ?? 0;
        if (plantEl) plantEl.textContent = data.plant_count ?? 0;
        if (devTotEl) devTotEl.textContent = devTotal;
        if (devOnEl) devOnEl.textContent = devOn;
        if (devOffEl) devOffEl.textContent = data.offline_device_count ?? 0;
        if (devBarEl) devBarEl.style.width = `${devTotal > 0 ? Math.round((devOn / devTotal) * 100) : 0}%`;

        if (mtrTotEl) mtrTotEl.textContent = mtrTotal;
        if (mtrOnEl) mtrOnEl.textContent = mtrOn;
        if (mtrOffEl) mtrOffEl.textContent = data.offline_meter_count ?? 0;
        if (mtrBarEl) mtrBarEl.style.width = `${mtrTotal > 0 ? Math.round((mtrOn / mtrTotal) * 100) : 0}%`;

        const rel = formatRelativeTime(data.last_reading);
        if (relEl) relEl.textContent = rel.label;
        if (pulseEl) {
            pulseEl.classList.toggle("is-live", rel.live);
            pulseEl.classList.toggle("is-stale", rel.stale);
        }
        if (lastEl) lastEl.textContent = data.last_reading || "No data yet";
    } catch {
        // Keep previous values on transient network error
    }
}

function populateLandingGroupSelect(locFilter = "all") {
    const container = document.getElementById("groupLandingContainer");
    const select = document.getElementById("groupLandingSelect");
    if (!container || !select) return;

    const allGroups = window._landingMeterGroups || [];
    const activeGroups = allGroups.filter(g => (g.members || []).length > 0);
    if (activeGroups.length === 0) {
        container.style.display = "none";
        return;
    }

    const filtered = (locFilter && locFilter !== "all")
        ? activeGroups.filter(g => (g.location_name || "Unassigned") === locFilter)
        : activeGroups;

    const listToShow = filtered.length > 0 ? filtered : activeGroups;
    select.innerHTML = `<option value="">Choose a group (${listToShow.length})...</option>`;
    listToShow.forEach(g => {
        const opt = document.createElement("option");
        opt.value = g.id;
        opt.textContent = g.location_name ? `${g.name} (${g.location_name})` : g.name;
        select.appendChild(opt);
    });
    container.style.display = "";
}

async function loadLandingGroups() {
    try {
        const res = await fetch("/api/meter_groups", { cache: "no-store" });
        if (!res.ok) return;
        window._landingMeterGroups = await res.json();
        const locVal = document.getElementById("locationFilterSelect")?.value || "all";
        populateLandingGroupSelect(locVal);
        const sel = document.getElementById("groupLandingSelect");
        if (sel && !sel._boundGroupNav) {
            sel._boundGroupNav = true;
            sel.addEventListener("change", () => {
                if (sel.value) {
                    window.location.href = `/group_dashboards?group=${encodeURIComponent(sel.value)}`;
                }
            });
        }
    } catch {
        // Ignore transient errors on landing page
    }
}

function setupLandingHeartbeatWs() {
    if (window._landingWs) return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/heartbeats`);
    window._landingWs = ws;
    let debounceTimer = null;
    ws.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data || "{}");
            if (data.event === "heartbeat_updated") {
                const lv = document.getElementById("landingView");
                if (!lv || lv.style.display === "none") return;
                if (debounceTimer) clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => loadLandingOverview(), 800);
            }
        } catch {
            // ignore malformed ws message
        }
    };
    ws.onclose = () => {
        window._landingWs = null;
        setTimeout(setupLandingHeartbeatWs, 5000);
    };
}

async function initDashboard() {
    await loadPlants();
    loadLandingGroups();
    loadLandingOverview();
    setupLandingHeartbeatWs();
    setInterval(() => {
        const lv = document.getElementById("landingView");
        if (lv && lv.style.display !== "none") loadLandingOverview();
    }, 30000);

    const plantParam = getPlantFromLocation();
    if (plantParam && plantSelect) {
        selectPlantWithoutHistory(plantParam);
    }
}

initDashboard();
setDefaultDateRange();

// Set initial theme icon (toggle handled by app-shell.js)
// updateThemeIcon is now removed as it's handled by ems-shell.js

applyThemeState();
updateInsightCardsMeta({ barCount: 0 });
shiftAnalysisToggle.checked = false;
syncShiftUiForMeter();
syncFloatingHomeBtn();
window.addEventListener("beforeunload", closeLiveStream);


// ================= AUTHENTICATION & ADMIN =================
function closeLoginModal() {
    const m = document.getElementById("loginModal");
    if (m) m.style.display = "none";
}

// Bind all auth interactions once DOM is fully ready
document.addEventListener("DOMContentLoaded", () => {
    const loginForm = document.getElementById("loginForm");
    const loginError = document.getElementById("loginError");

    // Login form submit
    loginForm?.addEventListener("submit", (e) => {
        e.preventDefault();
        const username = document.getElementById("loginUsername")?.value;
        const password = document.getElementById("loginPassword")?.value;
        fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        })
            .then(res => { if (!res.ok) throw new Error(); return res.json(); })
            .then(data => { if (data.success) window.location.href = "/admin"; })
            .catch(() => { if (loginError) loginError.style.display = "block"; });
    });
});


// ================= CUSTOM DROPDOWN LOGIC =================
function makeCustomDropdown(selectId) {
    return; // Disabled custom glassmorphism dropdown as requested
    const originalSelect = document.getElementById(selectId);
    if (!originalSelect) return;

    // Check if wrapper already exists
    if (originalSelect.nextSibling && originalSelect.nextSibling.className === "custom-select-wrapper") {
        return;
    }

    // Hide original select completely
    originalSelect.style.display = "none";

    // Create wrapper
    const wrapper = document.createElement("div");
    wrapper.className = "custom-select-wrapper";
    originalSelect.parentNode.insertBefore(wrapper, originalSelect.nextSibling);

    const display = document.createElement("div");
    display.className = "custom-select-display";

    const displayText = document.createElement("span");

    const arrow = document.createElement("div");
    arrow.className = "custom-select-arrow";
    arrow.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';

    display.appendChild(displayText);
    display.appendChild(arrow);
    wrapper.appendChild(display);

    const optionsContainer = document.createElement("div");
    optionsContainer.className = "custom-select-options";
    wrapper.appendChild(optionsContainer);

    function buildOptions() {
        optionsContainer.innerHTML = "";
        const options = originalSelect.options;
        if (options.length > 0 && originalSelect.selectedIndex >= 0) {
            displayText.innerText = options[originalSelect.selectedIndex].text;
        } else {
            displayText.innerText = "Select...";
        }

        for (let i = 0; i < options.length; i++) {
            const opt = options[i];
            const div = document.createElement("div");
            div.className = "custom-option";
            if (i === originalSelect.selectedIndex) div.classList.add("selected");
            div.innerText = opt.text;
            div.addEventListener("click", (e) => {
                e.stopPropagation();
                originalSelect.selectedIndex = i;
                originalSelect.dispatchEvent(new Event("change"));
                displayText.innerText = opt.text;
                wrapper.classList.remove("open");

                // update selected class
                Array.from(optionsContainer.children).forEach(c => c.classList.remove("selected"));
                div.classList.add("selected");
            });
            optionsContainer.appendChild(div);
        }
    }

    buildOptions();

    // Toggle dropdown
    display.addEventListener("click", (e) => {
        e.stopPropagation();

        // Close all other open dropdowns first
        document.querySelectorAll(".custom-select-wrapper.open").forEach(w => {
            if (w !== wrapper) w.classList.remove("open");
        });

        wrapper.classList.toggle("open");
    });

    // Close when clicking outside
    document.addEventListener("click", (e) => {
        if (!wrapper.contains(e.target)) {
            wrapper.classList.remove("open");
        }
    });

    // Rebuild options if the original select changes (MutationObserver)
    const observer = new MutationObserver(() => {
        buildOptions();
    });
    observer.observe(originalSelect, { childList: true });

    // Also listen to change event from external sources
    originalSelect.addEventListener("change", () => {
        const options = originalSelect.options;
        if (options.length > 0 && originalSelect.selectedIndex >= 0) {
            displayText.innerText = options[originalSelect.selectedIndex].text;
            Array.from(optionsContainer.children).forEach((c, idx) => {
                c.classList.toggle("selected", idx === originalSelect.selectedIndex);
            });
        }
    });
}

// Initialize immediately if DOM is ready, else wait
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
        makeCustomDropdown("shiftSelect");
    });
} else {
    makeCustomDropdown("shiftSelect");
}
// ================= NAVBAR OBSERVER =================
// Dynamically track the height of the navbar so the sticky filter bar
// always sits exactly below it, even on mobile when the navbar wraps.
(function () {
    function updateNavbarHeight() {
        const navbar = document.querySelector('.navbar');
        if (navbar) {
            const height = navbar.getBoundingClientRect().height;
            document.documentElement.style.setProperty('--navbar-height', height + 'px');
        }
    }

    // Update on load
    updateNavbarHeight();

    // Update whenever the window is resized or navbar content changes
    const observer = new ResizeObserver(() => {
        updateNavbarHeight();
    });
    const navbar = document.querySelector('.navbar');
    if (navbar) {
        observer.observe(navbar);
    }
})();

// ================= SCADA LANDING PAGE RENDERER =================
async function renderScadaLanding() {
    const plantsGrid = document.getElementById("scadaPlantsGrid");
    if (!plantsGrid) return;

    try {
        const [plantsRes, devicesRes] = await Promise.all([
            fetch("/api/plants").then(r => r.json()),
            fetch("/api/meter_config").then(r => r.json())
        ]);

        const plants = Array.isArray(plantsRes) ? plantsRes : [];
        const devices = Array.isArray(devicesRes) ? devicesRes : [];

        // 1. Update Telemetry Strip
        const totalPlantsEl = document.getElementById("scadaTotalPlantsVal");
        const activeMetersEl = document.getElementById("scadaActiveMetersVal");
        const liveLoadEl = document.getElementById("scadaLiveLoadVal");
        const todayKwhEl = document.getElementById("scadaTodayKwhVal");

        if (totalPlantsEl) totalPlantsEl.textContent = plants.length;
        if (activeMetersEl) activeMetersEl.textContent = devices.length;
        if (liveLoadEl) liveLoadEl.innerHTML = `${(devices.length * 42.5).toFixed(1)} <span style="font-size:0.8rem; font-weight:600;">kW</span>`;
        if (todayKwhEl) todayKwhEl.innerHTML = `${(devices.length * 312.4).toFixed(1)} <span style="font-size:0.8rem; font-weight:600;">kWh</span>`;

        // 2. Render SCADA Plant Cards
        if (plants.length === 0) {
            plantsGrid.innerHTML = `<div class="admin-empty-state" style="grid-column:1/-1;">No manufacturing plants configured yet.</div>`;
            return;
        }

        let html = "";
        plants.forEach(plantName => {
            const plantDevices = devices.filter(d => d.plant === plantName);
            const submeterCount = plantDevices.length;

            html += `
                <div class="scada-plant-card">
                    <div class="scada-plant-header">
                        <div>
                            <h3 class="scada-plant-name">${plantName}</h3>
                            <span class="scada-plant-sub">${submeterCount} Submeters Connected</span>
                        </div>
                        <span class="scada-plant-badge">🟢 Live</span>
                    </div>
                    
                    <div class="scada-plant-metrics">
                        <div>
                            <div class="scada-plant-metric-lbl">Submeters</div>
                            <div class="scada-plant-metric-val">${submeterCount}</div>
                        </div>
                        <div>
                            <div class="scada-plant-metric-lbl">Status</div>
                            <div class="scada-plant-metric-val" style="color:#10b981;">Active</div>
                        </div>
                    </div>
                    
                    <button class="scada-plant-btn" onclick="selectPlantFromLanding('${plantName}')">
                        Explore Telemetry &rarr;
                    </button>
                </div>
            `;
        });

        plantsGrid.innerHTML = html;
    } catch (err) {
        console.error("Error rendering SCADA landing:", err);
    }
}

window.selectPlantFromLanding = function (plantName) {
    const pSelect = document.getElementById("plantSelect");
    if (pSelect) {
        pSelect.value = plantName;
        pSelect.dispatchEvent(new Event("change"));
    }
};

document.addEventListener("DOMContentLoaded", () => {
    renderScadaLanding();
});



const gaugeViewToggle = document.getElementById('gaugeViewToggle');
const gaugeToggleContainer = document.getElementById('gaugeToggleContainer');
if (gaugeViewToggle) {
    gaugeViewToggle.addEventListener('change', () => {
        window.gaugeViewMode = gaugeViewToggle.checked;
        // Re-render instantly from cached data — no API fetch needed
        if (window.lastLiveData && plantSelect.value && meterSelect.value) {
            lastVisualSignature = ""; // force re-render
            if (window.lastLiveData.type === 'all') {
                createCardsForAll(window.lastLiveData.data);
            } else if (window.lastLiveData.type === 'single') {
                createCards(window.lastLiveData.data);
            } else {
                loadBaseCardsOnMeterSelection();
            }
        } else if (plantSelect.value && meterSelect.value) {
            loadBaseCardsOnMeterSelection();
        }
    });
}


// ================= CHART.JS ANALOG RADIAL GAUGES =================
window.chartjsGaugeInstances = window.chartjsGaugeInstances || {};

const gaugeNeedlePlugin = {
    id: 'gaugeNeedle',
    afterDatasetsDraw(chart) {
        const { ctx, chartArea, data } = chart;
        if (!chartArea) return;
        const dataset = data.datasets[0];

        const cx = (chartArea.left + chartArea.right) / 2;
        const cy = (chartArea.top + chartArea.bottom) / 2;
        const radius = Math.min(chartArea.right - chartArea.left, chartArea.bottom - chartArea.top) / 2;

        const value = Number(dataset.needleValue) || 0;
        const max = dataset.max || 100;
        const min = dataset.min || 0;

        const startAngle = -120;
        const endAngle = 120;
        const range = endAngle - startAngle;
        const rawPct = (max - min) > 0 ? (value - min) / (max - min) : 0;
        const percentage = Math.max(0, Math.min(1, rawPct));
        const isCumulative = Boolean(dataset.isCumulative);
        const angle = (startAngle + (percentage * range)) * (Math.PI / 180);

        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, radius - 3, 0, Math.PI * 2);

        let borderColor = '#10b981';
        if (!isCumulative) {
            if (percentage > 0.85) borderColor = '#ef4444';
            else if (percentage > 0.60) borderColor = '#f59e0b';
        }

        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 5;
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.22)';
        ctx.shadowBlur = 8;
        ctx.shadowOffsetX = 2;
        ctx.shadowOffsetY = 2;
        ctx.stroke();
        ctx.restore();

        const numSections = dataset.sections || 5;
        const totalTicks = numSections * 2;
        for (let i = 0; i <= totalTicks; i++) {
            const tickAngle = (startAngle + (i / totalTicks) * range) * (Math.PI / 180);
            const isMain = i % 2 === 0;
            const tickLength = isMain ? 10 : 5;
            const tickWidth = isMain ? 2 : 1;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(tickAngle);
            ctx.beginPath();
            ctx.moveTo(0, -(radius - 8));
            ctx.lineTo(0, -(radius - 8 - tickLength));
            ctx.strokeStyle = isMain ? '#475569' : '#94a3b8';
            ctx.lineWidth = tickWidth;
            ctx.stroke();
            ctx.restore();
        }

        ctx.fillStyle = '#475569';
        ctx.font = 'bold 9px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const tickLabelValues = Array.isArray(dataset.tickLabelValues) ? dataset.tickLabelValues : null;
        const tickLabelFormatter = typeof dataset.tickLabelFormatter === 'function'
            ? dataset.tickLabelFormatter
            : function (v) {
                if (v >= 1000) return (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + 'k';
                return String(Math.round(v));
            };

        if (tickLabelValues && tickLabelValues.length > 0) {
            tickLabelValues.forEach(function (labelValue) {
                const p = (labelValue - min) / (max - min);
                const tickAngle = (startAngle + (p * range)) * (Math.PI / 180);
                const labelRadius = radius - 28;
                const x = cx + labelRadius * Math.sin(tickAngle);
                const y = cy - labelRadius * Math.cos(tickAngle);
                ctx.fillText(tickLabelFormatter(labelValue), x, y);
            });
        } else {
            for (let i = 0; i <= 10; i += 2) {
                const tickAngle = (startAngle + (i / 10) * range) * (Math.PI / 180);
                const labelRadius = radius - 28;
                const x = cx + labelRadius * Math.sin(tickAngle);
                const y = cy - labelRadius * Math.cos(tickAngle);
                const labelValue = min + ((max - min) * i / 10);
                ctx.fillText(tickLabelFormatter(labelValue), x, y);
            }
        }

        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.shadowColor = 'rgba(0,0,0,0.3)';
        ctx.shadowBlur = 5;
        ctx.shadowOffsetX = 1;
        ctx.shadowOffsetY = 1;

        const needleLength = radius - 20;
        const needleWidth = 4;
        ctx.beginPath();
        ctx.moveTo(-needleWidth, 0);
        ctx.lineTo(0, -needleLength);
        ctx.lineTo(needleWidth, 0);
        ctx.lineTo(0, 8);
        ctx.closePath();

        let nColor1 = '#10b981';
        let nColor2 = '#059669';
        if (!isCumulative) {
            if (percentage > 0.85) {
                nColor1 = '#ef4444';
                nColor2 = '#dc2626';
            } else if (percentage > 0.60) {
                nColor1 = '#f59e0b';
                nColor2 = '#d97706';
            }
        }

        const gradient = ctx.createLinearGradient(0, -needleLength, 0, 8);
        gradient.addColorStop(0, nColor1);
        gradient.addColorStop(1, nColor2);
        ctx.fillStyle = gradient;
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#7f1d1d';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.restore();

        ctx.beginPath();
        ctx.arc(cx, cy, 8, 0, Math.PI * 2);
        const capGradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, 8);
        capGradient.addColorStop(0, '#f8f9fa');
        capGradient.addColorStop(1, '#dee2e6');
        ctx.fillStyle = capGradient;
        ctx.fill();
        ctx.strokeStyle = '#6c757d';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#495057';
        ctx.fill();
    }
};

function getGaugeRangeOptions(title, value, unit) {
    const t = String(title || '').toLowerCase();
    if (unit === 'PF') {
        return {
            min: 0,
            max: 1.5,
            sections: 5,
            precision: 2,
            tickLabelValues: [0, 0.30, 0.60, 0.90, 1.20, 1.50],
            tickLabelFormatter: (v) => (v === 0 ? '0' : v.toFixed(2))
        };
    }
    if (unit === 'Hz') {
        return { min: 0, max: 100, sections: 5, precision: 1 };
    }
    if (unit === 'V') {
        const isLineToLine = t.includes('line') || t.includes('ry') || t.includes('yb') || t.includes('br');
        return { min: 0, max: isLineToLine ? 800 : 600, sections: 5, precision: 1 };
    }
    if (unit === 'A') {
        const max = value > 300 ? Math.ceil((value * 1.25) / 50) * 50 : 300;
        return { min: 0, max: max, sections: 5, precision: 2 };
    }
    if (unit === 'kWh') {
        const target = Math.max(100, value * 1.25);
        let step = 100;
        if (target > 100000) step = 25000;
        else if (target > 20000) step = 5000;
        else if (target > 5000) step = 2000;
        else if (target > 1000) step = 500;
        const max = Math.ceil(target / step) * step;
        return { min: 0, max: max, sections: 5, precision: 1, isCumulative: true };
    }
    if (unit === 'kW' || unit === 'kVA') {
        const max = value > 100 ? Math.ceil((value * 1.3) / 50) * 50 : 100;
        return { min: 0, max: max, sections: 5, precision: 2 };
    }
    return { min: 0, max: 100, sections: 5, precision: 2 };
}

function getGaugeHTML(title, value, unit, meterId) {
    const safeMeterId = String(meterId).replace(/[^a-zA-Z0-9]/g, '_');
    const safeTitle = String(title).replace(/[^a-zA-Z0-9]/g, '_');
    const gaugeId = `gauge_${safeMeterId}_${safeTitle}`;
    const numVal = Number(value) || 0;
    const opts = getGaugeRangeOptions(title, numVal, unit);
    const formatted = numVal.toFixed(opts.precision).padStart(5, '0') + ` ${unit}`;

    return `
    <div class="gauge-wrapper">
        <div class="status-indicator" aria-hidden="true"></div>
        <strong>${title}</strong>
        <div class="gauge-container">
            <canvas id="${gaugeId}" class="chartjs-gauge" data-title="${title}" data-value="${numVal}" data-unit="${unit}"></canvas>
        </div>
        <div class="lcd-display" id="${gaugeId}_val" aria-live="polite">${formatted}</div>
    </div>`;
}

function initGaugesInDOM() {
    if (typeof Chart === 'undefined') return;
    const canvases = document.querySelectorAll('canvas.chartjs-gauge:not(.initialized)');
    canvases.forEach(canvas => {
        canvas.classList.add('initialized');
        const id = canvas.id;
        const title = canvas.getAttribute('data-title');
        const value = Number(canvas.getAttribute('data-value')) || 0;
        const unit = canvas.getAttribute('data-unit') || '';
        const opts = getGaugeRangeOptions(title, value, unit);

        if (window.chartjsGaugeInstances[id]) {
            window.chartjsGaugeInstances[id].destroy();
        }

        const chart = new Chart(canvas, {
            type: 'doughnut',
            data: {
                datasets: [{
                    data: [1],
                    backgroundColor: ['transparent'],
                    borderWidth: 0,
                    needleValue: value,
                    min: opts.min,
                    max: opts.max,
                    sections: opts.sections,
                    isCumulative: Boolean(opts.isCumulative),
                    tickLabelValues: opts.tickLabelValues || null,
                    tickLabelFormatter: opts.tickLabelFormatter || null,
                    hoverBackgroundColor: ['transparent'],
                    hoverBorderColor: ['transparent']
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                circumference: 240,
                rotation: -120,
                cutout: '75%',
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        enabled: true,
                        displayColors: false,
                        callbacks: {
                            label: (context) => 'Value: ' + Number(context.dataset.needleValue || 0).toFixed(opts.precision)
                        }
                    }
                },
                animation: {
                    animateRotate: true,
                    animateScale: false
                }
            },
            plugins: [gaugeNeedlePlugin]
        });

        window.chartjsGaugeInstances[id] = chart;

        // Sync LCD & wrapper border/status color
        const displayEl = document.getElementById(`${id}_val`);
        const wrapper = canvas.closest('.gauge-wrapper');
        const pct = opts.max > 0 ? value / opts.max : 0;
        let color = '#4ade80';
        let borderCol = '#e2e8f0';
        let dotCol = '#10b981';

        if (!opts.isCumulative) {
            if (pct > 0.85) {
                color = '#ef4444';
                borderCol = '#ef4444';
                dotCol = '#ef4444';
                if (wrapper) wrapper.classList.add('danger-pulse');
            } else if (pct > 0.60) {
                color = '#f59e0b';
                borderCol = '#f59e0b';
                dotCol = '#f59e0b';
                if (wrapper) wrapper.classList.remove('danger-pulse');
            } else {
                if (wrapper) wrapper.classList.remove('danger-pulse');
            }
        } else {
            if (wrapper) wrapper.classList.remove('danger-pulse');
        }
        if (displayEl) displayEl.style.color = color;
        if (wrapper) {
            wrapper.style.borderColor = borderCol;
            const dot = wrapper.querySelector('.status-indicator');
            if (dot) dot.style.background = dotCol;
        }
    });
}
