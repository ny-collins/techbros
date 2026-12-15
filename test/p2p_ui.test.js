const mockCreateCanvas = jest.fn();

import { p2pUI } from '../src/ui/p2p_ui.js';
import { p2p } from '../src/p2p.js';

jest.mock('peerjs', () => ({ Peer: jest.fn() }));
jest.mock('qrcode', () => ({
    __esModule: true,
    default: {
        toCanvas: (_text, _options, callback) => callback(null, mockCreateCanvas())
    }
}));
jest.mock('html5-qrcode', () => ({
    Html5QrcodeScanner: jest.fn().mockImplementation(() => ({
        clear: jest.fn().mockResolvedValue(),
        render: jest.fn()
    }))
}));

describe('Airshare incoming transfer approval UI', () => {
    beforeEach(() => {
        mockCreateCanvas.mockImplementation(() => document.createElement('canvas'));
        document.body.innerHTML = `
            <div id="transfer-feed"></div>
            <div id="host-online-qr-display"></div>
            <div id="host-qr-display"></div>
            <details id="host-code-details"></details>
            <details id="join-code-details"></details>
            <span id="my-pin-display">....</span>
            <button id="btn-copy-pin"></button>
            <input id="manual-mode-switch-host" type="checkbox">
            <input id="remote-pin">
            <button id="btn-connect">Connect with code</button>
            <button id="btn-scan-offline-qr"></button>
            <p id="join-qr-instruction" class="hidden"></p>
            <div id="join-qr-display" class="hidden"></div>
            <div id="qr-scanner-overlay" class="qr-scanner-overlay hidden" role="dialog">
                <span id="qr-scanner-eyebrow"></span>
                <h2 id="qr-scanner-title"></h2>
                <p id="qr-scanner-instructions"></p>
                <div id="qr-reader"></div>
                <button id="btn-close-qr-scanner"></button>
            </div>
        `;
        p2pUI.elements.transferFeed = document.getElementById('transfer-feed');
        p2pUI.elements.hostOnlineQrDisplay = document.getElementById('host-online-qr-display');
        p2pUI.elements.hostQrDisplay = document.getElementById('host-qr-display');
        p2pUI.elements.hostCodeDetails = document.getElementById('host-code-details');
        p2pUI.elements.joinCodeDetails = document.getElementById('join-code-details');
        p2pUI.elements.pinDisplay = document.getElementById('my-pin-display');
        p2pUI.elements.btnCopyPin = document.getElementById('btn-copy-pin');
        p2pUI.elements.manualSwitchHost = document.getElementById('manual-mode-switch-host');
        p2pUI.elements.remotePinInput = document.getElementById('remote-pin');
        p2pUI.elements.btnConnect = document.getElementById('btn-connect');
        p2pUI.elements.btnScanOffline = document.getElementById('btn-scan-offline-qr');
        p2pUI.elements.joinQrInstruction = document.getElementById('join-qr-instruction');
        p2pUI.elements.joinQrDisplay = document.getElementById('join-qr-display');
        p2pUI.elements.scannerOverlay = document.getElementById('qr-scanner-overlay');
        p2pUI.elements.scannerEyebrow = document.getElementById('qr-scanner-eyebrow');
        p2pUI.elements.scannerTitle = document.getElementById('qr-scanner-title');
        p2pUI.elements.scannerInstructions = document.getElementById('qr-scanner-instructions');
        p2pUI.elements.scannerReader = document.getElementById('qr-reader');
        p2pUI.elements.btnCloseScanner = document.getElementById('btn-close-qr-scanner');
        p2pUI.activeTransfers = new Set();
    });

    afterEach(() => {
        const handlers = p2pUI._boundHandlers;
        p2pUI.cleanup();
        if (handlers) {
            p2p.removeEventListener('send-progress', handlers.onSendProgress);
            p2p.removeEventListener('receive-progress', handlers.onReceiveProgress);
        }
        jest.restoreAllMocks();
        p2pUI.activeTransfers.clear();
        document.body.innerHTML = '';
    });

    test('shows incoming file details and accepts only when requested', () => {
        const accept = jest.spyOn(p2p, 'acceptTransfer').mockReturnValue(true);
        const file = {
            transferId: 'incoming-transfer',
            name: 'lesson.pdf',
            size: 1024
        };

        p2pUI._renderIncomingRequest(file);

        const bubble = document.getElementById('transfer-incoming-transfer');
        expect(p2pUI.activeTransfers.has(file.transferId)).toBe(true);
        expect(bubble.textContent).toContain('lesson.pdf');
        expect(bubble.textContent).toContain('awaiting your approval');
        expect(accept).not.toHaveBeenCalled();

        bubble.querySelector('.action-area button').click();

        expect(accept).toHaveBeenCalledWith(file.transferId);
        expect(bubble.querySelector('.status').textContent).toBe('Accepted. Preparing transfer...');
    });

    test('declines incoming files without starting a receive bubble', () => {
        const reject = jest.spyOn(p2p, 'rejectTransfer').mockReturnValue(true);

        p2pUI._renderIncomingRequest({
            transferId: 'declined-transfer',
            name: 'lesson.pdf',
            size: 1024
        });
        document.querySelectorAll('#transfer-declined-transfer .action-area button')[1].click();

        expect(reject).toHaveBeenCalledWith('declined-transfer');
    });

    test('generates a one-scan online QR for the device showing the code', () => {
        p2pUI.currentRole = 'host';
        p2pUI._bindP2PEvents();
        p2pUI._boundHandlers.onReady({ detail: { id: 'ABCDEFGHJKLMNPQR' } });

        const canvas = p2pUI.elements.hostOnlineQrDisplay.querySelector('canvas');
        expect(canvas).not.toBeNull();
        expect(canvas.getAttribute('aria-label')).toMatch(/scan this QR code to connect/i);
        expect(p2pUI.elements.pinDisplay.textContent).toBe('ABCDEFGHJKLMNPQR');
    });

    test('connects after scanning a valid online Airshare QR without starting offline mode', async () => {
        const initManual = jest.spyOn(p2p, 'initManual').mockResolvedValue();
        const connect = jest.spyOn(p2p, 'connect').mockImplementation(() => {});
        await p2pUI._startScanner('online');

        const onSuccess = p2pUI.scanner.render.mock.calls[0][0];
        await onSuccess('abcdefghjklmnpqr');

        expect(initManual).not.toHaveBeenCalled();
        expect(connect).toHaveBeenCalledWith('ABCDEFGHJKLMNPQR');
        expect(p2pUI.elements.remotePinInput.value).toBe('ABCDEFGHJKLMNPQR');
        expect(p2pUI.elements.btnConnect.disabled).toBe(true);
    });

    test('explains that the generated offline response QR must be scanned by the other device', () => {
        p2pUI.currentRole = 'guest';
        p2pUI._bindP2PEvents();
        p2pUI._boundHandlers.onSignalGenerated({ detail: '{"type":"answer","sdp":"answer-sdp"}' });

        expect(p2pUI.elements.joinQrInstruction.classList.contains('hidden')).toBe(false);
        expect(p2pUI.elements.joinQrInstruction.textContent).toMatch(/other device.*scan.*finish connecting/i);
        const canvas = p2pUI.elements.joinQrDisplay.querySelector('canvas');
        expect(canvas).not.toBeNull();
        expect(canvas.style.height).toBe('auto');
    });

    test('opens the large scanner dialog with role-specific pairing guidance', async () => {
        jest.spyOn(p2p, 'initManual').mockResolvedValue();
        const trigger = document.createElement('button');
        document.body.appendChild(trigger);
        trigger.focus();

        await p2pUI._startManualScanner('guest');

        expect(p2pUI.elements.scannerOverlay.classList.contains('hidden')).toBe(false);
        expect(p2pUI.elements.scannerInstructions.textContent).toMatch(/other device's offline offer QR.*response QR/i);
        expect(p2pUI.scanner.render).toHaveBeenCalled();

        await p2pUI._closeManualScanner();

        expect(p2pUI.elements.scannerOverlay.classList.contains('hidden')).toBe(true);
        expect(document.activeElement).toBe(trigger);
    });
});
