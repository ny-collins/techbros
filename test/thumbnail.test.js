import {
    SMALL_IMAGE_BYTES,
    canThumbnail,
    createThumbnail,
    needsThumbnail,
    thumbKeyFor
} from '../src/thumbnail.js';

const BIG = SMALL_IMAGE_BYTES + 1;

describe('thumbnail helpers', () => {
    afterEach(() => {
        delete global.createImageBitmap;
        delete global.OffscreenCanvas;
        jest.restoreAllMocks();
    });

    function stubBrowser({ outputType = 'image/webp', outputSize = 900 } = {}) {
        const bitmap = { width: 256, height: 171, close: jest.fn() };
        global.createImageBitmap = jest.fn(async () => bitmap);
        const drawImage = jest.fn();
        global.OffscreenCanvas = class {
            constructor(width, height) { this.width = width; this.height = height; }
            getContext() { return { drawImage }; }
            async convertToBlob(options) {
                this.options = options;
                return { type: outputType, size: outputSize };
            }
        };
        return { bitmap, drawImage };
    }

    test('names the sidecar after the original key', () => {
        expect(thumbKeyFor('photo.jpg')).toBe('photo.jpg.thumb.webp');
    });

    test('asks the decoder for the reduced size and returns a WebP', async () => {
        const { bitmap, drawImage } = stubBrowser();
        const source = { size: BIG, type: 'image/jpeg' };

        const result = await createThumbnail(source);

        expect(global.createImageBitmap).toHaveBeenCalledWith(source, expect.objectContaining({ resizeWidth: 256 }));
        expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
        expect(result.type).toBe('image/webp');
        expect(bitmap.close).toHaveBeenCalled();
    });

    test('returns null when the browser cannot encode WebP', async () => {
        stubBrowser({ outputType: 'image/png' });
        expect(await createThumbnail({ size: BIG })).toBeNull();
    });

    test('returns null instead of throwing when decoding fails', async () => {
        stubBrowser();
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        global.createImageBitmap = jest.fn(async () => { throw new Error('corrupt'); });
        expect(await createThumbnail({ size: BIG })).toBeNull();
    });

    test('returns null when createImageBitmap is unavailable', async () => {
        expect(await createThumbnail({ size: BIG })).toBeNull();
    });

    test('only large raster uploads get a thumbnail', () => {
        stubBrowser();
        expect(canThumbnail({ type: 'image/jpeg', size: BIG })).toBe(true);
        expect(canThumbnail({ type: 'image/jpeg', size: SMALL_IMAGE_BYTES })).toBe(false);
        expect(canThumbnail({ type: 'image/svg+xml', size: BIG })).toBe(false);
        expect(canThumbnail({ type: 'application/pdf', size: BIG })).toBe(false);
    });

    test('needsThumbnail selects large cloud images that have none', () => {
        const base = { id: 'a.jpg', type: 'image', isCloud: true, size: BIG };
        expect(needsThumbnail(base)).toBe(true);
        expect(needsThumbnail({ ...base, thumb: '/cdn/a.jpg.thumb.webp' })).toBe(false);
        expect(needsThumbnail({ ...base, size: 1000 })).toBe(false);
        expect(needsThumbnail({ ...base, isCloud: false })).toBe(false);
        expect(needsThumbnail({ ...base, type: 'pdf' })).toBe(false);
    });
});
