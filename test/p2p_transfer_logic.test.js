import { P2PService } from '../src/p2p.js';
import { integrity } from '../src/utils/integrity.js';

jest.mock('../src/utils/integrity.js', () => ({
    integrity: {
        calculateFileHash: jest.fn(() => Promise.resolve('mocked-hash')),
        verifyReceivedFile: jest.fn(() => Promise.resolve(true))
    }
}));

jest.mock('../src/db.js', () => ({
  db: {
    deleteFileChunks: jest.fn().mockResolvedValue(true),
    getChunkIndices: jest.fn().mockResolvedValue([]),
    addChunk: jest.fn().mockResolvedValue(true),
    getFileChunks: jest.fn().mockResolvedValue([]),
    getFileChunkStream: jest.fn().mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield [new ArrayBuffer(1024)];
      }
    }),
  }
}));

Object.defineProperty(window, 'crypto', {
  value: {
    randomUUID: () => 'test-uuid-1234'
  },
  writable: true
});
global.crypto = window.crypto;

global.RTCPeerConnection = class {};

if (!Blob.prototype.arrayBuffer) {
    Blob.prototype.arrayBuffer = function() {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.readAsArrayBuffer(this);
        });
    };
}

describe('P2P Transfer Logic', () => {
    let sender;
    let receiver;

    beforeEach(() => {
        sender = new P2PService();
        receiver = new P2PService();

        sender.conn = { 
            send: jest.fn(),
            dataChannel: { bufferedAmount: 0 }
        };
        receiver.conn = { 
            send: jest.fn(),
            dataChannel: { bufferedAmount: 0 }
        };

        sender.mode = 'online';
        receiver.mode = 'online';
    });

    test('Sender should wait for transfer-accepted before sending chunks', async () => {
        const file = new File(['test content'], 'test.txt', { type: 'text/plain' });

        const sendSpy = sender.conn.send;

        const sendFilePromise = sender.sendFile(file);

        await new Promise(resolve => setTimeout(resolve, 50));

        expect(sendSpy).toHaveBeenCalledWith(expect.objectContaining({
            type: 'meta',
            name: 'test.txt'
        }));

        const metaPacket = sendSpy.mock.calls[0][0];
        const transferId = metaPacket.transferId;

        expect(metaPacket.hash).toBe('mocked-hash');

        expect(sendSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'chunk' }));

        sender._handleData({
            type: 'transfer-accepted',
            transferId: transferId
        });

        await sendFilePromise;

        await new Promise(resolve => setTimeout(resolve, 50));

        expect(sendSpy).toHaveBeenCalledWith(expect.objectContaining({
            type: 'chunk',
            index: 0
        }));
    });

    test('does not send a file when its integrity hash cannot be calculated', async () => {
        const file = new File(['test content'], 'test.txt', { type: 'text/plain' });
        const errorSpy = jest.fn();
        sender.addEventListener('error', errorSpy);
        const logSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        integrity.calculateFileHash.mockRejectedValueOnce(new Error('crypto unavailable'));

        await sender.sendFile(file);

        expect(sender.conn.send).not.toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
            detail: expect.objectContaining({ message: expect.stringMatching(/verify/i) })
        }));
        expect(logSpy).toHaveBeenCalled();
        logSpy.mockRestore();
    });
});
