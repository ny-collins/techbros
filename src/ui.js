import { store } from './store.js';
import { common } from './ui/common.js';
import { router } from './ui/router.js';
import { library } from './ui/library.js';
import { viewer } from './ui/viewer.js';

let p2p = null;
let p2pUI = null;

class UIManager {
    constructor() {
        this.modules = {
            common,
            router,
            library,
            viewer
        };
        this.p2pLoaded = false;
    }

    async loadP2PModules() {
        if (this.p2pLoaded) return { p2p, p2pUI };

        try {
            const [p2pModule, p2pUIModule] = await Promise.all([
                import('./p2p.js'),
                import('./ui/p2p_ui.js')
            ]);

            p2p = p2pModule.p2p;
            p2pUI = p2pUIModule.p2pUI;
            this.modules.p2pUI = p2pUI;
            this.p2pLoaded = true;

            return { p2p, p2pUI };
        } catch (error) {
            console.error('[UI] Failed to load P2P modules:', error);
            throw error;
        }
    }

    init() {
        this._setupGlobalErrorHandler();

        common.init();
        // The skip link is an in-page jump, not a route: the router would read
        // "#main-content" as a view name and hide every view.
        document.querySelector('.skip-link')?.addEventListener('click', (event) => {
            event.preventDefault();
            const main = document.getElementById('main-content');
            if (!main) return;
            main.setAttribute('tabindex', '-1');
            main.focus({ preventScroll: true });
        });
        viewer.init(router);
        library.init(router, viewer);

        // An address like #file/<id> is a file: start from the library, so Back
        // returns there, and open the file once the router is running.
        let deepLinkFile = null;
        const deepLink = /^#file\/(.+)$/.exec(window.location.hash);
        if (deepLink) {
            try { deepLinkFile = decodeURIComponent(deepLink[1]); } catch { deepLinkFile = null; }
            history.replaceState({ view: 'library' }, '', '#library');
        }

        router.init((viewId) => {
            viewer.onViewChange(viewId, router);
            // After a click or key press on a link (not on first load or Back), land on the page heading.
            if (viewId !== 'library' && viewId !== 'resource' && document.activeElement && document.activeElement !== document.body) {
                const heading = document.querySelector(`#${viewId}-view h2`);
                if (heading) {
                    heading.setAttribute('tabindex', '-1');
                    heading.focus({ preventScroll: true });
                }
            }
            if (viewId === 'library') {
                library.reset(router, viewer);
            } else if (viewId === 'p2p') {
                this._initP2PView();
            } else if (viewId === 'export') {
                common.updateStorageInfo();
            }
        });

        if (deepLinkFile) {
            const file = store.getResources().find(item => item.id === deepLinkFile) || store.state.pinnedMeta?.[deepLinkFile];
            if (file) library._openResource(file);
            else common.showToast('That file is no longer in the library.', 'info');
        }

        router.setGuard((currentView, nextView) => {
            if (currentView === 'p2p' && p2pUI && p2pUI.hasActiveTransfers()) {
                return new Promise((resolve) => {
                    common.showConfirmationDialog(
                        'Transfers are in progress. Leaving this page might interrupt them. Continue?',
                        () => resolve(true),
                        () => resolve(false)
                    );
                });
            }
            return true;
        });

        window.addEventListener('airshare:send', (event) => {
            this.sendToAirshare(event.detail?.files);
        });

        this._setupExportButtons();
        this._checkInstallation();
    }

    // "Send via Airshare" in the library hands over ready-to-send files.
    async sendToAirshare(files) {
        const list = (Array.isArray(files) ? files : []).filter(file => file instanceof File);
        if (!list.length) return;
        try {
            const { p2pUI: airshareUI } = await this.loadP2PModules();
            airshareUI.queueOutgoing(list);
        } catch (error) {
            common.showToast('Failed to load Airshare', 'error');
            return;
        }
        await router.navigateTo('p2p');
    }

    async _initP2PView() {
        try {
            let loadingToast = null;
            const slowTimer = setTimeout(() => {
                loadingToast = common.showToast('Loading Airshare...', 'info', 0);
            }, 600);

            let p2pUIModule;
            try {
                ({ p2pUI: p2pUIModule } = await this.loadP2PModules());
            } finally {
                clearTimeout(slowTimer);
                if (loadingToast) {
                    loadingToast.remove();
                    loadingToast = null;
                }
            }

            p2pUIModule.activate();

            if (typeof router !== 'undefined' && router.setP2PUI) {
                router.setP2PUI(p2pUIModule);
            }

            if (loadingToast) loadingToast.remove();
        } catch (error) {
            console.error('[Airshare] Failed to load service:', error);
            common.showToast('Failed to load Airshare', 'error');
            router.navigateTo('library');
        }
    }

    _setupExportButtons() {
        const exportSettingsBtn = document.getElementById('btn-export-settings');
        const exportCatalogBtn = document.getElementById('btn-export-catalog');
        const clearAllDataBtn = document.getElementById('btn-clear-all-data');

        if (exportSettingsBtn) {
            exportSettingsBtn.onclick = () => common.exportSettings();
        }

        if (exportCatalogBtn) {
            exportCatalogBtn.onclick = () => common.exportCatalog();
        }

        if (clearAllDataBtn) {
            clearAllDataBtn.onclick = () => common.clearAllData();
        }

        const importBtn = document.getElementById('btn-import-settings');
        const importInput = document.getElementById('input-import-settings');
        if (importBtn && importInput) {
            importBtn.onclick = () => importInput.click();
            importInput.onchange = async () => {
                const file = importInput.files?.[0];
                importInput.value = '';
                if (file) await common.importSettings(file);
            };
        }
    }

    async _checkInstallation() {
        let deferredPrompt;
        const installBtn = document.getElementById('btn-install-pwa');
        const installContainer = document.getElementById('install-container');

        const showInstalledState = () => {
            if (installContainer) {
                installContainer.innerHTML = `
                    <div style="display: flex; align-items: center; gap: 8px; color: var(--success); font-weight: 600;">
                        <i class="ph ph-check-circle" style="font-size: 1.5rem;"></i>
                        <span>App is installed</span>
                    </div>`;
            }
        };

        if ('getInstalledRelatedApps' in navigator) {
            try {
                const relatedApps = await navigator.getInstalledRelatedApps();
                if (relatedApps.length > 0) {
                    showInstalledState();
                    return;
                }
            } catch (error) {
                console.warn('[UI] getInstalledRelatedApps failed:', error);
            }
        }

        if (window.matchMedia('(display-mode: standalone)').matches) {
            showInstalledState();
        } else if (installBtn) {
            installBtn.classList.remove('hidden');

            installBtn.onclick = async () => {
                if (deferredPrompt) {
                    installBtn.disabled = true;
                    deferredPrompt.prompt();
                    const { outcome } = await deferredPrompt.userChoice;
                    if (outcome === 'accepted') {
                        showInstalledState();
                    } else {
                        installBtn.disabled = false;
                    }
                    deferredPrompt = null;
                } else {
                    common.showToast('To install: Tap browser menu > Add to Home Screen', 'info');
                }
            };
        }

        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            deferredPrompt = e;
            if (installBtn) installBtn.disabled = false;
        });

        window.addEventListener('appinstalled', () => {
            showInstalledState();
            common.showToast('App installed successfully!', 'success');
        });
    }

    _setupGlobalErrorHandler() {
        window.addEventListener('store:error', (e) => {
            const { message, context } = e.detail;
            console.error(`[Store Error - ${context}]:`, message);
            common.showToast(message, 'error');
        });

        window.addEventListener('p2p:error', (e) => {
            const { message, context } = e.detail;
            console.error(`[P2P Error - ${context}]:`, message);
            common.showToast(message, 'error');
        });
    }
}

export const ui = new UIManager();
