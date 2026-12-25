import { store } from '../store.js';
import { security } from '../utils/security.js';
import { errorHandler } from '../utils/errorHandler.js';

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

export const common = {
    elements: {
        toastContainer: document.getElementById('toast-container'),
        confirmOverlay: document.getElementById('confirmation-overlay'),
        confirmTitle: document.getElementById('confirmation-title'),
        confirmMessage: document.getElementById('confirmation-message'),
        confirmBtn: document.getElementById('btn-confirm-ok'),
        cancelBtn: document.getElementById('btn-confirm-cancel'),
        p2pStatus: document.getElementById('p2p-status'),
        splashScreen: document.getElementById('splash-screen'),
        sidebar: document.getElementById('main-sidebar'),
        overlay: document.getElementById('sidebar-overlay'),
    },

    init() {
        const themeToggle = document.getElementById('theme-toggle');
        if (themeToggle) {
            themeToggle.addEventListener('click', () => {
                const current = store.getSettings().theme;
                const newTheme = current === 'dark' ? 'light' : 'dark';
                this._themeReveal(() => {
                    store.updateSetting('theme', newTheme);
                    this.updateTheme(newTheme);
                }, themeToggle);
            });
        }

        this.updateTheme(store.getSettings().theme);

        const brandToggle = document.getElementById('brand-toggle');
        const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
        const sidebarClose = document.getElementById('sidebar-close');

        if (brandToggle) brandToggle.addEventListener('click', () => this.toggleSidebar());
        if (mobileMenuToggle) mobileMenuToggle.addEventListener('click', () => this.toggleSidebar());
        if (sidebarClose) sidebarClose.addEventListener('click', () => this.closeSidebar());
        const sidebarRail = document.getElementById('sidebar-rail');
        if (sidebarRail) sidebarRail.addEventListener('click', () => this.toggleSidebar());
        this._applySidebarBand();
        window.addEventListener('resize', () => {
            this._applySidebarBand();
            this._syncSidebarState();
        });
        this._syncSidebarState();
        if (this.elements.overlay) this.elements.overlay.addEventListener('click', () => this.closeSidebar());

        document.addEventListener('keydown', (e) => this._handleEscape(e));

        window.addEventListener('online', () => {
            this.updateStatus('Online', 'success');
            this.showToast('Back online!', 'success');
        });

        window.addEventListener('offline', () => {
            this.updateStatus('Offline', 'neutral');
            this.showToast('You are offline. Saved files still work.', 'info');
        });

        if (navigator.onLine) {
            this.updateStatus('Online', 'success');
        } else {
             this.updateStatus('Offline', 'neutral');
        }

        this.applyVersion();

        window.addEventListener('app-error', (e) => {
            const { error, context, message } = e.detail;
            console.error(`[${context}] Application Error:`, error);

            let userMessage = message;
            if (error.name === 'QuotaExceededError') {
                userMessage = 'Storage full. Please clear some cached files.';
            } else if (error.message.includes('network') || error.message.includes('fetch')) {
                userMessage = 'Network error. Check your connection.';
            } else if (error.message.includes('integrity')) {
                userMessage = 'File verification failed. File may be corrupted.';
            }

            this.showError(userMessage, context);
        });

        window.addEventListener('unhandledrejection', (e) => this._handleRejection(e));
    },

    _handleRejection(event) {
        const reason = event.reason;
        console.error('[Unhandled Promise Rejection]:', reason);
        event.preventDefault();

        // A dismissed dialog, and a fetch that failed while offline (the offline
        // notice already says so), are not errors worth a toast.
        if (reason === 'cancelled') return;
        if (String(reason?.message ?? reason ?? '').includes('Failed to fetch')) return;

        this.showError('An unexpected error occurred. Please try again.', 'System');
    },

    applyVersion() {
        const targets = [
            ['.splash-version', `v${APP_VERSION}`],
            ['#app-version-sidebar', `v${APP_VERSION}`],
            ['#app-version-about', `Version ${APP_VERSION}`]
        ];
        targets.forEach(([selector, text]) => {
            const el = document.querySelector(selector);
            if (el) el.textContent = text;
        });
    },

    hideSplashScreen() {
        if (this.elements.splashScreen) {
            this.elements.splashScreen.classList.add('hidden');
        }
    },

    // Applies a theme change as a circle that grows from the toggle until the new
    // theme covers the page. The browser keeps a picture of the old page
    // (::view-transition-old) and of the new one (::view-transition-new); the new
    // one is revealed through a growing clip-path. Without the View Transitions
    // API, or when the user asks for reduced motion, the change is immediate.
    _themeReveal(apply, origin) {
        const canAnimate = typeof document.startViewTransition === 'function'
            && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!canAnimate) {
            apply();
            return;
        }

        const rect = origin?.getBoundingClientRect?.();
        const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
        const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
        // Far enough to reach the corner of the page that is furthest from the toggle.
        const radius = Math.hypot(
            Math.max(x, window.innerWidth - x),
            Math.max(y, window.innerHeight - y)
        );

        const root = document.documentElement;
        const token = (this._themeRevealId = (this._themeRevealId || 0) + 1);
        root.classList.add('theme-reveal');

        const transition = document.startViewTransition(apply);
        transition.ready
            .then(() => root.animate(
                { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
                { duration: 550, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' }
            ))
            .catch(() => {});
        // A second toggle starts a new transition; only the latest one removes the class.
        transition.finished
            .catch(() => {})
            .finally(() => {
                if (token === this._themeRevealId) root.classList.remove('theme-reveal');
            });
    },

    updateTheme(theme) {
        document.documentElement.setAttribute('data-theme', theme);
        const toggleBtn = document.getElementById('theme-toggle');
        if (toggleBtn) {
            toggleBtn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
            const icon = toggleBtn.querySelector('i');
            if (icon) {
                icon.className = theme === 'dark' ? 'ph ph-sun' : 'ph ph-moon';
            }
        }
    },

    toggleSidebar() {
        const sidebar = this.elements.sidebar;
        if (!sidebar) return;
        if (window.innerWidth <= 768) {
            sidebar.classList.remove('collapsed');
            this._setDrawer(!sidebar.classList.contains('open'));
        } else {
            sidebar.classList.toggle('collapsed');
            try {
                localStorage.setItem(`techbros_sidebar_${this._sidebarBand()}`, sidebar.classList.contains('collapsed') ? 'collapsed' : 'expanded');
            } catch { /* storage unavailable: the choice lasts for this visit */ }
        }
        this._syncSidebarState();
    },

    // Width bands: a phone gets a drawer, a tablet a sidebar that starts
    // narrow, a desktop one that starts full. The same collapsed class drives
    // both of the last two, so the toggle works at every width above a phone.
    _sidebarBand() {
        const width = window.innerWidth;
        return width <= 768 ? 'mobile' : width <= 1024 ? 'tablet' : 'desktop';
    },

    // Runs at start-up and whenever the width crosses into another band, and
    // only then, so a choice made inside a band survives resizing within it.
    _applySidebarBand() {
        const sidebar = this.elements.sidebar;
        if (!sidebar) return;
        const band = this._sidebarBand();
        if (band === this._band) return;
        const first = this._band === undefined;
        this._band = band;

        if (first) sidebar.style.transition = 'none';
        if (band === 'mobile') {
            sidebar.classList.remove('collapsed');
        } else {
            this._setDrawer(false);
            let saved = null;
            try { saved = localStorage.getItem(`techbros_sidebar_${band}`); } catch { /* ignore */ }
            sidebar.classList.toggle('collapsed', saved === 'collapsed' || saved === 'expanded' ? saved === 'collapsed' : band === 'tablet');
        }
        if (first) {
            void sidebar.offsetWidth;
            sidebar.style.transition = '';
        }
    },

    // The phone drawer. While it is open the page behind it is inert, focus
    // moves into it, and closing it gives focus back to what opened it.
    _setDrawer(open) {
        const sidebar = this.elements.sidebar;
        if (!sidebar) return;
        sidebar.classList.toggle('open', open);
        this.elements.overlay?.classList.toggle('active', open);
        document.getElementById('main-content')?.toggleAttribute('inert', open);

        if (open) {
            this._drawerOpener = document.activeElement;
            (sidebar.querySelector('.nav-link.active') || sidebar.querySelector('.nav-link'))?.focus();
        } else if (sidebar.contains(document.activeElement)) {
            const opener = this._drawerOpener?.isConnected
                ? this._drawerOpener
                : document.getElementById('mobile-menu-toggle');
            opener?.focus();
        }
    },

    // Keeps what assistive technology and the tooltips say in step with the
    // sidebar. Collapsed links keep their text for screen readers (see the
    // stylesheet) and get a tooltip for everyone else.
    _syncSidebarState() {
        const sidebar = this.elements.sidebar;
        if (!sidebar) return;
        const isMobile = window.innerWidth <= 768;
        const collapsed = !isMobile && sidebar.classList.contains('collapsed');
        const expanded = isMobile ? sidebar.classList.contains('open') : !collapsed;

        document.getElementById('brand-toggle')?.setAttribute('aria-expanded', String(expanded));
        document.getElementById('mobile-menu-toggle')?.setAttribute('aria-expanded', String(expanded));
        const rail = document.getElementById('sidebar-rail');
        if (rail) rail.title = expanded ? 'Collapse sidebar' : 'Expand sidebar';

        sidebar.querySelectorAll('.nav-link').forEach((link) => {
            if (collapsed) link.title = link.querySelector('span')?.textContent.trim() || '';
            else link.removeAttribute('title');
        });
    },

    // Esc closes the mobile drawer only. On desktop the sidebar is a preference
    // set by its own button; Esc belongs to the dialog, viewer or menu on top.
    _handleEscape(event) {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (this.elements.sidebar?.classList.contains('open')) this.closeSidebar();
    },

    closeSidebar() {
        const sidebar = this.elements.sidebar;
        if (!sidebar) return;
        if (window.innerWidth <= 768) {
            sidebar.classList.remove('collapsed');
            this._setDrawer(false);
        } else {
            sidebar.classList.add('collapsed');
        }
        this._syncSidebarState();
    },

    showToast(message, type = 'info', duration = 3300) {
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
        const sanitizedMessage = security.sanitizeText(message);
        toast.innerHTML = `
            <span class="toast-message">${sanitizedMessage}</span>
            <button class="toast-close" aria-label="Close">
                <i class="ph ph-x"></i>
            </button>
        `;

        const closeBtn = toast.querySelector('.toast-close');
        closeBtn.addEventListener('click', () => toast.remove());

        if (this.elements.toastContainer) {
            this.elements.toastContainer.appendChild(toast);
            requestAnimationFrame(() => toast.classList.add('show'));

            if (duration > 0) {
                let remaining = duration;
                let startedAt = 0;
                let timer = null;
                let hovered = false;
                let focused = false;

                const start = () => {
                    startedAt = Date.now();
                    timer = setTimeout(() => toast.remove(), remaining);
                };
                const update = () => {
                    if (hovered || focused) {
                        if (timer === null) return;
                        clearTimeout(timer);
                        timer = null;
                        remaining -= Date.now() - startedAt;
                    } else if (timer === null) {
                        remaining = Math.max(remaining, 1500);
                        start();
                    }
                };

                toast.addEventListener('mouseenter', () => { hovered = true; update(); });
                toast.addEventListener('mouseleave', () => { hovered = false; update(); });
                toast.addEventListener('focusin', () => { focused = true; update(); });
                toast.addEventListener('focusout', () => { focused = false; update(); });
                start();
            }
        }

        return toast;
    },

    showError(error, context = 'Operation') {
        let message = `${context} failed`;

        if (error instanceof Error) {
            message = error.message || message;
        } else if (typeof error === 'string') {
            message = error;
        } else if (error?.detail?.message) {
            message = error.detail.message;
        }

        console.error(`[${context}]`, error);
        return this.showToast(message, 'error', 5000);
    },

    showRetryableError(message, retryFn, context = 'Operation') {
        const toast = document.createElement('div');
        toast.className = 'toast toast-error toast-retry';
        toast.innerHTML = `
            <span class="toast-message">${security.sanitizeText(String(message ?? ''))}</span>
            <div class="toast-actions">
                <button class="btn btn-small btn-retry">Retry</button>
                <button class="toast-close" aria-label="Close">
                    <i class="ph ph-x"></i>
                </button>
            </div>
        `;

        const retryBtn = toast.querySelector('.btn-retry');
        const closeBtn = toast.querySelector('.toast-close');

        retryBtn.addEventListener('click', () => {
            toast.remove();
            retryFn();
        });

        closeBtn.addEventListener('click', () => toast.remove());

        if (this.elements.toastContainer) {
            this.elements.toastContainer.appendChild(toast);
            requestAnimationFrame(() => toast.classList.add('show'));
        }

        return toast;
    },

    confirmAction(message, title = 'Confirm') {
        return new Promise((resolve) => {
            if (!this.elements.confirmOverlay) {
                resolve(false);
                return;
            }
            this.showConfirmationDialog(message, () => resolve(true), () => resolve(false), title);
        });
    },

    showConfirmationDialog(message, onConfirm, onCancel = null, title = 'Confirm action') {
        const { confirmOverlay, confirmTitle, confirmMessage, confirmBtn, cancelBtn } = this.elements;
        if (!confirmOverlay) return;

        const previousFocus = document.activeElement;
        if (confirmTitle) confirmTitle.textContent = title;
        confirmMessage.textContent = message;
        confirmOverlay.classList.remove('hidden');

        const handleKeydown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
                onCancel?.();
            } else if (event.key === 'Tab') {
                const first = cancelBtn;
                const last = confirmBtn;
                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first.focus();
                }
            }
        };

        const close = () => {
            confirmOverlay.classList.add('hidden');
            confirmBtn.onclick = null;
            cancelBtn.onclick = null;
            confirmOverlay.removeEventListener('keydown', handleKeydown);
            if (previousFocus?.isConnected) previousFocus.focus();
        };

        confirmBtn.onclick = () => {
            close();
            onConfirm();
        };

        cancelBtn.onclick = () => {
            close();
            onCancel?.();
        };

        confirmOverlay.addEventListener('keydown', handleKeydown);
        cancelBtn.focus();
    },

    updateStatus(msg, type = 'neutral') {
        if (this.elements.p2pStatus) {
            const text = this.elements.p2pStatus.querySelector('.text');
            if(text) text.textContent = msg;
            this.elements.p2pStatus.title = msg;
            this.elements.p2pStatus.className = `status-indicator ${type}`;
        }
    },

    sanitizeText(str) {
        if (!str) return '';
        const map = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#x27;',
            "/": '&#x2F;',
        };
        const reg = /[&<>"'/]/ig;
        return str.replace(reg, (match) => (map[match]));
    },

    formatBytes(bytes) {
        if (!+bytes) return '0 B';
        const i = Math.floor(Math.log(bytes) / Math.log(1024));
        return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${['B', 'KB', 'MB', 'GB'][i]}`;
    },

    handleNetworkError(error, operation = 'Network operation') {
        if (!navigator.onLine) {
            return this.showToast('You are offline. Check your connection.', 'warning');
        }

        if (error.name === 'TypeError' && error.message.includes('fetch')) {
            return this.showToast('Connection failed. Please try again.', 'error');
        }

        return this.showError(error, operation);
    },

    createLoadingElement(message = 'Loading...') {
        const loader = document.createElement('div');
        loader.className = 'loading-state';
        loader.innerHTML = `
            <div class="loading-spinner"></div>
            <span class="loading-message">${security.sanitizeText(String(message ?? ''))}</span>
        `;
        return loader;
    },

    showLoadingOverlay(message = 'Loading...') {
        const overlay = document.createElement('div');
        overlay.className = 'loading-overlay';
        overlay.appendChild(this.createLoadingElement(message));
        document.body.appendChild(overlay);
        return overlay;
    },

    exportSettings() {
        const settings = {
            theme: store.state.settings.theme || 'dark',
            layout: store.state.settings.layout || 'list',
            sortBy: store.state.settings.sortBy || 'recent',
            exportedAt: new Date().toISOString(),
            version: APP_VERSION
        };

        const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `techbros-settings-${Date.now()}.json`;
        a.click();
        URL.revokeObjectURL(url);

        this.showToast('Settings exported successfully', 'success');
    },

    reloadPage() {
        window.location.reload();
    },

    async importSettings(file) {
        const allowed = {
            theme: ['dark', 'light'],
            layout: ['grid', 'list'],
            sortBy: ['recent', 'name', 'size-desc', 'size-asc']
        };

        if (!file || file.size > 100 * 1024) {
            this.showToast('That file is too large to be a settings backup.', 'error');
            return false;
        }

        let data;
        try {
            const text = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error);
                reader.readAsText(file);
            });
            data = JSON.parse(text);
        } catch {
            this.showToast('That file is not valid JSON.', 'error');
            return false;
        }

        const applied = Object.keys(allowed).filter((key) => allowed[key].includes(data?.[key]));
        if (applied.length === 0) {
            this.showToast('That file has no TechBros settings in it.', 'error');
            return false;
        }

        applied.forEach((key) => store.updateSetting(key, data[key]));
        this.updateTheme(store.getSettings().theme);
        this.showToast(`Restored ${applied.length} ${applied.length === 1 ? 'setting' : 'settings'}. Reloading...`, 'success');
        setTimeout(() => this.reloadPage(), 1200);
        return true;
    },

    async exportCatalog() {
        const resources = store.state.resources || [];

        const catalog = {
            totalFiles: resources.length,
            exportedAt: new Date().toISOString(),
            version: APP_VERSION,
            resources: resources.map(r => ({
                name: r.title || r.name || r.id,
                type: r.type,
                size: r.size,
                addedAt: r.added || r.date || r.addedAt || 'Unknown'
            }))
        };

        const blob = new Blob([JSON.stringify(catalog, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `techbros-catalog-${Date.now()}.json`;
        a.click();
        URL.revokeObjectURL(url);

        this.showToast(`Exported ${resources.length} resources`, 'success');
    },

    async updateStorageInfo() {
        try {
            if ('storage' in navigator && 'estimate' in navigator.storage) {
                const estimate = await navigator.storage.estimate();
                const used = estimate.usage || 0;
                const quota = estimate.quota || 0;

                const percentage = quota > 0 ? (used / quota) * 100 : 0;

                const info = document.getElementById('storage-info');
                if (info) {
                    const nearlyFull = percentage >= 80 ? ' The browser storage allowance is nearly full.' : '';
                    info.innerHTML = `TechBros is using <strong>${this.formatBytes(used)}</strong> on this device.${nearlyFull}`;
                }
            } else {
                const info = document.getElementById('storage-info');
                if (info) {
                    info.textContent = 'Storage information not available in this browser';
                }
            }
        } catch (error) {
            console.error('[Common] Storage estimate failed:', error);
        }
    },

    async clearAllData() {
        const confirmed = await this.confirmAction(
            'Erase all app data? This removes downloaded files, saved settings and Airshare transfers stored on this device. The library itself is not affected. This cannot be undone.',
            'Erase all app data'
        );

        if (confirmed) {
            try {
                if ('caches' in window) {
                    const cacheNames = await caches.keys();
                    await Promise.all(cacheNames.map(name => caches.delete(name)));
                }

                if ('indexedDB' in window) {
                    const dbs = ['techbros-db', 'p2p-transfers'];
                    for (const dbName of dbs) {
                        try {
                            indexedDB.deleteDatabase(dbName);
                        } catch (e) {
                            console.warn(`Failed to delete ${dbName}:`, e);
                        }
                    }
                }

                localStorage.clear();
                sessionStorage.clear();

                this.showToast('All app data erased. Reloading...', 'success');

                setTimeout(() => {
                    window.location.reload();
                }, 1500);
            } catch (error) {
                this.showError(error, 'Erase app data');
            }
        }
    }
};
