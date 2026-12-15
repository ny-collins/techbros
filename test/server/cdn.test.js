import { onRequestGet, onRequestHead } from '../../functions/cdn/[[path]].js';

const FILES = {
    'video.mp4': { bytes: new Uint8Array(1000).map((_, i) => i % 251), type: 'video/mp4', etag: '"abc123"' },
    'my notes.pdf': { bytes: new Uint8Array(50).fill(7), type: 'application/pdf', etag: '"pdf1"' },
    'page.html': { bytes: new TextEncoder().encode('<h1>x</h1>'), type: 'text/html', etag: '"h1"' }
};

function describeObject(key, file, withBody, range) {
    const size = file.bytes.length;
    const base = {
        key,
        size,
        httpEtag: file.etag,
        writeHttpMetadata(headers) {
            headers.set('Content-Type', file.type);
        }
    };

    if (!withBody) return base;

    let slice = file.bytes;
    if (range) {
        let start;
        let end;
        if (range.suffix !== undefined) {
            start = Math.max(0, size - range.suffix);
            end = size;
        } else {
            start = range.offset;
            end = range.length === undefined ? size : Math.min(size, range.offset + range.length);
        }
        if (start >= size) throw new Error('The requested range is not satisfiable (10039)');
        slice = file.bytes.slice(start, end);
    }

    return { ...base, body: new Response(slice).body };
}

const env = {
    BUCKET: {
        async get(key, options = {}) {
            const file = FILES[key];
            if (!file) return null;
            const ifNoneMatch = options.onlyIf && options.onlyIf.get('If-None-Match');
            if (ifNoneMatch && ifNoneMatch === file.etag) return describeObject(key, file, false);
            return describeObject(key, file, true, options.range);
        },
        async head(key) {
            const file = FILES[key];
            return file ? describeObject(key, file, false) : null;
        }
    }
};

const call = (path, headers = {}, handler = onRequestGet) =>
    handler({ request: new Request(`https://example.test${path}`, { headers }), env });

const bytesOf = async (response) => new Uint8Array(await response.arrayBuffer());

describe('/cdn full responses', () => {
    test('serves the whole file with range and safety headers', async () => {
        const response = await call('/cdn/video.mp4');

        expect(response.status).toBe(200);
        expect(response.headers.get('Accept-Ranges')).toBe('bytes');
        expect(response.headers.get('Content-Length')).toBe('1000');
        expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
        expect(await bytesOf(response)).toHaveLength(1000);
    });

    test('decodes encoded names', async () => {
        const response = await call('/cdn/my%20notes.pdf');

        expect(response.status).toBe(200);
        expect(await bytesOf(response)).toHaveLength(50);
    });

    test('sandboxes html but not media', async () => {
        expect((await call('/cdn/page.html')).headers.get('Content-Security-Policy')).toBe('sandbox');
        expect((await call('/cdn/video.mp4')).headers.get('Content-Security-Policy')).toBeNull();
    });
});

describe('/cdn range requests', () => {
    test('returns a partial response for a closed range', async () => {
        const response = await call('/cdn/video.mp4', { Range: 'bytes=100-199' });
        const body = await bytesOf(response);

        expect(response.status).toBe(206);
        expect(response.headers.get('Content-Range')).toBe('bytes 100-199/1000');
        expect(response.headers.get('Content-Length')).toBe('100');
        expect(body[0]).toBe(100 % 251);
        expect(body[99]).toBe(199 % 251);
    });

    test('supports open-ended, suffix and over-long ranges', async () => {
        const open = await call('/cdn/video.mp4', { Range: 'bytes=900-' });
        const suffix = await call('/cdn/video.mp4', { Range: 'bytes=-50' });
        const overlong = await call('/cdn/video.mp4', { Range: 'bytes=990-5000' });

        expect(open.headers.get('Content-Range')).toBe('bytes 900-999/1000');
        expect(await bytesOf(open)).toHaveLength(100);
        expect(suffix.headers.get('Content-Range')).toBe('bytes 950-999/1000');
        expect(await bytesOf(suffix)).toHaveLength(50);
        expect(overlong.headers.get('Content-Range')).toBe('bytes 990-999/1000');
        expect(await bytesOf(overlong)).toHaveLength(10);
    });

    test('answers 416 with the size when the start is beyond the file', async () => {
        const response = await call('/cdn/video.mp4', { Range: 'bytes=5000-6000' });

        expect(response.status).toBe(416);
        expect(response.headers.get('Content-Range')).toBe('bytes */1000');
    });

    test('ignores multi-range, malformed and reversed ranges', async () => {
        for (const range of ['bytes=0-1,5-6', 'garbage', 'bytes=10-5']) {
            const response = await call('/cdn/video.mp4', { Range: range });
            expect(response.status).toBe(200);
            expect(await bytesOf(response)).toHaveLength(1000);
        }
    });
});

describe('/cdn conditional requests and errors', () => {
    test('answers 304 when the etag matches and 200 when it does not', async () => {
        const match = await call('/cdn/video.mp4', { 'If-None-Match': '"abc123"' });
        const other = await call('/cdn/video.mp4', { 'If-None-Match': '"other"' });

        expect(match.status).toBe(304);
        expect(match.headers.get('etag')).toBe('"abc123"');
        expect(await bytesOf(match)).toHaveLength(0);
        expect(other.status).toBe(200);
    });

    test('answers 404 for missing names, malformed encoding and an empty name', async () => {
        expect((await call('/cdn/missing.mp4')).status).toBe(404);
        expect((await call('/cdn/missing.mp4', { Range: 'bytes=5000-6000' })).status).toBe(404);
        expect((await call('/cdn/%E0%A4%A')).status).toBe(404);
        expect((await call('/cdn/')).status).toBe(404);
    });
});

describe('/cdn HEAD requests', () => {
    test('returns the size and headers without a body', async () => {
        const response = await call('/cdn/video.mp4', {}, onRequestHead);

        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Length')).toBe('1000');
        expect(await bytesOf(response)).toHaveLength(0);
    });

    test('answers 404 for a missing file', async () => {
        expect((await call('/cdn/missing.mp4', {}, onRequestHead)).status).toBe(404);
    });
});
