/* Shell JS — sidebar, clock (single source, no duplicate logic) */
(function () {
    const SIDEBAR_KEY = "ems_sidebar_collapsed";

    function getShiftName(dt) {
        const h = dt.getHours();
        if (h >= 6 && h < 14) return "Shift A";
        if (h >= 14 && h < 22) return "Shift B";
        return "Shift C";
    }

    function updateClock() {
        const el = document.getElementById("currentTime");
        if (!el) return;
        const now = new Date();
        el.textContent = `${now.toLocaleString()} | ${getShiftName(now)}`;
    }

    function initTheme() {
        document.body.classList.add("light-mode");
        localStorage.setItem("theme", "light");
    }

    // Run theme initialization immediately to prevent flash and ensure body has correct class before other scripts run
    initTheme();

    function initSidebar() {
        const sidebar = document.getElementById("emsSidebar");
        const backdrop = document.getElementById("emsSidebarBackdrop");
        const toggle = document.getElementById("emsSidebarToggle");
        const menuBtn = document.getElementById("emsMenuBtn");
        if (!sidebar) return;

        if (localStorage.getItem(SIDEBAR_KEY) === "true") {
            sidebar.classList.add("is-collapsed");
        }

        function closeMobile() {
            sidebar.classList.remove("is-open");
            backdrop?.classList.remove("is-visible");
        }

        function openMobile() {
            sidebar.classList.add("is-open");
            backdrop?.classList.add("is-visible");
        }

        toggle?.addEventListener("click", () => {
            if (window.innerWidth <= 900) {
                if (sidebar.classList.contains("is-open")) closeMobile();
                else openMobile();
            } else {
                sidebar.classList.toggle("is-collapsed");
                localStorage.setItem(SIDEBAR_KEY, sidebar.classList.contains("is-collapsed"));
            }
        });

        menuBtn?.addEventListener("click", () => {
            if (sidebar.classList.contains("is-open")) closeMobile();
            else openMobile();
        });
        backdrop?.addEventListener("click", closeMobile);

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") closeMobile();
        });
    }

    async function loadOverviewStats(containerId) {
        const container = document.getElementById(containerId);
        if (!container) return;
        try {
            const res = await fetch("/api/overview");
            if (!res.ok) throw new Error("overview");
            const d = await res.json();
            container.innerHTML = `
                <div class="overview-card premium-stat-card">
                    <div class="stat-icon-wrapper"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18"></path><path d="M9 8h1"></path><path d="M9 12h1"></path><path d="M9 16h1"></path><path d="M14 8h1"></path><path d="M14 12h1"></path><path d="M14 16h1"></path><path d="M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16"></path></svg></div>
                    <div class="stat-content">
                        <label>Plants</label>
                        <div class="stat-value">${d.plant_count}</div>
                        <div class="stat-meta">configured</div>
                    </div>
                </div>
                <div class="overview-card premium-stat-card">
                    <div class="stat-icon-wrapper" style="color: var(--accent-primary);"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" ry="2"></rect><rect x="9" y="9" width="6" height="6"></rect><line x1="9" y1="1" x2="9" y2="4"></line><line x1="15" y1="1" x2="15" y2="4"></line><line x1="9" y1="20" x2="9" y2="23"></line><line x1="15" y1="20" x2="15" y2="23"></line><line x1="20" y1="9" x2="23" y2="9"></line><line x1="20" y1="14" x2="23" y2="14"></line><line x1="1" y1="9" x2="4" y2="9"></line><line x1="1" y1="14" x2="4" y2="14"></line></svg></div>
                    <div class="stat-content">
                        <label>Meters</label>
                        <div class="stat-value">${d.meter_count}</div>
                        <div class="stat-meta"><span style="color: var(--success);">${d.online_meter_count} online</span></div>
                    </div>
                </div>

                <div class="overview-card premium-stat-card">
                    <div class="stat-icon-wrapper" style="color: var(--success);"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg></div>
                    <div class="stat-content">
                        <label>Last Reading</label>
                        <div class="stat-value" style="font-size:1.1rem;">${d.last_reading || "—"}</div>
                        <div class="stat-meta">${d.production_day_note}</div>
                    </div>
                </div>`;
        } catch {
            container.innerHTML = `<p class="inline-note">Could not load overview.</p>`;
        }
    }



    function initProfileDropdown() {
        const dropdown = document.getElementById("profileDropdown");
        const btn = document.getElementById("profileDropdownBtn");
        btn?.addEventListener("click", (e) => {
            e.stopPropagation();
            dropdown?.classList.toggle("open");
        });
        document.addEventListener("click", () => dropdown?.classList.remove("open"));
        document.getElementById("logoutBtn")?.addEventListener("click", async () => {
            await fetch("/api/logout", { method: "POST" });
            window.location.href = "/login";
        });
    }

    let isLoggedIn = false;

    function checkAuthStatus() {
        fetch('/api/auth_status')
            .then(res => res.json())
            .then(data => {
                isLoggedIn = data.logged_in;
                updateAuthUI();
            })
            .catch(err => console.error("Auth check failed:", err));
    }

    function updateAuthUI() {
        const btn = document.getElementById("authBtn");
        if (!btn) return;
        const svgLogout = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>';
        const svgLogin  = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path><polyline points="10 17 15 12 10 7"></polyline><line x1="15" y1="12" x2="3" y2="12"></line></svg>';
        btn.innerHTML = isLoggedIn ? svgLogout : svgLogin;
        btn.title     = isLoggedIn ? "Logout"  : "Login";
        
        // Specific logic for plant dashboard to hide auth btn when a plant is selected
        const plantSelect = document.getElementById("plantSelect");
        btn.style.display = (plantSelect && plantSelect.value !== "") ? "none" : "flex";
    }

    document.addEventListener("DOMContentLoaded", () => {
        initSidebar();
        initProfileDropdown();
        updateClock();
        setInterval(updateClock, 1000);
        loadOverviewStats("overviewStats");
        
        checkAuthStatus();
        const authBtn = document.getElementById("authBtn");
        authBtn?.addEventListener("click", () => {
            if (isLoggedIn) {
                fetch('/api/logout', { method: 'POST' }).then(() => {
                    isLoggedIn = false;
                    updateAuthUI();
                });
            } else {
                window.open("/login", "_blank", "noopener");
            }
        });
    });

    window.EMS = window.EMS || {};
    window.EMS.loadOverviewStats = loadOverviewStats;
    window.EMS.getShiftName = getShiftName;
    window.EMS.downloadWithLoading = async function(btn, url, fallbackFilename = "export.xlsx") {
        const origText = btn ? btn.textContent : "";
        if (btn) {
            btn.disabled = true;
            btn.textContent = "Exporting...";
            btn.style.opacity = "0.75";
        }
        window.showTopProgress?.();
        try {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`Export failed (${res.status})`);
            const blob = await res.blob();
            const disp = res.headers.get("Content-Disposition") || "";
            const match = disp.match(/filename="?([^"]+)"?/i);
            const filename = match ? match[1] : fallbackFilename;

            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = blobUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(blobUrl);
        } catch (err) {
            alert(err.message || "Failed to export Excel file.");
        } finally {
            window.hideTopProgress?.();
            if (btn) {
                btn.disabled = false;
                btn.textContent = origText;
                btn.style.opacity = "";
            }
        }
    };


    // ── Universal Non-Blocking Top Progress Bar ──────────────────────────────
    let activeFetchCount = 0;
    let progressSafetyTimer = null;

    window.showTopProgress = function() {
        const bar = document.getElementById("globalTopProgressBar");
        if (!bar) return;
        bar.style.opacity = "1";
        bar.classList.add("animating");

        if (progressSafetyTimer) clearTimeout(progressSafetyTimer);
        progressSafetyTimer = setTimeout(() => {
            window.hideTopProgress();
        }, 3500);
    };

    window.hideTopProgress = function() {
        if (progressSafetyTimer) {
            clearTimeout(progressSafetyTimer);
            progressSafetyTimer = null;
        }
        const bar = document.getElementById("globalTopProgressBar");
        if (!bar) return;
        bar.style.width = "100%";
        setTimeout(() => {
            bar.style.opacity = "0";
            bar.classList.remove("animating");
            bar.style.width = "0%";
        }, 200);
    };

    // Intercept window.fetch for automatic data request progress bar
    if (typeof window.fetch === "function") {
        const originalFetch = window.fetch;
        window.fetch = async function(...args) {
            const options = args[1] || {};
            const urlStr = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
            const isSilent = options.silent === true || urlStr.includes("auth_status");

            if (!isSilent) {
                activeFetchCount++;
                window.showTopProgress();
            }

            try {
                const response = await originalFetch.apply(this, args);
                return response;
            } finally {
                if (!isSilent) {
                    activeFetchCount = Math.max(0, activeFetchCount - 1);
                    if (activeFetchCount === 0) {
                        setTimeout(() => {
                            if (activeFetchCount === 0) window.hideTopProgress();
                        }, 100);
                    }
                }
            }
        };
    }

    // Trigger top progress bar on page navigation links click
    document.addEventListener("click", (e) => {
        const link = e.target.closest("a");
        if (link && link.href && !link.target && !link.hasAttribute("download") && link.href.startsWith(window.location.origin)) {
            const targetUrl = new URL(link.href);
            if (targetUrl.pathname !== window.location.pathname || targetUrl.search !== window.location.search) {
                window.showTopProgress();
            }
        }
    });

    window.addEventListener("beforeunload", () => window.showTopProgress());
    window.addEventListener("pageshow", () => window.hideTopProgress());

    // Auto-dismiss progress bar when page finishes loading
    document.addEventListener("DOMContentLoaded", () => window.hideTopProgress());
    window.addEventListener("load", () => window.hideTopProgress());

    // Shared Historical Filter Helpers (date/datetime preservation + range validation)
    window.EMSFilters = {
        setInputTypePreservingDate(inputEl, targetType, defaultTime = "06:00") {
            if (!inputEl || inputEl.type === targetType) return;
            const prevVal = (inputEl.value || "").trim();
            if (prevVal.includes("T")) {
                inputEl.dataset.lastTime = prevVal.split("T")[1].slice(0, 5) || defaultTime;
            }
            const datePart = prevVal ? prevVal.slice(0, 10) : "";
            inputEl.type = targetType;
            if (!datePart) return;
            if (targetType === "date") {
                inputEl.value = datePart;
            } else if (targetType === "datetime-local") {
                const timePart = inputEl.dataset.lastTime || defaultTime;
                inputEl.value = `${datePart}T${timePart}`;
            }
        },

        validateDateRange(fromEl, toEl) {
            if (!fromEl || !toEl) return { valid: true };
            const fromVal = (fromEl.value || "").trim();
            const toVal = (toEl.value || "").trim();
            if (!fromVal || !toVal) {
                return { valid: false, message: "Please select both From and To dates." };
            }
            const fromTs = new Date(fromVal).getTime();
            const toTs = new Date(toVal).getTime();
            if (Number.isNaN(fromTs) || Number.isNaN(toTs)) {
                return { valid: false, message: "Invalid date/time format." };
            }
            if (toTs < fromTs || (fromEl.type === "datetime-local" && toTs <= fromTs)) {
                return { valid: false, message: "Invalid range: To date/time must be after From date/time." };
            }
            return { valid: true };
        }
    };
})();
