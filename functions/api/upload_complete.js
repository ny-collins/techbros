import { verifyUploadToken } from '../_lib/auth.js';
import { MAX_UPLOAD_BYTES } from '../_lib/limits.js';

export async function onRequestPost({ request, env }) {
    try {
        let body;
        try {
            body = await request.json();
        } catch (error) {
            return new Response(JSON.stringify({ error: 'Invalid parameters' }), {
                status: 400,
                headers: { "Content-Type": "application/json" }
            });
        }

        const { key, uploadId, parts } = body || {};

        const auth = await verifyUploadToken(request, env, key, uploadId);
        if (!auth.ok) {
            return new Response(JSON.stringify({ error: auth.error }), {
                status: auth.status,
                headers: { "Content-Type": "application/json" }
            });
        }

        if (!Array.isArray(parts) || parts.length === 0) {
            return new Response(JSON.stringify({ error: 'Invalid parameters' }), {
                status: 400,
                headers: { "Content-Type": "application/json" }
            });
        }

        for (const part of parts) {
            if (!part.partNumber || !part.etag || part.partNumber < 1) {
                return new Response(JSON.stringify({ error: 'Invalid part data' }), {
                    status: 400,
                    headers: { "Content-Type": "application/json" }
                });
            }
        }

        const multipartUpload = env.BUCKET.resumeMultipartUpload(key, uploadId);

        const object = await multipartUpload.complete(parts);

        if (object.size > MAX_UPLOAD_BYTES) {
            await env.BUCKET.delete(object.key);
            return new Response(JSON.stringify({ error: 'File size exceeds limit (500MB max)' }), {
                status: 413,
                headers: { "Content-Type": "application/json" }
            });
        }

        return new Response(JSON.stringify({
            success: true,
            key: object.key,
            size: object.size,
            etag: object.etag
        }), {
            headers: { "Content-Type": "application/json" }
        });

    } catch (err) {
        console.error('Complete upload failed:', err);
        return new Response(JSON.stringify({
            error: 'Failed to complete upload'
        }), {
            status: 500,
            headers: { "Content-Type": "application/json" }
        });
    }
}
