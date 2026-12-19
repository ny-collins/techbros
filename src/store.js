import { security } from './utils/security.js';
import { errorHandler } from './utils/errorHandler.js';

const PINNED_CACHE = 'techbros-pinned-v1';
const LEGACY_RESOURCE_CACHE = 'techbros-resources-v1';
const PINNED_KEY = 'techbros_pinned';
const PINNED_META_KEY = 'techbros_pinned_meta';

class Store {
    constructor() {
        const systemTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        this.state = {
            version: __APP_VERSION__,
            resources: [],
            settings: {
                theme: systemTheme,
                layout: 'list',
                sortBy: 'recent',
                lastSeen: Date.now()
            },
            pinned: [],
            user: {
                peerId: null,
                pin: null
            }
        };
    }

    async init() {
        this._loadSettings();
        this._loadPinned();
        await this._fetchResources();
        await this.reconcilePins();
        this._loadRecent();
        console.log('[Store] Initialized with', this.state.resources.length, 'resources.');
    }

    _readJson(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (error) {
            return fallback;
        }
    }

    _loadPinned() {
        const pinned = this._readJson(PINNED_KEY, []);
        const meta = this._readJson(PINNED_META_KEY, {});
        this.state.pinned = Array.isArray(pinned) ? pinned : [];
        this.state.pinnedMeta = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
        this.state.pinnedMissing = [];
    }

    _savePinned() {
        localStorage.setItem(PINNED_KEY, JSON.stringify(this.state.pinned));
        localStorage.setItem(PINNED_META_KEY, JSON.stringify(this.state.pinnedMeta));
    }

    _pinRecord(resource) {
        return { ...resource, pinnedAt: Date.now() };
    }

    _pinUrl(resourceId) {
        const meta = (this.state.pinnedMeta || {})[resourceId];
        if (meta && meta.url) return meta.url;
        const resource = this.state.resources.find(r => r.id === resourceId);
        if (resource && resource.url) return resource.url;
        return `/cdn/${resourceId}`;
    }

    async requestPersistence() {
        try {
            if (!navigator.storage || !navigator.storage.persist) return false;
            if (navigator.storage.persisted && await navigator.storage.persisted()) return true;
            return await navigator.storage.persist();
        } catch (error) {
            console.warn('[Store] Persistent storage request failed:', error);
            return false;
        }
    }

    async reconcilePins() {
        if (typeof caches === 'undefined') return;

        try {
            const pinnedCache = await caches.open(PINNED_CACHE);
            const legacyCache = await caches.open(LEGACY_RESOURCE_CACHE);
            const missing = [];
            let changed = false;

            for (const id of this.state.pinned) {
                if (!this.state.pinnedMeta[id]) {
                    const resource = this.state.resources.find(r => r.id === id);
                    if (resource) {
                        this.state.pinnedMeta[id] = this._pinRecord(resource);
                        changed = true;
                    }
                }

                const url = this._pinUrl(id);
                if (await pinnedCache.match(url)) continue;

                const legacy = await legacyCache.match(url);
                if (legacy) {
                    await pinnedCache.put(url, legacy);
                } else {
                    missing.push(id);
                }
            }

            this.state.pinnedMissing = missing;
            if (changed) this._savePinned();

            if (missing.length > 0) {
                window.dispatchEvent(new CustomEvent('store:pins-missing', {
                    detail: { ids: missing }
                }));
            }
        } catch (error) {
            console.warn('[Store] Pin reconciliation failed:', error);
        }
    }

    async downloadResource(resource, progressCallback) {
        if (!resource?.url) throw new Error('Resource URL is missing');

        const response = await errorHandler.safeFetch(resource.url);
        if (!response.ok) throw new Error(`Download failed: ${response.status} ${response.statusText}`);

        const contentLength = Number(response.headers.get('content-length')) || resource.size || 0;
        let blob;

        if (progressCallback && response.body?.getReader) {
            const reader = response.body.getReader();
            const chunks = [];
            let received = 0;

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                chunks.push(value);
                received += value.byteLength;
                progressCallback(contentLength ? Math.round((received / contentLength) * 100) : 0, received, contentLength);
            }

            blob = new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' });
        } else {
            blob = await response.blob();
        }

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = resource.id || resource.title || 'download';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return blob;
    }

    _loadRecent() {
        const recent = this._readJson('techbros_recent', []);
        this.state.recent = Array.isArray(recent) ? recent.slice(0, 20) : [];
    }

    markRecent(resource, extra = {}) {
        if (!resource?.id) return;
        const previous = (this.state.recent || []).filter(item => item.id !== resource.id);
        const entry = {
            id: resource.id,
            title: resource.title,
            type: resource.type,
            url: resource.url,
            size: resource.size,
            date: resource.date,
            cover: resource.cover,
            isCloud: resource.isCloud,
            openedAt: Date.now(),
            ...extra
        };
        this.state.recent = [entry, ...previous].slice(0, 20);
        localStorage.setItem('techbros_recent', JSON.stringify(this.state.recent));
    }

    getRecentResources() {
        return this.state.recent || [];
    }

    clearRecent() {
        this.state.recent = [];
        localStorage.setItem('techbros_recent', JSON.stringify(this.state.recent));
    }

    async togglePin(resourceId, progressCallback) {
        if (!this.state.pinnedMeta) this.state.pinnedMeta = {};

        const resource = this.state.resources.find(r => r.id === resourceId)
            || this.state.pinnedMeta[resourceId];

        if (!resource) {
            window.dispatchEvent(new CustomEvent('store:error', {
                detail: {
                    message: 'Resource not found',
                    context: 'pin'
                }
            }));
            return false;
        }

        return await errorHandler.safeIDBOperation(async () => {
            const isPinned = this.state.pinned.includes(resourceId);
            const cache = await caches.open(PINNED_CACHE);

            if (isPinned) {
                const url = this._pinUrl(resourceId);
                await cache.delete(url);
                const legacyCache = await caches.open(LEGACY_RESOURCE_CACHE);
                await legacyCache.delete(url);
                this.state.pinned = this.state.pinned.filter(id => id !== resourceId);
                delete this.state.pinnedMeta[resourceId];
                this.state.pinnedMissing = (this.state.pinnedMissing || []).filter(id => id !== resourceId);
            } else {
                const response = await errorHandler.safeFetch(resource.url);
                if (!response.ok) {
                    throw new Error(`Failed to fetch resource for caching: ${response.status} ${response.statusText}`);
                }
                let responseToCache = response;
                if (progressCallback && response.body?.getReader) {
                    const contentLength = Number(response.headers.get('content-length')) || resource.size || 0;
                    const reader = response.body.getReader();
                    const chunks = [];
                    let received = 0;
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        chunks.push(value);
                        received += value.byteLength;
                        progressCallback(contentLength ? Math.round((received / contentLength) * 100) : 0, received, contentLength);
                    }
                    responseToCache = new Response(new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' }), {
                        headers: response.headers
                    });
                }
                await cache.put(resource.url, responseToCache);
                this.state.pinned.push(resourceId);
                this.state.pinnedMeta[resourceId] = this._pinRecord(resource);
                this.requestPersistence();
            }

            this._savePinned();
            return !isPinned;
        }, 'Pin Toggle');
    }

    isPinned(resourceId) {
        return this.state.pinned.includes(resourceId);
    }

    isAvailableOffline(resourceId) {
        return this.state.pinned.includes(resourceId)
            && !(this.state.pinnedMissing || []).includes(resourceId);
    }

    getPinnedResources() {
        const meta = this.state.pinnedMeta || {};
        const inCatalogue = this.state.resources.filter(r => this.state.pinned.includes(r.id));
        const known = new Set(inCatalogue.map(r => r.id));
        const offlineOnly = this.state.pinned
            .filter(id => !known.has(id))
            .map(id => meta[id])
            .filter(Boolean);
        return [...inCatalogue, ...offlineOnly];
    }

    async _fetchResources() {
        try {
            const staticPromise = errorHandler.safeFetch('/resources.json', {
                cache: 'no-cache'
            })
                .then(res => res.json())
                .catch(error => {
                    console.warn('[Store] Static resources fetch failed:', error.message);
                    return [];
                });

            const cloudPromise = errorHandler.safeFetch('/api/list', {
                cache: 'no-cache'
            })
                .then(res => res.json())
                .catch(error => {
                    console.warn('[Store] Cloud resources fetch failed:', error.message);
                    return [];
                });

            const [staticData, cloudData] = await Promise.all([
                errorHandler.safePromise(staticPromise, []),
                errorHandler.safePromise(cloudPromise, [])
            ]);

            const resourceMap = new Map();

            staticData.forEach(resource => {
                if (resource.id) {
                    resourceMap.set(resource.id, { ...resource, source: 'static' });
                }
            });

            cloudData.forEach(resource => {
                if (resource.id) {
                    resourceMap.set(resource.id, { ...resource, source: 'cloud' });
                }
            });

            const unified = Array.from(resourceMap.values());

            unified.sort((a, b) => {
                const dateA = new Date(a.date || 0);
                const dateB = new Date(b.date || 0);
                return dateB - dateA;
            });

            this.state.resources = unified;

            if (staticData.length === 0 && cloudData.length === 0) {
                window.dispatchEvent(new CustomEvent('store:error', {
                    detail: {
                        message: 'Unable to load resources. Check your connection.',
                        context: 'fetch'
                    }
                }));
            }

        } catch (error) {
            console.error('[Store] Critical error fetching resources:', error);
        }
    }

    async uploadResource(file, pin, progressCallback) {
        let safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        safeName = safeName.replace(/_+/g, '_').substring(0, 255);

        const headers = {
            'X-Custom-Auth': pin,
            'Content-Type': 'application/json'
        };

        const MULTIPART_THRESHOLD = 10 * 1024 * 1024;

        if (file.size <= MULTIPART_THRESHOLD) {
            return await this._simpleUpload(file, safeName, pin, progressCallback);
        } else {
            return await this._multipartUpload(file, safeName, pin, progressCallback);
        }
    }

    async _simpleUpload(file, safeName, pin, progressCallback) {
        const url = `/api/upload?filename=${encodeURIComponent(safeName)}`;

        const response = await fetch(url, {
            method: 'PUT',
            headers: {
                'X-Custom-Auth': pin,
                'Content-Type': file.type
            },
            body: file
        });

        if (!response.ok) {
            const text = await response.text();
            throw new Error(text || 'Upload failed');
        }

        const result = await response.json();

        if (progressCallback) progressCallback(100, file.size, file.size);

        const newResource = {
            id: result.key,
            title: this._titleFromKey(result.key),
            type: this._determineType(file.name),
            url: `/cdn/${result.key}`,
            size: file.size,
            date: new Date().toISOString(),
            isCloud: true,
            added: new Date().toISOString()
        };

        this.state.resources.unshift(newResource);
        return newResource;
    }

    async _multipartUpload(file, safeName, pin, progressCallback) {
        const CHUNK_SIZE = 6 * 1024 * 1024;
        const MAX_RETRIES = 3;

        const headers = {
            'X-Custom-Auth': pin,
            'Content-Type': 'application/json'
        };

        let uploadId = null;
        let key = safeName;
        let tokenHeaders = null;

        try {
            const initResponse = await fetch('/api/upload_init', {
                method: 'POST',
                headers: headers,
                body: JSON.stringify({
                    filename: safeName,
                    contentType: file.type,
                    contentLength: file.size
                })
            });

            if (!initResponse.ok) {
                const error = await initResponse.json();
                throw new Error(error.error || 'Failed to initialize upload');
            }

            const initData = await initResponse.json();
            uploadId = initData.uploadId;
            key = initData.key;

            if (!initData.token) {
                throw new Error('The upload server did not return an upload token');
            }
            tokenHeaders = {
                'X-Upload-Token': initData.token,
                'Content-Type': 'application/json'
            };

            const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
            const uploadedParts = [];
            let uploadedBytes = 0;

            for (let partNumber = 1; partNumber <= totalChunks; partNumber++) {
                const start = (partNumber - 1) * CHUNK_SIZE;
                const end = Math.min(start + CHUNK_SIZE, file.size);
                const chunk = file.slice(start, end);

                let attempt = 0;
                let partUploaded = false;
                let lastError = null;

                while (attempt < MAX_RETRIES && !partUploaded) {
                    try {
                        const partUrl = `/api/upload_part?key=${encodeURIComponent(key)}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${partNumber}`;

                        const partResponse = await fetch(partUrl, {
                            method: 'PUT',
                            headers: {
                                'X-Upload-Token': tokenHeaders['X-Upload-Token'],
                                'Content-Type': 'application/octet-stream'
                            },
                            body: chunk
                        });

                        if (!partResponse.ok) {
                            const error = await partResponse.json();
                            throw new Error(error.error || 'Part upload failed');
                        }

                        const partData = await partResponse.json();
                        uploadedParts.push({
                            partNumber: partData.partNumber,
                            etag: partData.etag
                        });

                        uploadedBytes += chunk.size;
                        partUploaded = true;

                        if (progressCallback) {
                            const progress = Math.round((uploadedBytes / file.size) * 100);
                            progressCallback(progress, uploadedBytes, file.size);
                        }

                    } catch (err) {
                        lastError = err;
                        attempt++;

                        if (attempt < MAX_RETRIES) {
                            await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt) * 1000));
                        }
                    }
                }

                if (!partUploaded) {
                    throw new Error(`Failed to upload part ${partNumber} after ${MAX_RETRIES} attempts: ${lastError.message}`);
                }
            }

            const completeResponse = await fetch('/api/upload_complete', {
                method: 'POST',
                headers: tokenHeaders,
                body: JSON.stringify({
                    key: key,
                    uploadId: uploadId,
                    parts: uploadedParts
                })
            });

            if (!completeResponse.ok) {
                const error = await completeResponse.json();
                throw new Error(error.error || 'Failed to complete upload');
            }

            const result = await completeResponse.json();

            const newResource = {
                id: result.key,
                title: this._titleFromKey(result.key),
                type: this._determineType(file.name),
                url: `/cdn/${result.key}`,
                size: file.size,
                date: new Date().toISOString(),
                isCloud: true,
                added: new Date().toISOString()
            };

            this.state.resources.unshift(newResource);
            return newResource;

        } catch (err) {
            if (uploadId && key && tokenHeaders) {
                try {
                    await fetch('/api/upload_abort', {
                        method: 'POST',
                        headers: tokenHeaders,
                        body: JSON.stringify({ key, uploadId })
                    });
                } catch (abortErr) {
                    console.error('Failed to abort upload:', abortErr);
                }
            }
            throw err;
        }
    }

    _titleFromKey(key) {
        return key.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
    }

    _determineType(filename) {
        const name = filename.toLowerCase();
        if (name.endsWith('.pdf')) return 'pdf';
        if (name.match(/\.(mp3|wav|ogg)$/)) return 'audio';
        if (name.match(/\.(mp4|webm|ogv)$/)) return 'video';
        if (name.match(/\.(jpg|png|webp|jpeg|gif|svg)$/)) return 'image';
        if (name.match(/\.(zip|rar|7z|tar|gz)$/)) return 'archive';
        if (name.match(/\.(txt|md|html|css|js|json)$/)) return 'text';
        if (name.match(/\.(doc|docx)$/)) return 'word';
        if (name.match(/\.(ppt|pptx)$/)) return 'presentation';
        if (name.match(/\.(xls|xlsx)$/)) return 'spreadsheet';
        return 'unknown';
    }

    _loadSettings() {
        const saved = localStorage.getItem('techbros_settings');
        if (saved) {
            try {
                this.state.settings = { ...this.state.settings, ...JSON.parse(saved) };
            } catch (e) {
                console.warn('[Store] Corrupt settings cleared.');
                localStorage.removeItem('techbros_settings');
            }
        }
    }

    _saveSettings() {
        localStorage.setItem('techbros_settings', JSON.stringify(this.state.settings));
    }

    getResources() {
        return this.state.resources;
    }

    getVersion() {
        return this.state.version;
    }

    getSettings() {
        return this.state.settings;
    }

    updateSetting(key, value) {
        if (key in this.state.settings) {
            this.state.settings[key] = value;
            this._saveSettings();
        }
    }

    setUserPeerId(id, pin) {
        this.state.user.peerId = id;
        this.state.user.pin = pin;
    }

    search(query) {
        if (!this._searchPending) {
            this._searchPending = new Map();
            this._searchSeq = 0;
        }
        return new Promise((resolve) => {
            const sanitizedQuery = security.sanitizeSearchQuery(query);
            if (!sanitizedQuery) {
                resolve(this.state.resources);
                return;
            }

            if (typeof Worker === 'undefined') {
                resolve(this._searchLocal(sanitizedQuery));
                return;
            }

            const worker = this._getSearchWorker();
            const id = ++this._searchSeq;
            this._searchPending.set(id, { resolve, query: sanitizedQuery });
            worker.postMessage({
                id,
                query: sanitizedQuery,
                resources: this.state.resources
            });
        });
    }

    _searchLocal(query) {
        const lowerQ = query.toLowerCase();
        const MAX_DISTANCE = 3;

        return this.state.resources.filter(item => {
            const title = item.title.toLowerCase();

            if (title.includes(lowerQ)) return true;
            if (item.description && item.description.toLowerCase().includes(lowerQ)) return true;

            if (lowerQ.length > 2) {
                const dist = this._levenshtein(lowerQ, title);
                if (dist <= MAX_DISTANCE) return true;
            }

            return false;
        });
    }

    // One permanent listener; each answer is matched to its request by id, so
    // overlapping searches cannot resolve each other's promises.
    _getSearchWorker() {
        if (this.searchWorker) return this.searchWorker;

        const worker = new Worker(new URL('./search_worker.js', import.meta.url), { type: 'module' });

        worker.onmessage = (e) => {
            const pending = this._searchPending.get(e.data?.id);
            if (!pending) return;
            this._searchPending.delete(e.data.id);
            pending.resolve(e.data.results);
        };

        worker.onerror = () => {
            // Worker failed: answer every waiting search on the main thread and
            // start a fresh worker on the next query.
            const waiting = [...this._searchPending.values()];
            this._searchPending.clear();
            this.searchWorker = null;
            try { worker.terminate(); } catch { /* already gone */ }
            waiting.forEach(({ resolve, query }) => resolve(this._searchLocal(query)));
        };

        this.searchWorker = worker;
        return worker;
    }

    _levenshtein(a, b) {
        if (a.length === 0) return b.length;
        if (b.length === 0) return a.length;
        const matrix = [];
        for (let i = 0; i <= b.length; i++) matrix[i] = [i];
        for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
        for (let i = 1; i <= b.length; i++) {
            for (let j = 1; j <= a.length; j++) {
                if (b.charAt(i - 1) == a.charAt(j - 1)) {
                    matrix[i][j] = matrix[i - 1][j - 1];
                } else {
                    matrix[i][j] = Math.min(
                        matrix[i - 1][j - 1] + 1,
                        Math.min(matrix[i][j - 1] + 1, matrix[i - 1][j] + 1)
                    );
                }
            }
        }
        return matrix[b.length][a.length];
    }
}

export const store = new Store();
