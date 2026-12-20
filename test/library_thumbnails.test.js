import { store } from '../src/store.js';
import { library } from '../src/ui/library.js';
import { SMALL_IMAGE_BYTES } from '../src/thumbnail.js';

const BIG = SMALL_IMAGE_BYTES + 10;

describe('library image cards', () => {
    beforeEach(() => {
        store.state = { ...store.state, resources: [], pinned: [], settings: { layout: 'grid', sortBy: 'recent' } };
    });

    const card = (data) => library._createResourceCard({ id: 'a.jpg', title: 'A', type: 'image', url: '/cdn/a.jpg', ...data });

    test('prefers the thumbnail and sizes it so the layout does not shift', () => {
        const img = card({ isCloud: true, size: BIG, thumb: '/cdn/a.jpg.thumb.webp' }).querySelector('.resource-thumbnail');

        expect(img.getAttribute('src')).toBe('/cdn/a.jpg.thumb.webp');
        expect(img.decoding).toBe('async');
        expect(img.getAttribute('width')).toBe('56');
    });

    test('shows the icon, not the original, for a large image without a thumbnail', () => {
        const element = card({ isCloud: true, size: BIG });

        expect(element.querySelector('.resource-thumbnail')).toBeNull();
        expect(element.querySelector('.card-icon i')).not.toBeNull();
    });

    test('still shows small library images directly', () => {
        const img = card({ isCloud: true, size: 1000 }).querySelector('.resource-thumbnail');
        expect(img.getAttribute('src')).toBe('/cdn/a.jpg');
    });
});
