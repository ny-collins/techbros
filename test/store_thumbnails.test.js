import { store } from '../src/store.js';
import { SMALL_IMAGE_BYTES } from '../src/thumbnail.js';

const BIG = SMALL_IMAGE_BYTES + 10;

function respond(status, body = '') {
    return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => body,
        json: async () => ({ key: 'photo.jpg' }),
        blob: async () => ({ size: BIG, type: 'image/jpeg' })
    };
}

describe('thumbnails in the store', () => {
    let puts;
    let putStatuses;

    beforeEach(() => {
        puts = [];
        putStatuses = [];
        global.createImageBitmap = jest.fn(async () => ({ width: 256, height: 170, close() {} }));
        global.OffscreenCanvas = class {
            getContext() { return { drawImage() {} }; }
            async convertToBlob() { return { type: 'image/webp', size: 800 }; }
        };
        store.state = { ...store.state, resources: [] };
        store._thumbnailRateWait = 0;

        global.fetch = jest.fn(async (url, options = {}) => {
            if (options.method === 'PUT') {
                puts.push({ url: String(url), type: options.headers['Content-Type'], auth: options.headers['X-Custom-Auth'] });
                return respond(putStatuses.length ? putStatuses.shift() : 200);
            }
            return respond(200);
        });
    });

    afterEach(() => {
        delete global.createImageBitmap;
        delete global.OffscreenCanvas;
        delete store._thumbnailRateWait;
        jest.restoreAllMocks();
    });

    const image = (name = 'photo.jpg', size = BIG) => ({ name, size, type: 'image/jpeg', lastModified: 1 });

    test('a large image upload also stores a thumbnail beside it', async () => {
        const resource = await store.uploadResource(image(), 'pin', () => {});

        expect(puts.map(p => p.url)).toEqual([
            '/api/upload?filename=photo.jpg',
            '/api/upload?filename=photo.jpg.thumb.webp'
        ]);
        expect(puts[1].type).toBe('image/webp');
        expect(puts[1].auth).toBe('pin');
        expect(resource.thumb).toBe('/cdn/photo.jpg.thumb.webp');
    });

    test('a failed thumbnail does not fail the upload', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        putStatuses = [200, 500];

        const resource = await store.uploadResource(image(), 'pin', () => {});

        expect(resource.id).toBe('photo.jpg');
        expect(resource.thumb).toBeUndefined();
    });

    test('a small image gets no thumbnail', async () => {
        await store.uploadResource(image('tiny.png', 1000), 'pin', () => {});
        expect(puts).toHaveLength(1);
    });

    describe('generateThumbnails', () => {
        const cloudImage = (id, extra = {}) => ({
            id, type: 'image', isCloud: true, size: BIG, url: `/cdn/${id}`, ...extra
        });

        test('creates thumbnails only for images that need one', async () => {
            store.state.resources = [
                cloudImage('a.jpg'),
                cloudImage('b.jpg', { thumb: '/cdn/b.jpg.thumb.webp' }),
                cloudImage('c.jpg', { size: 500 }),
                { id: 'd.pdf', type: 'pdf', isCloud: true, size: BIG, url: '/cdn/d.pdf' }
            ];
            const progress = jest.fn();

            const summary = await store.generateThumbnails('pin', progress);

            expect(summary).toEqual({ done: 1, failed: 0, total: 1 });
            expect(puts.map(p => p.url)).toEqual(['/api/upload?filename=a.jpg.thumb.webp']);
            expect(store.state.resources[0].thumb).toBe('/cdn/a.jpg.thumb.webp');
            expect(progress).toHaveBeenLastCalledWith({ done: 1, failed: 0, total: 1 });
        });

        test('waits and retries once when the upload endpoint answers 429', async () => {
            store.state.resources = [cloudImage('a.jpg')];
            putStatuses = [429, 200];

            const summary = await store.generateThumbnails('pin');

            expect(summary.done).toBe(1);
            expect(puts).toHaveLength(2);
        });

        test('counts an unreadable image as skipped and carries on', async () => {
            jest.spyOn(console, 'warn').mockImplementation(() => {});
            store.state.resources = [cloudImage('a.jpg'), cloudImage('b.jpg')];
            const original = global.fetch;
            global.fetch = jest.fn(async (url, options) => (
                String(url) === '/cdn/a.jpg' ? respond(404) : original(url, options)
            ));

            const summary = await store.generateThumbnails('pin');

            expect(summary).toEqual({ done: 1, failed: 1, total: 2 });
        });

        test('stops at once when the secret is wrong', async () => {
            store.state.resources = [cloudImage('a.jpg'), cloudImage('b.jpg')];
            putStatuses = [401];

            await expect(store.generateThumbnails('bad')).rejects.toMatchObject({ status: 401 });
            expect(puts).toHaveLength(1);
        });
    });
});
