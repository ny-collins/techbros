import { p2p } from '../src/p2p.js';
import { db } from '../src/db.js';

jest.mock('../src/db.js', () => {
    const store = new Map();
    return {
        db: {
            store,
            addChunk: jest.fn(async (id, index, data) => {
                if (!store.has(id)) store.set(id, new Map());
                store.get(id).set(index, data);
            }),
            countChunks: jest.fn(async id => (store.get(id) || new Map()).size),
            getChunkIndices: jest.fn(async id => [...(store.get(id) || new Map()).keys()].sort((a, b) => a - b)),
            getFileChunks: jest.fn(async id => [...(store.get(id) || new Map()).entries()]
                .sort((a, b) => a[0] - b[0]).map(entry => entry[1])),
            getFileChunkStream: jest.fn(),
            deleteFileChunks: jest.fn(async id => store.delete(id)),
            open: jest.fn(() => Promise.resolve({}))
        }
    };
});

jest.mock('peerjs', () => {
    return {
        Peer: jest.fn().mockImplementation(() => ({
            on: jest.fn(),
            destroy: jest.fn(),
            connect: jest.fn()
        }))
    };
});

describe('P2PService - IndexedDB Fallback', () => {
    beforeEach(() => {
        p2p.destroy();
        jest.clearAllMocks();
        delete window.showSaveFilePicker;
    });

    test('stores chunks in IDB when File System Access API is missing', async () => {
        const fileName = 'video.mp4';
        const fileSize = 2 * 64 * 1024;
        const totalChunks = 2;
        const mime = 'video/mp4';
        const transferId = 'test-uuid-1234';

        const metaData = { type: 'meta', name: fileName, size: fileSize, mime, totalChunks, transferId };
        p2p.addEventListener('transfer-request', event => {
            p2p.acceptTransfer(event.detail.transferId);
        }, { once: true });
        await p2p._processChunk(metaData);

        expect(db.deleteFileChunks).not.toHaveBeenCalled();
        expect(p2p.receivingChunks.has(transferId)).toBe(true);
        expect(p2p.receivingChunks.get(transferId).storage).toBeUndefined();

        const chunk0 = { type: 'chunk', index: 0, total: totalChunks, data: new ArrayBuffer(64 * 1024), name: fileName, transferId };
        await p2p._processChunk(chunk0);

        const chunk1 = { type: 'chunk', index: 1, total: totalChunks, data: new ArrayBuffer(64 * 1024), name: fileName, transferId };

        const receivedSpy = jest.fn();
        p2p.addEventListener('file-received', receivedSpy);

        await p2p._processChunk(chunk1);

        expect(db.addChunk).toHaveBeenCalledTimes(2);
        expect(db.addChunk).toHaveBeenCalledWith(transferId, 0, chunk0.data);
        expect(db.addChunk).toHaveBeenCalledWith(transferId, 1, chunk1.data);

        expect(db.getFileChunks).toHaveBeenCalledWith(transferId);
        expect(db.deleteFileChunks).toHaveBeenCalledTimes(1);

        expect(receivedSpy).toHaveBeenCalledWith(expect.objectContaining({
            detail: expect.objectContaining({
                name: fileName,
                mime: mime
            })
        }));
    });

    test('rejects inconsistent metadata before allocating a transfer', async () => {
        p2p.conn = { send: jest.fn(), close: jest.fn() };
        const errorSpy = jest.fn();
        p2p.addEventListener('error', errorSpy);
        const transferId = 'invalid-meta';

        await p2p._processChunk({
            type: 'meta',
            name: 'video.mp4',
            size: 64 * 1024,
            mime: 'video/mp4',
            totalChunks: 2,
            transferId
        });

        expect(db.getChunkIndices).not.toHaveBeenCalled();
        expect(p2p.conn.send).toHaveBeenCalledWith(expect.objectContaining({
            type: 'transfer-rejected',
            transferId
        }));
        expect(errorSpy).toHaveBeenCalled();
    });
});
