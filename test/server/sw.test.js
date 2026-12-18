import fs from 'fs';
import path from 'path';

const code = fs.readFileSync(path.join(process.cwd(), 'public', 'sw.js'), 'utf8');

let offline;
let listeners;

function startWorker() {
    listeners = {};
    const self = { addEventListener: (type, fn) => { listeners[type] = fn; }, skipWaiting: () => {}, clients: { claim: () => {} } };
    const caches = {
        open: async () => ({ match: async () => undefined, put: async () => {}, keys: async () => [], delete: async () => true }),
        match: async () => undefined,
        keys: async () => [],
        delete: async () => true
    };
    const fetchStub = async () => {
        if (offline) throw new TypeError('offline');
        return new Response('ok');
    };
    new Function('self', 'caches', 'fetch', code)(self, caches, fetchStub);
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
});
