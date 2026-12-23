import { store } from '../src/store.js';
import { errorHandler } from '../src/utils/errorHandler.js';
import { common } from '../src/ui/common.js';
import { library } from '../src/ui/library.js';
import { p2pUI } from '../src/ui/p2p_ui.js';
import { p2p, ALLOWED_MIME_TYPES } from '../src/p2p.js';

jest.mock('peerjs', () => ({ Peer: jest.fn() }));
jest.mock('qrcode', () => ({ __esModule: true, default: { toCanvas: jest.fn() } }));
jest.mock('html5-qrcode', () => ({
    Html5QrcodeScanner: jest.fn().mockImplementation(() => ({ clear: jest.fn().mockResolvedValue(), render: jest.fn() }))
}));

const file = (name, type = 'application/pdf') => new File([new Uint8Array(8)], name, { type });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('store: which library files Airshare can send', () => {
    test('every mapped type is on the Airshare allowlist', () => {
        const names = ['a.pdf', 'a.txt', 'a.md', 'a.html', 'a.doc', 'a.docx', 'a.xls', 'a.xlsx', 'a.ppt', 'a.pptx',
            'a.jpg', 'a.jpeg', 'a.png', 'a.gif', 'a.webp', 'a.svg', 'a.mp3', 'a.wav', 'a.ogg', 'a.mp4', 'a.webm', 'a.ogv', 'a.zip'];
        for (const name of names) {
            expect(ALLOWED_MIME_TYPES).toContain(store.airshareMime({ id: name }));
        }
    });

    test('types Airshare rejects, and files over 500 MiB, are not offered', () => {
        expect(store.canAirshare({ id: 'x.rar', url: '/cdn/x.rar' })).toBe(false);
        expect(store.canAirshare({ id: 'x.js', url: '/cdn/x.js' })).toBe(false);
        expect(store.canAirshare({ id: 'x', url: '/cdn/x' })).toBe(false);
        expect(store.canAirshare({ id: 'x.pdf', url: '/cdn/x.pdf', size: 600 * 1024 * 1024 })).toBe(false);
        expect(store.canAirshare({ id: 'X.PDF', url: '/cdn/X.PDF', size: 1000 })).toBe(true);
    });

    test('a key without an extension takes the type from the URL', () => {
        expect(store.airshareName({ id: 'r0', url: '/r0.pdf' })).toBe('r0.pdf');
        expect(store.canAirshare({ id: 'r0', url: '/r0.pdf' })).toBe(true);
        expect(store.canAirshare({ id: 'r0', url: '/r0' })).toBe(false);
    });

    test('fetchResourceFile returns a File with the key as its name and an allowed type', async () => {
        jest.spyOn(errorHandler, 'safeFetch').mockResolvedValue({ ok: true, blob: async () => new Blob(['hello']) });
        const result = await store.fetchResourceFile({ id: 'maths/Notes.pdf', url: '/cdn/maths/Notes.pdf', size: 5 });
        expect(errorHandler.safeFetch).toHaveBeenCalledWith('/cdn/maths/Notes.pdf');
        expect(result).toBeInstanceOf(File);
        expect(result.name).toBe('Notes.pdf');
        expect(result.type).toBe('application/pdf');
        expect(result.size).toBe(5);
    });

    test('fetchResourceFile refuses unsupported types and failed responses', async () => {
        await expect(store.fetchResourceFile({ id: 'a.rar', url: '/cdn/a.rar' })).rejects.toThrow(/cannot send/);
        jest.spyOn(errorHandler, 'safeFetch').mockResolvedValue({ ok: false, status: 404, statusText: 'Not Found' });
        await expect(store.fetchResourceFile({ id: 'a.pdf', url: '/cdn/a.pdf' })).rejects.toThrow(/404/);
    });

    afterEach(() => jest.restoreAllMocks());
});

describe('library: Send via Airshare', () => {
    let handoff;
    beforeEach(() => {
        document.body.innerHTML = '<div id="list"></div>';
        library.elements = { list: document.getElementById('list') };
        jest.spyOn(library, '_applyViewLayout').mockImplementation(() => {});
        jest.spyOn(store, 'isPinned').mockReturnValue(false);
        jest.spyOn(common, 'showToast').mockImplementation(() => {});
        handoff = jest.fn();
        window.addEventListener('airshare:send', handoff);
        library.selectedIds = new Set();
        library._bulkBusy = false;
    });
    afterEach(() => {
        window.removeEventListener('airshare:send', handoff);
        jest.restoreAllMocks();
        document.body.innerHTML = '';
    });

    const openMenu = (resources) => {
        store.state.resources = resources;
        library.renderList(resources);
        const card = library.elements.list.querySelector('.resource-card');
        card.querySelector('.resource-menu-btn').click();
        return card.querySelector('.resource-actions-menu');
    };

    test('the card menu offers it for a PDF and not for an unsupported type', () => {
        const pdfMenu = openMenu([{ id: 'a.pdf', title: 'A', type: 'pdf', size: 10, url: '/cdn/a.pdf', added: '2026-01-01' }]);
        expect(pdfMenu.querySelector('[data-action="airshare"]')).not.toBeNull();
        document.body.innerHTML = '<div id="list"></div>';
        library.elements = { list: document.getElementById('list') };
        const rarMenu = openMenu([{ id: 'a.rar', title: 'A', type: 'archive', size: 10, url: '/cdn/a.rar', added: '2026-01-01' }]);
        expect(rarMenu.querySelector('[data-action="airshare"]')).toBeNull();
    });

    test('choosing it hands the File over, not a link', async () => {
        const sent = file('a.pdf');
        jest.spyOn(store, 'fetchResourceFile').mockResolvedValue(sent);
        const menu = openMenu([{ id: 'a.pdf', title: 'A', type: 'pdf', size: 10, url: '/cdn/a.pdf', added: '2026-01-01' }]);
        menu.querySelector('[data-action="airshare"]').click();
        await flush();
        expect(handoff).toHaveBeenCalledTimes(1);
        expect(handoff.mock.calls[0][0].detail.files).toEqual([sent]);
    });

    test('a file that cannot be read shows an error and hands nothing over', async () => {
        jest.spyOn(store, 'fetchResourceFile').mockRejectedValue(new Error('offline'));
        jest.spyOn(console, 'error').mockImplementation(() => {});
        await library._sendOneToAirshare({ id: 'a.pdf', url: '/cdn/a.pdf', size: 10 });
        expect(handoff).not.toHaveBeenCalled();
        expect(common.showToast).toHaveBeenCalledWith(expect.stringMatching(/Could not read/), 'error');
    });

    test('bulk: sends what it can, reports the rest and clears the selection', async () => {
        store.state.resources = [
            { id: 'a.pdf', url: '/cdn/a.pdf', size: 10 },
            { id: 'b.pdf', url: '/cdn/b.pdf', size: 10 },
            { id: 'c.rar', url: '/cdn/c.rar', size: 10 }
        ];
        const a = file('a.pdf');
        jest.spyOn(store, 'fetchResourceFile').mockImplementation(async (r) => {
            if (r.id === 'b.pdf') throw new Error('boom');
            return a;
        });
        jest.spyOn(console, 'error').mockImplementation(() => {});
        library.selectedIds = new Set(['a.pdf', 'b.pdf', 'c.rar']);
        await library._bulkAirshare();
        expect(handoff.mock.calls[0][0].detail.files).toEqual([a]);
        expect(common.showToast).toHaveBeenCalledWith('1 file ready to send, 2 failed', 'warning', 6000);
        expect(library.selectedIds.size).toBe(0);
    });

    test('bulk: when nothing can be sent it keeps the selection', async () => {
        store.state.resources = [{ id: 'c.rar', url: '/cdn/c.rar', size: 10 }];
        library.selectedIds = new Set(['c.rar']);
        await library._bulkAirshare();
        expect(handoff).not.toHaveBeenCalled();
        expect(library.selectedIds.size).toBe(1);
    });
});

describe('Airshare view: outbox', () => {
    let connected;
    beforeEach(() => {
        document.body.innerHTML = '<div id="hs"></div><div id="dash" class="hidden"></div>';
        p2pUI.elements.handshakeView = document.getElementById('hs');
        p2pUI.elements.dashboardView = document.getElementById('dash');
        p2pUI.elements.statusText = null;
        p2pUI.elements.btnConnect = null;
        p2pUI.elements.dashboardLocalName = null;
        p2pUI.outbox = [];
        p2pUI._flushing = false;
        p2pUI._boundHandlers = {};
        connected = false;
        jest.spyOn(p2p, '_isConnected').mockImplementation(() => connected);
        jest.spyOn(p2p, 'sendFile').mockResolvedValue();
    });
    afterEach(() => {
        p2pUI._boundHandlers = null;
        jest.restoreAllMocks();
        document.body.innerHTML = '';
    });

    test('without a connection the file waits and a line says so', () => {
        p2pUI.queueOutgoing([file('Notes.pdf')]);
        expect(p2p.sendFile).not.toHaveBeenCalled();
        expect(document.getElementById('airshare-outbox').textContent)
            .toContain('Ready to send: Notes.pdf. Connect to a device to send it.');
    });

    test('several files are counted, and Cancel empties the queue', () => {
        p2pUI.queueOutgoing([file('a.pdf'), file('b.pdf')]);
        expect(document.getElementById('airshare-outbox').textContent).toContain('Ready to send: 2 files.');
        document.querySelector('#airshare-outbox button').click();
        expect(p2pUI.outbox).toHaveLength(0);
        expect(document.getElementById('airshare-outbox')).toBeNull();
    });

    test('the file name is shown as text, never as markup', () => {
        p2pUI.queueOutgoing([file('<img src=x onerror=alert(1)>.pdf')]);
        expect(document.querySelector('#airshare-outbox img')).toBeNull();
    });

    test('once connected the queue is sent one file at a time', async () => {
        const first = file('a.pdf');
        const second = file('b.pdf');
        let release;
        p2p.sendFile.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
        p2pUI.queueOutgoing([first, second]);
        connected = true;
        p2pUI._flushOutbox();
        await flush();
        expect(p2p.sendFile).toHaveBeenCalledTimes(1);
        expect(p2p.sendFile).toHaveBeenCalledWith(first);
        release();
        await flush();
        expect(p2p.sendFile).toHaveBeenCalledTimes(2);
        expect(p2p.sendFile).toHaveBeenLastCalledWith(second);
        expect(p2pUI.outbox).toHaveLength(0);
    });

    test('a connection that drops keeps the remaining files queued', async () => {
        p2pUI.queueOutgoing([file('a.pdf'), file('b.pdf')]);
        connected = true;
        p2p.sendFile.mockImplementationOnce(async () => { connected = false; });
        await p2pUI._flushOutbox();
        expect(p2p.sendFile).toHaveBeenCalledTimes(1);
        expect(p2pUI.outbox.map(f => f.name)).toEqual(['b.pdf']);
        expect(document.getElementById('airshare-outbox').textContent).toContain('b.pdf');
    });

    test('files that are not File objects are ignored', () => {
        p2pUI.queueOutgoing([{ name: 'fake.pdf' }, null]);
        expect(p2pUI.outbox).toHaveLength(0);
    });

    test('leaving the view clears the queue', () => {
        p2pUI.queueOutgoing([file('a.pdf')]);
        p2pUI.cleanup();
        expect(p2pUI.outbox).toHaveLength(0);
        expect(document.getElementById('airshare-outbox')).toBeNull();
    });

    test('coming back to the view binds the events again, once', () => {
        p2pUI._initialised = true;
        p2pUI._boundHandlers = null;
        p2pUI.activate();
        const handlers = p2pUI._boundHandlers;
        expect(handlers).not.toBeNull();
        p2pUI.activate();
        expect(p2pUI._boundHandlers).toBe(handlers);
        p2pUI.cleanup();
    });

    test('re-entering while connected shows the dashboard', () => {
        connected = true;
        p2pUI._initialised = true;
        document.getElementById('hs').classList.remove('hidden');
        p2pUI.activate();
        expect(document.getElementById('dash').classList.contains('hidden')).toBe(false);
        expect(document.getElementById('hs').classList.contains('hidden')).toBe(true);
        p2pUI.cleanup();
    });
});
