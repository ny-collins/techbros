import { store } from '../src/store.js';
import { library } from '../src/ui/library.js';
import { common } from '../src/ui/common.js';
import { SMALL_IMAGE_BYTES } from '../src/thumbnail.js';

const file = (name, size = 1000) => ({ name, size, type: 'application/pdf', lastModified: 1 });
const failure = (status, message = 'refused') => Object.assign(new Error(message), { status });

describe('batch upload in the library', () => {
    let toast;

    beforeEach(() => {
        document.body.innerHTML = '';
        toast = jest.spyOn(common, 'showToast').mockImplementation(() => {});
        jest.spyOn(library, 'requestPin').mockResolvedValue('pin');
        jest.spyOn(library, 'renderHome').mockImplementation(() => {});
        jest.spyOn(library, '_showUploadSuccess').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
        jest.spyOn(store, 'hasResource').mockReturnValue(false);
        jest.spyOn(store, 'uploadResource').mockResolvedValue({ id: 'x' });
        library._uploadRateWait = 0;
    });

    afterEach(() => {
        delete library._uploadRateWait;
        jest.restoreAllMocks();
        document.body.innerHTML = '';
    });

    const uploaded = () => store.uploadResource.mock.calls.map(call => call[0].name);

    test('the file picker accepts several files', () => {
        library._bindUpload();
        expect(library.elements.fileInput.multiple).toBe(true);
    });

    test('uploads files one after another and reports once', async () => {
        await library._uploadFiles([file('a.pdf'), file('b.pdf'), file('c.pdf')]);

        expect(uploaded()).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
        expect(store.uploadResource.mock.calls[0][3]).toEqual({ patientThumbnail: true });
        expect(library.renderHome).toHaveBeenCalledTimes(1);
        expect(toast).toHaveBeenCalledTimes(1);
        expect(toast).toHaveBeenCalledWith('Uploaded 3 of 3 files', 'success', 8000);
        expect(document.querySelector('.upload-progress-modal')).toBeNull();
    });

    test('labels each file with its place in the batch', async () => {
        let label;
        store.uploadResource.mockImplementation(async () => {
            label = document.querySelector('.upload-filename').textContent;
            return { id: 'x' };
        });

        await library._uploadFiles([file('a.pdf'), file('b.pdf')]);

        expect(label).toBe('(2 of 2) b.pdf');
    });

    test('skips files that are already in the library', async () => {
        store.hasResource.mockImplementation(f => f.name === 'b.pdf');

        await library._uploadFiles([file('a.pdf'), file('b.pdf')]);

        expect(uploaded()).toEqual(['a.pdf']);
        expect(toast.mock.calls[0][0]).toBe('Uploaded 1 of 2 files, 1 already in the library');
    });

    test('carries on after a file the server refuses', async () => {
        store.uploadResource
            .mockResolvedValueOnce({ id: 'a' })
            .mockRejectedValueOnce(failure(409, 'A file with this name already exists.'))
            .mockResolvedValueOnce({ id: 'c' });

        await library._uploadFiles([file('a.pdf'), file('b.pdf'), file('c.pdf')]);

        expect(uploaded()).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
        const [message, type] = toast.mock.calls[0];
        expect(type).toBe('error');
        expect(message).toContain('Uploaded 2 of 3 files, 1 failed');
        expect(message).toContain('b.pdf: A file with this name already exists.');
    });

    test('stops when the secret is wrong', async () => {
        store.uploadResource
            .mockResolvedValueOnce({ id: 'a' })
            .mockRejectedValueOnce(failure(401, 'Unauthorized: Wrong PIN'));

        await library._uploadFiles([file('a.pdf'), file('b.pdf'), file('c.pdf'), file('d.pdf')]);

        expect(uploaded()).toEqual(['a.pdf', 'b.pdf']);
        expect(toast.mock.calls[0][0]).toContain('Stopped before the remaining 2 files');
    });

    test('stops when the connection is lost', async () => {
        store.uploadResource.mockRejectedValueOnce(new Error('Upload interrupted after 1 of 3 parts.'));

        await library._uploadFiles([file('a.pdf'), file('b.pdf')]);

        expect(uploaded()).toEqual(['a.pdf']);
        expect(toast.mock.calls[0][0]).toContain('Stopped before the remaining 1 file;');
    });

    test('waits and tries again once when the upload limit is reached', async () => {
        store.uploadResource
            .mockRejectedValueOnce(failure(429, 'Rate limit exceeded.'))
            .mockResolvedValueOnce({ id: 'a' });

        await library._uploadFiles([file('a.pdf'), file('b.pdf')]);

        expect(uploaded()).toEqual(['a.pdf', 'a.pdf', 'b.pdf']);
        expect(toast.mock.calls[0][0]).toBe('Uploaded 2 of 2 files');
    });

    test('a single file keeps the success window and gets no summary toast', async () => {
        await library._uploadFiles([file('a.pdf')]);

        expect(library._showUploadSuccess).toHaveBeenCalledTimes(1);
        expect(store.uploadResource.mock.calls[0][3]).toEqual({ patientThumbnail: false });
        expect(toast).not.toHaveBeenCalled();
    });

    test('a single failed upload shows the error', async () => {
        store.uploadResource.mockRejectedValueOnce(failure(409, 'exists'));

        await library._uploadFiles([file('a.pdf')]);

        expect(toast).toHaveBeenCalledWith('Upload failed: exists', 'error');
        expect(library.renderHome).not.toHaveBeenCalled();
    });

    test('uploads nothing when the secret prompt is cancelled', async () => {
        library.requestPin.mockResolvedValueOnce(null);

        await library._uploadFiles([file('a.pdf'), file('b.pdf')]);

        expect(store.uploadResource).not.toHaveBeenCalled();
    });

    test('a dismissed secret prompt (rejects "cancelled") uploads nothing and does not throw', async () => {
        library.requestPin.mockRejectedValueOnce('cancelled');

        await expect(library._uploadFiles([file('a.pdf')])).resolves.toBeUndefined();

        expect(store.uploadResource).not.toHaveBeenCalled();
        expect(toast).not.toHaveBeenCalled();
    });

    test('a real prompt failure is still thrown', async () => {
        library.requestPin.mockRejectedValueOnce(new Error('Modal missing'));

        await expect(library._uploadFiles([file('a.pdf')])).rejects.toThrow('Modal missing');
    });
});

describe('batch upload in the store', () => {
    beforeEach(() => {
        store.state = { ...store.state, resources: [] };
        global.fetch = jest.fn();
    });

    afterEach(() => {
        delete global.createImageBitmap;
        delete global.OffscreenCanvas;
        delete store._thumbnailRateWait;
        jest.restoreAllMocks();
    });

    test('recognises a file already stored under its sanitised name', () => {
        store.state.resources = [{ id: 'my_notes.pdf' }];

        expect(store.hasResource({ name: 'my notes.pdf' })).toBe(true);
        expect(store.hasResource({ name: 'other.pdf' })).toBe(false);
    });

    test('a refused small upload reports its status', async () => {
        global.fetch.mockResolvedValue({ ok: false, status: 409, text: async () => 'exists' });

        await expect(store.uploadResource({ name: 'a.pdf', size: 10, type: 'application/pdf' }, 'pin'))
            .rejects.toMatchObject({ status: 409, message: 'exists' });
    });

    test('in a batch the thumbnail waits out the upload limit', async () => {
        global.createImageBitmap = jest.fn(async () => ({ width: 256, height: 170, close() {} }));
        global.OffscreenCanvas = class {
            getContext() { return { drawImage() {} }; }
            async convertToBlob() { return { type: 'image/webp', size: 800 }; }
        };
        store._thumbnailRateWait = 0;
        const statuses = [200, 429, 200];
        global.fetch.mockImplementation(async () => {
            const status = statuses.shift();
            return { ok: status === 200, status, text: async () => '', json: async () => ({ key: 'big.jpg' }) };
        });
        const image = { name: 'big.jpg', size: SMALL_IMAGE_BYTES + 10, type: 'image/jpeg', lastModified: 1 };

        const resource = await store.uploadResource(image, 'pin', () => {}, { patientThumbnail: true });

        expect(resource.thumb).toBe('/cdn/big.jpg.thumb.webp');
        expect(global.fetch).toHaveBeenCalledTimes(3);
    });
});
