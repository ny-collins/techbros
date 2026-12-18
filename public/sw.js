const CACHE_VERSION = 'v3.0.0';
const APP_CACHE = `techbros-app-${CACHE_VERSION}`;
const RESOURCE_CACHE = 'techbros-resources-v1';
const PINNED_CACHE = 'techbros-pinned-v1';
const MAX_RESOURCE_CACHE_SIZE = 50;
const MAX_CACHE_AGE = 7 * 24 * 60 * 60 * 1000;

const CRITICAL_ASSETS = [
    '/',
    '/index.html',
    '/manifest.json',
    '/favicon.png',
    '/src/style.css',
    '/src/app.js',
    '/fonts/inter.css'
];

const OPTIONAL_ASSETS = [
    '/resources.json',
    '/src/search_worker.js',
    '/vendor/phosphor/regular.css',
    '/vendor/phosphor/bold.css',
    '/vendor/phosphor/fill.css',
    '/vendor/phosphor/duotone.css',
    '/vendor/peerjs.min.js',
    '/vendor/pdf.worker.min.js',
    '/vendor/phosphor/Phosphor.woff2',
    '/vendor/phosphor/Phosphor-Duotone.woff2',
    '/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa0ZL7SUc.woff2',
    '/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1pL7SUc.woff2',
    '/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2',
    '/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2JL7SUc.woff2',
    '/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2pL7SUc.woff2',
    '/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2ZL7SUc.woff2',
    '/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa25L7SUc.woff2'
];

const ON_DEMAND_ASSETS = [
    '/vendor/peerjs.min.js',
    '/vendor/pdf.worker.min.js',
    '/vendor/phosphor/Phosphor.ttf',
    '/vendor/phosphor/Phosphor.woff',
    '/vendor/phosphor/Phosphor.woff2',
    '/vendor/phosphor/Phosphor-Duotone.ttf',
    '/vendor/phosphor/Phosphor-Duotone.woff',
    '/vendor/phosphor/Phosphor-Duotone.woff2'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(APP_CACHE)
            .then(async cache => {
                console.log(`[SW] Installing critical assets: ${CACHE_VERSION}`);

                await cache.addAll(CRITICAL_ASSETS);

                // One cache.add per asset: cache.addAll is all-or-nothing, so a
                // single failed file would leave every other optional asset uncached.
                const results = await Promise.allSettled(OPTIONAL_ASSETS.map(asset => cache.add(asset)));
                const failed = results.filter(r => r.status === 'rejected').length;
                if (failed) {
                    console.warn(`[SW] ${failed} optional asset(s) failed to cache`);
                } else {
                    console.log('[SW] Optional assets cached successfully');
                }
            })
            .then(() => self.skipWaiting())
            .catch(error => {
                console.error('[SW] Installation failed:', error);
            })
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys => {
            return Promise.all(
                keys.map(key => {
                    if (key !== APP_CACHE && key !== RESOURCE_CACHE && key !== PINNED_CACHE) {
                        console.log('[SW] Clearing old cache:', key);
                        return caches.delete(key);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});

async function cleanupResourceCache() {
    try {
        const cache = await caches.open(RESOURCE_CACHE);
        const requests = await cache.keys();

        if (requests.length <= MAX_RESOURCE_CACHE_SIZE) return;

        const entries = await Promise.all(
            requests.map(async request => {
                const response = await cache.match(request);
                const date = response?.headers.get('date');
                return { request, date: date ? new Date(date) : new Date(0) };
            })
        );

        entries.sort((a, b) => a.date - b.date);
        const toDelete = entries.slice(0, entries.length - MAX_RESOURCE_CACHE_SIZE);

        await Promise.all(toDelete.map(entry => cache.delete(entry.request)));
        console.log(`[SW] Cleaned up ${toDelete.length} old cached resources`);
    } catch (error) {
        console.error('[SW] Cache cleanup failed:', error);
    }
}

async function cacheOnDemandAsset(request) {
    if (!ON_DEMAND_ASSETS.some(asset => request.url.includes(asset))) return null;

    try {
        const response = await fetch(request);
        if (response.ok) {
            const cache = await caches.open(APP_CACHE);
            cache.put(request, response.clone());
        }
        return response;
    } catch (error) {
        console.warn('[SW] Failed to cache on-demand asset:', error);
        return null;
    }
}

self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);

    if (!url.protocol.startsWith('http')) return;

    if (event.request.method !== 'GET') return;

    if (url.pathname.startsWith('/cdn/') || url.pathname.startsWith('/resources/')) {
        event.respondWith(handleResourceRequest(event.request));
        return;
    }

    if (url.pathname === '/api/turn') return;

    if (url.pathname.startsWith('/api/') || url.pathname.endsWith('/resources.json')) {
        event.respondWith(handleApiRequest(event.request));
        return;
    }

    if (ON_DEMAND_ASSETS.some(asset => url.pathname.includes(asset))) {
        event.respondWith(
            caches.match(event.request)
                .then(cached => cached || cacheOnDemandAsset(event.request))
        );
        return;
    }

    event.respondWith(
        caches.match(event.request).then(cachedRes => {
            const fetchPromise = fetch(event.request).then(networkRes => {
                if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
                    const clone = networkRes.clone();
                    caches.open(APP_CACHE).then(cache => cache.put(event.request, clone));
                }
                return networkRes;
            }).catch(() => null);

            return cachedRes || fetchPromise;
        })
    );
});

async function handleApiRequest(request) {
    const cache = await caches.open(APP_CACHE);
    const url = new URL(request.url);

    if (url.pathname === '/api/list') {
        return handleStaleWhileRevalidate(request, cache);
    }

    try {
        const networkResponse = await fetch(request);
        if (networkResponse.status === 200) {
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    } catch (error) {
        console.log('[SW] API offline, falling back to cache');
        const cachedResponse = await cache.match(request);

        if (cachedResponse) {
            return cachedResponse;
        }

        if (url.pathname.endsWith('/resources.json')) {
            return new Response('[]', {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        }

        return new Response(JSON.stringify({ error: 'You are offline' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' }
        });
    }
}

async function handleStaleWhileRevalidate(request, cache) {
    const cachedResponse = await cache.match(request);

    const fetchPromise = fetch(request)
        .then(networkResponse => {
            if (networkResponse && networkResponse.status === 200) {
                cache.put(request, networkResponse.clone());
            }
            return networkResponse;
        })
        .catch(error => {
            console.log('[SW] Network fetch failed, cache remains stale');
            return null;
        });

    if (cachedResponse) {
        const cachedDate = cachedResponse.headers.get('date');
        const cacheAge = cachedDate ? Date.now() - new Date(cachedDate).getTime() : Infinity;
        const MAX_STALE_TIME = 5 * 60 * 1000;

        if (cacheAge < MAX_STALE_TIME) {
            fetchPromise.catch(() => {});
            return cachedResponse;
        }
    }

    try {
        const networkResponse = await fetchPromise;
        if (networkResponse) return networkResponse;
        if (cachedResponse) return cachedResponse;

        return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        });
    } catch (error) {
        if (cachedResponse) return cachedResponse;

        return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        });
    }
}

async function findCachedResource(request) {
    const pinnedCache = await caches.open(PINNED_CACHE);
    const pinned = await pinnedCache.match(request);
    if (pinned) return pinned;

    const resourceCache = await caches.open(RESOURCE_CACHE);
    return resourceCache.match(request);
}

async function handleResourceRequest(request) {
    const cachedResponse = await findCachedResource(request);

    if (cachedResponse) {
        if (request.headers.has('range')) {
            return handleRangeResponse(cachedResponse, request);
        }
        return cachedResponse;
    }

    try {
        const response = await fetch(request);

        if (Math.random() < 0.05) {
            cleanupResourceCache().catch(console.warn);
        }

        return response;
    } catch (error) {
        console.warn('[SW] Offline resource fetch failed:', request.url);
        return new Response('Offline - File not pinned', { status: 503 });
    }
}

let lastRangeSource = null;

async function readBlobFor(url, response) {
    if (lastRangeSource && lastRangeSource.url === url) {
        return lastRangeSource.blob;
    }
    const blob = await response.blob();
    lastRangeSource = { url, blob };
    return blob;
}

function parseByteRange(header, size) {
    const match = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim());
    if (!match) return null;

    const [, startText, endText] = match;
    if (startText === '' && endText === '') return null;

    let start;
    let end;

    if (startText === '') {
        const suffix = Number(endText);
        if (suffix === 0) return { unsatisfiable: true };
        start = Math.max(0, size - suffix);
        end = size - 1;
    } else {
        start = Number(startText);
        end = endText === '' ? size - 1 : Math.min(Number(endText), size - 1);
    }

    if (start >= size || start > end) return { unsatisfiable: true };

    return { start, end };
}

async function handleRangeResponse(response, request) {
    const blob = await readBlobFor(request.url, response);
    const range = parseByteRange(request.headers.get('range'), blob.size);

    if (!range) {
        return new Response(blob, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
        });
    }

    if (range.unsatisfiable) {
        return new Response('Requested range not satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${blob.size}` }
        });
    }

    const sliced = blob.slice(range.start, range.end + 1);
    const headers = new Headers(response.headers);
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${blob.size}`);
    headers.set('Content-Length', String(sliced.size));
    headers.set('Accept-Ranges', 'bytes');

    return new Response(sliced, {
        status: 206,
        statusText: 'Partial Content',
        headers: headers
    });
}
