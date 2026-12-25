import { store } from './store.js';
import { ui } from './ui.js';
import { SnowSystem } from './ui/snow.js';

const splashScreen = {
    elements: {
        screen: document.getElementById('splash-screen'),
        progress: document.getElementById('splash-progress'),
        status: document.getElementById('splash-status'),
        error: document.getElementById('splash-error'),
        skip: document.getElementById('splash-skip')
    },
    startTime: Date.now(),
    minDisplayTime: 0,
    isSkipped: false,

    updateProgress(percent, status) {
        if (this.elements.progress) {
            this.elements.progress.style.width = `${percent}%`;
        }
        if (this.elements.status) {
            this.elements.status.textContent = status;
        }
    },

    showError() {
        if (this.elements.error) {
            this.elements.error.classList.remove('hidden');
        }
        if (this.elements.status) {
            this.elements.status.style.display = 'none';
        }
    },

    hide() {
        const elapsed = Date.now() - this.startTime;
        const remaining = Math.max(0, this.minDisplayTime - elapsed);

        setTimeout(() => {
            if (this.elements.screen) {
                this.elements.screen.classList.add('hidden');
            }
        }, this.isSkipped ? 0 : remaining);
    },

    setupSkip() {
        const skip = () => {
            this.isSkipped = true;
            this.hide();
        };

        if (this.elements.skip) {
            this.elements.skip.addEventListener('click', skip);
        }

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.elements.screen && !this.elements.screen.classList.contains('hidden')) {
                skip();
            }
        });

        this.elements.screen.addEventListener('click', (e) => {
            if (e.target === this.elements.screen) {
                skip();
            }
        });
    }
};

const bootApp = async () => {
    splashScreen.setupSkip();
    splashScreen.updateProgress(10, 'Loading application...');

    let hasError = false;

    try {
        splashScreen.updateProgress(30, 'Initializing storage...');
        await store.init();
        splashScreen.updateProgress(60, 'Setting up interface...');
    } catch (error) {
        console.error('[App] Store initialization failed:', error);
        hasError = true;
    }

    try {
        ui.init();
        splashScreen.updateProgress(80, 'Almost ready...');
    } catch (error) {
        console.error('[App] UI initialization failed:', error);
        hasError = true;
    }

    if (hasError) {
        splashScreen.showError();
        return;
    }

    try {
        const today = new Date();
        if (today.getMonth() === 11) {
            const snow = new SnowSystem();
            snow.init();
            window.snowSystem = snow;
            const actions = document.querySelector('.top-bar .actions');
            if (snow.canvas && actions) {
                let off = false;
                try { off = localStorage.getItem('techbros_snow') === 'off'; } catch { /* ignore */ }
                const toggle = document.createElement('button');
                toggle.id = 'snow-toggle';
                toggle.type = 'button';
                toggle.className = 'btn-icon';
                toggle.setAttribute('aria-label', 'Snow');
                toggle.innerHTML = '<i class="ph ph-snowflake" aria-hidden="true"></i>';
                const show = (on) => {
                    toggle.setAttribute('aria-pressed', String(on));
                    toggle.title = on ? 'Turn snow off' : 'Turn snow on';
                    snow.setEnabled(on);
                };
                toggle.addEventListener('click', () => {
                    const on = toggle.getAttribute('aria-pressed') !== 'true';
                    try { localStorage.setItem('techbros_snow', on ? 'on' : 'off'); } catch { /* ignore */ }
                    show(on);
                });
                actions.prepend(toggle);
                show(!off);
            }
        }
    } catch (error) {
        console.error('[App] Snow system initialization failed:', error);
    }

    if ('serviceWorker' in navigator) {
        const registerSW = async () => {
            try {
                await navigator.serviceWorker.register('/sw.js');
            } catch (error) {
                console.error('[App] Service Worker registration failed:', error);
            }
        };

        if (document.readyState === 'complete') {
            registerSW();
        } else {
            window.addEventListener('load', registerSW);
        }
    }

    splashScreen.updateProgress(100, 'Ready!');
    splashScreen.hide();
};

bootApp();
