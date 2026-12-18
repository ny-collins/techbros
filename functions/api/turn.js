const CREDENTIAL_TTL_SECONDS = 24 * 60 * 60;
const CLIENT_CACHE_SECONDS = 6 * 60 * 60;
const DEFAULT_RELAY_HOST = 'standard.relay.metered.ca';

function json(body, status = 200, headers = {}) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers }
    });
}

function appName(value) {
    if (typeof value !== 'string') return null;
    const name = value.trim().toLowerCase().replace(/\.metered\.live$/, '');
    return /^[a-z0-9][a-z0-9-]{0,62}$/.test(name) ? name : null;
}

function relayHost(value) {
    if (typeof value === 'string' && /^[a-z0-9.-]+\.metered\.ca$/i.test(value.trim())) {
        return value.trim().toLowerCase();
    }
    return DEFAULT_RELAY_HOST;
}

function iceServersFor(host, username, credential) {
    return [
        `turn:${host}:80`,
        `turn:${host}:80?transport=tcp`,
        `turn:${host}:443`,
        `turns:${host}:443?transport=tcp`
    ].map(urls => ({ urls, username, credential }));
}

export async function onRequestGet({ request, env, waitUntil }) {
    const app = appName(env.METERED_APP);
    const secret = typeof env.METERED_SECRET_KEY === 'string' ? env.METERED_SECRET_KEY.trim() : '';
    if (!app || secret.length === 0) {
        return json({ error: 'TURN is not configured' }, 503, { 'Cache-Control': 'no-store' });
    }

    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const cacheKey = new Request(new URL('/api/turn', request.url).href);
    if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit) return hit;
    }

    let upstream;
    try {
        upstream = await fetch(`https://${app}.metered.live/api/v1/turn/credential?secretKey=${encodeURIComponent(secret)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ expiryInSeconds: CREDENTIAL_TTL_SECONDS, label: 'techbros-web' }),
            signal: AbortSignal.timeout(5000)
        });
    } catch (error) {
        console.error('TURN credential request failed:', error.name);
        return json({ error: 'TURN credentials unavailable' }, 502, { 'Cache-Control': 'no-store' });
    }

    if (!upstream.ok) {
        console.error('TURN credential request answered', upstream.status);
        return json({ error: 'TURN credentials unavailable' }, 502, { 'Cache-Control': 'no-store' });
    }

    let data;
    try {
        data = await upstream.json();
    } catch (error) {
        data = null;
    }
    if (typeof data?.username !== 'string' || typeof data?.password !== 'string') {
        console.error('TURN credential response had an unexpected shape');
        return json({ error: 'TURN credentials unavailable' }, 502, { 'Cache-Control': 'no-store' });
    }

    const response = json(
        { iceServers: iceServersFor(relayHost(env.METERED_RELAY_HOST), data.username, data.password) },
        200,
        { 'Cache-Control': `public, max-age=${CLIENT_CACHE_SECONDS}` }
    );

    if (cache) {
        const stored = cache.put(cacheKey, response.clone());
        if (typeof waitUntil === 'function') waitUntil(stored);
        else await stored;
    }
    return response;
}
