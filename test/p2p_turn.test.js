import { p2p } from '../src/p2p.js';

jest.mock('peerjs', () => ({ Peer: jest.fn() }));

const base = [{ urls: 'stun:stun.example:19302' }];
const turnServer = { urls: 'turn:relay.example:80', username: 'u', credential: 'c' };

function respondWith(body, ok = true, status = 200) {
    global.fetch = jest.fn(async () => ({ ok, status, json: async () => body }));
}

describe('TURN credentials from /api/turn', () => {
    beforeEach(() => {
        p2p._turnServers = null;
        p2p._turnFetchedAt = 0;
        jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
        delete global.fetch;
        jest.restoreAllMocks();
    });

    test('adds the issued TURN servers after the STUN server', async () => {
        respondWith({ iceServers: [turnServer] });
        expect(await p2p._withTurnServers(base)).toEqual([...base, turnServer]);
        expect(global.fetch.mock.calls[0][0]).toBe('/api/turn');
    });

    test('keeps only well-formed turn: and turns: entries', async () => {
        respondWith({ iceServers: [
            turnServer,
            { urls: 'http://evil.example', username: 'u', credential: 'c' },
            { urls: 'turn:relay.example:80', username: 'u' },
            { urls: ['turn:relay.example:80'], username: 'u', credential: 'c' },
            null
        ] });
        expect(await p2p._withTurnServers(base)).toEqual([...base, turnServer]);
    });

    test('falls back to STUN only when the endpoint fails or answers oddly', async () => {
        respondWith({}, false, 503);
        expect(await p2p._withTurnServers(base)).toEqual(base);
        respondWith({ iceServers: 'nope' });
        expect(await p2p._withTurnServers(base)).toEqual(base);
        global.fetch = jest.fn(async () => { throw new Error('offline'); });
        expect(await p2p._withTurnServers(base)).toEqual(base);
    });

    test('does not remember an answer with no usable servers', async () => {
        respondWith({ iceServers: 'nope' });
        await p2p._withTurnServers(base);
        respondWith({ iceServers: [turnServer] });
        expect(await p2p._withTurnServers(base)).toEqual([...base, turnServer]);
    });

    test('reuses a successful answer instead of fetching again, but retries after a failure', async () => {
        respondWith({ iceServers: [turnServer] });
        await p2p._withTurnServers(base);
        await p2p._withTurnServers(base);
        expect(global.fetch).toHaveBeenCalledTimes(1);

        p2p._turnServers = null;
        respondWith({}, false, 500);
        await p2p._withTurnServers(base);
        respondWith({ iceServers: [turnServer] });
        await p2p._withTurnServers(base);
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });
});
