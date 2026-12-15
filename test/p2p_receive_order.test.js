import { P2PService } from '../src/p2p.js';

jest.mock('peerjs', () => ({ Peer: jest.fn() }));

jest.mock('../src/db.js', () => {
    const store = new Map();
    const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    return {
        db: {
            countChunks: async (id) => (store.get(id) || new Map()).size,
            getChunkIndices: async (id) => [...(store.get(id) || new Map()).keys()].sort((a, b) => a - b),
            addChunk: async (id, index, data) => {
                await pause(2);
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

const CHUNK = 64 * 1024;

async function receive(totalChunks, spacing) {
    const service = new P2PService();
    service.mode = 'online';
    service.conn = { send: jest.fn() };

    const received = jest.fn();
    const failed = jest.fn();
    service.addEventListener('file-received', received);
    service.addEventListener('error', failed);
    service.addEventListener('transfer-request', event => {
        service.acceptTransfer(event.detail.transferId);
    });

    const transferId = `order-${totalChunks}-${spacing}`;

    service._handleData({
        type: 'meta',
        name: 'a.pdf',
        size: totalChunks * CHUNK,
        mime: 'application/pdf',
        totalChunks,
        transferId,
        hash: null
    });

    for (let i = 0; i < totalChunks; i++) {
        service._handleData({
            type: 'chunk',
            index: i,
            total: totalChunks,
            data: new Uint8Array(CHUNK).fill(i % 250).buffer,
            name: 'a.pdf',
            transferId
        });
        if (spacing > 0) await new Promise(resolve => setTimeout(resolve, spacing));
    }

    await service.incomingQueue;
    return { received, failed };
}

describe('receiving chunks that arrive faster than they are stored', () => {
    test.each([
        [30, 0],
        [51, 0],
        [80, 0],
        [80, 1],
        [100, 0]
    ])('%i chunks, %ims apart, arrive complete', async (totalChunks, spacing) => {
        const { received, failed } = await receive(totalChunks, spacing);

        expect(failed).not.toHaveBeenCalled();
        expect(received).toHaveBeenCalledTimes(1);
        expect(received.mock.calls[0][0].detail.blob.size).toBe(totalChunks * CHUNK);
    });
});
