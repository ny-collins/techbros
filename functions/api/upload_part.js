import { verifyUploadToken } from '../_lib/auth.js';
import { MAX_PART_BYTES } from '../_lib/limits.js';

export async function onRequestPut({ request, env }) {
    try {
        const url = new URL(request.url);
        const key = url.searchParams.get('key');
        const uploadId = url.searchParams.get('uploadId');
        const partNumber = parseInt(url.searchParams.get('partNumber'));

        const auth = await verifyUploadToken(request, env, key, uploadId);
        if (!auth.ok) {
            return new Response(JSON.stringify({ error: auth.error }), {
                status: auth.status,
                headers: { "Content-Type": "application/json" }
            });
        }

        if (!partNumber || partNumber < 1 || partNumber > 10000) {
            return new Response(JSON.stringify({ error: 'Invalid parameters' }), {
                status: 400,
                headers: { "Content-Type": "application/json" }
            });
        }

        const declaredLength = Number(request.headers.get('Content-Length'));
        if (Number.isFinite(declaredLength) && declaredLength > MAX_PART_BYTES) {
            return new Response(JSON.stringify({ error: 'Part is too large' }), {
                status: 413,
                headers: { "Content-Type": "application/json" }
            });
        }

        const multipartUpload = env.BUCKET.resumeMultipartUpload(key, uploadId);

        const uploadedPart = await multipartUpload.uploadPart(partNumber, request.body);

        return new Response(JSON.stringify({
            partNumber: uploadedPart.partNumber,
            etag: uploadedPart.etag
        }), {
            headers: { "Content-Type": "application/json" }
        });

    } catch (err) {
        console.error('Part upload failed:', err);
        return new Response(JSON.stringify({
            error: 'Failed to upload part'
        }), {
            status: 500,
            headers: { "Content-Type": "application/json" }
        });
    }
}
