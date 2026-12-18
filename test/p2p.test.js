import { p2p } from '../src/p2p.js';
import { Peer } from 'peerjs';
import { security } from '../src/utils/security.js';

jest.mock('peerjs', () => {
    return {
        Peer: jest.fn().mockImplementation(() => ({
            on: jest.fn(),
            destroy: jest.fn(),
            connect: jest.fn(() => ({
                open: true,
                on: jest.fn(),
                send: jest.fn(),
                close: jest.fn()
            }))
        }))
    };
});

global.RTCPeerConnection = jest.fn().mockImplementation(() => ({
    createDataChannel: jest.fn(() => ({
        onopen: null,
        onmessage: null,
        send: jest.fn(),
        readyState: 'open'
    })),
    createOffer: jest.fn(() => Promise.resolve({ type: 'offer', sdp: 'mock-sdp' })),
    createAnswer: jest.fn(() => Promise.resolve({ type: 'answer', sdp: 'mock-sdp' })),
    setLocalDescription: jest.fn(() => Promise.resolve()),
    setRemoteDescription: jest.fn(() => Promise.resolve()),
    onicecandidate: null,
    onconnectionstatechange: null,
    ondatachannel: null,
    close: jest.fn()
}));

const turnServer = { urls: 'turn:relay.example:80', username: 'u', credential: 'c' };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('P2PService', () => {
    beforeEach(() => {
        p2p.destroy();
        p2p.endSession();
        jest.clearAllMocks();
        p2p._turnServers = null;
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ iceServers: [turnServer] }) }));
    });

    describe('Online Mode', () => {
        test('initializes PeerJS by default', async () => {
            const promise = p2p.init();
            expect(p2p.mode).toBe('online');
        });

        test('uses an app-prefixed 80-bit pairing code', async () => {
            void p2p.init();
            await settle();

            expect(Peer).toHaveBeenCalledWith(
                expect.stringMatching(/^techbros-airshare-[A-HJ-NP-Z2-9]{16}$/),
                expect.objectContaining({ config: expect.any(Object) })
            );
            expect(Peer.mock.calls.at(-1)[1].config.iceServers).toEqual([
                { urls: 'stun:stun.l.google.com:19302' },
                turnServer
            ]);
            expect(security.isValidPairingCode('ABCDEFGHJKLMNPQR')).toBe(true);
            expect(security.isValidPairingCode('1234')).toBe(false);
        });

        test('connects only to a valid app-prefixed pairing code', async () => {
            void p2p.init();
            await settle();
            const peer = Peer.mock.results.at(-1).value;

            p2p.connect('abcdefghjklmnpqr');
            p2p.connect('1234');

            expect(peer.connect).toHaveBeenCalledTimes(1);
            expect(peer.connect).toHaveBeenCalledWith('techbros-airshare-ABCDEFGHJKLMNPQR', expect.any(Object));
        });

        test('exchanges temporary peer names over the online data channel', () => {
            p2p.beginSession();
            p2p.mode = 'online';
            const handlers = {};
            const connection = {
                peer: 'remote-peer-id',
                on: jest.fn((event, handler) => { handlers[event] = handler; }),
                send: jest.fn(),
                close: jest.fn()
            };

            p2p._handleConnection(connection);
            handlers.open();
            handlers.data({ type: 'peer-info', name: 'Amber Lynx' });

            expect(connection.send).toHaveBeenCalledWith({
                type: 'peer-info',
                name: p2p.deviceName
            });
            expect(p2p.remoteName).toBe('Amber Lynx');
            p2p._stopHeartbeat();
        });
    });

    describe('Manual Mode (Offline)', () => {
        test('assigns a temporary name and announces it when the manual channel opens', async () => {
            const peerInfo = jest.fn();
            p2p.addEventListener('peer-info', peerInfo);
            await p2p.initManual(true);

            const deviceName = p2p.deviceName;
            expect(deviceName).toMatch(/^[A-Za-z]+ [A-Za-z]+$/);

            p2p.manualService.dataChannel.onopen();

            expect(p2p.manualService.dataChannel.send).toHaveBeenCalledWith(
                JSON.stringify({ type: 'peer-info', name: deviceName })
            );

            p2p.manualService.dispatchEvent(new CustomEvent('data', {
                detail: { type: 'peer-info', name: 'Sunny Otter' }
            }));

            expect(p2p.remoteName).toBe('Sunny Otter');
            expect(peerInfo).toHaveBeenCalledWith(expect.objectContaining({
                detail: { name: 'Sunny Otter' }
            }));

            p2p.manualService.dispatchEvent(new CustomEvent('data', {
                detail: { type: 'peer-info', name: '<img src=x>' }
            }));
            expect(p2p.remoteName).toBe('Sunny Otter');
            p2p.removeEventListener('peer-info', peerInfo);
        });

        test('initializes ManualP2PService', async () => {
            await p2p.initManual(true);
            expect(p2p.mode).toBe('manual');
            expect(p2p.manualService).toBeDefined();
            expect(p2p.manualService.isHost).toBe(true);
            expect(global.RTCPeerConnection).toHaveBeenLastCalledWith({ iceServers: [] });
        });

        test('generates signal ready event', async () => {
            const spy = jest.fn();
            p2p.addEventListener('signal-generated', spy);
            await p2p.initManual(true);

            const mockOffer = JSON.stringify({ type: 'offer', sdp: 'mock-sdp' });
            p2p.manualService.dispatchEvent(new CustomEvent('signal-ready', { detail: mockOffer }));

            expect(spy).toHaveBeenCalledWith(expect.objectContaining({
                detail: mockOffer
            }));
        });

        test('processes incoming manual signal', async () => {
            await p2p.initManual(false);

            const mockSignal = JSON.stringify({ type: 'offer', sdp: 'remote-sdp' });
            await p2p.processManualSignal(mockSignal);

            expect(p2p.manualService.peerConnection.setRemoteDescription).toHaveBeenCalled();
        });

        test('reports connected only after the manual data channel opens', async () => {
            const connected = jest.fn();
            p2p.addEventListener('connected', connected, { once: true });
            await p2p.initManual(true);

            p2p.manualService.peerConnection.connectionState = 'connected';
            p2p.manualService.peerConnection.onconnectionstatechange();
            expect(connected).not.toHaveBeenCalled();

            p2p.manualService.dataChannel.onopen();
            expect(connected).toHaveBeenCalledWith(expect.objectContaining({
                detail: { peer: 'Manual Peer' }
            }));
        });

        test('reports when manual ICE negotiation fails', async () => {
            const error = jest.fn();
            p2p.addEventListener('error', error, { once: true });
            await p2p.initManual(true);

            p2p.manualService.peerConnection.connectionState = 'failed';
            p2p.manualService.peerConnection.onconnectionstatechange();

            expect(error).toHaveBeenCalledWith(expect.objectContaining({
                detail: {
                    message: expect.stringMatching(/same Wi-Fi or hotspot.*network allows devices/i)
                }
            }));
        });

    });

    describe('File Sending', () => {
        test('fails if no connection', async () => {
            const spy = jest.fn();
            p2p.addEventListener('error', spy);

            const mockFile = new File(['test content'], 'test.txt', { type: 'text/plain' });

            await p2p.sendFile(mockFile);

            expect(spy).toHaveBeenCalledWith(expect.objectContaining({
                detail: { message: 'No active connection' }
            }));
        });
    });
});
