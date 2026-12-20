import { onRequestGet } from '../../functions/api/list.js';

const object = (key, size = 10) => ({ key, size, uploaded: '2026-12-20T00:00:00Z' });

describe('/api/list', () => {
    test('hides sidecar files and links them from the original', async () => {
        const bucket = {
            list: async () => ({
                truncated: false,
                objects: [
                    object('photo.jpg', 5000000),
                    object('photo.jpg.thumb.webp'),
                    object('song.mp3'),
                    object('song.mp3.cover.jpg'),
                    object('plain.jpg')
                ]
            })
        };

        const response = await onRequestGet({ env: { BUCKET: bucket } });
        const resources = await response.json();
        const byId = Object.fromEntries(resources.map(r => [r.id, r]));

        expect(Object.keys(byId).sort()).toEqual(['photo.jpg', 'plain.jpg', 'song.mp3']);
        expect(byId['photo.jpg'].thumb).toBe('/cdn/photo.jpg.thumb.webp');
        expect(byId['plain.jpg'].thumb).toBeNull();
        expect(byId['song.mp3'].cover).toBe('/cdn/song.mp3.cover.jpg');
    });
});
