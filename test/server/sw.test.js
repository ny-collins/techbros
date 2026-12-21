import fs from 'fs';
import path from 'path';

const code = fs.readFileSync(path.join(process.cwd(), 'public', 'sw.js'), 'utf8');

let offline;
let listeners;

let added;

function startWorker(failFor) {
    listeners = {};
    added = [];
    const self = { addEventListener: (type, fn) => { listeners[type] = fn; }, skipWaiting: () => {}, clients: { claim: () => {} } };
    const cache = {
        match: async () => undefined,
        put: async () => {},
        keys: async () => [],
        delete: async () => true,
        add: async (url) => {
            if (failFor && url.includes(failFor)) throw new TypeError('network error');
            added.push(url);
        },
        addAll: async (urls) => {
            if (failFor && urls.some(u => u.includes(failFor))) throw new TypeError('network error');
            added.push(...urls);
        }
    };
    const caches = {
        open: async () => cache,
        match: async () => undefined,
        keys: async () => [],
        delete: async () => true
    };
    const fetchStub = async () => {
        if (offline) throw new TypeError('offline');
        return new Response('ok');
    };
    const quiet = { log() {}, info() {}, warn() {}, error() {} };
    new Function('self', 'caches', 'fetch', 'console', code)(self, caches, fetchStub, quiet);
}

function dispatch(method, url) {
    let responded = null;
    const event = {
        request: { method, url: 'https://example.test' + url, headers: new Headers() },
        respondWith: (value) => { responded = Promise.resolve(value); }
    };
    listeners.fetch(event);
    return responded;
}

describe('service worker request handling', () => {
    beforeEach(() => {
        offline = true;
        startWorker();
    });

    test('does not intercept uploads or any other non-GET request', () => {
        expect(dispatch('POST', '/api/upload_init')).toBe(null);
        expect(dispatch('PUT', '/api/upload_part?key=a.pdf&uploadId=u&partNumber=1')).toBe(null);
        expect(dispatch('POST', '/api/upload_complete')).toBe(null);
        expect(dispatch('PUT', '/api/upload?filename=a.pdf')).toBe(null);
    });

    test('leaves /api/turn to the network', () => {
        expect(dispatch('GET', '/api/turn')).toBe(null);
    });

    test('answers 503, not an empty 200, for an offline API request that is not the catalogue', async () => {
        const response = await dispatch('GET', '/api/anything-else');
        expect(response.status).toBe(503);
    });

    test('keeps an empty catalogue for an offline resources.json', async () => {
        const response = await dispatch('GET', '/resources.json');
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('[]');
    });

    test('offline /api/list with nothing cached gives an empty list', async () => {
        const response = await dispatch('GET', '/api/list');
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('[]');
    });

    test('keeps installing and caches the other optional assets when one cannot be fetched', async () => {
        startWorker('pdf.worker');
        let installing;
        listeners.install({ waitUntil: (p) => { installing = p; } });
        await installing;
        expect(added).toContain('/resources.json');
        expect(added).toContain('/vendor/phosphor/Phosphor.woff2');
        expect(added).not.toContain('/vendor/peerjs.min.js');
        expect(added).not.toContain('/vendor/pdf.worker.min.js');
    });

    test('precaches the PDF worker and the icon font so they work offline after one online load', async () => {
        startWorker();
        let installing;
        listeners.install({ waitUntil: (p) => { installing = p; } });
        await installing;
        expect(added).toContain('/vendor/pdf.worker.min.js');
        expect(added).toContain('/vendor/phosphor/Phosphor.woff2');
        expect(added).not.toContain('/vendor/phosphor/Phosphor-Duotone.woff2');
    });
});
