function decodeKey(pathname) {
    try {
        return decodeURIComponent(pathname.slice('/cdn/'.length));
    } catch (error) {
        return null;
    }
}

function parseRange(header) {
    if (!header) return null;

    const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!match) return null;

    const [, startText, endText] = match;
    if (startText === '' && endText === '') return null;

    if (startText === '') {
        const suffix = Number(endText);
        return suffix > 0 ? { suffix } : null;
    }

    const offset = Number(startText);
    if (endText === '') return { offset };

    const last = Number(endText);
    if (last < offset) return null;

    return { offset, length: last - offset + 1 };
}

function baseHeaders(object) {
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('etag', object.httpEtag);
    headers.set('Cache-Control', 'public, max-age=31536000');
    headers.set('Accept-Ranges', 'bytes');
    headers.set('X-Content-Type-Options', 'nosniff');

    const type = headers.get('Content-Type') || '';
    if (type.startsWith('text/html') || type.startsWith('image/svg')) {
        headers.set('Content-Security-Policy', 'sandbox');
    }

    return headers;
}

function resolveRange(range, size) {
    let start;
    let end;

    if (range.suffix !== undefined) {
        start = Math.max(0, size - range.suffix);
        end = size - 1;
    } else {
        start = range.offset;
        end = range.length === undefined ? size - 1 : Math.min(range.offset + range.length - 1, size - 1);
    }

    return { start, end };
}

export async function onRequestGet({ request, env }) {
    const key = decodeKey(new URL(request.url).pathname);
    if (!key) {
        return new Response('Not Found', { status: 404 });
    }

    const range = parseRange(request.headers.get('Range'));
    const options = { onlyIf: request.headers };
    if (range) options.range = range;

    let object;
    try {
        object = await env.BUCKET.get(key, options);
    } catch (error) {
        if (range) {
            const head = await env.BUCKET.head(key);
            if (head === null) {
                return new Response('Not Found', { status: 404 });
            }
            if (range.offset !== undefined && range.offset >= head.size) {
                return new Response('Requested range not satisfiable', {
                    status: 416,
                    headers: { 'Content-Range': `bytes */${head.size}` }
                });
            }
        }
        throw error;
    }

    if (object === null) {
        return new Response('Not Found', { status: 404 });
    }

    const headers = baseHeaders(object);

    if (!('body' in object)) {
        return new Response(null, { status: 304, headers });
    }

    if (!range) {
        headers.set('Content-Length', String(object.size));
        return new Response(object.body, { headers });
    }

    const { start, end } = resolveRange(range, object.size);
    headers.set('Content-Range', `bytes ${start}-${end}/${object.size}`);
    headers.set('Content-Length', String(end - start + 1));

    return new Response(object.body, { status: 206, headers });
}

export async function onRequestHead({ request, env }) {
    const key = decodeKey(new URL(request.url).pathname);
    if (!key) {
        return new Response(null, { status: 404 });
    }

    const object = await env.BUCKET.head(key);
    if (object === null) {
        return new Response(null, { status: 404 });
    }

    const headers = baseHeaders(object);
    headers.set('Content-Length', String(object.size));

    return new Response(null, { headers });
}
