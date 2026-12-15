import { verifyUploadToken } from '../_lib/auth.js';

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

        const { key, uploadId } = body || {};

        const auth = await verifyUploadToken(request, env, key, uploadId);
        if (!auth.ok) {
            return new Response(JSON.stringify({ error: auth.error }), {
                status: auth.status,
                headers: { "Content-Type": "application/json" }
            });
        }

        const multipartUpload = env.BUCKET.resumeMultipartUpload(key, uploadId);

        await multipartUpload.abort();

        return new Response(JSON.stringify({
            success: true,
            message: 'Upload aborted'
        }), {
            headers: { "Content-Type": "application/json" }
        });

    } catch (err) {
        console.error('Abort upload failed:', err);
        return new Response(JSON.stringify({
            error: 'Failed to abort upload'
        }), {
            status: 500,
            headers: { "Content-Type": "application/json" }
        });
    }
}
