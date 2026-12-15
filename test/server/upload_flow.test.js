import { onRequestPost as initUpload } from '../../functions/api/upload_init.js';
import { onRequestPut as uploadPart } from '../../functions/api/upload_part.js';
import { onRequestPost as completeUpload } from '../../functions/api/upload_complete.js';
import { onRequestPost as abortUpload } from '../../functions/api/upload_abort.js';
import { onRequestPut as simpleUpload } from '../../functions/api/upload.js';
import { onRequestGet as listFiles } from '../../functions/api/list.js';

const target = new EventTarget();
global.window = Object.assign(target, { matchMedia: () => ({ matches: false }) });
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
global.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({}), body: { appendChild: () => {} } };
global.__APP_VERSION__ = '3.0.0';

const { store } = require('../../src/store.js');

const SECRET = 's3cret-passphrase';

function makeBucket(existing = []) {
    const objects = new Map(existing.map(key => [key, new Uint8Array(1)]));
    const uploads = new Map();
    let counter = 0;

    return {
        objects,
        uploads,
        async head(key) {
            return objects.has(key) ? { key } : null;
        },
        async put(key, body) {
            objects.set(key, new Uint8Array(await new Response(body).arrayBuffer()));
        },
        async createMultipartUpload(key) {
            const uploadId = `upload-${++counter}`;
            uploads.set(uploadId, { key, parts: new Map() });
            return { uploadId, key };
        },
        resumeMultipartUpload(key, uploadId) {
            const upload = uploads.get(uploadId);
            return {
                async uploadPart(partNumber, body) {
                    upload.parts.set(partNumber, new Uint8Array(await new Response(body).arrayBuffer()));
                    return { partNumber, etag: `etag-${partNumber}` };
                },
                async complete(parts) {
                    const chunks = [...parts].sort((a, b) => a.partNumber - b.partNumber).map(p => upload.parts.get(p.partNumber));
                    const all = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
                    let offset = 0;
                    for (const chunk of chunks) {
                        all.set(chunk, offset);
                        offset += chunk.length;
                    }
                    objects.set(upload.key, all);
                    uploads.delete(uploadId);
                    return { key: upload.key, size: all.length, etag: 'done' };
                },
                async abort() {
                    uploads.delete(uploadId);
                }
            };
        }
    };
}

function connectClientTo(bucket, extraEnv, calls) {
    const routes = {
        '/api/upload_init': initUpload,
        '/api/upload_part': uploadPart,
        '/api/upload_complete': completeUpload,
        '/api/upload_abort': abortUpload,
        '/api/upload': simpleUpload
    };

    global.fetch = async (url, options = {}) => {
        const parsed = new URL(url, 'https://example.test');
        const headers = new Headers(options.headers || {});
        calls.push({ path: parsed.pathname, headers: Object.fromEntries(headers.entries()) });

        const request = new Request(parsed, { method: options.method, headers, body: options.body, duplex: 'half' });
        return routes[parsed.pathname]({ request, env: { BUCKET: bucket, UPLOAD_SECRET: SECRET, ...extraEnv } });
    };
}

const initRequest = (name, extraHeaders = {}) => new Request('https://example.test/api/upload_init', {
    method: 'POST',
    headers: { 'X-Custom-Auth': SECRET, ...extraHeaders },
    body: JSON.stringify({ filename: name, contentType: 'application/pdf', contentLength: 1000 })
});

describe('Multipart upload, client and server together', () => {
    test('uploads a large file and the stored bytes match', async () => {
        const bucket = makeBucket();
        const calls = [];
        connectClientTo(bucket, {}, calls);

        const size = 13 * 1024 * 1024 + 123;
        const data = new Uint8Array(size).map((_, i) => (i * 7) % 251);
        const file = new File([data], 'Big Lecture.pdf', { type: 'application/pdf' });

        const resource = await store._multipartUpload(file, 'Big_Lecture.pdf', SECRET, () => {});
        const stored = bucket.objects.get('Big_Lecture.pdf');

        expect(stored).toBeDefined();
        expect(stored.length).toBe(size);
        expect(stored[0]).toBe(data[0]);
        expect(stored[6 * 1024 * 1024 + 5]).toBe(data[6 * 1024 * 1024 + 5]);
        expect(stored[size - 1]).toBe(data[size - 1]);
        expect(resource.id).toBe('Big_Lecture.pdf');
        expect(resource.title).toBe('Big Lecture');

        const init = calls.find(call => call.path === '/api/upload_init');
        const parts = calls.filter(call => call.path === '/api/upload_part');
        const complete = calls.find(call => call.path === '/api/upload_complete');

        expect(init.headers['x-custom-auth']).toBe(SECRET);
        expect(parts).toHaveLength(3);
        parts.forEach(call => {
            expect(call.headers['x-upload-token']).toBeTruthy();
            expect(call.headers['x-custom-auth']).toBeUndefined();
        });
        expect(complete.headers['x-upload-token']).toBeTruthy();
        expect(complete.headers['x-custom-auth']).toBeUndefined();
    });

    test('a wrong secret is refused at the first request', async () => {
        const bucket = makeBucket();
        const calls = [];
        connectClientTo(bucket, {}, calls);
        const file = new File([new Uint8Array(11 * 1024 * 1024)], 'x.pdf', { type: 'application/pdf' });

        await expect(store._multipartUpload(file, 'x.pdf', 'wrong', () => {})).rejects.toThrow('Unauthorized');

        expect(bucket.objects.size).toBe(0);
        expect(calls).toHaveLength(1);
    });

    test('the part endpoint no longer accepts the secret', async () => {
        const bucket = makeBucket();
        const request = new Request('https://example.test/api/upload_part?key=k.pdf&uploadId=u1&partNumber=1', {
            method: 'PUT',
            headers: { 'X-Custom-Auth': SECRET },
            body: 'x',
            duplex: 'half'
        });

        const response = await uploadPart({ request, env: { BUCKET: bucket, UPLOAD_SECRET: SECRET } });

        expect(response.status).toBe(401);
    });

    test('a token for one upload cannot abort another', async () => {
        const bucket = makeBucket();
        const env = { BUCKET: bucket, UPLOAD_SECRET: SECRET };
        const first = await (await initUpload({ request: initRequest('a.pdf'), env })).json();
        const second = await (await initUpload({ request: initRequest('b.pdf'), env })).json();

        const response = await abortUpload({
            request: new Request('https://example.test/api/upload_abort', {
                method: 'POST',
                headers: { 'X-Upload-Token': first.token },
                body: JSON.stringify({ key: 'b.pdf', uploadId: second.uploadId })
            }),
            env
        });

        expect(response.status).toBe(401);
        expect(bucket.uploads.has(second.uploadId)).toBe(true);
    });

    test('malformed bodies are rejected with 400', async () => {
        const env = { BUCKET: makeBucket(), UPLOAD_SECRET: SECRET };

        for (const handler of [completeUpload, abortUpload]) {
            const response = await handler({ request: new Request('https://example.test/x', { method: 'POST', body: 'not json' }), env });
            expect(response.status).toBe(400);
        }
    });
});

describe('Rate limiting the endpoints that accept the secret', () => {
    test('init answers 429 once the limiter refuses', async () => {
        let calls = 0;
        const env = {
            BUCKET: makeBucket(),
            UPLOAD_SECRET: SECRET,
            UPLOAD_LIMITER: { limit: async () => ({ success: ++calls <= 3 }) }
        };
        const statuses = [];

        for (let i = 0; i < 5; i++) {
            statuses.push((await initUpload({ request: initRequest(`f${i}.pdf`), env })).status);
        }

        expect(statuses).toEqual([200, 200, 200, 429, 429]);
    });

    test('the small-file endpoint is limited too, with a readable message', async () => {
        const request = {
            url: 'https://example.test/api/upload?filename=a.pdf',
            headers: { get: (name) => ({ 'X-Custom-Auth': SECRET, 'Content-Type': 'application/pdf', 'Content-Length': '10', 'CF-Connecting-IP': '9.9.9.9' }[name] ?? null) },
            body: 'x'
        };
        const env = { BUCKET: makeBucket(), UPLOAD_SECRET: SECRET, UPLOAD_LIMITER: { limit: async () => ({ success: false }) } };

        const response = await simpleUpload({ request, env });

        expect(response.status).toBe(429);
        expect(await response.text()).toMatch(/Too many attempts/);
    });

    test('the token endpoints never consult the limiter', async () => {
        const limit = jest.fn(async () => ({ success: true }));
        const bucket = makeBucket();
        const env = { BUCKET: bucket, UPLOAD_SECRET: SECRET };
        const started = await (await initUpload({ request: initRequest('t.pdf'), env })).json();

        await uploadPart({
            request: new Request(`https://example.test/api/upload_part?key=t.pdf&uploadId=${started.uploadId}&partNumber=1`, {
                method: 'PUT',
                headers: { 'X-Upload-Token': started.token },
                body: 'abc',
                duplex: 'half'
            }),
            env: { ...env, UPLOAD_LIMITER: { limit } }
        });

        expect(limit).not.toHaveBeenCalled();
    });

    test('without a limiter binding uploads still work', async () => {
        const response = await initUpload({ request: initRequest('plain.pdf'), env: { BUCKET: makeBucket(), UPLOAD_SECRET: SECRET } });

        expect(response.status).toBe(200);
    });
});

describe('Refusing to overwrite existing files', () => {
    test('multipart init answers 409 for an existing name and 200 for a new one', async () => {
        const env = { BUCKET: makeBucket(['exists.pdf']), UPLOAD_SECRET: SECRET };

        const taken = await initUpload({ request: initRequest('exists.pdf'), env });
        const fresh = await initUpload({ request: initRequest('fresh.pdf'), env });

        expect(taken.status).toBe(409);
        expect((await taken.json()).error).toMatch(/already exists/);
        expect(fresh.status).toBe(200);
    });

    test('the small-file endpoint answers 409 for an existing name', async () => {
        const makeRequest = (name, suffix) => ({
            url: `https://example.test/api/upload?filename=${name}`,
            headers: { get: (header) => ({ 'X-Custom-Auth': SECRET, 'Content-Type': 'application/pdf', 'Content-Length': '10', 'CF-Connecting-IP': `10.0.0.${suffix}` }[header] ?? null) },
            body: 'x'
        });
        const env = { BUCKET: makeBucket(['exists.pdf']), UPLOAD_SECRET: SECRET };

        const taken = await simpleUpload({ request: makeRequest('exists.pdf', 1), env });
        const fresh = await simpleUpload({ request: makeRequest('fresh.pdf', 2), env });

        expect(taken.status).toBe(409);
        expect(fresh.status).toBe(200);
    });
});

describe('Listing files', () => {
    const listWith = async (keys, pageSize = 1000) => {
        const objects = keys.map((key, i) => ({ key, size: 100 + i, uploaded: new Date(Date.UTC(2026, 10, 1, 12, 0, i)) }));
        let calls = 0;
        const bucket = {
            async list({ cursor } = {}) {
                calls++;
                const start = cursor ? Number(cursor) : 0;
                const next = start + pageSize;
                return { objects: objects.slice(start, next), truncated: next < objects.length, cursor: String(next) };
            }
        };
        const items = await (await listFiles({ env: { BUCKET: bucket } })).json();
        return { items, calls };
    };

    test('keeps inner dots, drops only the last extension, and leaves special characters alone', async () => {
        const { items } = await listWith(['Lecture_1.2_Intro.pdf', 'notes.final.v2.docx', 'Data_&_Algorithms.pdf', 'README']);
        const titles = Object.fromEntries(items.map(item => [item.id, item.title]));

        expect(titles['Lecture_1.2_Intro.pdf']).toBe('Lecture 1.2 Intro');
        expect(titles['notes.final.v2.docx']).toBe('notes.final.v2');
        expect(titles['Data_&_Algorithms.pdf']).toBe('Data & Algorithms');
        expect(titles['README']).toBe('README');
    });

    test('types office files by format and ignores extension case', async () => {
        const { items } = await listWith(['a.docx', 'b.PPTX', 'c.xlsx', 'd.PNG', 'e.PDF']);
        const types = Object.fromEntries(items.map(item => [item.id, item.type]));

        expect(types['a.docx']).toBe('word');
        expect(types['b.PPTX']).toBe('presentation');
        expect(types['c.xlsx']).toBe('spreadsheet');
        expect(types['d.PNG']).toBe('image');
        expect(types['e.PDF']).toBe('pdf');
    });

    test('attaches covers and hides the cover files themselves', async () => {
        const { items } = await listWith(['song.mp3', 'song.mp3.cover.jpg']);

        expect(items).toHaveLength(1);
        expect(items[0].cover).toBe('/cdn/song.mp3.cover.jpg');
    });

    test('reports an ISO date', async () => {
        const { items } = await listWith(['a.pdf']);

        expect(Number.isNaN(Date.parse(items[0].date))).toBe(false);
    });

    test('reads every page of a long listing', async () => {
        const keys = Array.from({ length: 2500 }, (_, i) => `file_${i}.pdf`);
        const { items, calls } = await listWith(keys, 1000);

        expect(items).toHaveLength(2500);
        expect(calls).toBe(3);
    });
});
