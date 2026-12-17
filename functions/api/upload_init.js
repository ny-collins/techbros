import { checkUploadAuth, createUploadToken } from '../_lib/auth.js';
import { MAX_UPLOAD_BYTES } from '../_lib/limits.js';

const ALLOWED_MIME_TYPES = [
    'application/pdf', 'text/plain', 'text/markdown', 'text/html',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
    'audio/mpeg', 'audio/wav', 'audio/ogg', 'video/mp4', 'video/webm', 'video/ogg',
    'application/zip', 'application/x-zip-compressed'
];

function validateFile(filename, contentType, contentLength) {
    if (!filename || filename.length > 255) {
        return { valid: false, error: 'Invalid filename' };
    }

    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
        return { valid: false, error: 'Filename contains invalid characters' };
    }

    if (!contentType || !ALLOWED_MIME_TYPES.includes(contentType)) {
        return { valid: false, error: 'File type not allowed' };
    }

    if (!contentLength || contentLength < 1) {
        return { valid: false, error: 'File size required' };
    }

    if (contentLength > MAX_UPLOAD_BYTES) {
        return { valid: false, error: 'File size exceeds limit (500MB max)' };
    }

    return { valid: true };
}

export async function onRequestPost({ request, env }) {
    try {
        const auth = await checkUploadAuth(request, env);
        if (!auth.ok) {
            return new Response(JSON.stringify({ error: auth.error }), {
                status: auth.status,
                headers: { "Content-Type": "application/json" }
            });
        }

        const { filename, contentType, contentLength } = await request.json();

        const validation = validateFile(filename, contentType, contentLength);
        if (!validation.valid) {
            return new Response(JSON.stringify({ error: validation.error }), {
                status: 400,
                headers: { "Content-Type": "application/json" }
            });
        }

        const existing = await env.BUCKET.head(filename);
        if (existing) {
            return new Response(JSON.stringify({ error: 'A file with this name already exists. Rename it and try again.' }), {
                status: 409,
                headers: { "Content-Type": "application/json" }
            });
        }

        const multipartUpload = await env.BUCKET.createMultipartUpload(filename, {
            httpMetadata: {
                contentType: contentType,
                cacheControl: "public, max-age=31536000"
            }
        });

        const token = await createUploadToken(env, multipartUpload.key, multipartUpload.uploadId);

        return new Response(JSON.stringify({
            uploadId: multipartUpload.uploadId,
            key: multipartUpload.key,
            token
        }), {
            headers: { "Content-Type": "application/json" }
        });

    } catch (err) {
        console.error('Upload init failed:', err);
        return new Response(JSON.stringify({ error: 'Failed to initialize upload' }), {
            status: 500,
            headers: { "Content-Type": "application/json" }
        });
    }
}
