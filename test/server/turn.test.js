import { onRequestGet as turn } from '../../functions/api/turn.js';

const request = new Request('https://example.test/api/turn');
const env = { METERED_APP: 'techbros-demo', METERED_SECRET_KEY: 'metered-secret-value' };

function mockMetered(handler) {
    const calls = [];
    global.fetch = async (url, options) => {
        calls.push({ url: String(url), options });
        return handler(url, options);
    };
    return calls;
}

const credentialResponse = () => new Response(JSON.stringify({ username: 'user-1', password: 'pass-1' }), { status: 200 });

describe('GET /api/turn', () => {
    afterEach(() => { delete global.fetch; });

    test('answers 503 and never calls Metered when unconfigured', async () => {
        const calls = mockMetered(credentialResponse);
        expect((await turn({ request, env: {} })).status).toBe(503);
        expect((await turn({ request, env: { METERED_APP: 'ok', METERED_SECRET_KEY: '' } })).status).toBe(503);
        expect((await turn({ request, env: { METERED_APP: 'bad host/../x', METERED_SECRET_KEY: 's' } })).status).toBe(503);
        expect(calls).toHaveLength(0);
    });

    test('requests a 24 hour credential from the configured Metered app', async () => {
        const calls = mockMetered(credentialResponse);
        await turn({ request, env });
        expect(calls).toHaveLength(1);
        expect(new URL(calls[0].url).host).toBe('techbros-demo.metered.live');
        expect(new URL(calls[0].url).pathname).toBe('/api/v1/turn/credential');
        expect(JSON.parse(calls[0].options.body).expiryInSeconds).toBe(86400);
    });

    test('accepts the full metered.live domain as the app name', async () => {
        const calls = mockMetered(credentialResponse);
        await turn({ request, env: { ...env, METERED_APP: 'techbros-demo.metered.live' } });
        expect(new URL(calls[0].url).host).toBe('techbros-demo.metered.live');
    });

    test('returns TURN servers with the issued credential and is cacheable', async () => {
        mockMetered(credentialResponse);
        const response = await turn({ request, env });
        const body = await response.json();
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('public, max-age=21600');
        expect(body.iceServers).toHaveLength(4);
        for (const server of body.iceServers) {
            expect(/^turns?:standard\.relay\.metered\.ca:/.test(server.urls)).toBe(true);
            expect(server.username).toBe('user-1');
            expect(server.credential).toBe('pass-1');
        }
    });

    test('ignores whitespace around the stored secret', async () => {
        const calls = mockMetered(credentialResponse);
        await turn({ request, env: { ...env, METERED_SECRET_KEY: '  metered-secret-value\n' } });
        expect(new URL(calls[0].url).searchParams.get('secretKey')).toBe('metered-secret-value');
    });

    test('never includes the Metered secret in the response', async () => {
        mockMetered(credentialResponse);
        const text = await (await turn({ request, env })).text();
        expect(text.includes('metered-secret-value')).toBe(false);
    });

    test('answers 502 uncached when Metered fails or answers oddly', async () => {
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        for (const handler of [
            () => new Response('nope', { status: 500 }),
            () => new Response(JSON.stringify({ unexpected: true }), { status: 200 }),
            () => { throw new Error('network down'); }
        ]) {
            mockMetered(handler);
            const response = await turn({ request, env });
            expect(response.status).toBe(502);
            expect(response.headers.get('Cache-Control')).toBe('no-store');
        }
        expect(errorSpy).toHaveBeenCalledTimes(3);
        errorSpy.mockRestore();
    });
});
