// Small preview images for the library cards.
//
// A library card shows an image in a 56 px box. Loading the original (which can
// be tens of megabytes) makes the browser download and decode every pixel on
// the main thread, which is what makes the page janky. A thumbnail is a small
// WebP stored next to the original as "<key>.thumb.webp".

export const THUMB_SUFFIX = '.thumb.webp';
export const THUMB_WIDTH = 256;
// Images at or below this size are cheap enough to show directly.
export const SMALL_IMAGE_BYTES = 256 * 1024;
export const THUMB_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export function thumbKeyFor(key) {
    return `${key}${THUMB_SUFFIX}`;
}

export function needsThumbnail(resource) {
    return Boolean(
        resource
        && resource.type === 'image'
        && resource.isCloud
        && !resource.thumb
        && Number(resource.size) > SMALL_IMAGE_BYTES
        && thumbKeyFor(resource.id).length <= 255
    );
}

export function canThumbnail(file) {
    return Boolean(file)
        && THUMB_TYPES.includes(file.type)
        && Number(file.size) > SMALL_IMAGE_BYTES
        && typeof createImageBitmap === 'function';
}

// Returns a WebP Blob about THUMB_WIDTH wide, or null when this browser cannot
// make one. Never throws: a missing thumbnail must not fail an upload.
export async function createThumbnail(blob) {
    if (typeof createImageBitmap !== 'function') return null;

    let bitmap = null;
    try {
        // Asking the decoder for the reduced size means the full-resolution
        // image is never expanded into memory.
        bitmap = await createImageBitmap(blob, { resizeWidth: THUMB_WIDTH, resizeQuality: 'medium' });

        const canvas = typeof OffscreenCanvas === 'function'
            ? new OffscreenCanvas(bitmap.width, bitmap.height)
            : Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.drawImage(bitmap, 0, 0);

        const result = typeof canvas.convertToBlob === 'function'
            ? await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })
            : await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.8));

        // Browsers that cannot encode WebP silently return PNG.
        return result && result.type === 'image/webp' && result.size > 0 ? result : null;
    } catch (error) {
        console.warn('[Thumbnail] Could not create a thumbnail:', error);
        return null;
    } finally {
        bitmap?.close?.();
    }
}
