import { Peer } from 'peerjs';
import { db } from './db.js';
import { integrity } from './utils/integrity.js';
import { errorHandler } from './utils/errorHandler.js';

const CHUNK_SIZE = 64 * 1024;
const BUFFER_THRESHOLD = 1024 * 1024;
const HEARTBEAT_INTERVAL = 5000;
const HEARTBEAT_TIMEOUT = 30000;
const COMPLETION_TIMEOUT = 120000;
const ACCEPTANCE_TIMEOUT = 120000;
const INCOMING_APPROVAL_TIMEOUT = 110000;
const SEND_WINDOW = 32;
const PROGRESS_ACK_EVERY = 8;
const STALL_TIMEOUT = 60000;
const MAX_FILE_SIZE = 500 * 1024 * 1024;
const MAX_FILE_NAME_LENGTH = 255;
const PEER_ID_PREFIX = 'techbros-airshare-';
const TURN_ENDPOINT = '/api/turn';
const TURN_FETCH_TIMEOUT_MS = 3000;
const TURN_REUSE_MS = 60 * 60 * 1000;
const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIRING_CODE_LENGTH = 16;
const DEVICE_NAME_ADJECTIVES = [
    'Amber', 'Bright', 'Calm', 'Clever', 'Curious', 'Daring', 'Gentle', 'Happy',
    'Kind', 'Lively', 'Mellow', 'Quick', 'Quiet', 'Silver', 'Sunny', 'Swift'
];
const DEVICE_NAME_ANIMALS = [
    'Badger', 'Beaver', 'Dolphin', 'Falcon', 'Finch', 'Fox', 'Gecko', 'Heron',
    'Koala', 'Lynx', 'Otter', 'Panda', 'Rabbit', 'Robin', 'Tiger', 'Wren'
];
export const ALLOWED_MIME_TYPES = [
    'application/pdf', 'text/plain', 'text/markdown', 'text/html',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
    'audio/mpeg', 'audio/wav', 'audio/ogg', 'video/mp4', 'video/webm', 'video/ogg',
    'application/zip', 'application/x-zip-compressed'
];

class ManualP2PService extends EventTarget {
    constructor() {
        super();
        this.peerConnection = null;
        this.dataChannel = null;
        this.isHost = false;
    }

    async init(isHost) {
        this.isHost = isHost;
        this.peerConnection = new RTCPeerConnection({ iceServers: [] });

        this.peerConnection.onicecandidate = (event) => {
            if (!event.candidate) {
                const offer = JSON.stringify(this.peerConnection.localDescription);
                this.dispatchEvent(new CustomEvent('signal-ready', { detail: offer }));
            }
        };

        this.peerConnection.onconnectionstatechange = () => {
            if (this.peerConnection.connectionState === 'failed') {
                this.dispatchEvent(new CustomEvent('error', {
                    detail: {
                        message: 'Offline connection failed. Make sure both devices are on the same Wi-Fi or hotspot and that the network allows devices to connect to each other.'
                    }
                }));
            }
        };

        if (this.isHost) {
            this.dataChannel = this.peerConnection.createDataChannel('file-transfer');
            this._setupDataChannel(this.dataChannel);
            const offer = await this.peerConnection.createOffer();
            await this.peerConnection.setLocalDescription(offer);
        } else {
            this.peerConnection.ondatachannel = (event) => {
                this.dataChannel = event.channel;
                this._setupDataChannel(this.dataChannel);
            };
        }
    }

    async handleSignal(signalStr) {
        try {
            const signal = JSON.parse(signalStr);
            await this.peerConnection.setRemoteDescription(signal);

            if (!this.isHost && signal.type === 'offer') {
                const answer = await this.peerConnection.createAnswer();
                await this.peerConnection.setLocalDescription(answer);
            }
            return true;
        } catch (e) {
            console.error('[Manual] Signal error:', e);
            this.dispatchEvent(new CustomEvent('error', { detail: { message: 'Invalid QR Code' } }));
            return false;
        }
    }

    _setupDataChannel(channel) {
        channel.onopen = () => this.dispatchEvent(new Event('channel-open'));
        channel.onmessage = (event) => {
            try {
                const parsed = JSON.parse(event.data);
                this.dispatchEvent(new CustomEvent('data', { detail: parsed }));
            } catch (e) {
                console.error('Failed to parse manual message', e);
            }
        };
    }

    send(data) {
        if (this.dataChannel && this.dataChannel.readyState === 'open') {
            this.dataChannel.send(JSON.stringify(data));
        }
    }
}

export class P2PService extends EventTarget {
    constructor() {
        super();
        this.peer = null;
        this.conn = null;
        this.peerId = null;
        this.mode = 'online';
        this.manualService = null;
        this.receivingChunks = new Map();
        this.pendingTransfers = new Map();
        this.pendingIncomingTransfers = new Map();
        this.heartbeatInterval = null;
        this.chunkBuffers = new Map();
        this.flushLocks = new Map();
        this.incomingQueue = Promise.resolve();
        this.pendingCompletions = new Map();
        this.cancelledTransfers = new Set();
        this.transferProgress = new Map();
        this.lastPacketAt = Date.now();
        this.heartbeatTimeout = HEARTBEAT_TIMEOUT;
        this.completionTimeout = COMPLETION_TIMEOUT;
        this.sendWindow = SEND_WINDOW;
        this.stallTimeout = STALL_TIMEOUT;

        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 1000;
        this.isReconnecting = false;
        this.lastRemotePeerId = null;
        this.deviceName = null;
        this.remoteName = null;
    }

    beginSession() {
        const random = new Uint8Array(2);
        crypto.getRandomValues(random);
        this.deviceName = `${DEVICE_NAME_ADJECTIVES[random[0] % DEVICE_NAME_ADJECTIVES.length]} ${DEVICE_NAME_ANIMALS[random[1] % DEVICE_NAME_ANIMALS.length]}`;
        this.remoteName = null;
        this.dispatchEvent(new CustomEvent('device-name', { detail: { name: this.deviceName } }));
        return this.deviceName;
    }

    endSession() {
        this.deviceName = null;
        this.remoteName = null;
    }

    async init(customCode = null) {
        if (this.peer || this.manualService) await this.destroy();
        if (!this.deviceName) this.beginSession();
        this.mode = 'online';
        this.pairingCode = customCode?.startsWith(PEER_ID_PREFIX)
            ? customCode.slice(PEER_ID_PREFIX.length)
            : customCode || this._generatePairingCode();
        this.peerId = `${PEER_ID_PREFIX}${this.pairingCode}`;

        let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
        if (typeof fetch === 'function') {
            iceServers = await this._withTurnServers(iceServers);
        }

        return new Promise((resolve, reject) => {
            this.peer = new Peer(this.peerId, {
                debug: 1,
                secure: true,
                config: { iceServers }
            });

            this.peer.on('open', (id) => {
                this.dispatchEvent(new CustomEvent('ready', { detail: { id: this.pairingCode, mode: 'online' } }));
                resolve(id);
            });

            this.peer.on('connection', (conn) => this._handleConnection(conn));

            this.peer.on('error', (err) => {
                console.warn('[PeerJS] Error:', err);
                if (err.type === 'unavailable-id') {
                    this.init(null).then(resolve).catch(reject);
                    return;
                }
                this.dispatchEvent(new CustomEvent('error', { detail: { message: 'Connection Error: ' + err.type } }));
            });
        });
    }

    async _withTurnServers(base) {
        const now = Date.now();
        if (this._turnServers && now - this._turnFetchedAt < TURN_REUSE_MS) {
            return [...base, ...this._turnServers];
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TURN_FETCH_TIMEOUT_MS);
        try {
            const response = await fetch(TURN_ENDPOINT, { signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            const servers = (Array.isArray(data?.iceServers) ? data.iceServers : []).filter(server =>
                typeof server?.urls === 'string' &&
                /^turns?:/i.test(server.urls) &&
                typeof server.username === 'string' &&
                typeof server.credential === 'string'
            );
            if (servers.length === 0) throw new Error('no usable TURN servers in the answer');
            this._turnServers = servers;
            this._turnFetchedAt = now;
            return [...base, ...servers];
        } catch (error) {
            console.warn('[PeerJS] TURN credentials unavailable; continuing with STUN only:', error.message);
            return base;
        } finally {
            clearTimeout(timer);
        }
    }

    async initManual(isHost) {
        if (this.peer || this.manualService) await this.destroy();
        if (!this.deviceName) this.beginSession();
        this.mode = 'manual';
        this.manualService = new ManualP2PService();

        this.manualService.addEventListener('signal-ready', (e) => this.dispatchEvent(new CustomEvent('signal-generated', { detail: e.detail })));
        this.manualService.addEventListener('channel-open', () => {
            this._startHeartbeat();
            this._send({ type: 'peer-info', name: this.deviceName });
            this.dispatchEvent(new CustomEvent('connected', { detail: { peer: 'Manual Peer' } }));
        });
        this.manualService.addEventListener('error', (e) => {
            this.dispatchEvent(new CustomEvent('error', { detail: e.detail }));
        });
        this.manualService.addEventListener('data', (e) => this._handleData(e.detail));

        await this.manualService.init(isHost);
    }

    async processManualSignal(signalStr) {
        if (!this.manualService) throw new Error('Start manual Airshare mode before scanning a signal');
        return this.manualService.handleSignal(signalStr);
    }

    connect(remoteCode) {
        if (this.mode === 'online' && this.peer) {
            if (typeof remoteCode !== 'string') {
                this.dispatchEvent(new CustomEvent('error', {
                    detail: { message: 'Enter a valid 16-character Airshare code' }
                }));
                return;
            }
            const pairingCode = (remoteCode.startsWith(PEER_ID_PREFIX)
                ? remoteCode.slice(PEER_ID_PREFIX.length)
                : remoteCode).toUpperCase();
            if (!/^[A-HJ-NP-Z2-9]{16}$/.test(pairingCode)) {
                this.dispatchEvent(new CustomEvent('error', {
                    detail: { message: 'Enter a valid 16-character Airshare code' }
                }));
                return;
            }
            const remotePeerId = `${PEER_ID_PREFIX}${pairingCode}`;
            this.lastRemotePeerId = remotePeerId;
            const conn = this.peer.connect(remotePeerId, {
                reliable: true,
                serialization: 'binary'
            });
            this._handleConnection(conn);
        }
    }

    sendChat(text) {
        if (!text || text.trim() === '') return;
        const chatData = {
            type: 'chat',
            text: text.trim(),
            timestamp: Date.now()
        };
        this._send(chatData);
        this.dispatchEvent(new CustomEvent('chat', { detail: { ...chatData, isOutgoing: true } }));
    }

    async sendFile(file) {
        try {
            errorHandler.validateFile(file, ALLOWED_MIME_TYPES);
        } catch (error) {
            this.dispatchEvent(new CustomEvent('error', {
                detail: { message: error.message }
            }));
            return;
        }

        const getBufferedAmount = () => {
            if (this.mode === 'online' && this.conn && this.conn.dataChannel) {
                return this.conn.dataChannel.bufferedAmount;
            }
            if (this.mode === 'manual' && this.manualService && this.manualService.dataChannel) {
                return this.manualService.dataChannel.bufferedAmount;
            }
            return 0;
        };

        if (!this._isConnected()) {
            this.dispatchEvent(new CustomEvent('error', { detail: { message: 'No active connection' } }));
            return;
        }

        let fileHash = null;
        try {
            fileHash = await integrity.calculateFileHash(file);
        } catch (error) {
            console.error('[P2P] Failed to calculate file hash:', error);
            this.dispatchEvent(new CustomEvent('error', {
                detail: { message: 'Could not verify the file before sending. Please try again.' }
            }));
            return;
        }
        if (typeof fileHash !== 'string' || fileHash.length === 0) {
            this.dispatchEvent(new CustomEvent('error', {
                detail: { message: 'Could not verify the file before sending. Please try again.' }
            }));
            return;
        }

        const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
        const transferId = this._generateTransferId(file, fileHash);

        const meta = {
            type: 'meta',
            name: file.name,
            size: file.size,
            mime: file.type,
            totalChunks,
            transferId,
            hash: fileHash
        };

        this.dispatchEvent(new CustomEvent('transfer-start', { detail: { ...meta, isOutgoing: true } }));
        this._send(meta);

        let resumeIndex = 0;
        let acknowledged = false;

        try {
            const response = await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                    this.pendingTransfers.delete(transferId);
                    reject(new Error('Transfer timed out waiting for peer acceptance'));
                }, ACCEPTANCE_TIMEOUT);

                this.pendingTransfers.set(transferId, {
                    resolve: (data) => {
                        clearTimeout(timeout);
                        resolve(data);
                    },
                    reject: (err) => {
                        clearTimeout(timeout);
                        reject(err);
                    }
                });
            });
            if (response && response.resumeIndex !== undefined) {
                if (!Number.isSafeInteger(response.resumeIndex) ||
                    response.resumeIndex < 0 || response.resumeIndex > totalChunks) {
                    throw new Error('The receiver returned an invalid resume position');
                }
                resumeIndex = response.resumeIndex;
            }
            acknowledged = !!(response && response.ack);
        } catch (error) {
            if (this.cancelledTransfers.has(transferId)) {
                this.cancelledTransfers.delete(transferId);
                return;
            }
            this.dispatchEvent(new CustomEvent('send-failed', {
                detail: { name: file.name, transferId, message: error.message }
            }));
            return;
        }

        const release = () => {
            this.pendingCompletions.delete(transferId);
            this.transferProgress.delete(transferId);
        };

        let completion = null;
        let flow = null;
        if (acknowledged) {
            completion = new Promise((resolve, reject) => {
                this.pendingCompletions.set(transferId, { resolve, reject });
            });
            completion.catch(() => {});
            flow = { processed: resumeIndex, total: totalChunks, at: Date.now() };
            this.transferProgress.set(transferId, flow);
        }

        for (let i = resumeIndex; i < totalChunks; i++) {
            while (flow && i - flow.processed >= this.sendWindow) {
                if (this.cancelledTransfers.has(transferId) || !this._isConnected()) break;

                if (Date.now() - flow.at > this.stallTimeout) {
                    release();
                    this.dispatchEvent(new CustomEvent('send-failed', {
                        detail: { name: file.name, transferId, message: 'The receiver stopped responding' }
                    }));
                    return;
                }

                await new Promise(resolve => setTimeout(resolve, 20));
            }

            if (this.cancelledTransfers.has(transferId)) {
                this.cancelledTransfers.delete(transferId);
                release();
                return;
            }

            if (!this._isConnected()) {
                release();
                this.dispatchEvent(new CustomEvent('send-failed', {
                    detail: { name: file.name, transferId, message: 'Connection lost during transfer' }
                }));
                return;
            }

            if (getBufferedAmount() > BUFFER_THRESHOLD) {
                await new Promise(resolve => {
                    const channel = this.mode === 'online' ? this.conn.dataChannel : this.manualService.dataChannel;
                    if (channel) {
                        const handler = () => {
                            channel.removeEventListener('bufferedamountlow', handler);
                            resolve();
                        };
                        channel.addEventListener('bufferedamountlow', handler);
                    } else {
                        setTimeout(resolve, 50);
                    }
                });
            }

            const start = i * CHUNK_SIZE;
            const end = Math.min(start + CHUNK_SIZE, file.size);
            const chunk = file.slice(start, end);

            let chunkData;
            if (this.mode === 'manual') {
                 chunkData = await this._blobToBase64(chunk);
            } else {
                 chunkData = await chunk.arrayBuffer();
            }

            this._send({ type: 'chunk', index: i, total: totalChunks, data: chunkData, name: file.name, transferId });

            const progress = ((i + 1) / totalChunks) * 100;
            this.dispatchEvent(new CustomEvent('send-progress', { detail: { name: file.name, progress, transferId, size: file.size } }));
            if (i % 5 === 0) await new Promise(r => setTimeout(r, 0));
        }

        if (!completion) {
            this.dispatchEvent(new CustomEvent('send-complete', {
                detail: { name: file.name, transferId, verified: false }
            }));
            return;
        }

        this.transferProgress.delete(transferId);

        this.dispatchEvent(new CustomEvent('send-awaiting', { detail: { name: file.name, transferId } }));

        let timer;
        try {
            const result = await Promise.race([
                completion,
                new Promise((resolve, reject) => {
                    timer = setTimeout(() => {
                        reject(new Error('The receiver did not confirm the file. It may not have been saved.'));
                    }, this.completionTimeout);
                })
            ]);
            this.dispatchEvent(new CustomEvent('send-complete', {
                detail: { name: file.name, transferId, verified: !!(result && result.verified) }
            }));
        } catch (error) {
            if (this.cancelledTransfers.has(transferId)) {
                this.cancelledTransfers.delete(transferId);
                return;
            }
            this.dispatchEvent(new CustomEvent('send-failed', {
                detail: { name: file.name, transferId, message: error.message }
            }));
        } finally {
            clearTimeout(timer);
            release();
        }
    }

    async destroy() {
        this._stopHeartbeat();
        this._rejectAllPending('Connection closed');
        this.rejectPendingIncomingTransfers('Connection closed');
        this.lastRemotePeerId = null;
        this.isReconnecting = false;
        this.cancelledTransfers.clear();
        this.transferProgress.clear();

        this.receivingChunks.clear();
        this.chunkBuffers.clear();

        if (this.conn) this.conn.close();
        if (this.peer) this.peer.destroy();
        if (this.manualService) {
            if(this.manualService.peerConnection) this.manualService.peerConnection.close();
            this.manualService = null;
        }
        this.peer = null;
        this.conn = null;
    }

    _send(data) {
        if (this.mode === 'online' && this.conn) this.conn.send(data);
        else if (this.mode === 'manual' && this.manualService) this.manualService.send(data);
    }

    _handleConnection(conn) {
        this.conn = conn;
        this.reconnectAttempts = 0;

        conn.on('open', () => {
            this.isReconnecting = false;
            this._startHeartbeat();
            this._send({ type: 'peer-info', name: this.deviceName });
            this.dispatchEvent(new CustomEvent('connected', { detail: { peer: conn.peer } }));
        });
        conn.on('data', (data) => this._handleData(data));
        conn.on('close', () => {
            this._stopHeartbeat();
            this._rejectAllPending('Connection lost');
            this.rejectPendingIncomingTransfers('Connection lost');
            this.dispatchEvent(new Event('disconnected'));
            this.conn = null;

            if (this.lastRemotePeerId && !this.isReconnecting) {
                this._attemptReconnect();
            }
        });
        conn.on('error', (err) => {
            console.error('[P2P] Connection error:', err);
            this.dispatchEvent(new CustomEvent('error', { detail: err }));
            window.dispatchEvent(new CustomEvent('p2p:error', {
                detail: {
                    message: 'Connection error: ' + (err.message || 'Unknown error'),
                    context: 'connection'
                }
            }));

            if (this.lastRemotePeerId && !this.isReconnecting) {
                this._attemptReconnect();
            }
        });
    }

    async _attemptReconnect() {
        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            window.dispatchEvent(new CustomEvent('p2p:error', {
                detail: {
                    message: 'Unable to reconnect after multiple attempts',
                    context: 'reconnect'
                }
            }));
            return;
        }

        this.isReconnecting = true;
        this.reconnectAttempts++;

        const delay = this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1);

        console.log(`[P2P] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);

        this.dispatchEvent(new CustomEvent('reconnecting', {
            detail: {
                attempt: this.reconnectAttempts,
                maxAttempts: this.maxReconnectAttempts,
                delay: delay
            }
        }));

        await new Promise(resolve => setTimeout(resolve, delay));

        if (this.peer && this.lastRemotePeerId) {
            this.connect(this.lastRemotePeerId);
        }
    }

    _handleData(data) {
        if (!data) return;
        this.lastPacketAt = Date.now();
        if (data.type === 'ping') return;

        if (data.type === 'peer-info') {
            const name = typeof data.name === 'string'
                ? data.name.trim().replace(/\s+/g, ' ')
                : '';
            if (!/^[a-zA-Z]{2,20} [a-zA-Z]{2,20}$/.test(name)) return;
            this.remoteName = name;
            this.dispatchEvent(new CustomEvent('peer-info', { detail: { name } }));
            return;
        }

        if (data.type === 'chat') {
            this.dispatchEvent(new CustomEvent('chat', { detail: { ...data, isOutgoing: false } }));
            return;
        }

        if (data.type === 'transfer-accepted' || data.type === 'transfer-rejected') {
            this._handleTransferSignal(data);
            return;
        }

        if (data.type === 'transfer-complete' || data.type === 'transfer-failed') {
            this._handleCompletionSignal(data);
            return;
        }

        if (data.type === 'transfer-progress') {
            const entry = this.transferProgress.get(data.transferId);
            if (entry && Number.isSafeInteger(data.processed) &&
                data.processed >= entry.processed && data.processed <= entry.total) {
                entry.processed = data.processed;
                entry.at = Date.now();
            }
            return;
        }

        if (data.type === 'transfer-cancel') {
            this.pendingIncomingTransfers.get(data.transferId)?.resolve(false);
            this._enqueueIncoming(() => this._handleCancelPacket(data));
            return;
        }

        this._enqueueIncoming(async () => {
            if (data.type === 'chunk' && typeof data.data === 'string' && data.data.startsWith('data:')) {
                const match = /^data:[^;,]+;base64,([\s\S]*)$/.exec(data.data);
                if (!match) throw new Error('Invalid encoded file chunk');
                const binary = atob(match[1]);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
                data.data = bytes.buffer;
            }
            await this._processChunk(data);
        });
    }

    _enqueueIncoming(task) {
        this.incomingQueue = this.incomingQueue
            .then(task)
            .catch(error => {
                console.error('[P2P] Incoming packet failed:', error);
                this.dispatchEvent(new CustomEvent('error', {
                    detail: { message: 'Failed to process incoming data: ' + error.message }
                }));
            });
        return this.incomingQueue;
    }

    _handleTransferSignal(data) {
        const pending = this.pendingTransfers.get(data.transferId);
        if (pending) {
            if (data.type === 'transfer-accepted') {
                pending.resolve(data);
            } else {
                pending.reject(new Error('Transfer rejected by peer'));
            }
            this.pendingTransfers.delete(data.transferId);
        }
    }

    _handleCompletionSignal(data) {
        const pending = this.pendingCompletions.get(data.transferId);
        if (!pending) return;

        this.pendingCompletions.delete(data.transferId);

        if (data.type === 'transfer-complete') {
            pending.resolve(data);
        } else {
            pending.reject(new Error(data.reason || 'The receiver could not save the file'));
        }
    }

    _isConnected() {
        if (this.mode === 'online') {
            return !!this.conn && this.conn.open !== false;
        }
        if (this.mode === 'manual') {
            const channel = this.manualService && this.manualService.dataChannel;
            return !!channel && channel.readyState === 'open';
        }
        return false;
    }

    _rejectAllPending(message) {
        for (const pending of this.pendingCompletions.values()) {
            pending.reject(new Error(message));
        }
        this.pendingCompletions.clear();

        for (const pending of this.pendingTransfers.values()) {
            pending.reject(new Error(message));
        }
        this.pendingTransfers.clear();
    }

    cancelTransfer(transferId) {
        this.cancelledTransfers.add(transferId);
        this._send({ type: 'transfer-cancel', transferId });

        const waitingForAcceptance = this.pendingTransfers.get(transferId);
        if (waitingForAcceptance) {
            this.pendingTransfers.delete(transferId);
            waitingForAcceptance.reject(new Error('Transfer cancelled'));
        }

        const waitingForCompletion = this.pendingCompletions.get(transferId);
        if (waitingForCompletion) {
            this.pendingCompletions.delete(transferId);
            waitingForCompletion.reject(new Error('Transfer cancelled'));
        }

        this.dispatchEvent(new CustomEvent('transfer-cancelled', {
            detail: { transferId, byPeer: false }
        }));
    }

    async _handleCancelPacket(data) {
        const transferId = data.transferId;

        this.receivingChunks.delete(transferId);
        this.chunkBuffers.delete(transferId);

        const running = this.flushLocks.get(transferId);
        if (running) {
            try {
                await running;
            } catch (error) {
                console.warn('[P2P] Flush failed during cancel:', error);
            }
        }

        try {
            await db.deleteFileChunks(transferId);
        } catch (error) {
            console.warn('[P2P] Could not clear cancelled transfer:', error);
        }

        this.dispatchEvent(new CustomEvent('transfer-cancelled', {
            detail: { transferId, byPeer: true }
        }));
    }

    _signalProgress(transferId, processed) {
        this._send({ type: 'transfer-progress', transferId, processed });
    }

    _signalComplete(transferId, verified) {
        this._send({ type: 'transfer-complete', transferId, verified: !!verified });
    }

    _signalFailed(transferId, reason) {
        this._send({ type: 'transfer-failed', transferId, reason });
    }

    _requestIncomingApproval(data) {
        if (this.pendingIncomingTransfers.has(data.transferId) ||
            this.receivingChunks.has(data.transferId)) {
            this._send({
                type: 'transfer-rejected',
                transferId: data.transferId,
                reason: 'This transfer is already active'
            });
            return Promise.resolve(false);
        }

        return new Promise(resolve => {
            const timeout = setTimeout(() => {
                this.pendingIncomingTransfers.delete(data.transferId);
                this.dispatchEvent(new CustomEvent('transfer-declined', {
                    detail: { transferId: data.transferId, expired: true }
                }));
                resolve(false);
            }, INCOMING_APPROVAL_TIMEOUT);
            this.pendingIncomingTransfers.set(data.transferId, {
                resolve: approved => {
                    clearTimeout(timeout);
                    this.pendingIncomingTransfers.delete(data.transferId);
                    resolve(approved);
                }
            });
            this.dispatchEvent(new CustomEvent('transfer-request', { detail: data }));
        });
    }

    acceptTransfer(transferId) {
        const pending = this.pendingIncomingTransfers.get(transferId);
        if (!pending) return false;
        pending.resolve(true);
        return true;
    }

    rejectTransfer(transferId) {
        const pending = this.pendingIncomingTransfers.get(transferId);
        if (!pending) return false;
        pending.resolve(false);
        this.dispatchEvent(new CustomEvent('transfer-declined', {
            detail: { transferId, expired: false }
        }));
        return true;
    }

    rejectPendingIncomingTransfers(reason) {
        for (const [transferId, pending] of this.pendingIncomingTransfers) {
            pending.resolve(false);
            this.dispatchEvent(new CustomEvent('transfer-declined', {
                detail: { transferId, expired: false, reason }
            }));
        }
    }

    async _abortReceive(transferId, reason) {
        this.chunkBuffers.delete(transferId);
        this.receivingChunks.delete(transferId);

        const running = this.flushLocks.get(transferId);
        if (running) {
            try {
                await running;
            } catch (error) {
                console.warn('[P2P] Flush failed while aborting:', error);
            }
        }

        try {
            await db.deleteFileChunks(transferId);
        } catch (error) {
            console.warn('[P2P] Could not clear partial transfer:', error);
        }

        this._signalFailed(transferId, reason);
    }

    async _processChunk(data) {
        if (data.type === 'meta') {
            await this._handleMetaPacket(data);
        } else if (data.type === 'chunk') {
            await this._handleChunkPacket(data);
        } else if (data.type === 'transfer-cancel') {
            await this._handleCancelPacket(data);
        }
    }

    async _handleMetaPacket(data) {
        const validMeta = typeof data.transferId === 'string' &&
            data.transferId.length > 0 &&
            data.transferId.length <= 512 &&
            typeof data.name === 'string' &&
            data.name.trim().length > 0 &&
            data.name.length <= MAX_FILE_NAME_LENGTH &&
            Number.isSafeInteger(data.size) &&
            data.size > 0 &&
            data.size <= MAX_FILE_SIZE &&
            ALLOWED_MIME_TYPES.includes(data.mime) &&
            Number.isSafeInteger(data.totalChunks) &&
            data.totalChunks === Math.ceil(data.size / CHUNK_SIZE) &&
            (data.hash === undefined || data.hash === null ||
                (typeof data.hash === 'string' && data.hash.length > 0 && data.hash.length <= 128));

        if (!validMeta) {
            this.dispatchEvent(new CustomEvent('error', {
                detail: { message: 'The sender provided invalid file information.' }
            }));
            this._send({
                type: 'transfer-rejected',
                transferId: data.transferId,
                reason: 'Invalid file metadata'
            });
            return;
        }

        if ('storage' in navigator && 'estimate' in navigator.storage) {
            const { usage, quota } = await navigator.storage.estimate();
            if (Number.isFinite(quota) && usage + data.size > quota) {
                this.dispatchEvent(new CustomEvent('error', { detail: { message: 'Storage quota exceeded!' } }));
                this._send({ type: 'transfer-rejected', transferId: data.transferId, reason: 'Quota exceeded' });
                return;
            }
        }

        let existingIndices = await db.getChunkIndices(data.transferId);
        if (existingIndices.some(index =>
            !Number.isSafeInteger(index) || index < 0 || index >= data.totalChunks
        )) {
            await db.deleteFileChunks(data.transferId);
            existingIndices = [];
        }

        const existingSet = new Set(existingIndices);
        let resumeIndex = 0;
        while (resumeIndex < data.totalChunks && existingSet.has(resumeIndex)) {
            resumeIndex++;
        }

        const approved = await this._requestIncomingApproval(data);
        if (!approved) {
            this._send({
                type: 'transfer-rejected',
                transferId: data.transferId,
                reason: 'The receiver declined or did not respond'
            });
            return;
        }

        this.receivingChunks.set(data.transferId, {
            received: existingIndices.length,
            receivedIndices: existingSet,
            total: data.totalChunks,
            size: data.size,
            mime: data.mime,
            name: data.name,
            hash: data.hash
        });

        this._send({
            type: 'transfer-accepted',
            transferId: data.transferId,
            resumeIndex,
            ack: true
        });
        this.dispatchEvent(new CustomEvent('transfer-start', { detail: data }));

        if (resumeIndex >= data.totalChunks) {
            await this._finalizeIDBTransfer(data.transferId, this.receivingChunks.get(data.transferId));
        }
    }

    async _handleChunkPacket(data) {
        const fileData = this.receivingChunks.get(data.transferId);
        if (!fileData) return;

        const chunkSize = data.data instanceof ArrayBuffer || ArrayBuffer.isView(data.data)
            ? data.data.byteLength
            : -1;
        const expectedChunkSize = Number.isSafeInteger(data.index) &&
            data.index >= 0 && data.index < fileData.total
            ? Math.min(CHUNK_SIZE, fileData.size - data.index * CHUNK_SIZE)
            : -1;

        if (data.total !== fileData.total || expectedChunkSize <= 0 || chunkSize !== expectedChunkSize) {
            await this._abortReceive(data.transferId, 'The sender provided an invalid file chunk');
            return;
        }

        if (fileData.receivedIndices.has(data.index)) return;

        if ('storage' in navigator && 'estimate' in navigator.storage && data.index % 50 === 0) {
            const { usage, quota } = await navigator.storage.estimate();
            const remainingChunks = fileData.total - fileData.received;
            const estimatedSize = remainingChunks * CHUNK_SIZE;
            if (usage + estimatedSize > quota) {
                this.dispatchEvent(new CustomEvent('error', {
                    detail: { message: 'Storage quota exceeded during transfer. Please free up space.' }
                }));
                await this._abortReceive(data.transferId, 'The receiver ran out of storage');
                return;
            }
        }

        if (!this.chunkBuffers.has(data.transferId)) {
            this.chunkBuffers.set(data.transferId, []);
        }
        const buffer = this.chunkBuffers.get(data.transferId);
        buffer.push({ index: data.index, data: data.data });

        fileData.receivedIndices.add(data.index);
        fileData.received++;
        const isLastChunk = fileData.received === fileData.total;

        if (buffer.length >= 50 || isLastChunk) {
            await this._flushChunkBuffer(data.transferId);
        }

        const progress = (fileData.received / fileData.total) * 100;
        this.dispatchEvent(new CustomEvent('receive-progress', { detail: { name: fileData.name, progress, transferId: data.transferId, size: fileData.size } }));

        if ((data.index + 1) % PROGRESS_ACK_EVERY === 0) {
            this._signalProgress(data.transferId, data.index + 1);
        }

        if (isLastChunk) {
            await this._finalizeIDBTransfer(data.transferId, fileData);
        }
    }

    async _finalizeIDBTransfer(transferId, fileData) {
        try {
            const blob = fileData.total > 100
                ? await this._assembleStreamingBlob(transferId, fileData)
                : new Blob(await db.getFileChunks(transferId), { type: fileData.mime });

            await this._deliverReceivedBlob(transferId, fileData, blob);
        } catch (error) {
            console.error('[P2P] Finalize failed:', error);
            this.dispatchEvent(new CustomEvent('error', {
                detail: { message: 'Failed to assemble file: ' + error.message }
            }));
            await this._abortReceive(transferId, 'The receiver could not assemble the file');
        }
    }

    async _assembleStreamingBlob(transferId, fileData) {
        const chunkSource = await db.getFileChunkStream(transferId, 5, fileData.total);
        const iterator = chunkSource[Symbol.asyncIterator]();

        const stream = new ReadableStream({
            async pull(controller) {
                const { value, done } = await iterator.next();
                if (done) {
                    controller.close();
                    return;
                }
                for (const chunk of value) {
                    controller.enqueue(new Uint8Array(chunk));
                }
            },
            async cancel() {
                if (iterator.return) await iterator.return();
            }
        });

        const response = new Response(stream, {
            headers: { 'Content-Type': fileData.mime }
        });
        return response.blob();
    }

    async _deliverReceivedBlob(transferId, fileData, blob) {
        const safeBlob = this._sanitizeBlob(blob, fileData.mime);

        if (!safeBlob) {
            this.dispatchEvent(new CustomEvent('error', {
                detail: { message: 'Received file failed security validation' }
            }));
            await this._abortReceive(transferId, 'The received file failed validation');
            return;
        }

        if (safeBlob.size !== fileData.size) {
            this.dispatchEvent(new CustomEvent('error', {
                detail: { message: 'Received file size does not match the sender metadata.' }
            }));
            await this._abortReceive(transferId, 'Received file size did not match');
            return;
        }

        let verified = false;
        if (fileData.hash) {
            try {
                verified = await integrity.verifyReceivedFile(safeBlob, {
                    hash: fileData.hash,
                    size: fileData.size
                });
            } catch (error) {
                console.error('[P2P] Integrity verification failed:', error);
                this.dispatchEvent(new CustomEvent('error', {
                    detail: { message: 'Failed to verify file integrity: ' + error.message }
                }));
                await this._abortReceive(transferId, 'The receiver could not verify the file');
                return;
            }

            if (!verified) {
                this.dispatchEvent(new CustomEvent('error', {
                    detail: {
                        message: 'File integrity verification failed. File may be corrupted. Please retry transfer.',
                        canRetry: true,
                        transferId
                    }
                }));
                await this._abortReceive(transferId, 'File integrity verification failed');
                return;
            }
        }

        this.dispatchEvent(new CustomEvent('file-received', {
            detail: {
                blob: safeBlob,
                name: fileData.name,
                mime: fileData.mime,
                transferId,
                verified: verified
            }
        }));

        await db.deleteFileChunks(transferId);
        this.receivingChunks.delete(transferId);
        this.chunkBuffers.delete(transferId);
        this._signalComplete(transferId, verified);
    }

    async _flushChunkBuffer(transferId) {
        const running = this.flushLocks.get(transferId);
        if (running) await running;

        const buffer = this.chunkBuffers.get(transferId);
        if (!buffer || buffer.length === 0) return;

        const chunksToWrite = buffer.splice(0, buffer.length);

        const task = (async () => {
            for (const item of chunksToWrite) {
                await db.addChunk(transferId, item.index, item.data);
            }
        })();

        this.flushLocks.set(transferId, task);

        try {
            await task;
        } finally {
            if (this.flushLocks.get(transferId) === task) {
                this.flushLocks.delete(transferId);
            }
        }
    }

    _blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    }

    _sanitizeBlob(blob, mimeType) {
        if (!ALLOWED_MIME_TYPES.includes(mimeType)) {
            console.warn('[P2P] Rejected file with disallowed MIME type:', mimeType);
            return null;
        }

        if (blob.size > 500 * 1024 * 1024) {
            console.warn('[P2P] Rejected file exceeding size limit:', blob.size);
            return null;
        }

        if (blob.size === 0) {
            console.warn('[P2P] Rejected empty file');
            return null;
        }

        return blob;
    }

    _generatePairingCode() {
        const random = new Uint8Array(PAIRING_CODE_LENGTH);
        crypto.getRandomValues(random);
        return Array.from(random, value => PAIRING_CODE_ALPHABET[value & 31]).join('');
    }

    _generateTransferId(file, hash) {
        return `${file.size}-${hash.toLowerCase()}`;
    }

    _startHeartbeat() {
        this._stopHeartbeat();
        this.lastPacketAt = Date.now();
        this.heartbeatInterval = setInterval(() => {
            if (Date.now() - this.lastPacketAt > this.heartbeatTimeout) {
                this._handlePeerTimeout();
                return;
            }
            const ping = { type: 'ping' };
            if (this.mode === 'online' && this.conn) this.conn.send(ping);
            else if (this.mode === 'manual' && this.manualService) this.manualService.send(ping);
        }, HEARTBEAT_INTERVAL);
    }

    _handlePeerTimeout() {
        this._stopHeartbeat();
        console.warn('[P2P] Peer stopped responding');
        this._rejectAllPending('Connection lost');
        this.rejectPendingIncomingTransfers('Connection lost');

        if (this.mode === 'online' && this.conn) {
            this.conn.close();
        } else {
            this.dispatchEvent(new Event('disconnected'));
        }
    }

    _stopHeartbeat() {
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
            this.heartbeatInterval = null;
        }
    }
}

export const p2p = new P2PService();
