import { store } from '../src/store.js';
import { common } from '../src/ui/common.js';
import { viewer } from '../src/ui/viewer.js';

jest.mock('../src/pdf_viewer.js', () => ({
    PDFViewer: jest.fn()
}));

const audio = { id: 'lecture.mp3', title: 'Lecture', type: 'audio', url: '/lecture.mp3' };
const video = { id: 'clip.mp4', title: 'Clip', type: 'video', url: '/clip.mp4', size: 2048 };
const word = { id: 'notes.docx', title: 'Notes', type: 'word', url: '/notes.docx' };
const text = { id: 'readme.txt', title: 'Readme', type: 'text', url: '/readme.txt' };
const photo = { id: 'photo.jpg', title: 'Photo', type: 'image', url: '/photo.jpg' };

const router = { navigateTo: jest.fn(), currentView: 'resource' };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const escape = (target = document.body, init = {}) => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
};

beforeAll(() => {
    viewer.init(router);
});

beforeEach(() => {
    document.body.innerHTML = `
        <div class="player-header"><button id="btn-back-library"></button></div>
        <div id="player-container"></div>
    `;
    viewer.elements.container = document.getElementById('player-container');
    viewer.elements.backButton = document.getElementById('btn-back-library');
    viewer.elements.infoPanel = null;
    store.state = { resources: [], pinned: [], settings: {} };
    router.navigateTo.mockClear();
    history.replaceState(null, '');
    jest.spyOn(store, 'markRecent').mockImplementation(() => {});
    jest.spyOn(common, 'showToast').mockImplementation(() => {});
    jest.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    jest.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    window.snowSystem = { pause: jest.fn(), resume: jest.fn() };
    global.fetch.mockReset();
});

afterEach(() => {
    viewer.clear();
    delete window.snowSystem;
    jest.restoreAllMocks();
    document.body.innerHTML = '';
});

describe('leaving the viewer', () => {
    test('any other view stops the media, empties the page and brings the snow back', () => {
        viewer.open(audio, router);
        expect(document.querySelector('audio')).not.toBeNull();

        viewer.onViewChange('p2p', router);

        expect(window.HTMLMediaElement.prototype.pause).toHaveBeenCalled();
        expect(document.querySelector('audio')).toBeNull();
        expect(viewer.currentResource).toBeNull();
        expect(window.snowSystem.resume).toHaveBeenCalled();
    });

    test('the snow rests while any file is open', () => {
        viewer.open(audio, router);
        expect(window.snowSystem.pause).toHaveBeenCalled();
        expect(window.snowSystem.resume).not.toHaveBeenCalled();
    });

    test('arriving at the resource view with nothing open goes back to the library', () => {
        viewer.onViewChange('resource', router);
        expect(router.navigateTo).toHaveBeenCalledWith('library', false);
    });

    test('arriving at the resource view with a file open stays', () => {
        viewer.open(audio, router);
        router.navigateTo.mockClear();
        viewer.onViewChange('resource', router);
        expect(router.navigateTo).not.toHaveBeenCalled();
        expect(viewer.currentResource).toBe(audio);
    });

    test('leaving fullscreen is part of leaving', () => {
        viewer.open(photo, router, [photo]);
        const container = viewer.elements.container;
        container.requestFullscreen = jest.fn();
        document.querySelector('#fullscreen-image').click();
        expect(container.requestFullscreen).toHaveBeenCalledTimes(1);

        Object.defineProperty(document, 'fullscreenElement', { value: container, configurable: true });
        document.exitFullscreen = jest.fn().mockResolvedValue();
        viewer.leave();
        expect(document.exitFullscreen).toHaveBeenCalled();
        delete document.fullscreenElement;
        delete document.exitFullscreen;
    });
});

describe('the Escape key', () => {
    test('leaves the file and goes to the library', () => {
        viewer.open(audio, router);
        router.navigateTo.mockClear();
        escape();
        expect(viewer.currentResource).toBeNull();
        expect(router.navigateTo).toHaveBeenCalledWith('library');
    });

    test('goes back to the page the file was opened from when history has it', () => {
        viewer.open(audio, router);
        history.replaceState({ view: 'resource', fileId: audio.id }, '');
        const back = jest.spyOn(history, 'back').mockImplementation(() => {});
        router.navigateTo.mockClear();
        escape();
        expect(back).toHaveBeenCalled();
        expect(router.navigateTo).not.toHaveBeenCalled();
        back.mockRestore();
    });

    test('does nothing when something else already handled it', () => {
        viewer.open(audio, router);
        const inner = document.createElement('div');
        inner.addEventListener('keydown', event => event.preventDefault());
        document.body.appendChild(inner);
        escape(inner);
        expect(viewer.currentResource).toBe(audio);
    });

    test('in a field only leaves the field', () => {
        viewer.open(audio, router);
        const input = document.createElement('input');
        document.body.appendChild(input);
        input.focus();
        escape(input);
        expect(viewer.currentResource).toBe(audio);
        expect(document.activeElement).not.toBe(input);
    });

    test('inside a dialog, or with the menu drawer open, leaves the file alone', () => {
        viewer.open(audio, router);
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        const button = document.createElement('button');
        dialog.appendChild(button);
        document.body.appendChild(dialog);
        escape(button);
        expect(viewer.currentResource).toBe(audio);

        dialog.remove();
        const drawer = document.createElement('aside');
        drawer.className = 'sidebar open';
        document.body.appendChild(drawer);
        escape();
        expect(viewer.currentResource).toBe(audio);
    });
});

describe('files that have no preview', () => {
    test('show the message and the download button, with no spinner beside them', () => {
        viewer.open(word, router);
        const container = viewer.elements.container;
        expect(container.querySelector('.viewer-loading')).toBeNull();
        expect(container.textContent).toMatch(/No preview is available/);
        expect(container.querySelector('a.btn.primary')).not.toBeNull();
        expect([...container.querySelectorAll('i.ph')].every(icon => icon.getAttribute('aria-hidden') === 'true')).toBe(true);
    });

    test('a text file that fails to load falls back without a loading bar', async () => {
        global.fetch.mockResolvedValue({ ok: false });
        viewer.open(text, router);
        await flush();
        const container = viewer.elements.container;
        expect(container.querySelector('.loading-bar')).toBeNull();
        expect(container.querySelector('a.btn.primary')).not.toBeNull();
    });

    test('a text file that arrives after the person moved on is ignored', async () => {
        let answer;
        global.fetch.mockReturnValue(new Promise(resolve => { answer = resolve; }));
        viewer.open(text, router);
        viewer.open(word, router);
        answer({ ok: true, text: () => Promise.resolve('late') });
        await flush();
        expect(viewer.elements.container.querySelector('pre')).toBeNull();
        expect(viewer.currentResource).toBe(word);
    });
});

describe('the file toolbar', () => {
    test('names the file with a heading and only states details it knows', () => {
        jest.spyOn(store, 'canAirshare').mockReturnValue(true);
        viewer.open(video, router);
        const panel = viewer.elements.infoPanel;
        expect(panel.querySelector('h2.file-info-name').textContent).toBe('Clip');
        const details = panel.querySelector('.file-info-title span').textContent;
        expect(details).toMatch(/^VIDEO \u00b7 /);
        expect(details).not.toMatch(/Unknown/);
        expect(details).not.toMatch(/\u00b7\s*$/);
        expect([...panel.querySelectorAll('i')].every(icon => icon.getAttribute('aria-hidden') === 'true')).toBe(true);
    });

    test('uses the same names and icons as the library menu', () => {
        jest.spyOn(store, 'canAirshare').mockReturnValue(true);
        viewer.open(video, router);
        const panel = viewer.elements.infoPanel;
        expect(panel.querySelector('#btn-share-resource span').textContent).toBe('Share link');
        expect(panel.querySelector('#btn-share-resource i').className).toContain('ph-link');
        expect(panel.querySelector('#btn-airshare-resource i').className).toContain('ph-share-network');
    });

    test('offers Send via Airshare only for files Airshare can carry', () => {
        jest.spyOn(store, 'canAirshare').mockReturnValue(false);
        viewer.open(video, router);
        expect(viewer.elements.infoPanel.querySelector('#btn-airshare-resource')).toBeNull();
    });

    test('Send via Airshare hands the file over', async () => {
        jest.spyOn(store, 'canAirshare').mockReturnValue(true);
        const file = new File(['x'], 'clip.mp4', { type: 'video/mp4' });
        jest.spyOn(store, 'fetchResourceFile').mockResolvedValue(file);
        const received = [];
        const listener = (event) => received.push(...event.detail.files);
        window.addEventListener('airshare:send', listener);

        viewer.open(video, router);
        viewer.elements.infoPanel.querySelector('#btn-airshare-resource').click();
        await flush();

        window.removeEventListener('airshare:send', listener);
        expect(received).toEqual([file]);
    });

    test('Share link says so when the link cannot be copied', async () => {
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: jest.fn().mockRejectedValue(new Error('denied')) },
            configurable: true
        });
        viewer.open(video, router);
        viewer.elements.infoPanel.querySelector('#btn-share-resource').click();
        await flush();
        expect(common.showToast).toHaveBeenCalledWith('Could not copy the link', 'error');

        navigator.clipboard.writeText.mockResolvedValue();
        viewer.elements.infoPanel.querySelector('#btn-share-resource').click();
        await flush();
        expect(common.showToast).toHaveBeenCalledWith('Link copied to clipboard', 'success');
        delete navigator.clipboard;
    });

    test('focus moves to the file name once the view is showing', async () => {
        viewer.open(video, router);
        await flush();
        expect(document.activeElement).toBe(viewer.elements.infoPanel.querySelector('.file-info-name'));
    });
});

describe('playback', () => {
    test('saves the position at most every five seconds while playing', () => {
        viewer.open(audio, router);
        const element = document.querySelector('audio');
        Object.defineProperty(element, 'paused', { value: false, configurable: true });
        Object.defineProperty(element, 'currentTime', { value: 12, writable: true, configurable: true });
        localStorage.setItem.mockClear();
        let now = 1000000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);

        for (let i = 0; i < 10; i++) {
            element.dispatchEvent(new Event('timeupdate'));
            now += 250;
        }
        expect(localStorage.setItem).toHaveBeenCalledTimes(1);

        now += 5000;
        element.dispatchEvent(new Event('timeupdate'));
        expect(localStorage.setItem).toHaveBeenCalledTimes(2);
    });

    test('video speed buttons say which one is on', () => {
        viewer.open(video, router);
        const group = document.querySelector('.video-speed-control');
        expect(group.getAttribute('role')).toBe('group');
        expect(group.getAttribute('aria-label')).toBe('Playback speed');
        const buttons = [...group.querySelectorAll('.speed-btn')];
        expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false', 'false']);

        buttons[3].click();
        expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'true']);
    });
});
