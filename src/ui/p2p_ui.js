import { p2p } from '../p2p.js';
import { common } from './common.js';
import { security } from '../utils/security.js';
import QRCode from 'qrcode';
import { Html5QrcodeScanner } from 'html5-qrcode';

export const p2pUI = {
    elements: {
        handshakeView: document.getElementById('p2p-handshake-view'),
        dashboardView: document.getElementById('p2p-dashboard-view'),

        roleSelection: document.querySelector('.p2p-role-selection'),
        hostPanel: document.getElementById('host-panel'),
        joinPanel: document.getElementById('join-panel'),

        btnHost: document.getElementById('btn-role-host'),
        btnJoin: document.getElementById('btn-role-join'),
        btnBackRole: document.querySelectorAll('.btn-back-role'),
        btnConnect: document.getElementById('btn-connect'),
        btnDisconnect: document.getElementById('btn-disconnect'),
        btnScan: document.getElementById('btn-scan-qr'),
        btnScanOffline: document.getElementById('btn-scan-offline-qr'),
        btnCopyPin: document.getElementById('btn-copy-pin'),

        pinDisplay: document.getElementById('my-pin-display'),
        hostOnlineQrDisplay: document.getElementById('host-online-qr-display'),
        hostQrDisplay: document.getElementById('host-qr-display'),
        hostCodeDetails: document.getElementById('host-code-details'),
        hostConnectionInstruction: document.getElementById('host-connection-instruction'),
        btnScanHost: document.getElementById('btn-scan-host-qr'),
        joinQrInstruction: document.getElementById('join-qr-instruction'),
        joinQrDisplay: document.getElementById('join-qr-display'),
        sessionName: document.getElementById('airshare-session-name'),
        localName: document.getElementById('airshare-local-name'),
        statusText: document.getElementById('dashboard-status-text'),
        dashboardPeerName: document.getElementById('dashboard-peer-name'),
        dashboardPeerAvatar: document.getElementById('dashboard-peer-avatar'),
        dashboardLocalName: document.getElementById('dashboard-local-name'),
        scannerOverlay: document.getElementById('qr-scanner-overlay'),
        scannerEyebrow: document.getElementById('qr-scanner-eyebrow'),
        scannerTitle: document.getElementById('qr-scanner-title'),
        scannerInstructions: document.getElementById('qr-scanner-instructions'),
        scannerReader: document.getElementById('qr-reader'),
        btnCloseScanner: document.getElementById('btn-close-qr-scanner'),
        remotePinInput: document.getElementById('remote-pin'),
        joinCodeDetails: document.getElementById('join-code-details'),
        manualSwitchHost: document.getElementById('manual-mode-switch-host'),

        transferFeed: document.getElementById('transfer-feed'),
        fileInput: document.getElementById('file-upload'),
        btnAttach: document.getElementById('btn-attach'),
        chatInput: document.getElementById('chat-msg-input'),
        btnSendChat: document.getElementById('btn-send-chat'),
    },

    scanner: null,
    scannerRequestId: 0,
    scannerTrigger: null,
    scannerEscapeHandler: null,
    currentRole: null,
    activeTransfers: new Set(),
    connectionQrCode: null,
    outbox: [],
    _flushing: false,
    _initialised: false,

    init() {
        this._bindRoleSelection();
        this._bindConnectionLogic();
        this._bindDashboard();
        this._bindChat();
        this._bindP2PEvents();
        this._setupDragAndDrop();
        this._bindCopyPin();
    },

    _bindCopyPin() {
        if (this.elements.btnCopyPin) {
            this.elements.btnCopyPin.addEventListener('click', async () => {
                const pin = this.elements.pinDisplay.textContent;
                try {
                    if (!navigator.clipboard?.writeText) {
                        throw new Error('Clipboard access is unavailable in this browser');
                    }
                    await navigator.clipboard.writeText(pin);
                    common.showToast('Airshare code copied to clipboard', 'success');
                    this.elements.btnCopyPin.innerHTML = '<i class="ph ph-check" aria-hidden="true"></i><span>Copied</span>';
                    this.elements.btnCopyPin.setAttribute('aria-label', 'Airshare code copied');
                    setTimeout(() => {
                        this.elements.btnCopyPin.innerHTML = '<i class="ph ph-copy" aria-hidden="true"></i><span>Copy code</span>';
                        this.elements.btnCopyPin.setAttribute('aria-label', 'Copy Airshare code');
                    }, 2000);
                } catch (error) {
                    common.showToast(error.message || 'Could not copy Airshare code', 'error');
                }
            });
        }
    },

    _setupDragAndDrop() {
        // The whole dashboard accepts a drop, not only the message list.
        const targets = [...new Set([this.elements.dashboardView, this.elements.transferFeed].filter(Boolean))];
        targets.forEach(target => this._bindDropTarget(target));
    },

    _bindDropTarget(transferFeed) {

        ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
            transferFeed.addEventListener(eventName, (e) => {
                e.preventDefault();
                e.stopPropagation();
            }, false);
        });

        ['dragenter', 'dragover'].forEach(eventName => {
            transferFeed.addEventListener(eventName, () => {
                transferFeed.classList.add('drag-over');
            }, false);
        });

        ['dragleave', 'drop'].forEach(eventName => {
            transferFeed.addEventListener(eventName, () => {
                transferFeed.classList.remove('drag-over');
            }, false);
        });

        transferFeed.addEventListener('drop', (e) => {
            this._handleFiles(e.dataTransfer?.files);
        }, false);
    },

    // Called each time the Airshare view opens. The first call wires the page;
    // later calls only put back what cleanup() removed when the view was left
    // (before this, coming back to Airshare left transfers and chat unrendered).
    activate() {
        if (!this._initialised) {
            this._initialised = true;
            this.init();
        } else if (!this._boundHandlers) {
            this._bindP2PEvents();
        }
        if (this.scannerEscapeHandler) {
            document.addEventListener('keydown', this.scannerEscapeHandler);
        }
        this._syncConnectionView();
        this._renderOutbox();
        this._flushOutbox();
    },

    _syncConnectionView() {
        const dashboard = this.elements.dashboardView;
        if (!dashboard) return;
        const dashboardShown = !dashboard.classList.contains('hidden');
        if (p2p._isConnected()) {
            if (!dashboardShown) this._showDashboard(p2p.remoteName);
        } else if (dashboardShown) {
            if (this.elements.statusText) this.elements.statusText.textContent = 'Disconnected';
            this._setDashboardEnabled(false);
        }
    },

    _setDashboardEnabled(enabled) {
        const { chatInput, btnSendChat, btnAttach, btnDisconnect, dashboardView } = this.elements;
        [chatInput, btnSendChat, btnAttach].forEach((control) => {
            if (control) control.disabled = !enabled;
        });
        dashboardView?.classList.toggle('is-offline', !enabled);
        if (btnDisconnect) {
            const label = enabled ? 'Disconnect' : 'Leave this connection';
            btnDisconnect.title = label;
            btnDisconnect.setAttribute('aria-label', enabled ? 'Disconnect from peer' : label);
        }
    },

    _showDashboard(peer) {
        this.elements.handshakeView.classList.add('hidden');
        this.elements.dashboardView.classList.remove('hidden');

        if (this.elements.btnConnect) {
            this.elements.btnConnect.textContent = 'Connect with code';
            this.elements.btnConnect.disabled = false;
        }

        this._renderLocalDeviceName();
        this._renderDashboardPeerName(p2p.remoteName || peer);
        if (this.elements.dashboardLocalName) {
            this.elements.dashboardLocalName.textContent = p2p.deviceName
                ? `You · ${p2p.deviceName}`
                : '';
        }
        this._setDashboardEnabled(true);
        if (this.elements.statusText) this.elements.statusText.textContent = 'Connected';
    },

    // Files waiting for a connection (from "Send via Airshare" in the library).
    queueOutgoing(files) {
        const list = (Array.isArray(files) ? files : []).filter(file => file instanceof File);
        if (!list.length) return;
        this.outbox.push(...list);
        this._renderOutbox();
        if (this._boundHandlers) this._flushOutbox();
    },

    clearOutgoing() {
        this.outbox.length = 0;
        this._renderOutbox();
    },

    _renderOutbox() {
        const host = this.elements.handshakeView;
        if (!host) return;
        let banner = document.getElementById('airshare-outbox');
        if (!this.outbox.length || p2p._isConnected()) {
            banner?.remove();
            return;
        }
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'airshare-outbox';
            banner.className = 'airshare-outbox';
            banner.setAttribute('role', 'status');
            const text = document.createElement('span');
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'btn text-btn';
            cancel.textContent = 'Cancel';
            cancel.addEventListener('click', () => this.clearOutgoing());
            banner.append(text, cancel);
            host.prepend(banner);
        }
        banner.firstElementChild.textContent = this.outbox.length === 1
            ? `Ready to send: ${this.outbox[0].name}. Connect to a device to send it.`
            : `Ready to send: ${this.outbox.length} files. Connect to a device to send them.`;
    },

    // One file at a time: the other device approves each one.
    async _flushOutbox() {
        if (this._flushing) return;
        this._flushing = true;
        try {
            while (this.outbox.length && this._boundHandlers && p2p._isConnected()) {
                const file = this.outbox.shift();
                this._renderOutbox();
                await p2p.sendFile(file);
            }
        } finally {
            this._flushing = false;
            this._renderOutbox();
        }
    },

    hasActiveTransfers() {
        return this.activeTransfers.size > 0;
    },
    
    cleanup() {
        this._closeManualScanner();
        if (this.scannerEscapeHandler) {
            document.removeEventListener('keydown', this.scannerEscapeHandler);
        }

        p2p.rejectPendingIncomingTransfers('Airshare view closed');
        this.clearOutgoing();
        
        this.activeTransfers.clear();
        
        if (typeof p2p !== 'undefined' && p2p) {
            p2p.removeEventListener('ready', this._boundHandlers?.onReady);
            p2p.removeEventListener('connected', this._boundHandlers?.onConnected);
            p2p.removeEventListener('peer-info', this._boundHandlers?.onPeerInfo);
            p2p.removeEventListener('disconnected', this._boundHandlers?.onDisconnected);
            p2p.removeEventListener('error', this._boundHandlers?.onError);
            p2p.removeEventListener('signal-generated', this._boundHandlers?.onSignalGenerated);
            p2p.removeEventListener('transfer-start', this._boundHandlers?.onTransferStart);
            p2p.removeEventListener('transfer-request', this._boundHandlers?.onTransferRequest);
            p2p.removeEventListener('transfer-declined', this._boundHandlers?.onTransferDeclined);
            p2p.removeEventListener('send-progress', this._boundHandlers?.onSendProgress);
            p2p.removeEventListener('receive-progress', this._boundHandlers?.onReceiveProgress);
            p2p.removeEventListener('send-complete', this._boundHandlers?.onSendComplete);
            p2p.removeEventListener('file-received', this._boundHandlers?.onFileReceived);
            p2p.removeEventListener('chat', this._boundHandlers?.onChat);
            p2p.removeEventListener('send-awaiting', this._boundHandlers?.onSendAwaiting);
            p2p.removeEventListener('send-failed', this._boundHandlers?.onSendFailed);
            p2p.removeEventListener('transfer-cancelled', this._boundHandlers?.onCancelled);
            p2p.removeEventListener('reconnecting', this._boundHandlers?.onReconnecting);
        }
        
        this._boundHandlers = null;
    },

    _bindRoleSelection() {
        if (this.elements.btnHost) {
            this.elements.btnHost.addEventListener('click', async () => {
                this.currentRole = 'host';
                p2p.beginSession();
                this._renderLocalDeviceName();
                this._resetOnlineConnectionQr();
                this._showPanel('host');
                try {
                    await p2p.init();
                } catch (error) {
                    this._resetHandshake();
                    common.showToast(error.message || 'Could not start Airshare', 'error');
                }
            });
        }

        if (this.elements.btnJoin) {
            this.elements.btnJoin.addEventListener('click', async () => {
                this.currentRole = 'guest';
                p2p.beginSession();
                this._renderLocalDeviceName();
                this._showPanel('join');
                try {
                    await p2p.init();
                } catch (error) {
                    this._resetHandshake();
                    common.showToast(error.message || 'Could not start Airshare', 'error');
                }
            });
        }

        this.elements.btnBackRole.forEach(btn => {
            btn.addEventListener('click', () => {
                this._resetHandshake();
                p2p.destroy();
                p2p.endSession();
                this._renderLocalDeviceName();
            });
        });
    },

    _showPanel(type) {
        this.elements.roleSelection.style.display = 'none';
        if (type === 'host') {
            this.elements.hostPanel.classList.remove('hidden');
            this.elements.joinPanel.classList.add('hidden');
        } else {
            this.elements.joinPanel.classList.remove('hidden');
            this.elements.hostPanel.classList.add('hidden');
        }
    },

    _resetHandshake() {
        this._closeManualScanner();

        this.elements.roleSelection.style.display = 'grid';
        this.elements.hostPanel.classList.add('hidden');
        this.elements.joinPanel.classList.add('hidden');
        this.elements.handshakeView.classList.remove('hidden');
        this.elements.dashboardView.classList.add('hidden');

        if (this.elements.hostQrDisplay) this.elements.hostQrDisplay.classList.add('hidden');
        if (this.elements.joinQrDisplay) this.elements.joinQrDisplay.classList.add('hidden');
        if (this.elements.joinQrInstruction) {
            this.elements.joinQrInstruction.classList.add('hidden');
            this.elements.joinQrInstruction.textContent = '';
        }
        if (this.elements.btnScanHost) this.elements.btnScanHost.classList.add('hidden');
        if (this.elements.manualSwitchHost) this.elements.manualSwitchHost.checked = false;
        if (this.elements.hostOnlineQrDisplay) this.elements.hostOnlineQrDisplay.classList.remove('hidden');
        if (this.elements.hostCodeDetails) {
            this.elements.hostCodeDetails.classList.remove('hidden');
            this.elements.hostCodeDetails.open = false;
        }
        if (this.elements.joinCodeDetails) this.elements.joinCodeDetails.open = false;
        this._resetOnlineConnectionQr();
        if (this.elements.hostConnectionInstruction) {
            this.elements.hostConnectionInstruction.textContent = 'Show this QR to the other device to connect';
        }
        if (this.elements.pinDisplay) this.elements.pinDisplay.textContent = '....';
        if (this.elements.btnCopyPin) this.elements.btnCopyPin.disabled = true;
        if (this.elements.remotePinInput) this.elements.remotePinInput.value = '';
        if (this.elements.btnConnect) {
            this.elements.btnConnect.disabled = false;
            this.elements.btnConnect.textContent = 'Connect with code';
        }

        this.elements.transferFeed.innerHTML = '<div class="system-message">Connected. Choose files to send, or write a message below.</div>';
    },

    _renderLocalDeviceName() {
        const name = p2p.deviceName || '';
        if (this.elements.localName) this.elements.localName.textContent = name;
        if (this.elements.sessionName) this.elements.sessionName.classList.toggle('hidden', !name);
    },

    _renderDashboardPeerName(name) {
        const peerName = name || 'Connected peer';
        if (this.elements.dashboardPeerName) this.elements.dashboardPeerName.textContent = peerName;
        if (this.elements.dashboardPeerAvatar) {
            this.elements.dashboardPeerAvatar.textContent = peerName
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map(part => part[0].toUpperCase())
                .join('');
        }
    },

    _bindConnectionLogic() {
        if (this.elements.manualSwitchHost) {
            this.elements.manualSwitchHost.addEventListener('change', async (e) => {
                const isManual = e.target.checked;
                try {
                    if (isManual) {
                        this.currentRole = 'host';
                        this.elements.hostQrDisplay.classList.remove('hidden');
                        this.elements.btnScanHost.classList.remove('hidden');
                        this.elements.hostOnlineQrDisplay.classList.add('hidden');
                        this.elements.hostCodeDetails.classList.add('hidden');
                        this.elements.hostConnectionInstruction.textContent =
                            "Show this offline offer QR, then scan the other device's response QR.";
                        await p2p.initManual(true);
                    } else {
                        this.elements.hostQrDisplay.classList.add('hidden');
                        this.elements.btnScanHost.classList.add('hidden');
                        this.elements.hostOnlineQrDisplay.classList.remove('hidden');
                        this.elements.hostCodeDetails.classList.remove('hidden');
                        this.elements.hostConnectionInstruction.textContent = 'Show this QR to the other device to connect';
                        this._resetOnlineConnectionQr();
                        await p2p.init();
                    }
                } catch (error) {
                    common.showToast(error.message || 'Could not start Airshare connection', 'error');
                }
            });
        }

        if (this.elements.btnConnect) {
            this.elements.btnConnect.addEventListener('click', () => {
                const pairingCode = this.elements.remotePinInput.value;
                this._connectWithCode(pairingCode);
            });
        }

        if (this.elements.btnScan) {
            this.elements.btnScan.addEventListener('click', () => this._startScanner('online'));
        }
        if (this.elements.btnScanOffline) {
            this.elements.btnScanOffline.addEventListener('click', () => this._startScanner('manual', 'guest'));
        }
        if (this.elements.btnScanHost) {
            this.elements.btnScanHost.addEventListener('click', () => this._startScanner('manual', 'host'));
        }
    },

    _resetOnlineConnectionQr() {
        const display = this.elements.hostOnlineQrDisplay;
        if (!display) return;
        this.connectionQrCode = null;
        display.replaceChildren();
        const placeholder = document.createElement('span');
        placeholder.className = 'qr-code-placeholder';
        const icon = document.createElement('i');
        icon.className = 'ph ph-spinner-gap';
        icon.setAttribute('aria-hidden', 'true');
        placeholder.append(icon, document.createTextNode(' Creating your connection QR...'));
        display.appendChild(placeholder);
    },

    _renderOnlineConnectionQr(code) {
        const display = this.elements.hostOnlineQrDisplay;
        if (!display) return;
        this.connectionQrCode = code;
        display.classList.remove('hidden');
        display.replaceChildren();
        QRCode.toCanvas(code, { errorCorrectionLevel: 'M', width: 260, margin: 2 }, (error, canvas) => {
            if (this.connectionQrCode !== code) return;
            if (error) {
                console.error('[Airshare] Could not generate connection QR:', error);
                common.showToast('Could not generate Airshare connection QR', 'error');
                return;
            }
            canvas.setAttribute('role', 'img');
            canvas.setAttribute('aria-label', 'Scan this QR code to connect to this device');
            canvas.style.height = 'auto';
            display.replaceChildren(canvas);
        });
    },

    _connectWithCode(code) {
        const pairingCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
        if (!security.isValidPairingCode(pairingCode)) {
            common.showToast('Enter or scan a valid 16-character Airshare code', 'warning');
            return false;
        }

        if (this.elements.remotePinInput) this.elements.remotePinInput.value = pairingCode;
        if (this.elements.btnConnect) {
            this.elements.btnConnect.textContent = 'Connecting...';
            this.elements.btnConnect.disabled = true;
        }
        p2p.connect(pairingCode);
        return true;
    },

    async _startManualScanner(role) {
        return this._startScanner('manual', role);
    },

    async _startScanner(mode, role = 'guest') {
        const { scannerOverlay, scannerInstructions, scannerReader } = this.elements;
        if (!scannerOverlay || !scannerReader) return;

        try {
            await this._closeManualScanner();
            const requestId = ++this.scannerRequestId;
            this.scannerTrigger = document.activeElement;
            this.currentRole = mode === 'manual' ? role : 'guest';
            if (this.elements.scannerEyebrow) this.elements.scannerEyebrow.textContent = mode === 'manual'
                ? 'Offline connection'
                : 'Quick connect';
            if (this.elements.scannerTitle) this.elements.scannerTitle.textContent = mode === 'manual'
                ? 'Scan offline QR'
                : 'Scan to connect';
            scannerInstructions.textContent = mode === 'manual'
                ? role === 'guest'
                    ? "Scan the other device's offline offer QR. Then show your response QR so it can be scanned to finish pairing."
                    : "Scan the other device's response QR to finish offline pairing."
                : 'Scan the connection QR shown on the other device. Internet is used to establish the connection.';
            scannerOverlay.classList.remove('hidden');
            this.elements.btnCloseScanner?.focus();

            if (mode === 'manual' && role === 'guest') {
                await p2p.initManual(false);
            }

            if (requestId !== this.scannerRequestId) return;

            scannerReader.replaceChildren();
            this.scanner = new Html5QrcodeScanner(scannerReader.id, {
                fps: 10,
                qrbox: 250,
                rememberLastUsedCamera: false
            });
            this.scanner.render(async decodedText => {
                if (requestId !== this.scannerRequestId) return;
                await this._closeManualScanner();

                if (mode !== 'manual') {
                    this._connectWithCode(decodedText);
                    return;
                }

                try {
                    if (await p2p.processManualSignal(decodedText)) {
                        const message = role === 'guest'
                            ? 'Offline offer scanned. Preparing your response QR...'
                            : 'Offline response scanned. Finishing the connection...';
                        common.showToast(message, 'info');
                    }
                } catch (error) {
                    common.showToast(error.message || 'Could not process Airshare signal', 'error');
                }
            }, () => {});
        } catch (error) {
            await this._closeManualScanner();
            common.showToast(error.message || 'Could not start QR scanner', 'error');
        }
    },

    async _closeManualScanner() {
        this.scannerRequestId++;
        const scanner = this.scanner;
        this.scanner = null;
        this.elements.scannerOverlay?.classList.add('hidden');
        if (scanner) {
            try {
                await scanner.clear();
            } catch (error) {
                console.warn('[Airshare] Could not stop QR scanner:', error);
            }
        }
        this.elements.scannerReader?.replaceChildren();
        if (this.scannerTrigger?.isConnected && !this.scannerTrigger.closest('.hidden')) {
            this.scannerTrigger.focus();
        }
        this.scannerTrigger = null;
    },

    _bindDashboard() {
        if (this.elements.btnCloseScanner) {
            this.elements.btnCloseScanner.addEventListener('click', () => this._closeManualScanner());
        }
        if (this.elements.scannerOverlay) {
            this.elements.scannerOverlay.addEventListener('click', (event) => {
                if (event.target === this.elements.scannerOverlay) this._closeManualScanner();
            });
        }
        this.scannerEscapeHandler = (event) => {
            if (this.elements.scannerOverlay?.classList.contains('hidden')) return;
            if (event.key === 'Escape') {
                this._closeManualScanner();
                return;
            }
            if (event.key === 'Tab') {
                const focusable = [...this.elements.scannerOverlay.querySelectorAll(
                    'button:not(:disabled), select:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'
                )].filter(element => element.getClientRects().length > 0);
                if (!focusable.length) {
                    event.preventDefault();
                    this.elements.btnCloseScanner?.focus();
                } else if (event.shiftKey && document.activeElement === focusable[0]) {
                    event.preventDefault();
                    focusable[focusable.length - 1].focus();
                } else if (!event.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
                    event.preventDefault();
                    focusable[0].focus();
                }
            }
        };
        document.addEventListener('keydown', this.scannerEscapeHandler);

        if (this.elements.btnDisconnect) {
            this.elements.btnDisconnect.addEventListener('click', () => {
                const doDisconnect = () => {
                    this._userDisconnect = true;
                    setTimeout(() => { this._userDisconnect = false; }, 1000);
                    p2p.destroy();
                    this._resetHandshake();
                    p2p.endSession();
                    this._renderLocalDeviceName();
                    this.activeTransfers.clear();
                    this.clearOutgoing();
                    common.showToast('Disconnected', 'info');
                };

                if (this.hasActiveTransfers()) {
                    common.showConfirmationDialog(
                        'Transfers are in progress. Disconnecting will cancel them. Are you sure?',
                        doDisconnect
                    );
                } else {
                    doDisconnect();
                }
            });
        }

        if (this.elements.btnAttach) {
            this.elements.btnAttach.addEventListener('click', () => this.elements.fileInput.click());
        }

        if (this.elements.fileInput) {
            this.elements.fileInput.addEventListener('change', (e) => {
                const files = [...(e.target.files || [])];
                e.target.value = '';
                this._handleFiles(files);
            });
        }
    },

    _bindChat() {
        const { chatInput, btnSendChat } = this.elements;
        if (!chatInput || !btnSendChat) return;

        const sendMsg = () => {
            const text = chatInput.value.trim();
            if (!text) return;
            if (!p2p._isConnected()) {
                common.showToast('Not connected. Your message was not sent.', 'warning');
                return;
            }
            p2p.sendChat(text);
            chatInput.value = '';
        };

        btnSendChat.addEventListener('click', sendMsg);
        chatInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.isComposing) sendMsg();
        });
    },

    // Files go out one at a time through the same queue as "Send via Airshare";
    // the other device approves each one.
    _handleFiles(fileList) {
        const files = [...(fileList || [])];
        if (!files.length) return;
        if (!p2p._isConnected()) {
            common.showToast('Not connected. Reconnect, then add the files again.', 'warning');
            return;
        }
        this.queueOutgoing(files);
    },

    _bindP2PEvents() {
        this._boundHandlers = {
            onReady: (e) => {
                if (this.elements.pinDisplay) this.elements.pinDisplay.textContent = e.detail.id;
                if (this.elements.btnCopyPin) this.elements.btnCopyPin.disabled = false;
                if (this.currentRole === 'host' && !this.elements.manualSwitchHost?.checked) {
                    this._renderOnlineConnectionQr(e.detail.id);
                }
            },
            onConnected: (e) => {
                this._showDashboard(e.detail.peer);
                common.showToast('Connected!', 'success');
                this._renderOutbox();
                this._flushOutbox();
            },
            onPeerInfo: (e) => this._renderDashboardPeerName(e.detail.name),
            onSignalGenerated: (e) => {
                const display = this.currentRole === 'host'
                    ? this.elements.hostQrDisplay
                    : this.elements.joinQrDisplay;
                if (!display) return;
                if (this.currentRole === 'guest' && this.elements.joinQrInstruction) {
                    this.elements.joinQrInstruction.textContent =
                        'Show this response QR on the other device and scan it there to finish connecting.';
                    this.elements.joinQrInstruction.classList.remove('hidden');
                }
                display.classList.remove('hidden');
                display.replaceChildren();
                QRCode.toCanvas(e.detail, { errorCorrectionLevel: 'L' }, (error, canvas) => {
                    if (error) {
                        console.error('[Airshare] Could not generate signal QR:', error);
                        common.showToast('Could not generate Airshare QR code', 'error');
                        return;
                    }
                    canvas.style.height = 'auto';
                    display.replaceChildren(canvas);
                });
            },
            onError: (e) => {
                common.showToast(e.detail.message || 'Connection Error', 'error');
                if (this.elements.btnConnect) {
                    this.elements.btnConnect.textContent = 'Connect with code';
                    this.elements.btnConnect.disabled = false;
                }
            },
            onChat: (e) => this._renderChatBubble(e.detail),
            onTransferRequest: (e) => this._renderIncomingRequest(e.detail),
            onTransferDeclined: (e) => {
                this.activeTransfers.delete(e.detail.transferId);
                this._declineBubble(e.detail);
            },
            onTransferStart: (e) => {
                this.activeTransfers.add(e.detail.transferId);
                this._addBubble(e.detail);
            },
            onSendProgress: (e) => this._updateBubble(e.detail, 'sending'),
            onReceiveProgress: (e) => this._updateBubble(e.detail, 'receiving'),
            onFileReceived: (e) => {
                this.activeTransfers.delete(e.detail.transferId);
                this._completeBubble(e.detail, 'received');
            },
            onSendComplete: (e) => {
                this.activeTransfers.delete(e.detail.transferId);
                this._completeBubble(e.detail, 'sent');
            },
            onSendAwaiting: (e) => {
                this._setBubbleStatus(e.detail.transferId, 'Waiting for receiver...');
            },
            onSendFailed: (e) => {
                this.activeTransfers.delete(e.detail.transferId);
                this._failBubble(e.detail.transferId, e.detail.message);
            },
            onCancelled: (e) => {
                this.activeTransfers.delete(e.detail.transferId);
                this._cancelBubble(e.detail.transferId, e.detail.byPeer);
            },
            onDisconnected: () => {
                if (this._userDisconnect) return;
                if (this.elements.dashboardView.classList.contains('hidden')) return;

                if (this.elements.statusText) this.elements.statusText.textContent = 'Disconnected';
                this._setDashboardEnabled(false);
                common.showToast('Connection lost', 'warning');

                [...this.activeTransfers].forEach(id => this._failBubble(id, 'Connection lost'));
                this.activeTransfers.clear();
            },
            onReconnecting: (e) => {
                if (this.elements.statusText) {
                    this.elements.statusText.textContent = `Reconnecting (${e.detail.attempt}/${e.detail.maxAttempts})...`;
                }
            }
        };

        p2p.addEventListener('ready', this._boundHandlers.onReady);
        p2p.addEventListener('connected', this._boundHandlers.onConnected);
        p2p.addEventListener('peer-info', this._boundHandlers.onPeerInfo);
        p2p.addEventListener('signal-generated', this._boundHandlers.onSignalGenerated);
        p2p.addEventListener('error', this._boundHandlers.onError);
        p2p.addEventListener('chat', this._boundHandlers.onChat);
        p2p.addEventListener('transfer-request', this._boundHandlers.onTransferRequest);
        p2p.addEventListener('transfer-declined', this._boundHandlers.onTransferDeclined);
        p2p.addEventListener('transfer-start', this._boundHandlers.onTransferStart);
        p2p.addEventListener('send-progress', this._boundHandlers.onSendProgress);
        p2p.addEventListener('receive-progress', this._boundHandlers.onReceiveProgress);
        p2p.addEventListener('file-received', this._boundHandlers.onFileReceived);
        p2p.addEventListener('send-complete', this._boundHandlers.onSendComplete);
        p2p.addEventListener('send-awaiting', this._boundHandlers.onSendAwaiting);
        p2p.addEventListener('send-failed', this._boundHandlers.onSendFailed);
        p2p.addEventListener('transfer-cancelled', this._boundHandlers.onCancelled);
        p2p.addEventListener('disconnected', this._boundHandlers.onDisconnected);
        p2p.addEventListener('reconnecting', this._boundHandlers.onReconnecting);
    },

    _renderChatBubble(data) {
        const bubble = document.createElement('div');
        bubble.className = `chat-bubble ${data.isOutgoing ? 'outgoing' : 'incoming'}`;
        const time = new Date(data.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        bubble.innerHTML = `
            <span class="visually-hidden">${data.isOutgoing ? 'You sent:' : 'Message received:'}</span>
            <div class="bubble-text">${security.sanitizeText(data.text)}</div>
            <span class="bubble-meta">${time}</span>
        `;

        this.elements.transferFeed.appendChild(bubble);
        this.elements.transferFeed.scrollTop = this.elements.transferFeed.scrollHeight;
    },

    _addBubble(data) {
        const existing = document.getElementById(`transfer-${data.transferId}`);
        if (existing && existing.dataset.state) existing.remove();
        this._getOrCreateBubble(data.transferId, data.name, data.isOutgoing);
    },

    _renderIncomingRequest(data) {
        const existing = document.getElementById(`transfer-${data.transferId}`);
        if (existing?.dataset.state) existing.remove();

        this.activeTransfers.add(data.transferId);
        const bubble = this._getOrCreateBubble(data.transferId, data.name, false);
        bubble.dataset.state = 'approval';
        const status = bubble.querySelector('.status');
        const sizeSpan = bubble.querySelector('.file-size');
        const actionArea = bubble.querySelector('.action-area');
        if (status) {
            status.classList.remove('pulse');
            status.textContent = 'Incoming file - awaiting your approval';
        }
        if (sizeSpan) {
            sizeSpan.style.display = 'inline';
            sizeSpan.textContent = ` • ${common.formatBytes(data.size)}`;
        }
        if (actionArea) {
            actionArea.replaceChildren();
            actionArea.style.display = 'flex';
            actionArea.style.gap = '8px';

            const acceptButton = document.createElement('button');
            acceptButton.type = 'button';
            acceptButton.className = 'btn primary small';
            acceptButton.textContent = 'Accept';
            const rejectButton = document.createElement('button');
            rejectButton.type = 'button';
            rejectButton.className = 'btn secondary small';
            rejectButton.textContent = 'Decline';
            acceptButton.setAttribute('aria-label', `Accept ${data.name}`);
            rejectButton.setAttribute('aria-label', `Decline ${data.name}`);

            acceptButton.addEventListener('click', () => {
                acceptButton.disabled = true;
                rejectButton.disabled = true;
                if (status) status.textContent = 'Accepted. Preparing transfer...';
                if (!p2p.acceptTransfer(data.transferId)) {
                    this._declineBubble({ transferId: data.transferId, expired: true });
                }
            });
            rejectButton.addEventListener('click', () => p2p.rejectTransfer(data.transferId));
            actionArea.append(acceptButton, rejectButton);
        }
    },

    _declineBubble(detail) {
        const bubble = document.getElementById(`transfer-${detail.transferId}`);
        if (!bubble) return;

        bubble.dataset.state = detail.expired ? 'expired' : 'declined';
        const status = bubble.querySelector('.status');
        if (status) {
            status.classList.remove('pulse');
            status.textContent = detail.expired
                ? 'Request expired without approval'
                : (detail.reason || 'Transfer declined');
            status.style.color = 'var(--text-muted)';
        }
        this._hideCancel(bubble);
        const actionArea = bubble.querySelector('.action-area');
        if (actionArea) {
            actionArea.replaceChildren();
            actionArea.style.display = 'none';
        }
    },

    _getOrCreateBubble(id, name, isOutgoing) {
        let bubble = document.getElementById(`transfer-${id}`);
        if (!bubble) {
            bubble = document.createElement('div');
            bubble.id = `transfer-${id}`;
            bubble.className = `chat-bubble ${isOutgoing ? 'outgoing' : 'incoming'}`;

            const icon = isOutgoing ? 'upload-simple' : 'download-simple';
            const fileExt = name.split('.').pop().toLowerCase();
            const fileIcon = this._getFileIcon(fileExt);

            bubble.innerHTML = `
                <div class="bubble-content">
                    <div class="bubble-icon"><i class="ph ph-${fileIcon}" aria-hidden="true"></i></div>
                    <div class="bubble-info">
                        <span class="bubble-name">${security.sanitizeText(name)}</span>
                        <span class="status pulse">Starting...</span>
                        <span class="file-size" style="display: none;"></span>
                    </div>
                    <button type="button" class="btn-cancel-transfer" title="Cancel transfer" style="display: none;">
                        <i class="ph ph-x" aria-hidden="true"></i>
                    </button>
                </div>
                <div class="progress-track" role="progressbar" aria-label="Transfer progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
                    <div class="progress-fill" style="width: 0%"></div>
                </div>
                <div class="action-area" style="margin-top: 8px; display: none;"></div>
            `;
            this.elements.transferFeed.appendChild(bubble);
            this.elements.transferFeed.scrollTop = this.elements.transferFeed.scrollHeight;

            const cancelBtn = bubble.querySelector('.btn-cancel-transfer');
            cancelBtn?.setAttribute('aria-label', `Cancel transfer of ${name}`);
            if (cancelBtn && isOutgoing) {
                cancelBtn.style.display = 'flex';
                cancelBtn.addEventListener('click', () => {
                    p2p.cancelTransfer(id);
                });
            }
        }
        return bubble;
    },

    _getFileIcon(ext) {
        const iconMap = {
            pdf: 'file-pdf',
            doc: 'file-doc', docx: 'file-doc',
            xls: 'file-xls', xlsx: 'file-xls',
            ppt: 'file-ppt', pptx: 'file-ppt',
            zip: 'file-zip', rar: 'file-zip', '7z': 'file-zip',
            jpg: 'file-jpg', jpeg: 'file-jpg', png: 'file-png', gif: 'image',
            mp4: 'video', avi: 'video', mkv: 'video',
            mp3: 'music-note', wav: 'music-note', flac: 'music-note',
            txt: 'file-text',
        };
        return iconMap[ext] || 'file';
    },

    _formatRemaining(seconds) {
        if (!Number.isFinite(seconds) || seconds <= 0) return 'calculating';
        if (seconds < 60) return `${Math.ceil(seconds)} sec`;
        if (seconds < 3600) return `${Math.ceil(seconds / 60)} min`;
        return `${(seconds / 3600).toFixed(1)} hr`;
    },

    _updateBubble(data, state) {
        const isOutgoing = state === 'sending';
        const bubble = this._getOrCreateBubble(data.transferId, data.name, isOutgoing);
        if (bubble.dataset.state) return;

        const fill = bubble.querySelector('.progress-fill');
        const status = bubble.querySelector('.status');
        const sizeSpan = bubble.querySelector('.file-size');

        if (status) {
            status.classList.remove('pulse');
            status.textContent = `${Math.round(data.progress)}%`;
        }
        if (fill) fill.style.width = `${data.progress}%`;
        bubble.querySelector('.progress-track')?.setAttribute('aria-valuenow', String(Math.round(data.progress)));

        const now = Date.now();
        const previousProgress = Number(bubble.dataset.progress || 0);
        const previousTime = Number(bubble.dataset.progressTime || now);
        const elapsed = Math.max((now - previousTime) / 1000, 0.1);
        const progressDelta = Math.max(data.progress - previousProgress, 0);
        bubble.dataset.progress = String(data.progress);
        bubble.dataset.progressTime = String(now);
        if (progressDelta > 0 && sizeSpan && data.size) {
            const bytesDelta = data.size * (progressDelta / 100);
            const bytesPerSecond = bytesDelta / elapsed;
            const remaining = data.size * ((100 - data.progress) / 100);
            const remainingSeconds = bytesPerSecond > 0 ? remaining / bytesPerSecond : 0;
            status.textContent = `${Math.round(data.progress)}% · ${common.formatBytes(bytesPerSecond)}/s · ${this._formatRemaining(remainingSeconds)} left`;
        }
        
        if (sizeSpan && data.size) {
            sizeSpan.style.display = 'inline';
            const formatted = common.formatBytes(data.size);
            sizeSpan.textContent = ` • ${formatted}`;
        }
    },

    _hideCancel(bubble) {
        const cancelBtn = bubble.querySelector('.btn-cancel-transfer');
        if (cancelBtn) cancelBtn.style.display = 'none';
    },

    _setBubbleStatus(transferId, text) {
        const bubble = document.getElementById(`transfer-${transferId}`);
        if (!bubble || bubble.dataset.state) return;
        const status = bubble.querySelector('.status');
        if (status) {
            status.classList.remove('pulse');
            status.textContent = text;
        }
    },

    _failBubble(transferId, message) {
        const bubble = document.getElementById(`transfer-${transferId}`);
        if (!bubble || ['done', 'failed', 'cancelled', 'declined', 'expired'].includes(bubble.dataset.state)) return;

        bubble.dataset.state = 'failed';
        bubble.classList.add('failed');
        const status = bubble.querySelector('.status');
        if (status) {
            status.classList.remove('pulse');
            status.textContent = `Failed: ${message}`;
            status.style.color = 'var(--danger)';
        }
        this._hideCancel(bubble);
        common.showToast(message, 'error');
    },

    _cancelBubble(transferId, byPeer) {
        const bubble = document.getElementById(`transfer-${transferId}`);
        if (!bubble || ['done', 'failed', 'cancelled', 'declined', 'expired'].includes(bubble.dataset.state)) return;

        bubble.dataset.state = 'cancelled';
        const status = bubble.querySelector('.status');
        if (status) {
            status.classList.remove('pulse');
            status.textContent = byPeer ? 'Cancelled by sender' : 'Cancelled';
        }
        this._hideCancel(bubble);
        common.showToast(byPeer ? 'The sender cancelled the transfer' : 'Transfer cancelled', 'info');
    },

    _completeBubble(data, state) {
        const isOutgoing = state === 'sent';
        const bubble = this._getOrCreateBubble(data.transferId, data.name, isOutgoing);

        const fill = bubble.querySelector('.progress-fill');
        const status = bubble.querySelector('.status');
        const actionArea = bubble.querySelector('.action-area');

        if (fill) fill.style.width = '100%';
        bubble.querySelector('.progress-track')?.setAttribute('aria-valuenow', '100');
        if (status) {
            status.classList.remove('pulse');
            const base = isOutgoing ? 'Sent' : 'Received';
            status.textContent = data.verified ? `${base} and verified` : `${base} (not verified)`;
        }
        bubble.dataset.state = 'done';
        this._hideCancel(bubble);

        if (state === 'received' && data.blob) {
            const url = URL.createObjectURL(data.blob);
            actionArea.style.display = 'block';
            actionArea.innerHTML = '';
            const previewTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'video/mp4', 'video/webm', 'video/ogg'];
            if (previewTypes.includes(data.mime)) {
                const openLink = document.createElement('a');
                openLink.href = url;
                openLink.target = '_blank';
                openLink.rel = 'noopener';
                openLink.className = 'btn secondary small full-width';
                openLink.textContent = 'Open';
                openLink.style.marginBottom = '8px';
                actionArea.appendChild(openLink);
            }
            const link = document.createElement('a');
            link.href = url;
            link.download = data.name;
            link.className = 'btn primary small full-width';
            link.textContent = 'Save file';
            actionArea.appendChild(link);
            // The first link is released after a minute; a click always gets a fresh one.
            actionArea.querySelectorAll('a').forEach((anchor) => {
                anchor.addEventListener('click', () => {
                    const fresh = URL.createObjectURL(data.blob);
                    anchor.href = fresh;
                    setTimeout(() => URL.revokeObjectURL(fresh), 60000);
                });
            });
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        }
    }
};
