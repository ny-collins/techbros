import { checkUploadAuth, createUploadToken, verifyUploadToken } from '../../functions/_lib/auth.js';

const SECRET = 's3cret-passphrase';
const env = { UPLOAD_SECRET: SECRET };

const requestWith = (headers) => ({
    headers: { get: (name) => (name in headers ? headers[name] : null) }
});

describe('checkUploadAuth', () => {
    test('refuses all uploads when UPLOAD_SECRET is not configured', async () => {
        expect((await checkUploadAuth(requestWith({ 'X-Custom-Auth': '1234' }), {})).status).toBe(503);
        expect((await checkUploadAuth(requestWith({ 'X-Custom-Auth': '1234' }), { UPLOAD_SECRET: '' })).status).toBe(503);
    });

    test('accepts the configured secret', async () => {
        expect((await checkUploadAuth(requestWith({ 'X-Custom-Auth': SECRET }), env)).ok).toBe(true);
    });

    test('rejects wrong, partial and missing secrets with 401', async () => {
        for (const attempt of ['nope', 's3c', `${SECRET} `, null]) {
            const headers = attempt === null ? {} : { 'X-Custom-Auth': attempt };
            const result = await checkUploadAuth(requestWith(headers), env);
            expect(result.ok).toBe(false);
            expect(result.status).toBe(401);
        }
    });

    test('answers 429 once the limiter refuses', async () => {
        let calls = 0;
        const limited = { ...env, UPLOAD_LIMITER: { limit: async () => ({ success: ++calls <= 2 }) } };
        const request = requestWith({ 'X-Custom-Auth': SECRET });

        expect((await checkUploadAuth(request, limited)).ok).toBe(true);
        expect((await checkUploadAuth(request, limited)).ok).toBe(true);
        const refused = await checkUploadAuth(request, limited);

        expect(refused.ok).toBe(false);
        expect(refused.status).toBe(429);
    });

    test('keys the limiter by the client address', async () => {
        const seen = [];
        const limited = { ...env, UPLOAD_LIMITER: { limit: async ({ key }) => { seen.push(key); return { success: true }; } } };

        await checkUploadAuth(requestWith({ 'X-Custom-Auth': SECRET, 'CF-Connecting-IP': '1.2.3.4' }), limited);

        expect(seen).toEqual(['1.2.3.4']);
    });

    test('reports a missing secret before consulting the limiter', async () => {
        const limit = jest.fn(async () => ({ success: true }));

        const result = await checkUploadAuth(requestWith({}), { UPLOAD_LIMITER: { limit } });

        expect(result.status).toBe(503);
        expect(limit).not.toHaveBeenCalled();
    });
});

describe('upload tokens', () => {
    test('a fresh token verifies for its own upload', async () => {
        const token = await createUploadToken(env, 'k.pdf', 'u1');
        const result = await verifyUploadToken(requestWith({ 'X-Upload-Token': token }), env, 'k.pdf', 'u1');

        expect(result.ok).toBe(true);
    });

    test('a token is refused for a different upload id or key', async () => {
        const token = await createUploadToken(env, 'k.pdf', 'u1');
        const request = requestWith({ 'X-Upload-Token': token });

        expect((await verifyUploadToken(request, env, 'k.pdf', 'u2')).status).toBe(401);
        expect((await verifyUploadToken(request, env, 'other.pdf', 'u1')).status).toBe(401);
    });

    test('a tampered signature or edited payload is refused', async () => {
        const token = await createUploadToken(env, 'k.pdf', 'u1');
        const [payload, signature] = token.split('.');
        const flipped = `${payload}.${signature.slice(0, -2)}${signature.endsWith('AA') ? 'BB' : 'AA'}`;
        const forgedPayload = Buffer.from(JSON.stringify({ k: 'k.pdf', u: 'u1', e: Date.now() + 1e9 })).toString('base64url');

        expect((await verifyUploadToken(requestWith({ 'X-Upload-Token': flipped }), env, 'k.pdf', 'u1')).status).toBe(401);
        expect((await verifyUploadToken(requestWith({ 'X-Upload-Token': `${forgedPayload}.${signature}` }), env, 'k.pdf', 'u1')).status).toBe(401);
    });

    test('a token older than six hours is refused and a younger one is accepted', async () => {
        const hours = (n) => Date.now() - n * 3600 * 1000;
        const expired = await createUploadToken(env, 'k.pdf', 'u1', hours(7));
        const young = await createUploadToken(env, 'k.pdf', 'u1', hours(5));

        expect((await verifyUploadToken(requestWith({ 'X-Upload-Token': expired }), env, 'k.pdf', 'u1')).status).toBe(401);
        expect((await verifyUploadToken(requestWith({ 'X-Upload-Token': young }), env, 'k.pdf', 'u1')).ok).toBe(true);
    });

    test('rotating the secret invalidates existing tokens', async () => {
        const token = await createUploadToken(env, 'k.pdf', 'u1');

        const result = await verifyUploadToken(requestWith({ 'X-Upload-Token': token }), { UPLOAD_SECRET: 'rotated' }, 'k.pdf', 'u1');

        expect(result.status).toBe(401);
    });

    test('missing and malformed tokens are refused without throwing', async () => {
        for (const value of [undefined, 'abc', '%%%.@@@', '.', 'a.b.c']) {
            const headers = value === undefined ? {} : { 'X-Upload-Token': value };
            expect((await verifyUploadToken(requestWith(headers), env, 'k.pdf', 'u1')).status).toBe(401);
        }
    });

    test('an unconfigured secret answers 503', async () => {
        const result = await verifyUploadToken(requestWith({}), {}, 'k.pdf', 'u1');

        expect(result.status).toBe(503);
    });
});
