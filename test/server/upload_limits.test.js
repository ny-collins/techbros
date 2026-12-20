import { checkUploadAuth, createUploadToken, MIN_SECRET_LENGTH } from '../../functions/_lib/auth.js';
import { MAX_UPLOAD_BYTES, MAX_PART_BYTES } from '../../functions/_lib/limits.js';
import { onRequestPost as initUpload } from '../../functions/api/upload_init.js';
import { onRequestPut as uploadPart } from '../../functions/api/upload_part.js';
import { onRequestPost as completeUpload } from '../../functions/api/upload_complete.js';

const SECRET = 'a-long-enough-secret-value';
const headersOf = (map) => ({ get: (name) => (name in map ? map[name] : null) });

describe('upload secret strength', () => {
    test('a secret shorter than the minimum disables uploads', async () => {
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const request = { headers: headersOf({ 'X-Custom-Auth': '1234' }) };
        const result = await checkUploadAuth(request, { UPLOAD_SECRET: '1234' });
        expect(result.ok).toBe(false);
        expect(result.status).toBe(503);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/shorter than/));
        errorSpy.mockRestore();
    });

    test('a secret of the minimum length is accepted', async () => {
        const secret = 'x'.repeat(MIN_SECRET_LENGTH);
        const request = { headers: headersOf({ 'X-Custom-Auth': secret }) };
        expect((await checkUploadAuth(request, { UPLOAD_SECRET: secret })).ok).toBe(true);
    });
});

describe('upload size limits', () => {
    test('the limits are 500 MiB per file and 16 MiB per part', () => {
        expect(MAX_UPLOAD_BYTES).toBe(500 * 1024 * 1024);
        expect(MAX_PART_BYTES).toBe(16 * 1024 * 1024);
    });

    test('init refuses a file larger than 500 MiB', async () => {
        const request = new Request('https://example.test/api/upload_init', {
            method: 'POST',
            headers: { 'X-Custom-Auth': SECRET },
            body: JSON.stringify({ filename: 'big.pdf', contentType: 'application/pdf', contentLength: MAX_UPLOAD_BYTES + 1 })
        });
        const response = await initUpload({ request, env: { UPLOAD_SECRET: SECRET, BUCKET: { head: async () => null } } });
        expect(response.status).toBe(400);
    });

    test('a part with a declared length above the cap is refused before R2 is touched', async () => {
        const token = await createUploadToken({ UPLOAD_SECRET: SECRET }, 'k.pdf', 'u1');
        let touched = false;
        const request = {
            url: 'https://example.test/api/upload_part?key=k.pdf&uploadId=u1&partNumber=1',
            headers: headersOf({ 'X-Upload-Token': token, 'Content-Length': String(MAX_PART_BYTES + 1) }),
            body: null
        };
        const env = { UPLOAD_SECRET: SECRET, BUCKET: { resumeMultipartUpload: () => { touched = true; } } };
        const response = await uploadPart({ request, env });
        expect(response.status).toBe(413);
        expect(touched).toBe(false);
    });

    test('completion deletes an object larger than the cap and answers 413', async () => {
        const token = await createUploadToken({ UPLOAD_SECRET: SECRET }, 'k.pdf', 'u1');
        const deleted = [];
        const env = {
            UPLOAD_SECRET: SECRET,
            BUCKET: {
                resumeMultipartUpload: () => ({ complete: async () => ({ key: 'k.pdf', size: MAX_UPLOAD_BYTES + 1, etag: 'e' }) }),
                delete: async (key) => { deleted.push(key); }
            }
        };
        const request = {
            headers: headersOf({ 'X-Upload-Token': token }),
            json: async () => ({ key: 'k.pdf', uploadId: 'u1', parts: [{ partNumber: 1, etag: 'e' }] })
        };
        const response = await completeUpload({ request, env });
        expect(response.status).toBe(413);
        expect(deleted).toEqual(['k.pdf']);
    });
});
