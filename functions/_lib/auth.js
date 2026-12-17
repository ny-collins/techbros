const encoder = new TextEncoder();
const decoder = new TextDecoder();
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
export const MIN_SECRET_LENGTH = 16;

async function sha256(text) {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

function toBase64Url(bytes) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
    const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

function signingKey(secret) {
    return crypto.subtle.importKey(
        'raw',
        encoder.encode('techbros-upload-token:' + secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign', 'verify']
    );
}

function notConfigured() {
    return { ok: false, status: 503, error: 'Uploads are not configured' };
}

function unauthorized() {
    return { ok: false, status: 401, error: 'Unauthorized' };
}

export async function checkUploadAuth(request, env) {
    const secret = env.UPLOAD_SECRET;
    if (typeof secret !== 'string' || secret.length === 0) {
        return notConfigured();
    }

    if (secret.length < MIN_SECRET_LENGTH) {
        console.error(`UPLOAD_SECRET is shorter than ${MIN_SECRET_LENGTH} characters; uploads are disabled until a longer secret is set.`);
        return notConfigured();
    }

    if (env.UPLOAD_LIMITER) {
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        const { success } = await env.UPLOAD_LIMITER.limit({ key: ip });
        if (!success) {
            return { ok: false, status: 429, error: 'Too many attempts. Try again in a minute.' };
        }
    }

    const provided = request.headers.get('X-Custom-Auth') || '';
    const [a, b] = await Promise.all([sha256(provided), sha256(secret)]);

    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];

    return diff === 0 ? { ok: true } : unauthorized();
}

export async function createUploadToken(env, key, uploadId, now = Date.now()) {
    const payloadBytes = encoder.encode(JSON.stringify({ k: key, u: uploadId, e: now + TOKEN_TTL_MS }));
    const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env.UPLOAD_SECRET), payloadBytes));
    return `${toBase64Url(payloadBytes)}.${toBase64Url(signature)}`;
}

export async function verifyUploadToken(request, env, key, uploadId, now = Date.now()) {
    const secret = env.UPLOAD_SECRET;
    if (typeof secret !== 'string' || secret.length === 0) {
        return notConfigured();
    }

    const [payloadPart, signaturePart] = (request.headers.get('X-Upload-Token') || '').split('.');
    if (!payloadPart || !signaturePart || !key || !uploadId) {
        return unauthorized();
    }

    try {
        const payloadBytes = fromBase64Url(payloadPart);
        const valid = await crypto.subtle.verify('HMAC', await signingKey(secret), fromBase64Url(signaturePart), payloadBytes);
        if (!valid) return unauthorized();

        const payload = JSON.parse(decoder.decode(payloadBytes));
        if (payload.k !== key || payload.u !== uploadId || typeof payload.e !== 'number' || payload.e < now) {
            return unauthorized();
        }

        return { ok: true };
    } catch (error) {
        return unauthorized();
    }
}
