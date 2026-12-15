import { store } from '../src/store.js';
import { viewer } from '../src/ui/viewer.js';

jest.mock('../src/pdf_viewer.js', () => ({
    PDFViewer: jest.fn()
}));

const photos = [
    { id: 'photo-a.jpg', title: 'Photo A', type: 'image', url: '/photo-a.jpg' },
    { id: 'photo-b.jpg', title: 'Photo B', type: 'image', url: '/photo-b.jpg' }
];

function dispatchTouch(target, type, touches, changedTouches = []) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        touches: { value: touches },
        changedTouches: { value: changedTouches }
    });
    target.dispatchEvent(event);
}

function dispatchPointer(target, type, { x, y, pointerId = 1, pointerType = 'mouse', button = 0 }) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        clientX: { value: x },
        clientY: { value: y },
        pointerId: { value: pointerId },
        pointerType: { value: pointerType },
        button: { value: button }
    });
    target.dispatchEvent(event);
}

describe('Image gallery viewer', () => {
    let router;

    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = `
            <div class="player-header"><button id="btn-back-library"></button></div>
            <div id="player-container"></div>
        `;
        viewer.elements.container = document.getElementById('player-container');
        viewer.elements.backButton = document.getElementById('btn-back-library');
        viewer.elements.infoPanel = null;
        store.state = { resources: photos, pinned: [], settings: {} };
        jest.spyOn(store, 'markRecent').mockImplementation(() => {});
        router = { navigateTo: jest.fn() };
    });

    afterEach(() => {
        viewer.clear();
        jest.clearAllTimers();
        jest.useRealTimers();
        jest.restoreAllMocks();
        document.body.innerHTML = '';
    });

    test('navigates with controls and disables them at gallery boundaries', () => {
        viewer.open(photos[0], router, photos);

        expect(viewer.elements.container.querySelector('.image-gallery-count').textContent).toBe('1 / 2');
        expect(viewer.elements.container.querySelector('.image-gallery-prev').disabled).toBe(true);

        viewer.elements.container.querySelector('.image-gallery-next').click();

        expect(viewer.currentResource).toBe(photos[1]);
        expect(viewer.elements.container.querySelector('.image-gallery-count').textContent).toBe('2 / 2');
        expect(viewer.elements.container.querySelector('.image-gallery-next').disabled).toBe(true);
    });

    test('swipes between photos when unzoomed but keeps zoomed images in place', () => {
        viewer.open(photos[0], router, photos);
        let image = viewer.elements.container.querySelector('.image-viewer-wrapper img');

        dispatchTouch(image, 'touchstart', [{ clientX: 150, clientY: 100 }]);
        dispatchTouch(image, 'touchend', [], [{ clientX: 70, clientY: 105 }]);

        expect(viewer.currentResource).toBe(photos[1]);

        viewer.elements.container.querySelector('.image-gallery-prev').click();
        image = viewer.elements.container.querySelector('.image-viewer-wrapper img');
        viewer.elements.container.querySelector('#zoom-in').click();
        dispatchTouch(image, 'touchstart', [{ clientX: 150, clientY: 100 }]);
        dispatchTouch(image, 'touchend', [], [{ clientX: 70, clientY: 105 }]);

        expect(viewer.currentResource).toBe(photos[0]);
    });

    test('uses the left and right arrow keys to navigate photos', () => {
        viewer.init(router);
        viewer.open(photos[0], router, photos);

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));

        expect(viewer.currentResource).toBe(photos[1]);
    });

    test('supports dragging a zoomed image with a mouse', () => {
        viewer.open(photos[0], router, photos);
        const image = viewer.elements.container.querySelector('.image-viewer-wrapper img');
        viewer.elements.container.querySelector('#zoom-in').click();

        dispatchPointer(image, 'pointerdown', { x: 100, y: 120 });
        dispatchPointer(image, 'pointermove', { x: 135, y: 150 });
        dispatchPointer(image, 'pointerup', { x: 135, y: 150 });

        expect(image.style.transform).toContain('translate(35px, 30px)');
    });
});
