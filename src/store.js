import { security } from './utils/security.js';
import { errorHandler } from './utils/errorHandler.js';
import { canThumbnail, createThumbnail, needsThumbnail, thumbKeyFor } from './thumbnail.js';

const PINNED_CACHE = 'techbros-pinned-v1';
const LEGACY_RESOURCE_CACHE = 'techbros-resources-v1';
const PINNED_KEY = 'techbros_pinned';
const PINNED_META_KEY = 'techbros_pinned_meta';
const UPLOAD_SESSION_KEY = 'techbros_upload_session';

// Airshare only accepts these types (see ALLOWED_MIME_TYPES in p2p.js, which a
// test keeps in step with this list), so the library offers "Send via Airshare"
// only for files whose extension maps to one of them.
const AIRSHARE_MIME_BY_EXT = {
    pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', html: 'text/html',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
    mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg',
    zip: 'application/zip'
};
const AIRSHARE_MAX_BYTES = 500 * 1024 * 1024;
const UPLOAD_SESSION_MAX_AGE_MS = 5 * 60 * 60 * 1000;
const UPLOAD_CHUNK_SIZE = 6 * 1024 * 1024;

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

        const blob = await this._trackProgress(response, resource.size, progressCallback).blob();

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

    // The key names the file; when it has no extension, the URL's is used.
    airshareName(resource) {
        let name = String(resource?.id || resource?.title || '').split('/').pop();
        if (!/\.[A-Za-z0-9]+$/.test(name)) {
            const fromUrl = String(resource?.url || '').split(/[?#]/)[0].split('/').pop();
            const ext = /\.[A-Za-z0-9]+$/.exec(fromUrl);
            if (ext) name += ext[0];
        }
        return name.slice(-255);
    }

    airshareMime(resource) {
        const name = this.airshareName(resource);
        const dot = name.lastIndexOf('.');
        return dot === -1 ? null : (AIRSHARE_MIME_BY_EXT[name.slice(dot + 1).toLowerCase()] || null);
    }

    canAirshare(resource) {
        return !!resource?.url && !!this.airshareMime(resource) && !(resource.size > AIRSHARE_MAX_BYTES);
    }

    // The same bytes as Download (the service worker answers pinned files from
    // the offline cache), returned as a File instead of being saved to disk.
    async fetchResourceFile(resource, progressCallback) {
        if (!resource?.url) throw new Error('Resource URL is missing');
        const mime = this.airshareMime(resource);
        if (!mime) throw new Error('Airshare cannot send this type of file');

        const response = await errorHandler.safeFetch(resource.url);
        if (!response.ok) throw new Error(`Could not read the file: ${response.status} ${response.statusText}`);

        const blob = await this._trackProgress(response, resource.size, progressCallback).blob();
        return new File([blob], this.airshareName(resource), { type: mime });
    }

    // Reports progress while the body flows through, without collecting it in a
    // JavaScript array first. Cache.put and Response.blob() both consume the
    // returned stream, so chunks are handed on as they arrive. The percentage is
    // clamped because Content-Length counts encoded bytes while chunks are decoded.
    _trackProgress(response, fallbackSize, onProgress) {
        if (!onProgress || !response.body?.pipeThrough || typeof TransformStream === 'undefined') {
            return response;
        }

        const total = Number(response.headers.get('content-length')) || fallbackSize || 0;
        let received = 0;

        const counter = new TransformStream({
            transform(chunk, controller) {
                received += chunk.byteLength;
                onProgress(total ? Math.min(100, Math.round((received / total) * 100)) : 0, received, total);
                controller.enqueue(chunk);
            }
        });

        return new Response(response.body.pipeThrough(counter), {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
        });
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
                await cache.put(resource.url, this._trackProgress(response, resource.size, progressCallback));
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
        let staticFailed = false;
        let cloudFailed = false;
        try {
            const staticPromise = errorHandler.safeFetch('/resources.json', {
                cache: 'no-cache'
            })
                .then(res => res.json())
                .catch(error => {
                    console.warn('[Store] Static resources fetch failed:', error.message);
                    staticFailed = true;
                    return [];
                });

            const cloudPromise = errorHandler.safeFetch('/api/list', {
                cache: 'no-cache'
            })
                .then(res => res.json())
                .catch(error => {
                    console.warn('[Store] Cloud resources fetch failed:', error.message);
                    cloudFailed = true;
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
            // An empty library and a library that could not be reached look the
            // same in the data; this flag lets the UI tell them apart.
            this.state.loadFailed = staticFailed && cloudFailed;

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

    // The key a file is stored under: characters the server rejects become "_".
    _safeName(file) {
        return file.name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').substring(0, 255);
    }

    hasResource(file) {
        const name = this._safeName(file);
        return this.state.resources.some(resource => resource.id === name);
    }

    async uploadResource(file, pin, progressCallback, options = {}) {
        const safeName = this._safeName(file);

        const headers = {
            'X-Custom-Auth': pin,
            'Content-Type': 'application/json'
        };

        const MULTIPART_THRESHOLD = 10 * 1024 * 1024;

        const resource = file.size <= MULTIPART_THRESHOLD
            ? await this._simpleUpload(file, safeName, pin, progressCallback)
            : await this._multipartUpload(file, safeName, pin, progressCallback);

        await this._attachThumbnail(resource, file, pin, options.patientThumbnail);
        return resource;
    }

    // Best effort: the upload already succeeded, so a thumbnail problem is
    // logged and the card falls back to its icon.
    async _attachThumbnail(resource, file, pin, patient = false) {
        if (!canThumbnail(file)) return;
        try {
            const thumbnail = await createThumbnail(file);
            if (!thumbnail) return;
            const key = thumbKeyFor(resource.id);
            await (patient ? this._putThumbnailPatiently(key, thumbnail, pin) : this._putThumbnail(key, thumbnail, pin));
            resource.thumb = `/cdn/${key}`;
        } catch (error) {
            console.warn('[Store] Thumbnail upload failed:', error);
        }
    }

    async _putThumbnail(key, blob, pin) {
        const response = await fetch(`/api/upload?filename=${encodeURIComponent(key)}`, {
            method: 'PUT',
            headers: { 'X-Custom-Auth': pin, 'Content-Type': 'image/webp' },
            body: blob
        });
        // 409 means the thumbnail is already there.
        if (response.ok || response.status === 409) return;
        const error = new Error(await response.text().catch(() => '') || 'Thumbnail upload failed');
        error.status = response.status;
        throw error;
    }

    async _putThumbnailPatiently(key, blob, pin) {
        try {
            await this._putThumbnail(key, blob, pin);
        } catch (error) {
            if (error.status !== 429) throw error;
            // The upload endpoint allows a limited number of requests a minute.
            await new Promise(resolve => setTimeout(resolve, this._thumbnailRateWait ?? 61000));
            await this._putThumbnail(key, blob, pin);
        }
    }

    // Creates thumbnails for images uploaded before thumbnails existed.
    async generateThumbnails(pin, onProgress) {
        const pending = this.state.resources.filter(needsThumbnail);
        const summary = { done: 0, failed: 0, total: pending.length };

        for (const resource of pending) {
            try {
                const response = await fetch(resource.url);
                if (!response.ok) throw new Error(`Could not read ${resource.id}`);
                const thumbnail = await createThumbnail(await response.blob());
                if (!thumbnail) throw new Error(`Could not create a thumbnail for ${resource.id}`);

                const key = thumbKeyFor(resource.id);
                await this._putThumbnailPatiently(key, thumbnail, pin);
                resource.thumb = `/cdn/${key}`;
                summary.done++;
            } catch (error) {
                // A wrong secret or disabled uploads will fail every file: stop.
                if (error.status === 401 || error.status === 503) throw error;
                console.warn('[Store] Thumbnail skipped:', error);
                summary.failed++;
            }
            onProgress?.({ ...summary });
        }

        return summary;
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
            const error = new Error(text || 'Upload failed');
            error.status = response.status;
            throw error;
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

    _uploadBackoff(attempt) {
        return Math.pow(2, attempt) * 1000;
    }

    _readUploadSession() {
        const session = this._readJson(UPLOAD_SESSION_KEY, null);
        return session && typeof session === 'object' ? session : null;
    }

    _saveUploadSession(session) {
        try {
            localStorage.setItem(UPLOAD_SESSION_KEY, JSON.stringify(session));
        } catch (error) {
            console.warn('[Store] Could not save upload progress:', error);
        }
    }

    _clearUploadSession() {
        try {
            localStorage.removeItem(UPLOAD_SESSION_KEY);
        } catch {
            /* storage unavailable */
        }
    }

    // A saved session can only be resumed for the same file, split the same way,
    // while the upload token it holds (valid for 6 hours) is still good.
    _matchUploadSession(session, file, safeName, chunkSize) {
        if (!session) return null;
        const usable = session.key && session.uploadId && session.token && Array.isArray(session.parts);
        const fresh = Date.now() - Number(session.savedAt) < UPLOAD_SESSION_MAX_AGE_MS;
        const same = session.name === safeName
            && session.size === file.size
            && session.lastModified === file.lastModified
            && session.chunkSize === chunkSize;
        return usable && fresh && same ? session : null;
    }

    async _abortUpload(session) {
        this._clearUploadSession();
        if (!session?.key || !session?.uploadId || !session?.token) return;
        try {
            await fetch('/api/upload_abort', {
                method: 'POST',
                headers: { 'X-Upload-Token': session.token, 'Content-Type': 'application/json' },
                body: JSON.stringify({ key: session.key, uploadId: session.uploadId })
            });
        } catch (error) {
            console.warn('[Store] Could not abort upload:', error);
        }
    }

    async _httpError(response, fallback) {
        let message = fallback;
        try {
            const body = await response.json();
            message = body?.error || fallback;
        } catch {
            /* body was not JSON */
        }
        const error = new Error(message);
        error.status = response.status;
        return error;
    }

    async _multipartUpload(file, safeName, pin, progressCallback) {
        const chunkSize = this._uploadChunkSize || UPLOAD_CHUNK_SIZE;
        const stored = this._readUploadSession();
        const resumed = this._matchUploadSession(stored, file, safeName, chunkSize);

        if (stored && !resumed) await this._abortUpload(stored);

        if (resumed) {
            try {
                return await this._runMultipart(file, safeName, pin, progressCallback, chunkSize, resumed);
            } catch (error) {
                if (!error.sessionExpired) throw error;
                await this._abortUpload(resumed);
            }
        }

        return this._runMultipart(file, safeName, pin, progressCallback, chunkSize, null);
    }

    async _runMultipart(file, safeName, pin, progressCallback, chunkSize, resumed) {
        const MAX_RETRIES = 3;
        const isPermanent = (status) => status >= 400 && status < 500 && status !== 408 && status !== 429;
        let session = resumed;

        if (!session) {
            const initResponse = await fetch('/api/upload_init', {
                method: 'POST',
                headers: { 'X-Custom-Auth': pin, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    filename: safeName,
                    contentType: file.type,
                    contentLength: file.size
                })
            });

            if (!initResponse.ok) throw await this._httpError(initResponse, 'Failed to initialize upload');

            const initData = await initResponse.json();
            if (!initData.token) {
                throw new Error('The upload server did not return an upload token');
            }

            session = {
                name: safeName,
                size: file.size,
                lastModified: file.lastModified,
                chunkSize,
                key: initData.key,
                uploadId: initData.uploadId,
                token: initData.token,
                parts: [],
                savedAt: Date.now()
            };
            this._saveUploadSession(session);
        }

        const tokenHeaders = { 'X-Upload-Token': session.token, 'Content-Type': 'application/json' };
        const completed = new Set(session.parts.map(part => part.partNumber));
        const totalChunks = Math.ceil(file.size / chunkSize);
        let uploadedBytes = 0;

        const report = () => {
            if (progressCallback) {
                progressCallback(Math.round((uploadedBytes / file.size) * 100), uploadedBytes, file.size);
            }
        };

        try {
            for (let partNumber = 1; partNumber <= totalChunks; partNumber++) {
                const start = (partNumber - 1) * chunkSize;
                const end = Math.min(start + chunkSize, file.size);

                if (completed.has(partNumber)) {
                    uploadedBytes += end - start;
                    report();
                    continue;
                }

                const chunk = file.slice(start, end);
                let attempt = 0;
                let uploaded = false;
                let lastError = null;

                while (attempt < MAX_RETRIES && !uploaded) {
                    try {
                        const partUrl = `/api/upload_part?key=${encodeURIComponent(session.key)}&uploadId=${encodeURIComponent(session.uploadId)}&partNumber=${partNumber}`;

                        const partResponse = await fetch(partUrl, {
                            method: 'PUT',
                            headers: {
                                'X-Upload-Token': session.token,
                                'Content-Type': 'application/octet-stream'
                            },
                            body: chunk
                        });

                        if (!partResponse.ok) throw await this._httpError(partResponse, 'Part upload failed');

                        const partData = await partResponse.json();
                        session.parts.push({ partNumber: partData.partNumber, etag: partData.etag });
                        this._saveUploadSession(session);

                        uploadedBytes += chunk.size;
                        uploaded = true;
                        report();
                    } catch (err) {
                        lastError = err;
                        attempt++;
                        if (isPermanent(err.status)) break;
                        if (attempt < MAX_RETRIES) {
                            await new Promise(resolve => setTimeout(resolve, this._uploadBackoff(attempt)));
                        }
                    }
                }

                if (!uploaded) {
                    const failure = new Error(`Failed to upload part ${partNumber} after ${attempt} attempt${attempt === 1 ? '' : 's'}: ${lastError.message}`);
                    failure.status = lastError.status;
                    failure.phase = 'part';
                    throw failure;
                }
            }

            const parts = [...session.parts].sort((a, b) => a.partNumber - b.partNumber);
            const completeResponse = await fetch('/api/upload_complete', {
                method: 'POST',
                headers: tokenHeaders,
                body: JSON.stringify({ key: session.key, uploadId: session.uploadId, parts })
            });

            if (!completeResponse.ok) throw await this._httpError(completeResponse, 'Failed to complete upload');

            const result = await completeResponse.json();
            this._clearUploadSession();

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
            // A resumed upload that the server answers with an error is most likely
            // gone (token expired, upload aborted): start again from scratch.
            if (resumed && err.phase === 'part' && err.status !== undefined) {
                err.sessionExpired = true;
                throw err;
            }

            // The server refused this upload outright: discard it.
            if (isPermanent(err.status)) {
                await this._abortUpload(session);
                throw err;
            }

            // Network failure or server trouble: keep the parts already uploaded.
            if (this._readUploadSession()) {
                const interrupted = new Error(
                    `Upload interrupted after ${session.parts.length} of ${totalChunks} parts. Choose the same file again to resume. (${err.message})`
                );
                interrupted.status = err.status;
                throw interrupted;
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
        this._searchPending ??= new Map();
        this._searchSeq ??= 0;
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
