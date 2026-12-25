import fs from 'fs';
import path from 'path';
import { common } from '../src/ui/common.js';
import { p2pUI } from '../src/ui/p2p_ui.js';
import { p2p } from '../src/p2p.js';

jest.mock('peerjs', () => ({ Peer: jest.fn() }));
jest.mock('qrcode', () => ({ __esModule: true, default: { toCanvas: jest.fn() } }));
jest.mock('html5-qrcode', () => ({
    Html5QrcodeScanner: jest.fn().mockImplementation(() => ({ clear: jest.fn().mockResolvedValue(), render: jest.fn() }))
}));

const source = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(process.cwd(), 'src/style.css'), 'utf8');
const script = fs.readFileSync(path.join(process.cwd(), 'src/ui/p2p_ui.js'), 'utf8');
const file = (name) => new File([new Uint8Array(8)], name, { type: 'application/pdf' });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const sentNames = () => p2p.sendFile.mock.calls.map(call => call[0].name);

let connected;
beforeEach(() => {
    connected = true;
    document.body.innerHTML = '<div id="hs"></div><div id="dash" class="p2p-dashboard"></div><div id="feed"></div>';
    Object.assign(p2pUI.elements, {
        handshakeView: document.getElementById('hs'),
        dashboardView: document.getElementById('dash'),
        transferFeed: document.getElementById('feed'),
        statusText: null, btnConnect: null, dashboardLocalName: null,
        fileInput: null, btnAttach: null, btnDisconnect: null, chatInput: null, btnSendChat: null,
        btnCloseScanner: null, scannerOverlay: null
    });
    p2pUI.outbox = [];
    p2pUI._flushing = false;
    p2pUI._boundHandlers = {};
    jest.spyOn(p2p, '_isConnected').mockImplementation(() => connected);
    jest.spyOn(p2p, 'sendFile').mockResolvedValue();
    jest.spyOn(common, 'showToast').mockImplementation(() => {});
});

afterEach(() => {
    p2pUI._boundHandlers = null;
    if (p2pUI.scannerEscapeHandler) document.removeEventListener('keydown', p2pUI.scannerEscapeHandler);
    jest.restoreAllMocks();
    document.body.innerHTML = '';
});

describe('Airshare dashboard: adding files', () => {
    test('every file is sent, in order, not just the first', async () => {
        p2pUI._handleFiles([file('a.pdf'), file('b.pdf'), file('c.pdf')]);
        await flush();
        expect(sentNames()).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
    });

    test('without a connection nothing is queued and the person is told', () => {
        connected = false;
        p2pUI._handleFiles([file('a.pdf')]);
        expect(p2p.sendFile).not.toHaveBeenCalled();
        expect(p2pUI.outbox).toHaveLength(0);
        expect(common.showToast).toHaveBeenCalledWith(expect.stringMatching(/Not connected/), 'warning');
    });

    test('the file picker sends all chosen files and is reset so the same file can be chosen again', async () => {
        const input = document.createElement('input');
        input.type = 'file';
        let value = 'C:\\fakepath\\a.pdf';
        Object.defineProperty(input, 'value', { get: () => value, set: (next) => { value = next; }, configurable: true });
        Object.defineProperty(input, 'files', { value: [file('a.pdf'), file('b.pdf')], configurable: true });
        p2pUI.elements.fileInput = input;
        p2pUI._bindDashboard();

        input.dispatchEvent(new Event('change'));
        await flush();

        expect(sentNames()).toEqual(['a.pdf', 'b.pdf']);
        expect(value).toBe('');
    });

    test('dropping several files sends them all', async () => {
        p2pUI._setupDragAndDrop();
        const drop = new Event('drop', { bubbles: true, cancelable: true });
        drop.dataTransfer = { files: [file('a.pdf'), file('b.pdf')] };
        p2pUI.elements.transferFeed.dispatchEvent(drop);
        await flush();
        expect(sentNames()).toEqual(['a.pdf', 'b.pdf']);
    });
});

describe('Airshare dashboard: a lost connection', () => {
    beforeEach(() => {
        document.getElementById('dash').innerHTML = `
            <span id="status">Connected</span>
            <button id="power"></button><button id="attach"></button>
            <input id="chat"><button id="send"></button>`;
        Object.assign(p2pUI.elements, {
            statusText: document.getElementById('status'),
            btnDisconnect: document.getElementById('power'),
            btnAttach: document.getElementById('attach'),
            chatInput: document.getElementById('chat'),
            btnSendChat: document.getElementById('send')
        });
    });

    test('turns the inputs off, marks the page offline and renames the exit', () => {
        p2pUI._setDashboardEnabled(false);
        expect(['chat', 'send', 'attach'].every(id => document.getElementById(id).disabled)).toBe(true);
        expect(document.getElementById('dash').classList.contains('is-offline')).toBe(true);
        expect(document.getElementById('power').getAttribute('aria-label')).toBe('Leave this connection');

        p2pUI._setDashboardEnabled(true);
        expect(['chat', 'send', 'attach'].some(id => document.getElementById(id).disabled)).toBe(false);
        expect(document.getElementById('power').getAttribute('aria-label')).toBe('Disconnect from peer');
    });

    test('coming back to a dead connection shows it as lost', () => {
        connected = false;
        p2pUI._syncConnectionView();
        expect(document.getElementById('status').textContent).toBe('Disconnected');
        expect(document.getElementById('chat').disabled).toBe(true);
    });

    test('a message is not sent into a dead connection', () => {
        const sendChat = jest.spyOn(p2p, 'sendChat').mockImplementation(() => {});
        p2pUI._bindChat();
        const input = document.getElementById('chat');
        input.value = 'hello';
        connected = false;
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(sendChat).not.toHaveBeenCalled();
        expect(input.value).toBe('hello');
        expect(common.showToast).toHaveBeenCalledWith(expect.stringMatching(/not sent/), 'warning');
    });

    test('Enter sends, except while text is being composed', () => {
        const sendChat = jest.spyOn(p2p, 'sendChat').mockImplementation(() => {});
        p2pUI._bindChat();
        const input = document.getElementById('chat');
        input.value = 'hello';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
        expect(sendChat).not.toHaveBeenCalled();

        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(sendChat).toHaveBeenCalledWith('hello');
        expect(input.value).toBe('');
    });
});

describe('Airshare dashboard: transfer rows', () => {
    test('the file name is not a heading and every control has a name', () => {
        const bubble = p2pUI._getOrCreateBubble('t1', 'lesson.pdf', true);
        expect(bubble.querySelector('h4')).toBeNull();
        expect(bubble.querySelector('.bubble-name').textContent).toBe('lesson.pdf');
        const cancel = bubble.querySelector('.btn-cancel-transfer');
        expect(cancel.getAttribute('type')).toBe('button');
        expect(cancel.getAttribute('aria-label')).toBe('Cancel transfer of lesson.pdf');
        expect([...bubble.querySelectorAll('i')].every(icon => icon.getAttribute('aria-hidden') === 'true')).toBe(true);
    });

    test('the progress bar reports its value', () => {
        const bubble = p2pUI._getOrCreateBubble('t2', 'lesson.pdf', true);
        const track = bubble.querySelector('.progress-track');
        expect(track.getAttribute('role')).toBe('progressbar');
        expect(track.getAttribute('aria-valuenow')).toBe('0');

        p2pUI._updateBubble({ transferId: 't2', name: 'lesson.pdf', progress: 42.4, size: 1000 }, 'sending');
        expect(track.getAttribute('aria-valuenow')).toBe('42');

        p2pUI._completeBubble({ transferId: 't2', name: 'lesson.pdf', verified: true }, 'sent');
        expect(track.getAttribute('aria-valuenow')).toBe('100');
    });

    test('Accept and Decline say which file they are about', () => {
        p2pUI._renderIncomingRequest({ transferId: 'i1', name: 'lesson.pdf', size: 1024 });
        const buttons = [...document.querySelectorAll('#transfer-i1 .action-area button')];
        expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual(['Accept lesson.pdf', 'Decline lesson.pdf']);
    });

    test('Save and Open still work after the first link has been released', () => {
        p2pUI._completeBubble({
            transferId: 'r1', name: 'lesson.pdf', mime: 'application/pdf', verified: true, blob: new Blob(['x'])
        }, 'received');
        const links = [...document.querySelectorAll('#transfer-r1 .action-area a')];
        expect(links.map(a => a.textContent)).toEqual(['Open', 'Save file']);

        URL.createObjectURL.mockReturnValueOnce('blob:fresh');
        links[1].addEventListener('click', event => event.preventDefault());
        links[1].click();
        expect(links[1].getAttribute('href')).toBe('blob:fresh');
    });

    test('no status colour refers to a variable that does not exist', () => {
        expect(script).not.toMatch(/--text-secondary/);
    });
});

describe('Airshare dashboard: markup and styles', () => {
    test('the picker accepts several files, the message box has a limit, the + button is named for what it does', () => {
        const doc = new DOMParser().parseFromString(source, 'text/html');
        expect(doc.getElementById('file-upload').hasAttribute('multiple')).toBe(true);
        expect(doc.getElementById('chat-msg-input').getAttribute('maxlength')).toBe('2000');
        expect(doc.getElementById('btn-attach').getAttribute('aria-label')).toBe('Add files');
        expect(doc.querySelector('#transfer-feed .system-message').textContent).toMatch(/add files with the \+ button/);
    });

    test('an offline dashboard has its own status colour, and the file name rule is not overridden by the span rule', () => {
        expect(css).toMatch(/\.p2p-dashboard\.is-offline \.status-dot \{[^}]*animation: none/);
        expect(css).toMatch(/\.bubble-info \.bubble-name \{[^}]*display: block/);
    });
});
