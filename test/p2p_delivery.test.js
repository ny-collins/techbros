import { P2PService } from '../src/p2p.js';

const mockIntegrity = { verify: true };

jest.mock('peerjs', () => ({ Peer: jest.fn() }));

jest.mock('../src/utils/integrity.js', () => ({
    integrity: {
        calculateFileHash: async () => 'hash-1',
        verifyReceivedFile: async () => mockIntegrity.verify
    }
}));

jest.mock('../src/db.js', () => {
    const store = new Map();
    const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    return {
        db: {
            store,
            countChunks: async (id) => (store.get(id) || new Map()).size,
            getChunkIndices: async (id) => [...(store.get(id) || new Map()).keys()].sort((a, b) => a - b),
            addChunk: async (id, index, data) => {
                await pause(1);
                if (!store.has(id)) store.set(id, new Map());
                store.get(id).set(index, data);
            },
            getFileChunks: async (id) => {
                await pause(1);
                const chunks = store.get(id) || new Map();
                return [...chunks.entries()].sort((a, b) => a[0] - b[0]).map(entry => entry[1]);
            },
            getFileChunkStream: jest.fn(),
            deleteFileChunks: async (id) => {
                store.delete(id);
            }
        }
    };
});

const { db } = require('../src/db.js');

const CHUNK = 64 * 1024;

if (!Blob.prototype.arrayBuffer) {
    Blob.prototype.arrayBuffer = function() {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.readAsArrayBuffer(this);
        });
    };
}

const makeFile = (chunks, name, modified) =>
    new File([new Uint8Array(chunks * CHUNK).fill(3)], name, { type: 'application/pdf', lastModified: modified });

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function createPair(autoAccept = true) {
    const sender = new P2PService();
    const receiver = new P2PService();
    sender.mode = 'online';
    receiver.mode = 'online';

    const log = [];
    const watch = (who, service) => {
        ['send-complete', 'send-failed', 'send-awaiting', 'transfer-cancelled', 'file-received', 'error']
            .forEach(type => service.addEventListener(type, (event) => log.push({ who, type, detail: event.detail })));
    };
    watch('sender', sender);
    watch('receiver', receiver);

    sender.sentTypes = [];
    sender.sentChunkIndices = [];
    sender.conn = {
        open: true,
        send: (data) => {
            sender.sentTypes.push(data.type);
            if (data.type === 'chunk') sender.sentChunkIndices.push(data.index);
            setTimeout(() => receiver._handleData(data), 0);
        },
        close: jest.fn()
    };
    receiver.conn = {
        open: true,
        send: (data) => setTimeout(() => sender._handleData(data), 0),
        close: jest.fn()
    };
    if (autoAccept) {
        receiver.addEventListener('transfer-request', event => {
            receiver.acceptTransfer(event.detail.transferId);
        });
    }

    return { sender, receiver, log };
}

const find = (log, who, type) => log.find(entry => entry.who === who && entry.type === type);
const position = (log, who, type) => log.findIndex(entry => entry.who === who && entry.type === type);

describe('Delivery confirmation', () => {
    beforeEach(() => {
        mockIntegrity.verify = true;
        db.store.clear();
    });

    test('the sender completes only after the receiver has saved the file', async () => {
        const { sender, log } = createPair();

        await sender.sendFile(makeFile(3, 'ok.pdf', 1));
        await wait(50);

        expect(find(log, 'receiver', 'file-received')).toBeDefined();
        expect(position(log, 'receiver', 'file-received')).toBeLessThan(position(log, 'sender', 'send-complete'));
        expect(find(log, 'sender', 'send-complete').detail.verified).toBe(true);
        expect(find(log, 'sender', 'send-failed')).toBeUndefined();
    });

    test('the sender is told when the receiver rejects the file', async () => {
        mockIntegrity.verify = false;
        const { sender, log } = createPair();

        await sender.sendFile(makeFile(3, 'bad.pdf', 2));
        await wait(50);

        expect(find(log, 'sender', 'send-failed').detail.message).toMatch(/integrity/i);
        expect(find(log, 'sender', 'send-complete')).toBeUndefined();
        expect(db.store.size).toBe(0);
    });

    test('waits for receiver approval before sending file chunks', async () => {
        const { sender, receiver } = createPair(false);
        const request = jest.fn();
        receiver.addEventListener('transfer-request', request);
        const sending = sender.sendFile(makeFile(3, 'approval.pdf', 20));
        await wait(30);

        const transferId = request.mock.calls[0][0].detail.transferId;
        expect(request).toHaveBeenCalledTimes(1);
        expect(sender.sentChunkIndices).toHaveLength(0);
        expect(receiver.receivingChunks.has(transferId)).toBe(false);
        expect(db.store.has(transferId)).toBe(false);

        receiver.acceptTransfer(transferId);
        await sending;
        await wait(50);

        expect(sender.sentChunkIndices).toEqual([0, 1, 2]);
    });

    test('declining an incoming file rejects it before storing any chunks', async () => {
        const { sender, receiver, log } = createPair(false);
        const request = new Promise(resolve => {
            receiver.addEventListener('transfer-request', event => resolve(event.detail.transferId), { once: true });
        });
        const sending = sender.sendFile(makeFile(2, 'declined.pdf', 21));
        const transferId = await request;
        receiver.rejectTransfer(transferId);
        await sending;

        expect(find(log, 'sender', 'send-failed')).toBeDefined();
        expect(sender.sentChunkIndices).toHaveLength(0);
        expect(db.store.has(transferId)).toBe(false);
    });

    test('a failed transfer can be retried and then succeeds', async () => {
        mockIntegrity.verify = false;
        const { sender, log } = createPair();
        const file = makeFile(3, 'retry.pdf', 3);

        await sender.sendFile(file);
        await wait(50);
        expect(find(log, 'sender', 'send-failed')).toBeDefined();

        mockIntegrity.verify = true;
        await sender.sendFile(file);
        await wait(50);

        expect(find(log, 'sender', 'send-complete')).toBeDefined();
    });

    test('a peer without confirmation support completes immediately', async () => {
        const { sender, log } = createPair();
        sender.conn.send = (data) => {
            if (data.type === 'meta') {
                setTimeout(() => sender._handleData({ type: 'transfer-accepted', transferId: data.transferId }), 0);
            }
        };

        await sender.sendFile(makeFile(2, 'old.pdf', 4));

        expect(find(log, 'sender', 'send-complete').detail.verified).toBe(false);
        expect(find(log, 'sender', 'send-awaiting')).toBeUndefined();
    });

    test('losing the connection while waiting fails the transfer at once', async () => {
        const { sender, log } = createPair();
        sender.conn.send = (data) => {
            if (data.type === 'meta') {
                setTimeout(() => sender._handleData({ type: 'transfer-accepted', transferId: data.transferId, ack: true }), 0);
            }
        };

        const sending = sender.sendFile(makeFile(2, 'lost.pdf', 5));
        await wait(30);
        sender._rejectAllPending('Connection lost');
        await sending;

        expect(find(log, 'sender', 'send-failed').detail.message).toBe('Connection lost');
    });

    test('a transfer whose chunks are all stored already finishes without resending', async () => {
        const { sender, log } = createPair();
        const file = makeFile(4, 'resume.pdf', 6);
        const transferId = sender._generateTransferId(file, 'hash-1');
        db.store.set(transferId, new Map(Array.from({ length: 4 }, (_, i) => [i, new Uint8Array(CHUNK).buffer])));

        await sender.sendFile(file);
        await wait(50);

        expect(find(log, 'sender', 'send-complete')).toBeDefined();
        expect(sender.sentTypes.filter(type => type === 'chunk')).toHaveLength(0);
    });

    test('transfer identity differs when file contents differ', () => {
        const { sender } = createPair();
        const first = makeFile(1, 'same-name.pdf', 9);
        const second = makeFile(1, 'same-name.pdf', 9);

        expect(sender._generateTransferId(first, 'hash-one'))
            .not.toBe(sender._generateTransferId(second, 'hash-two'));
    });

    test('resumes from the first missing chunk when saved chunks have a gap', async () => {
        const { sender, log } = createPair();
        const file = makeFile(4, 'resume-gap.pdf', 14);
        const transferId = sender._generateTransferId(file, 'hash-1');
        db.store.set(transferId, new Map([
            [0, new Uint8Array(CHUNK).fill(3).buffer],
            [2, new Uint8Array(CHUNK).fill(3).buffer]
        ]));

        await sender.sendFile(file);
        await wait(50);

        expect(sender.sentChunkIndices).toEqual([1, 2, 3]);
        expect(find(log, 'receiver', 'file-received')).toBeDefined();
        expect(find(log, 'sender', 'send-complete').detail.verified).toBe(true);
    });
});

describe('Flow control', () => {
    beforeEach(() => {
        mockIntegrity.verify = true;
        db.store.clear();
    });

    test('the sender stays within its window of what the receiver has processed', async () => {
        const { sender, receiver, log } = createPair();
        sender.sendWindow = 8;

        const file = makeFile(100, 'window.pdf', 11);
        const transferId = sender._generateTransferId(file, 'hash-1');
        let maxInFlight = 0;

        const sampler = setInterval(() => {
            if (find(log, 'receiver', 'file-received')) return;
            const sent = sender.sentTypes.filter(type => type === 'chunk').length;
            const received = (receiver.receivingChunks.get(transferId) || { received: 0 }).received;
            maxInFlight = Math.max(maxInFlight, sent - received);
        }, 3);

        await sender.sendFile(file);
        for (let i = 0; i < 400 && !find(log, 'sender', 'send-complete'); i++) await wait(10);
        clearInterval(sampler);

        expect(find(log, 'sender', 'send-complete')).toBeDefined();
        expect(find(log, 'receiver', 'file-received').detail.blob.size).toBe(100 * CHUNK);
        expect(maxInFlight).toBeLessThanOrEqual(8 + 8 + 6);
    });

    test('a receiver that never acknowledges progress stalls the sender', async () => {
        const { sender, log } = createPair();
        sender.sendWindow = 8;
        sender.stallTimeout = 200;
        sender.conn.send = (data) => {
            sender.sentTypes.push(data.type);
            if (data.type === 'meta') {
                setTimeout(() => sender._handleData({ type: 'transfer-accepted', transferId: data.transferId, ack: true }), 0);
            }
        };

        await sender.sendFile(makeFile(60, 'stall.pdf', 12));

        expect(sender.sentTypes.filter(type => type === 'chunk')).toHaveLength(8);
        expect(find(log, 'sender', 'send-failed').detail.message).toMatch(/stopped responding/);
        expect(sender.transferProgress.size).toBe(0);
    });

    test('a receiver that never confirms the finished file times out', async () => {
        const { sender, log } = createPair();
        sender.completionTimeout = 100;
        sender.conn.send = (data) => {
            sender.sentTypes.push(data.type);
            if (data.type === 'meta') {
                setTimeout(() => sender._handleData({ type: 'transfer-accepted', transferId: data.transferId, ack: true }), 0);
            }
        };

        await sender.sendFile(makeFile(2, 'silent.pdf', 13));

        expect(find(log, 'sender', 'send-failed').detail.message).toMatch(/did not confirm/);
        expect(find(log, 'sender', 'send-complete')).toBeUndefined();
    });
});

describe('Cancelling a transfer', () => {
    beforeEach(() => {
        mockIntegrity.verify = true;
        db.store.clear();
    });

    test('stops the sender and clears the receiver', async () => {
        const { sender, log } = createPair();
        let cancelled = false;

        sender.addEventListener('send-progress', (event) => {
            if (event.detail.progress >= 10 && !cancelled) {
                cancelled = true;
                sender.cancelTransfer(event.detail.transferId);
            }
        });

        await sender.sendFile(makeFile(150, 'cancel.pdf', 7));
        await wait(100);

        const chunksSent = sender.sentTypes.filter(type => type === 'chunk').length;
        expect(chunksSent).toBeLessThan(150);
        expect(find(log, 'sender', 'transfer-cancelled').detail.byPeer).toBe(false);
        expect(find(log, 'receiver', 'transfer-cancelled').detail.byPeer).toBe(true);
        expect(db.store.size).toBe(0);
        expect(find(log, 'sender', 'send-complete')).toBeUndefined();
        expect(find(log, 'sender', 'send-failed')).toBeUndefined();
    });

    test('cancelling before the peer accepts raises no error', async () => {
        const { sender, log } = createPair();
        sender.conn.send = jest.fn();
        const file = makeFile(3, 'early.pdf', 8);

        const sending = sender.sendFile(file);
        await wait(20);
        sender.cancelTransfer(sender._generateTransferId(file, 'hash-1'));
        await sending;

        expect(find(log, 'sender', 'error')).toBeUndefined();
        expect(find(log, 'sender', 'transfer-cancelled')).toBeDefined();
    });
});

describe('Connection health', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    test('keeps a peer that keeps answering', () => {
        const service = new P2PService();
        service.mode = 'online';
        service.conn = { send: jest.fn(), close: jest.fn() };

        service._startHeartbeat();
        for (let i = 0; i < 12; i++) {
            jest.advanceTimersByTime(5000);
            service._handleData({ type: 'ping' });
        }

        expect(service.conn.close).not.toHaveBeenCalled();
        service._stopHeartbeat();
    });

    test('closes the connection to a silent peer', () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const service = new P2PService();
        service.mode = 'online';
        service.conn = { send: jest.fn(), close: jest.fn() };

        service._startHeartbeat();
        jest.advanceTimersByTime(40000);

        expect(service.conn.close).toHaveBeenCalledTimes(1);
        expect(service.heartbeatInterval).toBeNull();
        expect(warnSpy).toHaveBeenCalledWith('[P2P] Peer stopped responding');
    });

    test('reports a silent peer in manual mode', () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const service = new P2PService();
        service.mode = 'manual';
        service.manualService = { send: jest.fn(), dataChannel: null };
        const disconnected = jest.fn();
        service.addEventListener('disconnected', disconnected);

        service._startHeartbeat();
        jest.advanceTimersByTime(40000);

        expect(disconnected).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledTimes(1);
    });
});
