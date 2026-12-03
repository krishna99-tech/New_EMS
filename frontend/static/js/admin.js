const plantsGridView = document.getElementById("plantsGridView");
const deviceManagerModal = document.getElementById("deviceManagerModal");
const deviceForm = document.getElementById("deviceForm");
const devError = document.getElementById("devError");
const deviceModalTitle = document.getElementById("deviceModalTitle");

let globalPlants = [];
let globalPlantsDetailed = [];
let globalGroupedDevices = {};
let globalDevices = [];
let globalLocations = [];
let globalHeartbeats = [];

// ================= INITIALIZATION =================

document.addEventListener("DOMContentLoaded", () => {
    loadAllDevices();   // calls loadDiscoveredDevices internally after data is ready
    loadDiscoveredDevices();
    loadMeterGroups();
    loadLocations();
    setupWebSocket();
});

// ================= GLOBAL DROPDOWN CLICK HANDLER =================
// Converts all .action-dropdown elements from :hover to click-toggled.
document.addEventListener("click", (e) => {
    const btn = e.target.closest(".action-dropdown-btn");
    if (btn) {
        e.stopPropagation();
        const dropdown = btn.closest(".action-dropdown");
        const isOpen = dropdown.classList.contains("open");
        // Close all open dropdowns first
        document.querySelectorAll(".action-dropdown.open").forEach(d => d.classList.remove("open"));
        // Toggle the clicked one
        if (!isOpen) dropdown.classList.add("open");
        return;
    }
    // Clicked outside — close all dropdowns
    document.querySelectorAll(".action-dropdown.open").forEach(d => d.classList.remove("open"));
});

function setupWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/heartbeats`);
    
    ws.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data);
            if (data.event === "heartbeat_updated") {
                loadDiscoveredDevices();
            }
        } catch (e) {
            console.error("WebSocket message error:", e);
        }
    };
    
    ws.onclose = () => {
        // Attempt to reconnect after 5 seconds if connection is lost
        setTimeout(setupWebSocket, 5000);
    };
}

// ================= DISCOVERED DEVICES PANEL =================

window.loadDiscoveredDevices = async function() {
    const list = document.getElementById("discoveredDevicesList");
    const badge = document.getElementById("deviceCountBadge");
    if (!list) return; // Prevent execution on pages without this element
    try {
        const res = await fetch("/api/device_heartbeats");
        if (!res.ok) {
            const errorText = await res.text();
            throw new Error(`Server Error (${res.status}): ${errorText}`);
        }
        const devices = await res.json();
        window.globalHeartbeats = devices;

        if (badge) badge.textContent = devices.length;

        if (devices.length === 0) {
            list.innerHTML = `<div class="admin-empty-state">No devices discovered yet. Power on your ESP32 device and it will appear here.</div>`;
            updateAdminStats(globalPlants, globalDevices, devices);
            return;
        }

        // Always render cards — globalPlantsDetailed may or may not be loaded yet.
        // If it IS loaded, location info will show immediately.
        // If not, loadAllDevices() will re-render once it finishes.
        list.innerHTML = devices.map(d => renderDeviceCard(d)).join("");
        
        if (globalPlants.length > 0 && globalDevices.length > 0) {
            const hasOpenMenu = plantsGridView && plantsGridView.querySelector(".action-dropdown.open");
            if (!hasOpenMenu) {
                renderPlants(globalPlants, globalDevices);
            } else {
                updateAdminStats(globalPlants, globalDevices, devices);
            }
        } else {
            updateAdminStats(globalPlants, globalDevices, devices);
        }

        // Also load recent packet inbox / sync activity
        loadDeviceSyncLogs();
    } catch (e) {
        console.error("fetchDevices error:", e);
        list.innerHTML = `<div style="grid-column:1/-1; color:#ef4444; font-size:0.83rem; padding:12px;">Failed to load devices: ${e.message}</div>`;
    }
};

let currentSyncFilter = 'all';

window.setSyncLogFilter = function(filter) {
    currentSyncFilter = filter;
    const btnAll = document.getElementById("filterSyncAll");
    const btnOffline = document.getElementById("filterSyncOffline");
    if (btnAll && btnOffline) {
        if (filter === 'all') {
            btnAll.style.background = "var(--dj-link)";
            btnAll.style.color = "white";
            btnOffline.style.background = "var(--dj-bg-sub)";
            btnOffline.style.color = "var(--dj-text)";
        } else {
            btnOffline.style.background = "var(--dj-link)";
            btnOffline.style.color = "white";
            btnAll.style.background = "var(--dj-bg-sub)";
            btnAll.style.color = "var(--dj-text)";
        }
    }
    loadDeviceSyncLogs();
};

window.loadDeviceSyncLogs = async function() {
    const tbody = document.getElementById("inboxDevicesList");
    const countBadge = document.getElementById("syncLogCountBadge");
    if (!tbody) return;

    try {
        const offlineOnly = currentSyncFilter === 'offline';
        const res = await fetch(`/api/device_sync_logs?limit=20&offline_only=${offlineOnly}`);
        if (!res.ok) return;
        const logs = await res.json();
        
        if (countBadge) countBadge.textContent = `${logs.length} Log${logs.length !== 1 ? 's' : ''}`;

        if (!logs || logs.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" class="admin-empty-state" style="padding: 24px; text-align: center; color: var(--dj-text-sub);">No ${offlineOnly ? 'offline backlog syncs' : 'device sync activity'} recorded yet.</td></tr>`;
            return;
        }

        tbody.innerHTML = logs.map(l => {
            const isOffline = l.is_offline;
            const badge = isOffline 
                ? `<span style="background: #8b5cf6; color: white; padding: 3px 8px; border-radius: 4px; font-size: 0.75rem; font-weight: bold; display: inline-flex; align-items: center; gap: 4px;">💾 SD Backlog</span>`
                : `<span style="background: var(--dj-success, #10b981); color: white; padding: 3px 8px; border-radius: 4px; font-size: 0.75rem; font-weight: bold; display: inline-flex; align-items: center; gap: 4px;">🟢 Live</span>`;
            
            const plantName = l.plant 
                ? `<strong style="color: var(--dj-link);">${l.plant}</strong>` 
                : `<span style="color: var(--dj-text-sub); font-style: italic;">Unconfigured</span>`;

            const meterIds = (l.meter_ids && l.meter_ids.length > 0)
                ? l.meter_ids.map(id => `<span style="background: var(--dj-bg-sub); border: 1px solid var(--dj-border); padding: 1px 5px; border-radius: 3px; font-size: 0.75rem; font-family: monospace;">#${id}</span>`).join(" ")
                : `<span style="color: var(--dj-text-sub); font-size: 0.75rem;">None</span>`;

            const driftBadge = l.has_clock_drift
                ? `<span title="Hardware RTC differs from server time by ${Math.round(Math.abs(l.clock_drift_seconds || 0) / 60)}m; live reading stored with server time" style="margin-left:6px; background:rgba(245,158,11,0.16); color:#b45309; border:1px solid rgba(245,158,11,0.35); padding:1px 6px; border-radius:4px; font-size:0.7rem; font-weight:700;">⚠️ RTC Drift</span>`
                : "";

            return `
                <tr style="border-bottom: 1px solid var(--dj-border); ${isOffline ? 'background: rgba(139, 92, 246, 0.05);' : ''}">
                    <td style="padding: 8px 12px;">${badge}</td>
                    <td style="padding: 8px 12px; font-family: monospace; font-weight: bold;">${l.device_id}</td>
                    <td style="padding: 8px 12px;">${plantName}</td>
                    <td style="padding: 8px 12px; font-family: monospace; color: ${isOffline ? '#8b5cf6' : 'inherit'}; font-weight: ${isOffline ? 'bold' : 'normal'};">
                        ${l.data_timestamp || '—'}${driftBadge}
                    </td>
                    <td style="padding: 8px 12px; font-family: monospace; color: var(--dj-text-sub);">
                        ${l.sync_time || '—'}
                    </td>
                    <td style="padding: 8px 12px; text-align: center;">${meterIds}</td>
                    <td style="padding: 8px 12px; text-align: right; font-family: monospace; font-size: 0.8rem; color: var(--dj-text-sub);">${l.ip_addr || '—'}</td>
                </tr>
            `;
        }).join("");
    } catch (err) {
        console.error("loadDeviceSyncLogs error:", err);
    }
};

function formatSecondsAgo(sec) {
    if (sec < 60) return `${sec}s ago`;
    if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
    return `${Math.floor(sec / 3600)}h ago`;
}

function renderDeviceCard(d) {
    const online = d.online;
    const statusText = online ? "Online" : "Offline";
    const statusColor = online ? "var(--dj-success)" : "var(--dj-danger)";
    const meterIdsText = d.meter_ids && d.meter_ids.length
        ? d.meter_ids.map(id => `<span style="background:var(--dj-bg-sub); border:1px solid var(--dj-border); padding:2px 6px; border-radius:3px; font-size:0.75rem; font-family:monospace;">#${id}</span>`).join(" ")
        : `<span style="color:var(--dj-text-sub); font-size:0.8rem;">No meters responding</span>`;

    const configuredBadge = d.is_configured
        ? `<span style="background:var(--dj-success); color:white; padding:2px 6px; border-radius:3px; font-size:0.7rem; font-weight:bold; text-transform:uppercase;">Configured</span>`
        : `<span style="background:#999; color:white; padding:2px 6px; border-radius:3px; font-size:0.7rem; font-weight:bold; text-transform:uppercase;">Unconfigured</span>`;

    const labelInfo = d.is_configured && d.label
        ? `<tr><td style="padding:4px 0; color:var(--dj-text-sub);">Label</td><td style="padding:4px 0; text-align:right; font-weight:600;">${d.label}</td></tr>`
        : "";
    const plantInfo = d.is_configured && d.plant
        ? `<tr><td style="padding:4px 0; color:var(--dj-text-sub);">Plant</td><td style="padding:4px 0; text-align:right; font-weight:bold;">${d.plant || "—"}</td></tr>`
        : "";
    const locBadge = d.is_configured && d.plant ? `<tr><td style="padding:4px 0; color:var(--dj-text-sub);">Location</td><td style="padding:4px 0; text-align:right;">📍 ${d.location_name || "Unassigned"}</td></tr>` : "";

    const actionBtn = window.userRole === 'admin' ? (d.is_configured
        ? `<button type="button" class="action-btn edit-btn" style="padding:4px 12px; font-size:0.75rem;" onclick="openRegisterDeviceModal('${d.device_id}', '${d.ip_addr}', ${d.meter_count}, true)">Edit</button>
           <button type="button" class="action-btn delete-btn" style="padding:4px 12px; font-size:0.75rem;" onclick="unregisterDevice('${d.device_id}')">Unlink</button>`
        : `<button type="button" class="submit-btn" style="padding:5px 12px; font-size:0.75rem;" onclick="openRegisterDeviceModal('${d.device_id}', '${d.ip_addr}', ${d.meter_count}, false)">Configure</button>
           <button type="button" class="action-btn delete-btn" style="padding:4px 12px; font-size:0.75rem;" onclick="dismissUnconfiguredDevice('${d.device_id}')">Dismiss</button>`) : "";

    const headerTitle = d.is_configured && d.label ? `${d.device_id} <span style="font-weight:500; opacity:0.9;">— ${d.label}</span>` : d.device_id;

    return `
    <div style="border: 1px solid var(--dj-border); border-radius: 4px; background: var(--dj-bg); color: var(--dj-text); overflow: hidden; display: flex; flex-direction: column;">
        <div style="background: var(--dj-header-bg-sub); color: var(--dj-header-text); padding: 8px 12px; font-size: 13px; font-weight: bold; display: flex; justify-content: space-between; align-items: center;">
            <span>${headerTitle}</span>
            ${configuredBadge}
        </div>
        <div style="padding: 12px; flex: 1; display: flex; flex-direction: column; gap: 8px;">
            <table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;">
                <tr>
                    <td style="padding:4px 0; color:var(--dj-text-sub);">Status</td>
                    <td style="padding:4px 0; text-align:right; font-weight:bold; color:${statusColor};">${statusText}</td>
                </tr>
                <tr>
                    <td style="padding:4px 0; color:var(--dj-text-sub);">IP Address</td>
                    <td style="padding:4px 0; text-align:right; font-family:monospace;">${d.ip_addr ? `<a href="http://${d.ip_addr}/" target="_blank" rel="noopener noreferrer" title="Open Gateway Config Portal" style="color:var(--dj-link); font-weight:600; text-decoration:none;">${d.ip_addr} ↗</a>` : "—"}</td>
                </tr>
                <tr>
                    <td style="padding:4px 0; color:var(--dj-text-sub);">Last Seen</td>
                    <td style="padding:4px 0; text-align:right;">${formatSecondsAgo(d.seconds_ago)}</td>
                </tr>
                ${labelInfo}
                ${plantInfo}
                ${locBadge}
            </table>
            
            <div style="margin-top: 4px;">
                <div style="font-size:0.75rem; color:var(--dj-text-sub); margin-bottom:4px;">Meters Responding (${d.meter_count}):</div>
                <div style="display:flex; flex-wrap:wrap; gap:4px;">${meterIdsText}</div>
            </div>
        </div>
        <div style="padding: 8px 12px; background: var(--dj-bg-sub); border-top: 1px solid var(--dj-border); display: flex; justify-content: flex-end; gap: 8px;">
            ${actionBtn}
        </div>
    </div>`;
}

window.dismissUnconfiguredDevice = async function(deviceId) {
    if (!confirm(`Remove unconfigured device "${deviceId}" and its sync logs?`)) return;
    try {
        const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            alert(err.detail || "Failed to remove device");
            return;
        }
        showToast(`Device "${deviceId}" removed`);
        if (window.loadAllDevices) await loadAllDevices();
        if (window.loadDeviceSyncLogs) await loadDeviceSyncLogs();
    } catch (e) {
        alert("Network error removing device: " + e.message);
    }
};

function updateAdminStats(plants, devices, heartbeats) {
    const elPlants = document.getElementById("statPlants");
    const elMeters = document.getElementById("statMeters");
    const elDevices = document.getElementById("statDevices");
    const elOnline = document.getElementById("statOnline");
    if (elPlants) elPlants.textContent = plants?.length ?? 0;
    if (elMeters) elMeters.textContent = devices?.length ?? 0;
    if (elDevices) elDevices.textContent = heartbeats?.length ?? 0;
    if (elOnline) elOnline.textContent = (heartbeats || []).filter(h => h.online).length;
    renderQuickSetupGuide();
}

function updateGroupStats() {
    const elGroups = document.getElementById("statGroupCount");
    const elMembers = document.getElementById("statMemberCount");
    if (elGroups) elGroups.textContent = globalMeterGroups.length;
    if (elMembers) elMembers.textContent = globalMeterGroups.reduce((s, g) => s + (g.members?.length || 0), 0);
    renderQuickSetupGuide();
}

function renderQuickSetupGuide() {
    const guide = document.getElementById("quickSetupGuide");
    if (!guide) return;
    if (localStorage.getItem("ems_hide_setup_guide") === "1") {
        guide.style.display = "none";
        return;
    }

    const hbCount = (window.globalHeartbeats || []).length;
    const configuredGateways = (window.globalHeartbeats || []).filter(h => h.is_configured).length;
    const plantCount = (globalPlants || []).length;
    const meterCount = (globalDevices || []).length;
    const readyGroups = (allMeterGroupsSnapshot.length > 0 ? allMeterGroupsSnapshot : globalMeterGroups)
        .filter(g => (g.members || []).length > 0).length;

    const steps = [
        {
            num: 1,
            title: "Connect Gateway",
            sub: hbCount > 0 ? `${configuredGateways}/${hbCount} registered` : "Power on ESP32",
            done: configuredGateways > 0,
            action: "if(typeof switchModel==='function') switchModel('devices', 'Discovered Devices')"
        },
        {
            num: 2,
            title: "Assign to Plant",
            sub: plantCount > 0 ? `${plantCount} plant${plantCount === 1 ? '' : 's'} ready` : "Create a plant",
            done: plantCount > 0,
            action: "if(typeof switchModel==='function') switchModel('plants', 'Plants')"
        },
        {
            num: 3,
            title: "Name Meters",
            sub: meterCount > 0 ? `${meterCount} meter${meterCount === 1 ? '' : 's'} configured` : "Auto or manual",
            done: meterCount > 0,
            action: "if(typeof switchModel==='function') switchModel('plants', 'Plants')"
        },
        {
            num: 4,
            title: "Group Meters",
            sub: readyGroups > 0 ? `${readyGroups} group${readyGroups === 1 ? '' : 's'} active` : "Optional rollups",
            done: readyGroups > 0,
            action: "if(typeof switchModel==='function') switchModel('groups', 'Meter Groups')"
        }
    ];

    guide.style.display = "block";
    guide.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:10px; flex-wrap:wrap;">
            <strong style="font-size:0.84rem; color:var(--dj-text);">Quick Setup Flow</strong>
            <button type="button" onclick="localStorage.setItem('ems_hide_setup_guide','1'); document.getElementById('quickSetupGuide').style.display='none';" style="background:none; border:none; color:var(--dj-text-sub); font-size:0.78rem; cursor:pointer;">Hide</button>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:8px;">
            ${steps.map(s => `
                <button type="button" onclick="${s.action}" style="text-align:left; padding:8px 10px; border-radius:4px; border:1px solid ${s.done ? 'rgba(22,163,74,0.35)' : 'var(--dj-border)'}; background:${s.done ? 'rgba(22,163,74,0.06)' : 'var(--dj-bg-sub)'}; cursor:pointer; display:flex; align-items:center; gap:8px;">
                    <span style="width:22px; height:22px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:0.75rem; font-weight:700; flex-shrink:0; background:${s.done ? '#16a34a' : 'var(--dj-header-bg, #417690)'}; color:#fff;">${s.done ? '✓' : s.num}</span>
                    <span style="min-width:0;">
                        <div style="font-size:0.8rem; font-weight:700; color:var(--dj-text);">${s.title}</div>
                        <div style="font-size:0.72rem; color:var(--dj-text-sub); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${s.sub}</div>
                    </span>
                </button>
            `).join("")}
        </div>
    `;
}

// ── Register Device Modal ──────────────────────────────────────────────────────

window.openRegisterDeviceModal = async function(deviceId, ipAddr, meterCount, isEdit) {
    document.getElementById("regDeviceId").value = deviceId;
    document.getElementById("regDeviceLabel").value = "";
    document.getElementById("regDeviceError").style.display = "none";

    // Preview
    document.getElementById("registerDevicePreview").innerHTML = `
        <div><strong style="color:var(--text-main);">Device ID:</strong> ${deviceId}</div>
        <div><strong style="color:var(--text-main);">IP Address:</strong> ${ipAddr || '—'}</div>
        <div><strong style="color:var(--text-main);">Active Meters:</strong> ${meterCount}</div>
    `;

    const sel = document.getElementById("regPlantSelect");
    const locSel = document.getElementById("regLocationSelect");

    // Populate location select first
    locSel.innerHTML = '<option value="">All Locations</option>';
    (globalLocations || []).forEach(loc => {
        const opt = document.createElement("option");
        opt.value = loc.id;
        opt.textContent = loc.name;
        locSel.appendChild(opt);
    });
    if (Array.isArray(globalPlantsDetailed) && globalPlantsDetailed.some(p => !p.location_id)) {
        const opt = document.createElement("option");
        opt.value = "__unassigned__";
        opt.textContent = "Unassigned";
        locSel.appendChild(opt);
    }

    function populatePlantsForLocation(locVal) {
        sel.innerHTML = '<option value="" disabled selected>Select a Plant…</option>';
        const source = Array.isArray(globalPlantsDetailed) && globalPlantsDetailed.length > 0
            ? globalPlantsDetailed
            : (globalPlants || []).map(name => ({ name, location_id: null, location_name: null }));

        const filtered = source.filter(p => {
            if (!locVal) return true;
            if (locVal === "__unassigned__") return !p.location_id;
            return String(p.location_id) === String(locVal);
        });

        filtered.forEach(p => {
            const opt = document.createElement("option");
            opt.value = p.name;
            opt.textContent = (!locVal && p.location_name) ? `${p.name} (${p.location_name})` : p.name;
            sel.appendChild(opt);
        });
    }

    populatePlantsForLocation("");

    // Filter plants when Location changes
    locSel.onchange = () => {
        populatePlantsForLocation(locSel.value);
    };

    // If user picks a plant while "All Locations" is selected, sync Location
    sel.onchange = () => {
        if (!locSel.value) {
            const selectedPlant = globalPlantsDetailed?.find(p => p.name === sel.value);
            if (selectedPlant && selectedPlant.location_id) {
                locSel.value = String(selectedPlant.location_id);
            }
        }
    };

    // If editing, pre-select current location & plant
    if (isEdit) {
        try {
            const cfgRes = await fetch("/api/device_configs");
            const cfgData = await cfgRes.json();
            const existing = cfgData.find(c => c.device_id === deviceId);
            if (existing) {
                const locVal = existing.location_id ? String(existing.location_id) : "";
                locSel.value = locVal;
                populatePlantsForLocation(locVal);
                sel.value = existing.plant;
                document.getElementById("regDeviceLabel").value = existing.label || "";
            }
        } catch (_) {}
    }

    document.getElementById("registerDeviceModal").style.display = "flex";
};

window.closeRegisterDeviceModal = function() {
    document.getElementById("registerDeviceModal").style.display = "none";
};

document.getElementById("registerDeviceForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("regDeviceError");
    errEl.style.display = "none";

    const payload = {
        device_id:   document.getElementById("regDeviceId").value,
        plant:       document.getElementById("regPlantSelect").value,
        label:       document.getElementById("regDeviceLabel").value.trim(),
        location_id: document.getElementById("regLocationSelect").value ? parseInt(document.getElementById("regLocationSelect").value) : null
    };

    try {
        const res = await fetch("/api/device_configs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Save failed");
        closeRegisterDeviceModal();
        if (window.loadDiscoveredDevices) loadDiscoveredDevices();
        if (window.loadAllDevices) loadAllDevices();
    } catch (err) {
        errEl.textContent = err.message;
        errEl.style.display = "block";
    }
});

window.showCustomConfirmModal = function({
    title = "Confirm Deletion",
    icon = "⚠️",
    message = "Are you sure you want to proceed?",
    submessage = "This action cannot be undone.",
    showDataCheckbox = false,
    checkboxLabel = "Also permanently delete all recorded sensor data (kWh readings & history)",
    confirmText = "Delete Permanently",
    onConfirm = null
}) {
    const modal = document.getElementById("customConfirmModal");
    if (!modal) {
        console.error("customConfirmModal element not found in DOM.");
        return;
    }

    const titleEl = document.getElementById("confirmModalTitle");
    const iconEl = document.getElementById("confirmModalIcon");
    const msgEl = document.getElementById("confirmModalMessage");
    const submsgEl = document.getElementById("confirmModalSubmessage");

    if (titleEl) titleEl.textContent = title;
    if (iconEl) iconEl.textContent = icon;
    if (msgEl) msgEl.innerHTML = message;
    if (submsgEl) submsgEl.innerHTML = submessage;
    
    const checkContainer = document.getElementById("confirmDataCheckContainer");
    const checkbox = document.getElementById("confirmDeleteDataCheckbox");
    const checkLabel = document.getElementById("confirmCheckboxLabel");

    if (showDataCheckbox && checkContainer) {
        checkContainer.style.display = "block";
        if (checkbox) checkbox.checked = false;
        if (checkLabel) checkLabel.textContent = checkboxLabel;
    } else if (checkContainer) {
        checkContainer.style.display = "none";
        if (checkbox) checkbox.checked = false;
    }

    const actionBtn = document.getElementById("confirmActionBtn");
    if (actionBtn) {
        actionBtn.textContent = confirmText;
        actionBtn.disabled = false;
        actionBtn.classList.remove("btn-loading");

        const newBtn = actionBtn.cloneNode(true);
        actionBtn.parentNode.replaceChild(newBtn, actionBtn);

        newBtn.addEventListener("click", async () => {
            const deleteData = checkbox ? checkbox.checked : false;
            newBtn.disabled = true;
            newBtn.classList.add("btn-loading");
            newBtn.textContent = "Processing...";
            try {
                if (onConfirm) await onConfirm({ deleteData });
                closeCustomConfirmModal();
            } catch (err) {
                newBtn.disabled = false;
                newBtn.classList.remove("btn-loading");
                newBtn.textContent = confirmText;
            }
        });
    }

    modal.style.display = "flex";
};

window.closeCustomConfirmModal = function() {
    const modal = document.getElementById("customConfirmModal");
    if (modal) modal.style.display = "none";
};

window.unregisterDevice = async function(deviceId) {
    showCustomConfirmModal({
        title: "Unlink Device",
        icon: "🔌",
        message: `Unlink device "${deviceId}" from its plant?`,
        submessage: "Historical data is NOT deleted. The device will show as unconfigured until re-registered.",
        confirmText: "Unlink Device",
        onConfirm: async () => {
            const res = await fetch(`/api/device_configs/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
            if (!res.ok) throw new Error("Unlink failed");
            if (window.loadDiscoveredDevices) loadDiscoveredDevices();
        }
    });
};



// ================= DATA FETCHING & RENDERING =================

function loadAllDevices() {
    Promise.all([
        fetch('/api/plants_detailed').then(res => res.json()),
        fetch('/api/meter_config').then(res => res.json()),
        fetch('/api/locations').then(res => res.json())
    ])
    .then(([plantsDetailed, devices, locations]) => {
        globalDevices = devices;
        globalPlantsDetailed = plantsDetailed;
        globalPlants = plantsDetailed.map(p => p.name);
        globalLocations = locations;
        
        populateLocationDropdown();
        renderPlants(globalPlants, devices);
        renderLocationsGrid(locations);
        updateAdminStats(globalPlants, devices, window.globalHeartbeats || []);

        // Now that globalPlantsDetailed is ready, fetch & render device cards.
        // This guarantees the Location row and Edit Location button always appear.
        loadDiscoveredDevices();
    })
    .catch(err => {
        console.error("Error fetching data:", err);
        if (plantsGridView) {
            plantsGridView.innerHTML = `<div class="admin-empty-state" style="color:#ef4444;">Failed to load data. Please try again.</div>`;
        }
    });
}

function loadLocations() {
    fetch('/api/locations').then(res => res.json()).then(data => {
        globalLocations = data;
        renderLocationsGrid(data);
        populateLocationDropdown();
    }).catch(e => console.error("Error loading locations", e));
}

function populateLocationDropdown() {
    const dropdownPlant = document.getElementById("newPlantLocation");
    const dropdownGroup = document.getElementById("newGroupLocation");
    const dropdownUpdate = document.getElementById("updateLocationSelect");
    
    let options = '<option value="">Unassigned</option>';
    globalLocations.forEach(loc => {
        options += `<option value="${loc.id}">${loc.name}</option>`;
    });
    
    if (dropdownPlant) dropdownPlant.innerHTML = options;
    if (dropdownGroup) dropdownGroup.innerHTML = options;
    if (dropdownUpdate) dropdownUpdate.innerHTML = options;
}

function renderPlants(plants, devices) {
    globalPlants = plants;

    // Group devices by plant
    globalGroupedDevices = {};
    plants.forEach(p => globalGroupedDevices[p] = []);

    devices.forEach(dev => {
        if (!globalGroupedDevices[dev.plant]) {
            globalGroupedDevices[dev.plant] = [];
            if (!plants.includes(dev.plant)) plants.push(dev.plant);
        }
        globalGroupedDevices[dev.plant].push(dev);
    });

    if (!plantsGridView) return;
    const expandedPlants = new Set(
        Array.from(plantsGridView.querySelectorAll(".psc-card.expanded"))
            .map(c => c.getAttribute("data-plant"))
            .filter(Boolean)
    );
    plantsGridView.innerHTML = "";

    if (document.getElementById("plantCountBadge")) {
        document.getElementById("plantCountBadge").textContent = plants.length;
    }

    if (plants.length === 0) {
        plantsGridView.innerHTML = `<div class="admin-empty-state">No plants configured yet. Create one to get started.</div>`;
        updateAdminStats(plants, devices, window.globalHeartbeats || []);
        return;
    }

    plants.forEach(plant => {
        const plantDevices = globalGroupedDevices[plant] || [];
        const heartbeats = window.globalHeartbeats || [];

        // Count online/offline meters
        let onlineCount = 0;
        plantDevices.forEach(dev => {
            const hb = heartbeats.find(h => h.plant === dev.plant && h.online);
            if (hb && hb.meter_ids && hb.meter_ids.includes(String(dev.meter_id))) onlineCount++;
        });
        const offlineCount = plantDevices.length - onlineCount;

        // Build meter table rows
        let tableRows = "";
        if (plantDevices.length === 0) {
            tableRows = `<tr><td colspan="5" class="psc-empty-row">No meters added yet. Click <strong>+ Add Meter</strong> to begin.</td></tr>`;
        } else {
            tableRows = plantDevices.map(dev => {
                const hb = heartbeats.find(h => h.plant === dev.plant && h.online);
                const isOnline = hb && hb.meter_ids && hb.meter_ids.includes(String(dev.meter_id));
                const statusDot = isOnline
                    ? `<span class="psc-status online">● Online</span>`
                    : `<span class="psc-status offline">● Offline</span>`;
                const typeLabel = dev.type === "incomer"
                    ? `<span class="psc-type-badge incomer">Incomer</span>`
                    : `<span class="psc-type-badge sub">Sub</span>`;
                return `<tr class="admin-table-row">
                    <td>${statusDot}</td>
                    <td><span class="psc-meter-id">#${dev.meter_id}</span></td>
                    <td>${dev.name || '<span style="color:var(--dj-text-sub)">—</span>'}</td>
                    <td>${typeLabel}</td>
                    <td style="text-align:right;">
                        ${window.userRole === 'admin' ? `
                        <button class="action-btn edit-btn psc-action" onclick='editDevice(${JSON.stringify(dev)})'>Edit</button>
                        <button class="action-btn delete-btn psc-action" onclick='deleteDevice(${dev.id})'>Delete</button>
                        ` : '<span style="color:var(--dj-text-sub); font-size: 0.8rem;">View Only</span>'}
                    </td>
                </tr>`;
            }).join("");
        }

        const safeId = plant.replace(/[^a-zA-Z0-9]/g, "_");

        // Online/offline status pills for compact view
        const onlinePill  = onlineCount > 0  ? `<span class="psc-pill online">● ${onlineCount} Online</span>` : "";
        const offlinePill = offlineCount > 0 ? `<span class="psc-pill offline">● ${offlineCount} Offline</span>` : "";
        const noPill      = plantDevices.length === 0 ? `<span class="psc-pill none">No meters</span>` : "";

        const plantDetail = globalPlantsDetailed.find(p => p.name === plant) || { location_name: "Unassigned" };
        const locationBadge = `<div style="font-size: 0.75rem; color: var(--dj-text-sub); margin-top: 4px; display: flex; align-items: center; gap: 4px;">📍 ${plantDetail.location_name || 'Unassigned'}</div>`;

        const card = document.createElement("div");
        card.className = "psc-card";
        card.setAttribute("data-plant", plant);
        card.id = "psc_" + safeId;
        card.innerHTML = `
            <!-- Compact card face (always visible) -->
            <div class="psc-face" onclick="expandPlantCard('${safeId}')" title="Click to manage">
                <div class="psc-face-left">
                    <div class="psc-avatar">🏭</div>
                    <div class="psc-face-info">
                        <div class="psc-plant-name plant-card-name-text">${plant}</div>
                        ${locationBadge}
                        <div class="psc-pills" style="margin-top: 6px;">
                            <span class="psc-pill count">${plantDevices.length} meter${plantDevices.length !== 1 ? "s" : ""}</span>
                            ${onlinePill}${offlinePill}${noPill}
                        </div>
                    </div>
                </div>
                <div class="psc-face-right">
                    <div class="psc-chevron" id="chevron_${safeId}">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                    </div>
                </div>
            </div>

            <!-- Full-width management panel (shown on expand) -->
            <div class="psc-panel" id="panel_${safeId}">
                <div class="psc-panel-header">
                    <div class="psc-panel-title">
                        <span style="font-size:1.3rem;">🏭</span>
                        <span>${plant}</span>
                        <span class="psc-panel-count">${plantDevices.length} meter${plantDevices.length !== 1 ? "s" : ""}</span>
                    </div>
                    <div class="psc-panel-btns">
                        <div class="action-dropdown">
                            <button class="action-dropdown-btn">Actions ▾</button>
                            <div class="action-dropdown-content action-card-menu">
                                <div class="action-card-title">Plant Actions</div>
                                <a class="action-card-item" href="/?plant=${encodeURIComponent(plant)}" target="_blank" rel="noopener noreferrer">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>
                                    <span class="action-card-item-text">
                                        <strong>Open Dashboard</strong>
                                        <small>Live &amp; shift telemetry</small>
                                    </span>
                                </a>
                                ${window.userRole === 'admin' ? `
                                <button class="action-card-item" onclick="window.openDeviceModal('${plant}')">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                                    <span class="action-card-item-text">
                                        <strong>Add Meter</strong>
                                        <small>Configure a new meter</small>
                                    </span>
                                </button>
                                <button class="action-card-item" onclick="openUpdateLocationModal('plant', '${plant}', ${plantDetail.location_id || 'null'})">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
                                    <span class="action-card-item-text">
                                        <strong>Edit Location</strong>
                                        <small>Assign or change site</small>
                                    </span>
                                </button>
                                <button class="action-card-item danger" onclick="deletePlant('${plant}')">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>
                                    <span class="action-card-item-text">
                                        <strong>Delete Plant</strong>
                                        <small>Remove plant &amp; meters</small>
                                    </span>
                                </button>
                                ` : ''}
                            </div>
                        </div>
                        <button class="psc-close-btn" onclick="collapsePlantCard('${safeId}')" title="Close">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                        </button>
                    </div>
                </div>
                <div class="psc-panel-body">
                    <table class="psc-table">
                        <thead>
                            <tr class="admin-table-header">
                                <th>Status</th><th>Meter ID</th><th>Name</th><th>Type</th><th style="text-align:right;">Actions</th>
                            </tr>
                        </thead>
                        <tbody>${tableRows}</tbody>
                    </table>
                </div>
            </div>
        `;
        plantsGridView.appendChild(card);

        if (expandedPlants.has(plant)) {
            card.classList.add("expanded");
            const panel = card.querySelector("#panel_" + safeId);
            const chevron = card.querySelector("#chevron_" + safeId);
            if (panel) panel.classList.add("open");
            if (chevron) chevron.style.transform = "rotate(180deg)";
        }
    });

    if (document.getElementById("plantSearchInput")?.value) {
        filterPlants();
    }
    updateAdminStats(plants, devices, window.globalHeartbeats || []);
}

window.expandPlantCard = function(safeId) {
    const card    = document.getElementById("psc_" + safeId);
    const panel   = document.getElementById("panel_" + safeId);
    const chevron = document.getElementById("chevron_" + safeId);
    if (!card || !panel) return;

    // Close any other open cards first
    document.querySelectorAll(".psc-card.expanded").forEach(c => {
        if (c !== card) {
            c.classList.remove("expanded");
            const otherId = c.id.replace("psc_", "");
            const otherPanel = document.getElementById("panel_" + otherId);
            const otherChev  = document.getElementById("chevron_" + otherId);
            if (otherPanel) otherPanel.classList.remove("open");
            if (otherChev)  otherChev.style.transform = "";
        }
    });

    const isOpen = card.classList.toggle("expanded");
    panel.classList.toggle("open", isOpen);
    if (chevron) chevron.style.transform = isOpen ? "rotate(180deg)" : "";
};

window.collapsePlantCard = function(safeId) {
    const card    = document.getElementById("psc_" + safeId);
    const panel   = document.getElementById("panel_" + safeId);
    const chevron = document.getElementById("chevron_" + safeId);
    if (card) card.classList.remove("expanded");
    if (panel) panel.classList.remove("open");
    if (chevron) chevron.style.transform = "";
};

window.filterPlants = function() {
    const input = document.getElementById("plantSearchInput").value.toLowerCase();
    const panels = plantsGridView.querySelectorAll(".psc-card");
    panels.forEach(panel => {
        const textSpan = panel.querySelector(".plant-card-name-text");
        if (textSpan) {
            const text = textSpan.textContent.toLowerCase();
            panel.style.display = text.includes(input) ? "" : "none";
        }
    });
};


window.openDeviceModal = function(plantName = "") {
    deviceModalTitle.innerText = "Add New Device";
    deviceForm.reset();
    currentConfigId = null;
    
    populatePlantSelect(plantName);
    const devPlantSelect = document.getElementById("devPlant");

    if (plantName) {
        devPlantSelect.style.opacity = "0.7";
        devPlantSelect.style.pointerEvents = "none";
    } else {
        devPlantSelect.style.opacity = "1";
        devPlantSelect.style.pointerEvents = "auto";
    }
    
    currentConfigId = null;
    devError.style.display = "none";
    deviceManagerModal.style.display = "flex";
};

window.closeDeviceModal = function closeDeviceModal() {
    deviceManagerModal.style.display = "none";
}

// ================= PLANT CREATION LOGIC =================

const plantModal = document.getElementById("plantModal");
const plantForm = document.getElementById("plantForm");
const newPlantName = document.getElementById("newPlantName");
const plantError = document.getElementById("plantError");

window.openPlantModal = function() {
    plantForm.reset();
    plantError.style.display = "none";
    plantModal.style.display = "flex";
};

window.closePlantModal = function() {
    plantModal.style.display = "none";
};

plantForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = newPlantName.value.trim();
    if (!name) return;

    if (window.globalPlants && window.globalPlants.map(p => p.toLowerCase()).includes(name.toLowerCase())) {
        plantError.innerText = "A plant with this name already exists.";
        plantError.style.display = "block";
        return;
    }

    const locId = document.getElementById("newPlantLocation") ? document.getElementById("newPlantLocation").value : "";
    const payload = { name: name };
    if (locId) payload.location_id = parseInt(locId);

    fetch("/api/plants", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
    })
    .then(res => res.json())
    .then(data => {
        if (data.success) {
            closePlantModal();
            loadAllDevices();
        } else {
            plantError.innerText = data.error || data.detail || "Failed to create plant.";
            plantError.style.display = "block";
        }
    })
    .catch(err => {
        console.error("Error creating plant:", err);
        plantError.innerText = "Network error. Please try again.";
        plantError.style.display = "block";
    });
});

window.showToast = function(message, type="success") {
    const container = document.getElementById("adminToastContainer");
    if (!container) return;
    
    const toast = document.createElement("div");
    toast.className = `admin-toast ${type}`;
    const icon = type === "success" ? "✅" : "❌";
    
    toast.innerHTML = `
        <span class="admin-toast-icon">${icon}</span>
        <span style="flex:1;">${message}</span>
    `;
    
    container.appendChild(toast);
    
    // Trigger animation
    setTimeout(() => {
        toast.classList.add("show");
    }, 10);
    
    // Remove after 3 seconds
    setTimeout(() => {
        toast.classList.remove("show");
        setTimeout(() => toast.remove(), 300);
    }, 3000);
};

// ================= DATA LOADING =================

// ================= LOCATIONS LOGIC =================

const INLINE_LOC_ID = "__inline_add_location__";

window.openCreateLocationModal = function() {
    // If already open, just focus
    if (document.getElementById("dynamicLocationModal")) {
        document.getElementById("dynLocName")?.focus();
        return;
    }

    const overlay = document.createElement("div");
    overlay.id = "dynamicLocationModal";
    overlay.style.cssText = `
        position: fixed; inset: 0;
        background: rgba(0,0,0,0.5);
        backdrop-filter: blur(3px);
        z-index: 9999;
        display: flex;
        align-items: center;
        justify-content: center;
        animation: fadeIn 0.15s ease;
    `;
    overlay.innerHTML = `
        <div style="
            background: var(--dj-bg, #fff);
            border: 1px solid var(--dj-border, #e2e8f0);
            border-radius: 6px;
            width: 100%;
            max-width: 420px;
            box-shadow: 0 20px 60px rgba(0,0,0,0.3);
            overflow: hidden;
            animation: slideDown 0.2s ease;
        ">
            <!-- Header -->
            <div style="background: var(--dj-header-bg, #417690); color: #fff; padding: 14px 20px; display: flex; align-items: center; justify-content: space-between;">
                <div style="display:flex; align-items:center; gap:10px;">
                    <span style="font-size:1.1rem;">📍</span>
                    <h3 style="margin:0; font-size:1rem; font-weight:600;">Add New Location</h3>
                </div>
                <button onclick="closeCreateLocationModal()" style="background:transparent; border:none; color:#fff; font-size:1.4rem; cursor:pointer; line-height:1; opacity:0.8;">&times;</button>
            </div>
            <!-- Body -->
            <div style="padding: 24px;">
                <form id="dynLocForm">
                    <div style="margin-bottom: 18px;">
                        <label for="dynLocName" style="display:block; font-size:0.78rem; font-weight:700; text-transform:uppercase; letter-spacing:0.06em; color:var(--dj-text-sub); margin-bottom:6px;">Location Name</label>
                        <input type="text" id="dynLocName" required placeholder="e.g. Chennai, Building A, Floor 2..."
                            style="width:100%; padding:9px 12px; border:1px solid var(--dj-border, #cbd5e1); border-radius:4px; background:var(--dj-bg,#fff); color:var(--dj-text,#1e293b); font-size:0.92rem; box-sizing:border-box; outline:none;">
                    </div>
                    <p id="dynLocError" style="display:none; color:var(--dj-danger,#dc2626); font-size:0.83rem; margin-bottom:12px;"></p>
                    <div style="display:flex; justify-content:flex-end; gap:10px;">
                        <button type="button" class="action-btn" onclick="closeCreateLocationModal()">Cancel</button>
                        <button type="submit" class="submit-btn">Save Location</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    // Close on backdrop click
    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeCreateLocationModal();
    });

    document.body.appendChild(overlay);
    document.getElementById("dynLocName")?.focus();

    // Form submit
    document.getElementById("dynLocForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const nameInput = document.getElementById("dynLocName").value.trim();
        const err = document.getElementById("dynLocError");
        if (!nameInput) return;

        if (window.globalLocations && window.globalLocations.find(l => l.name.toLowerCase() === nameInput.toLowerCase())) {
            err.textContent = "A location with this name already exists.";
            err.style.display = "block";
            return;
        }
        err.style.display = "none";

        try {
            const res = await fetch("/api/locations", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: nameInput })
            });
            if (res.ok) {
                closeCreateLocationModal();
                showToast(`Location "${nameInput}" created successfully`);
                loadLocations();
            } else {
                const data = await res.json();
                err.textContent = data.detail || "Failed to create location";
                err.style.display = "block";
            }
        } catch (ex) {
            err.textContent = "Network error. Please try again.";
            err.style.display = "block";
        }
    });
};

window.closeCreateLocationModal = function() {
    const modal = document.getElementById("dynamicLocationModal");
    if (modal) modal.remove();
    // Also hide legacy modal if present
    const legacy = document.getElementById("createLocationModal");
    if (legacy) legacy.style.display = "none";
    // Remove inline card if present
    const card = document.getElementById(INLINE_LOC_ID);
    if (card) card.remove();
};


window.closeDeleteLocationModal = function() {
    const modal = document.getElementById("deleteLocationModal");
    if (modal) modal.remove();
};

window.deleteLocation = function(id, name) {
    window.closeDeleteLocationModal();

    // Look up name if not provided
    if (!name && window.globalLocations) {
        const found = window.globalLocations.find(l => String(l.id) === String(id));
        if (found) name = found.name;
    }
    const locDisplayName = name ? `“${name}”` : "this location";
    const locText = name || "this location";

    const overlay = document.createElement("div");
    overlay.id = "deleteLocationModal";
    overlay.className = "modal-overlay";
    overlay.style.cssText = `
        position: fixed;
        inset: 0;
        background: rgba(0,0,0,0.55);
        backdrop-filter: blur(3px);
        z-index: 9999;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        animation: fadeIn 0.15s ease;
    `;

    overlay.innerHTML = `
        <div class="django-confirm-card" style="
            background: var(--dj-bg, #ffffff);
            color: var(--dj-text, #1e293b);
            border: 1px solid var(--dj-border, #cbd5e1);
            border-radius: 6px;
            width: 100%;
            max-width: 480px;
            box-shadow: 0 16px 40px rgba(0,0,0,0.25);
            overflow: hidden;
            animation: slideDown 0.2s ease;
        ">
            <!-- Django Header Bar -->
            <div style="background: var(--dj-header-bg, #417690); color: #ffffff; padding: 12px 18px; display: flex; justify-content: space-between; align-items: center;">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                        <line x1="12" y1="9" x2="12" y2="13"></line>
                        <line x1="12" y1="17" x2="12.01" y2="17"></line>
                    </svg>
                    <h3 style="margin: 0; font-size: 1.05rem; font-weight: 500; letter-spacing: 0.02em;">Are you sure?</h3>
                </div>
                <button type="button" onclick="closeDeleteLocationModal()" style="background: transparent; border: none; color: #ffffff; font-size: 1.4rem; cursor: pointer; line-height: 1; padding: 0 4px;" title="Close">&times;</button>
            </div>

            <!-- Django Body Content -->
            <div style="padding: 20px 22px;">
                <p style="margin: 0 0 14px 0; font-size: 0.95rem; line-height: 1.5; color: var(--dj-text, #1e293b);">
                    Are you sure you want to delete the location <strong style="color: var(--dj-text, #1e293b);">${locDisplayName}</strong>? All of the following changes will take place:
                </p>

                <!-- Django Object Tree List -->
                <div style="background: var(--dj-bg-sub, #f8f9fa); border: 1px solid var(--dj-border, #cbd5e1); border-left: 4px solid #ba2121; border-radius: 4px; padding: 12px 16px; margin-bottom: 16px;">
                    <div style="font-weight: 600; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--dj-text-sub, #64748b); margin-bottom: 6px;">Summary of changes:</div>
                    <ul style="margin: 0; padding-left: 20px; font-size: 0.88rem; color: var(--dj-text-sub, #64748b); line-height: 1.6;">
                        <li>Location record: <strong style="color: var(--dj-text, #1e293b);">${locText}</strong> will be permanently deleted.</li>
                        <li>Plants in this location will be <strong style="color: var(--dj-text, #1e293b);">unassigned</strong>.</li>
                    </ul>
                </div>

                <!-- Django Warning Callout -->
                <div class="django-errornote" style="display: flex; align-items: center; gap: 8px; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 9px 12px; border-radius: 4px; font-size: 0.84rem; margin-bottom: 4px;">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                    <span>This action cannot be undone.</span>
                </div>

                <div id="deleteLocationError" class="inline-note" style="display: none; color: #ba2121; margin-top: 12px; font-size: 0.85rem; padding: 8px 12px; background: rgba(186, 33, 33, 0.1); border: 1px solid rgba(186, 33, 33, 0.3); border-radius: 4px;"></div>
            </div>

            <!-- Django Submit Row Footer -->
            <div style="background: var(--dj-bg-sub, #f8f9fa); border-top: 1px solid var(--dj-border, #cbd5e1); padding: 12px 20px; display: flex; justify-content: space-between; align-items: center;">
                <button type="button" onclick="closeDeleteLocationModal()" style="background: transparent; border: 1px solid var(--dj-border, #cbd5e1); color: var(--dj-text, #1e293b); padding: 8px 16px; border-radius: 4px; cursor: pointer; font-size: 0.88rem; font-weight: 500; transition: background 0.15s;">
                    No, take me back
                </button>
                <button type="button" id="confirmDeleteLocBtn" style="background: #ba2121; color: #ffffff; border: none; padding: 8px 20px; border-radius: 4px; cursor: pointer; font-size: 0.88rem; font-weight: 600; transition: background 0.15s; display: inline-flex; align-items: center; gap: 6px; box-shadow: 0 1px 3px rgba(0,0,0,0.15);">
                    Yes, I’m sure
                </button>
            </div>
        </div>
    `;

    // Close on outside click
    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeDeleteLocationModal();
    });

    // Close on Escape key
    const onKeydown = (e) => {
        if (e.key === "Escape") {
            closeDeleteLocationModal();
            document.removeEventListener("keydown", onKeydown);
        }
    };
    document.addEventListener("keydown", onKeydown);

    document.body.appendChild(overlay);

    // Confirm button action
    const confirmBtn = document.getElementById("confirmDeleteLocBtn");
    const errEl = document.getElementById("deleteLocationError");

    confirmBtn.addEventListener("click", async () => {
        confirmBtn.disabled = true;
        confirmBtn.textContent = "Deleting...";
        errEl.style.display = "none";

        try {
            const res = await fetch(`/api/locations/${id}`, { method: "DELETE" });
            if (res.ok) {
                closeDeleteLocationModal();
                showToast("Location deleted successfully");
                loadAllDevices();
            } else {
                const data = await res.json().catch(() => ({}));
                errEl.textContent = data.detail || "Failed to delete location";
                errEl.style.display = "block";
                confirmBtn.disabled = false;
                confirmBtn.textContent = "Yes, I’m sure";
            }
        } catch (err) {
            console.error(err);
            errEl.textContent = "Network error. Please try again.";
            errEl.style.display = "block";
            confirmBtn.disabled = false;
            confirmBtn.textContent = "Yes, I’m sure";
        }
    });
};

window.openUpdateLocationModal = function(type, id, currentLocationId) {
    document.getElementById("updateLocationType").value = type;
    document.getElementById("updateLocationId").value = id;
    document.getElementById("updateLocationSelect").value = currentLocationId || "";
    document.getElementById("updateLocationError").style.display = "none";
    document.getElementById("updateLocationModal").style.display = "flex";
};

window.closeUpdateLocationModal = function() {
    document.getElementById("updateLocationModal").style.display = "none";
};

document.getElementById("updateLocationForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const type = document.getElementById("updateLocationType").value;
    const id = document.getElementById("updateLocationId").value;
    const locId = document.getElementById("updateLocationSelect").value;
    const errEl = document.getElementById("updateLocationError");
    
    let url = "";
    if (type === "plant") {
        url = `/api/plants/${encodeURIComponent(id)}/location`;
    } else if (type === "group") {
        url = `/api/meter_groups/${id}/location`;
    }
    
    try {
        const res = await fetch(url, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ location_id: locId ? parseInt(locId) : null })
        });
        if (res.ok) {
            closeUpdateLocationModal();
            loadAllDevices(); // Refreshes both plants and locations views
            if (type === "group") loadMeterGroups(); // Refresh groups view
            showToast(`Location updated successfully for ${type}`);
        } else {
            const data = await res.json();
            errEl.innerHTML = `<span style='color:red;'>${data.detail || 'Failed to update location'}</span>`;
            errEl.style.display = "block";
        }
    } catch (err) {
        errEl.innerHTML = `<span style='color:red;'>Network error</span>`;
        errEl.style.display = "block";
    }
});

function renderLocationsGrid(locations) {
    const grid = document.getElementById("locationsGridView");
    if (!grid) return;
    grid.innerHTML = "";
    
    if (document.getElementById("statLocations")) {
        document.getElementById("statLocations").textContent = locations.length;
    }
    
    if (locations.length === 0) {
        grid.innerHTML = `<div class="admin-empty-state">No locations configured yet. Create one to organize your plants.</div>`;
        return;
    }
    
    locations.forEach(loc => {
        const plantsInLoc = globalPlantsDetailed.filter(p => p.location_id === loc.id);
        const pCount = plantsInLoc.length;
        
        const groupsInLoc = typeof globalMeterGroups !== "undefined" ? globalMeterGroups.filter(g => g.location_id === loc.id) : [];
        const gCount = groupsInLoc.length;

        const safeId = "loc_" + loc.id;

        // ── Plants grid cards ──────────────────────────────────────────────────
        const plantCardsHtml = plantsInLoc.length === 0
            ? `<div class="loc-empty-state">No plants assigned to this location.</div>`
            : plantsInLoc.map(p => {
                const devs = globalDevices.filter(d => d.plant === p.name);
                return `
                    <div class="loc-mini-card">
                        <div class="loc-mini-card-top">
                            <span>🏭</span>
                            <span>${p.name}</span>
                        </div>
                        <div class="loc-mini-card-footer">
                            <span class="loc-mini-card-meta">${devs.length} meter(s)</span>
                            <a href="/?plant=${encodeURIComponent(p.name)}" target="_blank" rel="noopener noreferrer" class="loc-mini-card-link">Dashboard →</a>
                        </div>
                    </div>
                `;
              }).join("");

        // ── Groups grid cards ──────────────────────────────────────────────────
        const groupCardsHtml = groupsInLoc.length === 0
            ? `<div class="loc-empty-state">No meter groups assigned to this location.</div>`
            : groupsInLoc.map(g => `
                    <div class="loc-mini-card">
                        <div class="loc-mini-card-top">
                            <span>📂</span>
                            <span>${g.name}</span>
                        </div>
                        <div class="loc-mini-card-footer">
                            <span class="loc-mini-card-meta">${g.members.length} meter(s)</span>
                            <a href="/group_dashboards?group=${g.id}" target="_blank" rel="noopener noreferrer" class="loc-mini-card-link">Dashboard →</a>
                        </div>
                    </div>
                `).join("");
        
        const card = document.createElement("div");
        card.className = "psc-card";
        card.id = safeId;
        card.innerHTML = `
            <!-- Compact card face -->
            <div class="psc-face" onclick="expandLocationCard('${safeId}')" title="Click to manage">
                <div class="psc-face-left">
                    <div class="psc-avatar" style="font-size:1rem;">📍</div>
                    <div class="psc-face-info">
                        <div class="psc-plant-name plant-card-name-text">${loc.name}</div>
                        <div class="psc-pills" style="margin-top:6px;">
                            <span class="psc-pill count" style="background:rgba(65, 118, 144, 0.1); color:var(--dj-header-bg); border-color:rgba(65, 118, 144, 0.2);">${pCount} Plant${pCount !== 1 ? 's' : ''}</span>
                            <span class="psc-pill count" style="background:rgba(16, 185, 129, 0.1); color:#10b981; border-color:rgba(16, 185, 129, 0.2);">${gCount} Group${gCount !== 1 ? 's' : ''}</span>
                        </div>
                    </div>
                </div>
                <div class="psc-face-right">
                    <div class="psc-chevron" id="chevron_${safeId}">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                    </div>
                </div>
            </div>

            <!-- Full-width management panel -->
            <div class="psc-panel" id="panel_${safeId}">
                <div class="psc-panel-header">
                    <div class="psc-panel-title">
                        <span style="font-size:1.2rem;">📍</span>
                        <span>${loc.name}</span>
                    </div>
                    <div class="psc-panel-btns">
                        ${window.userRole === 'admin' ? `
                        <div class="action-dropdown">
                            <button class="action-dropdown-btn">Actions ▾</button>
                            <div class="action-dropdown-content action-card-menu">
                                <div class="action-card-title">Location Actions</div>
                                <button class="action-card-item" onclick="openRenameLocationModal(${loc.id}, ${JSON.stringify(loc.name).replace(/"/g, '&quot;')})">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                                    <span class="action-card-item-text">
                                        <strong>Edit Location Name</strong>
                                        <small>Rename this site</small>
                                    </span>
                                </button>
                                <button class="action-card-item danger" onclick="deleteLocation(${loc.id}, ${JSON.stringify(loc.name).replace(/"/g, '&quot;')})">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>
                                    <span class="action-card-item-text">
                                        <strong>Delete Location</strong>
                                        <small>Remove site &amp; unassign</small>
                                    </span>
                                </button>
                            </div>
                        </div>
                        ` : ''}
                        <button class="psc-close-btn" onclick="collapseLocationCard('${safeId}')" title="Close">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                        </button>
                    </div>
                </div>
                <div class="psc-panel-body loc-split-grid">

                    <!-- ── Separate Plants Grid ── -->
                    <div class="loc-subcard">
                        <div class="loc-subcard-header">
                            <span class="loc-subcard-title">
                                <span>🏭</span>
                                <span>Plants</span>
                                <span class="loc-subcard-count" style="background:rgba(65,118,144,0.15); color:var(--dj-header-bg); border:1px solid rgba(65,118,144,0.25);">${pCount}</span>
                            </span>
                        </div>
                        <div class="loc-card-grid">
                            ${plantCardsHtml}
                        </div>
                    </div>

                    <!-- ── Separate Meter Groups Grid ── -->
                    <div class="loc-subcard">
                        <div class="loc-subcard-header">
                            <span class="loc-subcard-title">
                                <span>📂</span>
                                <span>Meter Groups</span>
                                <span class="loc-subcard-count" style="background:rgba(16,185,129,0.15); color:#10b981; border:1px solid rgba(16,185,129,0.25);">${gCount}</span>
                            </span>
                        </div>
                        <div class="loc-card-grid">
                            ${groupCardsHtml}
                        </div>
                    </div>

                </div>
            </div>
        `;
        grid.appendChild(card);
    });
}

window.closeRenameLocationModal = function() {
    document.getElementById("dynamicRenameLocationModal")?.remove();
};

window.openRenameLocationModal = function(locationId, currentName) {
    document.getElementById("dynamicRenameLocationModal")?.remove();

    const overlay = document.createElement("div");
    overlay.id = "dynamicRenameLocationModal";
    overlay.style.cssText = `
        position: fixed; inset: 0;
        background: rgba(0,0,0,0.5);
        backdrop-filter: blur(3px);
        z-index: 9999;
        display: flex;
        align-items: center;
        justify-content: center;
        animation: fadeIn 0.15s ease;
    `;
    overlay.innerHTML = `
        <div style="
            background: var(--dj-bg, #fff);
            border: 1px solid var(--dj-border, #e2e8f0);
            border-radius: 6px;
            width: 100%;
            max-width: 420px;
            box-shadow: 0 20px 60px rgba(0,0,0,0.3);
            overflow: hidden;
            animation: slideDown 0.2s ease;
        ">
            <div style="background: var(--dj-header-bg, #417690); color: #fff; padding: 14px 20px; display: flex; align-items: center; justify-content: space-between;">
                <div style="display:flex; align-items:center; gap:10px;">
                    <span style="font-size:1.1rem;">📍</span>
                    <h3 style="margin:0; font-size:1rem; font-weight:600;">Edit Location</h3>
                </div>
                <button type="button" onclick="closeRenameLocationModal()" style="background:transparent; border:none; color:#fff; font-size:1.4rem; cursor:pointer; line-height:1; opacity:0.8;">&times;</button>
            </div>
            <div style="padding: 24px;">
                <form id="dynRenameLocForm">
                    <div style="margin-bottom: 18px;">
                        <label for="dynRenameLocName" style="display:block; font-size:0.78rem; font-weight:700; text-transform:uppercase; letter-spacing:0.06em; color:var(--dj-text-sub); margin-bottom:6px;">Location Name</label>
                        <input type="text" id="dynRenameLocName" required placeholder="Enter location name..."
                            style="width:100%; padding:9px 12px; border:1px solid var(--dj-border, #cbd5e1); border-radius:4px; background:var(--dj-bg,#fff); color:var(--dj-text,#1e293b); font-size:0.92rem; box-sizing:border-box; outline:none;">
                    </div>
                    <p id="dynRenameLocError" style="display:none; color:var(--dj-danger,#dc2626); font-size:0.83rem; margin-bottom:12px;"></p>
                    <div style="display:flex; justify-content:flex-end; gap:10px;">
                        <button type="button" class="action-btn" onclick="closeRenameLocationModal()">Cancel</button>
                        <button type="submit" class="submit-btn">Save Changes</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeRenameLocationModal();
    });

    document.body.appendChild(overlay);
    const inputEl = document.getElementById("dynRenameLocName");
    if (inputEl) {
        inputEl.value = currentName || "";
        inputEl.focus();
        inputEl.select();
    }

    document.getElementById("dynRenameLocForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const trimmed = (inputEl?.value || "").trim();
        const err = document.getElementById("dynRenameLocError");
        if (!trimmed) {
            err.textContent = "Location name is required.";
            err.style.display = "block";
            return;
        }
        if (trimmed === currentName) {
            closeRenameLocationModal();
            return;
        }
        err.style.display = "none";

        try {
            const res = await fetch(`/api/locations/${locationId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: trimmed })
            });
            const data = await res.json();
            if (!res.ok) {
                err.textContent = data.detail || "Failed to rename location.";
                err.style.display = "block";
                return;
            }
            closeRenameLocationModal();
            await loadLocations();
            if (typeof loadPlants === "function") await loadPlants();
        } catch (ex) {
            err.textContent = "Network error: " + ex.message;
            err.style.display = "block";
        }
    });
};

window.expandLocationCard = function(safeId) {
    document.querySelectorAll("#locationsGridView .psc-card.expanded").forEach(c => {
        if (c.id !== safeId) collapseLocationCard(c.id);
    });
    
    const card = document.getElementById(safeId);
    if (!card) return;
    card.classList.add("expanded");
    
    const panel = document.getElementById("panel_" + safeId);
    if (panel) panel.classList.add("open");
    
    const chev = document.getElementById("chevron_" + safeId);
    if (chev) chev.style.transform = "rotate(180deg)";
};

window.collapseLocationCard = function(safeId) {
    const card = document.getElementById(safeId);
    if (!card) return;
    card.classList.remove("expanded");
    
    const panel = document.getElementById("panel_" + safeId);
    if (panel) panel.classList.remove("open");
    
    const chev = document.getElementById("chevron_" + safeId);
    if (chev) chev.style.transform = "rotate(0deg)";
};


window.editDevice = function(dev) {
    deviceModalTitle.innerText = "Edit Device";
    populatePlantSelect(dev.plant);
    document.getElementById("devPlant").readOnly = false;
    document.getElementById("devPlant").style.opacity = "1";
    document.getElementById("devMeterId").value = dev.meter_id;
    document.getElementById("devName").value = dev.name;
    document.getElementById("devType").value = dev.type;
    currentConfigId = dev.id;
    devError.style.display = "none";
    deviceManagerModal.style.display = "flex";
};

window.deleteDevice = function(id) {
    showCustomConfirmModal({
        title: "Delete Submeter",
        icon: "🗑️",
        message: "Are you sure you want to delete this submeter configuration?",
        submessage: "This action will remove the meter from your plant monitoring list.",
        confirmText: "Delete Submeter",
        onConfirm: async () => {
            const res = await fetch(`/api/meter_config/${id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error("Failed to delete submeter.");
            showToast("Device deleted successfully");
            if (window.loadAllDevices) loadAllDevices();
        }
    });
};

window.deletePlant = function(plantName) {
    showCustomConfirmModal({
        title: "Delete Plant",
        icon: "🏭",
        message: `Are you sure you want to delete plant "${plantName}"?`,
        submessage: "This will remove the plant and ALL its meter configurations from the dashboard.",
        showDataCheckbox: true,
        checkboxLabel: `Also permanently delete all recorded sensor readings (kWh history) for "${plantName}"`,
        confirmText: "Delete Plant",
        onConfirm: async ({ deleteData }) => {
            const url = `/api/plants/${encodeURIComponent(plantName)}?delete_data=${deleteData}`;
            const res = await fetch(url, { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Delete failed');
            showToast("Plant deleted successfully");
            if (window.loadAllDevices) loadAllDevices();
        }
    });
};

deviceForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    devError.style.display = "none";
    
    const payload = {
        plant: document.getElementById("devPlant").value,
        meter_id: document.getElementById("devMeterId").value,
        name: document.getElementById("devName").value,
        type: document.getElementById("devType").value
    };
    if (currentConfigId) {
        payload.id = currentConfigId;
    }
    
    // In our backend, saving handles both insert and update based on plant+meter_id.
    // However, if we edit and change meter_id, it might create a new one instead of updating.
    // The current API in app.py uses plant+meter_id as unique keys.
    fetch('/api/meter_config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    })
    .then(async res => {
        const data = await res.json();
        if(!res.ok) throw new Error(data.error || "Save failed");
        return data;
    })
    .then(data => {
        closeDeviceModal();
        showToast("Device saved successfully");
        loadAllDevices();
    })
    .catch(err => {
        devError.textContent = err.message;
        devError.style.display = "block";
    });
});


// ================= IMPORT CONFIG =================
window.handleImportConfig = function(input) {
    const file = input.files[0];
    if (!file) return;

    const resultBanner = document.getElementById("importResult");
    resultBanner.style.display = "none";

    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const jsonPayload = JSON.parse(e.target.result);
            
            fetch("/api/import_config", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(jsonPayload)
            })
            .then(async res => {
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || data.detail || "Import failed");
                return data;
            })
            .then(data => {
                resultBanner.style.background = "linear-gradient(135deg, rgba(22,163,74,0.15), rgba(21,128,61,0.1))";
                resultBanner.style.border = "1px solid rgba(22,163,74,0.4)";
                resultBanner.style.color = "#16a34a";
                resultBanner.innerHTML = `
                    ✅ <strong>Config Imported Successfully!</strong>
                    &nbsp;|&nbsp; ${data.meters_upserted} meter(s) updated
                    &nbsp;|&nbsp; ${data.plants_added} new plant(s) added
                    &nbsp;— <em>Your existing meter data is safe.</em>
                `;
                resultBanner.style.display = "block";
                loadAllDevices(); // Refresh the table
            })
            .catch(err => {
                resultBanner.style.background = "linear-gradient(135deg, rgba(239,68,68,0.15), rgba(220,38,38,0.1))";
                resultBanner.style.border = "1px solid rgba(239,68,68,0.4)";
                resultBanner.style.color = "#ef4444";
                resultBanner.innerHTML = `❌ <strong>Import Failed:</strong> ${err.message}`;
                resultBanner.style.display = "block";
            });
        } catch (err) {
            resultBanner.style.background = "linear-gradient(135deg, rgba(239,68,68,0.15), rgba(220,38,38,0.1))";
            resultBanner.style.border = "1px solid rgba(239,68,68,0.4)";
            resultBanner.style.color = "#ef4444";
            resultBanner.innerHTML = `❌ <strong>Import Failed:</strong> Invalid JSON file formatting.`;
            resultBanner.style.display = "block";
        }
    };
    
    reader.readAsText(file);
    
    // Reset file input so same file can be re-selected if needed
    input.value = "";
}

function populatePlantSelect(selectedValue = "") {
    const devPlantSelect = document.getElementById("devPlant");
    devPlantSelect.innerHTML = '<option value="" disabled selected>Select a Plant...</option>';
    
    globalPlants.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = p;
        devPlantSelect.appendChild(opt);
    });
    
    if (selectedValue && globalPlants.includes(selectedValue)) {
        devPlantSelect.value = selectedValue;
    }
};

// ================= CUSTOM METER GROUPS =================

let globalMeterGroups = [];
let allMeterGroupsSnapshot = [];

async function loadMeterGroups() {
    try {
        const filterVal = document.getElementById("groupFilterSelect")?.value || "all";
        const priorityFilter = document.getElementById("groupPriorityFilter")?.value || "all";

        const params = new URLSearchParams();
        if (filterVal !== "all") params.set("group_id", filterVal);
        if (priorityFilter !== "all") params.set("priority", priorityFilter);

        const queryStr = params.toString();
        const filteredUrl = queryStr ? `/api/meter_groups?${queryStr}` : "/api/meter_groups";

        const [filteredRes, allRes] = await Promise.all([
            fetch(filteredUrl),
            queryStr ? fetch("/api/meter_groups") : Promise.resolve(null),
        ]);

        if (filteredRes.ok) {
            globalMeterGroups = await filteredRes.json();
            allMeterGroupsSnapshot = allRes && allRes.ok ? await allRes.json() : globalMeterGroups;
            updateGroupFilterSelect();
            renderMeterGroups();
            renderGroupPresets();

            // Re-render locations grid so it shows the correct group counts
            if (typeof globalLocations !== "undefined" && globalLocations.length > 0) {
                renderLocationsGrid(globalLocations);
            }
        }
    } catch (e) {
        console.error("Failed to load meter groups", e);
    }
}

async function renderGroupPresets() {
    const container = document.getElementById("groupPresetsList");
    if (!container) return;
    try {
        const res = await fetch("/api/meter_groups/presets");
        if (!res.ok) throw new Error("Failed");
        const presets = await res.json();
        if (!presets.length) {
            container.innerHTML = `<div class="admin-empty-state">Configure meters first to use presets.</div>`;
            return;
        }
        window._availablePresets = presets;
        
        const optionsHtml = presets.map((p, i) => `
            <option value="${i}">${p.label}</option>
        `).join("");

        container.innerHTML = `
            <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
                <select id="presetSelect" class="form-control" style="flex: 1; min-width: 200px;">
                    ${optionsHtml}
                </select>
                <button type="button" class="submit-btn" style="padding: 9px 16px;" onclick="executeSelectedPreset()">
                    Create / Update
                </button>
                ${window.userRole === 'admin' ? `
                <button type="button" class="action-btn" style="padding: 9px 14px; border: 1px solid var(--dj-border); background: var(--dj-bg-sub); color: var(--dj-text); font-weight: 600;" onclick="openCreateGroupModal()">
                    + Create Meter Group
                </button>
                ` : ''}
            </div>
        `;
    } catch {
        container.innerHTML = `<div class="admin-empty-state">Could not load presets.</div>`;
    }
}
window.executeSelectedPreset = function() {
    const sel = document.getElementById("presetSelect");
    if (!sel || !window._availablePresets) return;
    const p = window._availablePresets[sel.value];
    if (p) {
        createGroupPreset(p.id, p.plant);
    }
};

window.createGroupPreset = async function(presetId, plant) {
    try {
        const res = await fetch("/api/meter_groups/presets", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ preset_id: presetId, plant }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Failed");
        showToast(`Group "${data.name}" created successfully`);
        loadMeterGroups();
    } catch (e) {
        showToast(e.message || "Failed to create preset group", "error");
    }
};

function updateGroupFilterSelect() {
    const sel = document.getElementById("groupFilterSelect");
    if (!sel) return;
    const source = allMeterGroupsSnapshot.length > 0 ? allMeterGroupsSnapshot : globalMeterGroups;
    const currentVal = sel.value;
    sel.innerHTML = '<option value="all">All Groups</option>';
    source.forEach(g => {
        const opt = document.createElement("option");
        opt.value = g.id;
        opt.textContent = g.name;
        sel.appendChild(opt);
    });
    if (source.some(g => g.id.toString() === currentVal)) {
        sel.value = currentVal;
    }
}

window.filterMeterGroups = function() {
    loadMeterGroups();
};

function getGroupPriority(g) {
    const memberCount = (g.members || []).length;
    if (memberCount === 0) {
        return {
            key: "needs_meters",
            label: "Empty",
            color: "#d97706",
            bg: "rgba(217, 119, 6, 0.12)",
            rank: 1,
        };
    }
    if (!g.location_name) {
        return {
            key: "no_location",
            label: "No Location",
            color: "#0284c7",
            bg: "rgba(2, 132, 199, 0.12)",
            rank: 2,
        };
    }
    return {
        key: "active",
        label: "Ready",
        color: "#16a34a",
        bg: "rgba(22, 163, 74, 0.12)",
        rank: 3,
    };
}

function renderGroupPriorityStrip() {
    const strip = document.getElementById("groupPriorityStrip");
    if (!strip) return;
    const source = allMeterGroupsSnapshot.length > 0 ? allMeterGroupsSnapshot : globalMeterGroups;
    const total = source.length;
    const needsMeters = source.filter(g => (g.members || []).length === 0).length;
    const activeCount = source.filter(g => (g.members || []).length > 0 && g.location_name).length;
    const totalMembers = source.reduce((acc, g) => acc + (g.members || []).length, 0);

    const kpis = [
        { label: "Total Groups", value: total, color: "var(--dj-header-bg, #417690)" },
        { label: "Ready", value: activeCount, color: "#16a34a" },
        { label: "Empty Groups", value: needsMeters, color: needsMeters > 0 ? "#d97706" : "var(--dj-text-sub)" },
        { label: "Linked Meters", value: totalMembers, color: "#0284c7" },
    ];
    strip.innerHTML = kpis.map(k => `
        <div style="background: var(--dj-bg); border: 1px solid var(--dj-border); border-radius: 6px; padding: 10px 14px;">
            <div style="font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--dj-text-sub); font-weight: 700;">${k.label}</div>
            <div style="font-size: 1.35rem; font-weight: 700; color: ${k.color}; margin-top: 2px;">${k.value}</div>
        </div>
    `).join("");
}

function renderMeterGroups() {
    const list = document.getElementById("meterGroupsList");
    if (!list) return;

    renderGroupPriorityStrip();

    if (globalMeterGroups.length === 0) {
        list.innerHTML = `<div class="admin-empty-state">No custom groups created yet. Click <strong>+ Add Meter Group</strong> above to create one.</div>`;
        updateGroupStats();
        return;
    }

    const filterVal = document.getElementById("groupFilterSelect")?.value || "all";
    const priorityFilter = document.getElementById("groupPriorityFilter")?.value || "all";

    // Determine which groups pass the filters, sorted by priority rank then name
    const groups = globalMeterGroups
        .filter(g => {
            if (filterVal !== "all" && g.id.toString() !== filterVal) return false;
            if (priorityFilter !== "all" && getGroupPriority(g).key !== priorityFilter) return false;
            return true;
        })
        .sort((a, b) => getGroupPriority(a).rank - getGroupPriority(b).rank || a.name.localeCompare(b.name));

    if (groups.length === 0) {
        list.innerHTML = `<div class="admin-empty-state">No groups match the current filter.</div>`;
        updateGroupStats();
        return;
    }

    // Build plant options for inline add-meter form
    let plantOptions = '<option value="" disabled selected>Select a Plant...</option>';
    globalPlants.forEach(p => { plantOptions += `<option value="${p}">${p}</option>`; });

    list.innerHTML = "";

    groups.forEach(g => {
        const safeId = "grp_" + g.id;
        const prio = getGroupPriority(g);

        // Meter table rows
        let tableRows = "";
        if (g.members.length === 0) {
            tableRows = `<tr><td colspan="4" class="psc-empty-row">No meters assigned yet. Click <strong>Edit Meters</strong> above to pick meters.</td></tr>`;
        } else {
            tableRows = g.members.map(m => `
                <tr class="admin-table-row">
                    <td><span class="psc-pill count" style="border-radius:4px;">${m.plant}</span></td>
                    <td>${m.meter_name || '<span style="color:var(--dj-text-sub)">—</span>'}</td>
                    <td><span class="psc-meter-id">#${m.meter_id}</span></td>
                    <td style="text-align:right;">
                        ${window.userRole === 'admin' ? `<button onclick="removeGroupMember(${g.id}, ${m.id})" class="action-btn delete-btn psc-action">Remove</button>` : '<span style="color:var(--dj-text-sub); font-size: 0.8rem;">View Only</span>'}
                    </td>
                </tr>
            `).join("");
        }

        const locationBadge = `<div style="font-size: 0.75rem; color: var(--dj-text-sub); margin-top: 4px; display: flex; align-items: center; gap: 4px;">📍 ${g.location_name || 'Unassigned'}</div>`;

        const card = document.createElement("div");
        card.className = "psc-card";
        card.setAttribute("data-group-id", g.id);
        card.id = safeId;
        card.innerHTML = `
            <!-- Compact card face -->
            <div class="psc-face" onclick="expandGroupCard('${safeId}')" title="Click to manage">
                <div class="psc-face-left">
                    <div class="psc-avatar" style="font-size:1rem;">📂</div>
                    <div class="psc-face-info">
                        <div class="psc-plant-name plant-card-name-text">${g.name}</div>
                        ${locationBadge}
                        <div class="psc-pills" style="margin-top:6px; display:flex; gap:6px; flex-wrap:wrap;">
                            <span class="psc-pill count">${g.members.length} meter${g.members.length !== 1 ? "s" : ""}</span>
                            <span class="psc-pill" style="background:${prio.bg}; color:${prio.color}; font-weight:700; font-size:0.72rem; padding:2px 8px; border-radius:10px;">${prio.label}</span>
                        </div>
                    </div>
                </div>
                <div class="psc-face-right">
                    <div class="psc-chevron" id="chevron_${safeId}">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                    </div>
                </div>
            </div>

            <!-- Full-width management panel -->
            <div class="psc-panel" id="panel_${safeId}">
                <div class="psc-panel-header">
                    <div class="psc-panel-title">
                        <span style="font-size:1.2rem;">📂</span>
                        <span>${g.name}</span>
                        <span class="psc-panel-count">${g.members.length} meter${g.members.length !== 1 ? "s" : ""}</span>
                    </div>
                    <div class="psc-panel-btns" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <a href="/group_dashboards?group=${g.id}" class="action-btn" style="padding:6px 12px; background:var(--dj-header-bg, #417690); color:#fff; border:none; border-radius:4px; text-decoration:none; font-size:0.8rem; font-weight:600;">Open Dashboard</a>
                        ${window.userRole === 'admin' ? `
                        <button type="button" class="action-btn" onclick="openAddGroupMemberModal(${g.id}, ${JSON.stringify(g.name).replace(/"/g, '&quot;')})" style="padding:6px 12px; background:var(--dj-bg-sub); color:var(--dj-text); border:1px solid var(--dj-border); border-radius:4px; font-size:0.8rem; font-weight:600;">Edit Meters / Rename</button>
                        ` : ''}
                        <div class="action-dropdown">
                            <button class="action-dropdown-btn">Actions ▾</button>
                            <div class="action-dropdown-content action-card-menu">
                                <div class="action-card-title">Group Actions</div>
                                <a class="action-card-item" href="/group_dashboards?group=${g.id}" target="_blank" rel="noopener noreferrer">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>
                                    <span class="action-card-item-text">
                                        <strong>View Dashboard</strong>
                                        <small>Group energy analytics</small>
                                    </span>
                                </a>
                                ${window.userRole === 'admin' ? `
                                <button class="action-card-item" onclick="openAddGroupMemberModal(${g.id}, ${JSON.stringify(g.name).replace(/"/g, '&quot;')})">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                                    <span class="action-card-item-text">
                                        <strong>Edit Meters &amp; Name</strong>
                                        <small>Multi-select checklist</small>
                                    </span>
                                </button>
                                <button class="action-card-item" onclick="openUpdateLocationModal('group', ${g.id}, ${g.location_id || 'null'})">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
                                    <span class="action-card-item-text">
                                        <strong>Edit Location</strong>
                                        <small>Assign or change site</small>
                                    </span>
                                </button>
                                <button class="action-card-item danger" onclick="deleteGroup(${g.id}, ${JSON.stringify(g.name).replace(/"/g, '&quot;')})">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>
                                    <span class="action-card-item-text">
                                        <strong>Delete Group</strong>
                                        <small>Remove custom group</small>
                                    </span>
                                </button>
                                ` : ''}
                            </div>
                        </div>
                        <button class="psc-close-btn" onclick="collapseGroupCard('${safeId}')" title="Close">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                        </button>
                    </div>
                </div>
                <div class="psc-panel-body">
                    <table class="psc-table">
                        <thead>
                            <tr class="admin-table-header">
                                <th>Plant</th><th>Meter Name</th><th>Meter ID</th><th style="text-align:right;">Actions</th>
                            </tr>
                        </thead>
                        <tbody>${tableRows}</tbody>
                    </table>
                </div>
            </div>
        `;
        list.appendChild(card);
    });

    updateGroupStats();
}

window.expandGroupCard = function(safeId) {
    const card    = document.getElementById(safeId);
    const panel   = document.getElementById("panel_" + safeId);
    const chevron = document.getElementById("chevron_" + safeId);
    if (!card || !panel) return;

    // Close any other open group cards
    document.querySelectorAll("#meterGroupsList .psc-card.expanded").forEach(c => {
        if (c !== card) {
            c.classList.remove("expanded");
            const otherId = c.id;
            const otherPanel  = document.getElementById("panel_" + otherId);
            const otherChevron = document.getElementById("chevron_" + otherId);
            if (otherPanel)  otherPanel.classList.remove("open");
            if (otherChevron) otherChevron.style.transform = "";
        }
    });

    const isOpen = card.classList.toggle("expanded");
    panel.classList.toggle("open", isOpen);
    if (chevron) chevron.style.transform = isOpen ? "rotate(180deg)" : "";
};

window.collapseGroupCard = function(safeId) {
    const card    = document.getElementById(safeId);
    const panel   = document.getElementById("panel_" + safeId);
    const chevron = document.getElementById("chevron_" + safeId);
    if (card)    card.classList.remove("expanded");
    if (panel)   panel.classList.remove("open");
    if (chevron) chevron.style.transform = "";
};

function renderMeterChecklist(containerId, countId, preselectedKeys = new Set()) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const meters = globalDevices || [];
    if (meters.length === 0) {
        container.innerHTML = `<div style="padding: 16px; color: var(--dj-text-sub); font-size: 0.84rem; text-align: center;">No meters configured yet. Register a gateway and plant first.</div>`;
        updateChecklistCount(containerId, countId);
        return;
    }

    const byPlant = {};
    meters.forEach(d => {
        if (!byPlant[d.plant]) byPlant[d.plant] = [];
        byPlant[d.plant].push(d);
    });

    container.innerHTML = Object.keys(byPlant).sort().map((plant, idx) => {
        const plantDetail = (globalPlantsDetailed || []).find(p => p.name === plant);
        const locName = plantDetail?.location_name || "Unassigned";
        const plantMeters = byPlant[plant];
        const allChecked = plantMeters.every(d => preselectedKeys.has(`${d.plant}::${d.meter_id}`));
        const safePlant = plant.replace(/"/g, '&quot;');
        const bodyId = `${containerId}_body_${idx}`;
        const arrowId = `${containerId}_arrow_${idx}`;

        return `
            <div class="grp-plant-block" data-plant="${safePlant}" style="border-bottom: 1px solid var(--dj-border);">
                <div style="display: flex; align-items: center; justify-content: space-between; padding: 9px 14px; background: var(--dj-bg-sub); border-bottom: 1px solid var(--dj-border); gap: 10px;">
                    <button type="button" onclick="const el=document.getElementById('${bodyId}'); const ar=document.getElementById('${arrowId}'); const open=el.style.display==='none'; el.style.display=open?'block':'none'; if(ar) ar.textContent=open?'▾':'▸';" style="background:none; border:none; padding:0; display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.86rem; font-weight:700; color:var(--dj-text); text-align:left; flex:1;">
                        <span id="${arrowId}" class="grp-plant-arrow" style="color:var(--dj-header-bg, #417690); width:12px;">▸</span>
                        <span>🏭 ${plant}</span>
                        <span style="font-weight:500; color:var(--dj-text-sub); font-size:0.78rem;">📍 ${locName} (${plantMeters.length})</span>
                    </button>
                    <label style="display:flex; align-items:center; gap:6px; font-size:0.78rem; font-weight:600; color:var(--dj-header-bg, #417690); cursor:pointer; white-space:nowrap; margin:0;">
                        <input type="checkbox" ${allChecked ? 'checked' : ''} onchange="togglePlantChecklist('${containerId}', '${countId}', ${JSON.stringify(plant).replace(/"/g, '&quot;')}, this.checked)">
                        <span>Select all</span>
                    </label>
                </div>
                <div id="${bodyId}" class="grp-plant-body" style="display: none;">
                    <table style="width: 100%; border-collapse: collapse; font-size: 0.83rem;">
                        <thead>
                            <tr style="background: rgba(0,0,0,0.02); border-bottom: 1px solid var(--dj-border); color: var(--dj-text-sub); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em;">
                                <th style="width: 38px; padding: 6px 12px; text-align: center;">Pick</th>
                                <th style="padding: 6px 10px; text-align: left;">Meter Name</th>
                                <th style="padding: 6px 10px; text-align: left; width: 70px;">ID</th>
                                <th style="padding: 6px 12px; text-align: right; width: 95px;">Type</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${plantMeters.map(d => {
                                const key = `${d.plant}::${d.meter_id}`;
                                const checked = preselectedKeys.has(key);
                                const mName = d.name || ('Meter ' + d.meter_id);
                                const isInc = d.type === 'incomer';
                                const typeBadge = isInc
                                    ? '<span style="padding:2px 8px; border-radius:4px; font-size:0.72rem; font-weight:700; background:rgba(65,118,144,0.12); color:var(--dj-header-bg,#417690);">Incomer</span>'
                                    : '<span style="padding:2px 8px; border-radius:4px; font-size:0.72rem; font-weight:600; background:var(--dj-bg-sub); color:var(--dj-text-sub); border:1px solid var(--dj-border);">Submeter</span>';
                                const searchStr = `${plant} ${locName} ${mName} ${d.meter_id} ${d.type || ''}`.toLowerCase();
                                return `
                                    <tr class="grp-meter-item" data-search="${searchStr.replace(/"/g, '&quot;')}" onclick="if(event.target.type!=='checkbox'){const cb=this.querySelector('.grp-meter-cb'); cb.checked=!cb.checked; cb.dispatchEvent(new Event('change'));}" style="border-bottom: 1px solid var(--dj-border); cursor: pointer; background: ${checked ? 'rgba(65,118,144,0.06)' : 'transparent'};">
                                        <td style="padding: 8px 12px; text-align: center;">
                                            <input type="checkbox" class="grp-meter-cb" data-plant="${safePlant}" data-meter-id="${d.meter_id}" ${checked ? 'checked' : ''} onchange="this.closest('tr').style.background=this.checked?'rgba(65,118,144,0.06)':'transparent'; updateChecklistCount('${containerId}', '${countId}')">
                                        </td>
                                        <td style="padding: 8px 10px; font-weight: 600; color: var(--dj-text);">${mName}</td>
                                        <td style="padding: 8px 10px; font-family: monospace; color: var(--dj-text-sub);">#${d.meter_id}</td>
                                        <td style="padding: 8px 12px; text-align: right;">${typeBadge}</td>
                                    </tr>
                                `;
                            }).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    }).join("");

    updateChecklistCount(containerId, countId);
}

window.togglePlantChecklist = function(containerId, countId, plantName, checked) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.querySelectorAll(".grp-meter-cb").forEach(cb => {
        if (cb.getAttribute("data-plant") === plantName) cb.checked = checked;
    });
    updateChecklistCount(containerId, countId);
};

window.updateChecklistCount = function(containerId, countId) {
    const container = document.getElementById(containerId);
    const countEl = document.getElementById(countId);
    if (!container || !countEl) return;
    const total = container.querySelectorAll(".grp-meter-cb:checked").length;
    countEl.textContent = `${total} selected`;
};

window.filterChecklist = function(containerId, query) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const q = (query || "").trim().toLowerCase();
    container.querySelectorAll(".grp-plant-block").forEach(block => {
        let visibleInBlock = 0;
        block.querySelectorAll(".grp-meter-item").forEach(item => {
            const hay = item.getAttribute("data-search") || "";
            const match = !q || hay.includes(q);
            item.style.display = match ? "table-row" : "none";
            if (match) visibleInBlock++;
        });
        block.style.display = visibleInBlock > 0 ? "block" : "none";
        const body = block.querySelector(".grp-plant-body");
        const arrow = block.querySelector(".grp-plant-arrow");
        if (body) {
            const shouldOpen = q.length > 0 && visibleInBlock > 0;
            body.style.display = shouldOpen ? "block" : "none";
            if (arrow) arrow.textContent = shouldOpen ? "▾" : "▸";
        }
    });
};

function getChecklistMembers(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return [];
    return Array.from(container.querySelectorAll(".grp-meter-cb:checked")).map(cb => ({
        plant: cb.getAttribute("data-plant"),
        meter_id: cb.getAttribute("data-meter-id")
    }));
}

function inferLocationIdFromMembers(members) {
    if (!members || members.length === 0 || !Array.isArray(globalPlantsDetailed)) return null;
    const locIds = new Set();
    members.forEach(m => {
        const pd = globalPlantsDetailed.find(p => p.name === m.plant);
        if (pd && pd.location_id) locIds.add(pd.location_id);
    });
    return locIds.size === 1 ? Array.from(locIds)[0] : null;
}

window.openCreateGroupModal = function() {
    document.getElementById("createGroupModal").style.display = "flex";
    document.getElementById("newGroupName").value = "";
    const locSel = document.getElementById("newGroupLocation");
    if (locSel) locSel.value = "";
    const searchEl = document.getElementById("createGroupMeterSearch");
    if (searchEl) searchEl.value = "";
    document.getElementById("groupError").style.display = "none";
    renderMeterChecklist("createGroupMeterChecklist", "createGroupSelectedCount", new Set());
};

window.closeCreateGroupModal = function() {
    document.getElementById("createGroupModal").style.display = "none";
};

document.getElementById("createGroupForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("newGroupName").value.trim();
    const locIdRaw = document.getElementById("newGroupLocation") ? document.getElementById("newGroupLocation").value : "";
    const err = document.getElementById("groupError");
    const members = getChecklistMembers("createGroupMeterChecklist");
    
    if (window.globalMeterGroups && window.globalMeterGroups.find(g => g.name.toLowerCase() === name.toLowerCase())) {
        err.innerText = "A group with this name already exists.";
        err.style.display = "block";
        return;
    }
    
    const payload = { name, members };
    if (locIdRaw) {
        payload.location_id = parseInt(locIdRaw);
    } else {
        const inferred = inferLocationIdFromMembers(members);
        if (inferred) payload.location_id = inferred;
    }

    try {
        const res = await fetch("/api/meter_groups", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        if (res.ok) {
            closeCreateGroupModal();
            showToast(`Group "${name}" created (${members.length} meter${members.length === 1 ? '' : 's'})`);
            loadMeterGroups();
        } else {
            const data = await res.json();
            err.innerText = data.detail || "Failed to create group";
            err.style.display = "block";
        }
    } catch (error) {
        console.error("Group error:", error);
        err.innerText = "Network error.";
        err.style.display = "block";
    }
});

window.deleteGroup = function(id, name) {
    if (!name && window.globalMeterGroups) {
        const found = window.globalMeterGroups.find(g => String(g.id) === String(id));
        if (found) name = found.name;
    }
    const groupDisplayName = name ? `“${name}”` : "this meter group";
    const groupText = name || "this meter group";

    showCustomConfirmModal({
        title: "Are you sure?",
        icon: "📁",
        message: `Are you sure you want to delete the meter group <strong style="color: var(--dj-text, #1e293b);">${groupDisplayName}</strong>? All of the following changes will take place:`,
        submessage: `
            <ul style="margin: 0; padding-left: 20px; line-height: 1.6;">
                <li>Meter group container <strong style="color: var(--dj-text, #1e293b);">${groupText}</strong> will be permanently removed.</li>
                <li>Individual meter configurations and recorded data will remain intact.</li>
            </ul>
        `,
        confirmText: "Yes, I’m sure",
        onConfirm: async () => {
            const res = await fetch(`/api/meter_groups/${id}`, { method: "DELETE" });
            if (!res.ok) throw new Error("Failed to delete group");
            showToast("Meter group deleted successfully");
            if (window.loadMeterGroups) loadMeterGroups();
        }
    });
};

window.openAddGroupMemberModal = function(groupId, groupName) {
    const modal = document.getElementById("addGroupMemberModal");
    if (!modal) return;
    document.getElementById("addMemberGroupId").value = groupId;
    const grp = (allMeterGroupsSnapshot.length > 0 ? allMeterGroupsSnapshot : globalMeterGroups)
        .find(g => String(g.id) === String(groupId));

    const badge = document.getElementById("addMemberGroupBadge");
    if (badge) {
        badge.textContent = groupName ? `Editing: ${groupName}` : "";
    }

    const nameInput = document.getElementById("editGroupName");
    if (nameInput) nameInput.value = grp?.name || groupName || "";

    const locSelect = document.getElementById("editGroupLocation");
    if (locSelect) {
        locSelect.innerHTML = '<option value="">Auto-detect / Unassigned</option>';
        (globalLocations || []).forEach(loc => {
            locSelect.innerHTML += `<option value="${loc.id}">${loc.name}</option>`;
        });
        locSelect.value = grp?.location_id ? String(grp.location_id) : "";
    }

    const searchEl = document.getElementById("editGroupMeterSearch");
    if (searchEl) searchEl.value = "";

    const preselected = new Set((grp?.members || []).map(m => `${m.plant}::${m.meter_id}`));
    renderMeterChecklist("editGroupMeterChecklist", "editGroupSelectedCount", preselected);

    const err = document.getElementById("addMemberError");
    if (err) err.style.display = "none";

    modal.style.display = "flex";
};

window.closeAddGroupMemberModal = function() {
    const modal = document.getElementById("addGroupMemberModal");
    if (modal) modal.style.display = "none";
};

document.getElementById("addGroupMemberForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const groupId = document.getElementById("addMemberGroupId").value;
    const newName = (document.getElementById("editGroupName")?.value || "").trim();
    const locVal = document.getElementById("editGroupLocation")?.value || "";
    const members = getChecklistMembers("editGroupMeterChecklist");
    const err = document.getElementById("addMemberError");

    if (!newName) {
        err.textContent = "Group name is required.";
        err.style.display = "block";
        return;
    }

    const resolvedLocId = locVal ? parseInt(locVal) : inferLocationIdFromMembers(members);

    try {
        const [metaRes, memRes] = await Promise.all([
            fetch(`/api/meter_groups/${groupId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: newName, location_id: resolvedLocId })
            }),
            fetch(`/api/meter_groups/${groupId}/members`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ members })
            })
        ]);
        if (!metaRes.ok) {
            const data = await metaRes.json();
            throw new Error(data.detail || "Failed to update group details");
        }
        if (!memRes.ok) {
            const data = await memRes.json();
            throw new Error(data.detail || "Failed to update group members");
        }
        closeAddGroupMemberModal();
        showToast(`Saved "${newName}" (${members.length} meter${members.length === 1 ? '' : 's'})`);
        loadMeterGroups();
    } catch (error) {
        err.textContent = error.message || "Network error";
        err.style.display = "block";
    }
});

window.removeGroupMember = function(groupId, memberId) {
    showCustomConfirmModal({
        title: "Remove Group Member",
        icon: "⚠️",
        message: "Remove this submeter from the group?",
        submessage: "The submeter will no longer be listed under this group dashboard.",
        confirmText: "Remove Member",
        onConfirm: async () => {
            const res = await fetch(`/api/meter_groups/${groupId}/members/${memberId}`, { method: "DELETE" });
            if (!res.ok) throw new Error("Failed to remove member");
            if (window.loadMeterGroups) loadMeterGroups();
        }
    });
};
