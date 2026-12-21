import { store } from '../src/store.js';
import { common } from '../src/ui/common.js';
import { library } from '../src/ui/library.js';
import { SMALL_IMAGE_BYTES } from '../src/thumbnail.js';

const setAdmin = (on) => localStorage.getItem.mockImplementation(
    (name) => (on && name === 'techbros_admin' ? '1' : null)
);

describe('admin-only controls', () => {
    beforeEach(() => {
        document.body.innerHTML = `
            <div class="library-header"><div class="view-toggles"></div></div>
            <div id="resource-list"></div>
            <div id="filter-container"></div>
        `;
        library.elements.list = document.getElementById('resource-list');
        library.elements.filterContainer = document.getElementById('filter-container');
        library.elements.sortSelect = null;
        library.currentListResources = null;
        store.state = { resources: [], pinned: [], recent: [], settings: { layout: 'grid', sortBy: 'recent' } };
    });

    afterEach(() => {
        localStorage.getItem.mockReset();
        localStorage.setItem.mockClear();
        localStorage.removeItem.mockClear();
        history.replaceState(null, '', '/');
        document.body.innerHTML = '';
        jest.restoreAllMocks();
    });

    test('visitors do not see the upload card; the admin does', () => {
        store.state.resources = [{ id: 'notes.pdf', title: 'Notes', type: 'pdf', size: 1024 }];

        setAdmin(false);
        library.renderHome();
        expect(document.querySelector('.category-card.special-action')).toBeNull();

        setAdmin(true);
        library.renderHome();
        expect(document.querySelector('.category-card.special-action')).not.toBeNull();
    });

    test('an empty library offers an upload button to the admin only', () => {
        setAdmin(false);
        library.renderHome();
        expect(document.querySelector('[data-action="upload"]')).toBeNull();
        expect(document.querySelector('.empty-library-state p').textContent)
            .toBe('No files are available yet. Check back soon.');

        setAdmin(true);
        library.renderHome();
        expect(document.querySelector('[data-action="upload"]')).not.toBeNull();
    });

    test('the thumbnail button is for the admin only', () => {
        store.state.resources = [{
            id: 'a.jpg', title: 'A', type: 'image', isCloud: true, url: '/cdn/a.jpg', size: SMALL_IMAGE_BYTES + 10
        }];

        setAdmin(false);
        library.renderFolder('image');
        expect(document.querySelector('.btn-thumbnails')).toBeNull();

        setAdmin(true);
        library.renderFolder('image');
        expect(document.querySelector('.btn-thumbnails')).not.toBeNull();
    });

    test('?admin=1 turns the controls on, ?admin=0 turns them off, and the URL is cleaned', () => {
        history.replaceState(null, '', '/?admin=1&x=2#library');
        library._syncAdminFlag();
        expect(localStorage.setItem).toHaveBeenCalledWith('techbros_admin', '1');
        expect(location.search).toBe('?x=2');
        expect(location.hash).toBe('#library');

        history.replaceState(null, '', '/?admin=0');
        library._syncAdminFlag();
        expect(localStorage.removeItem).toHaveBeenCalledWith('techbros_admin');
        expect(location.search).toBe('');
    });
});

describe('bulk actions', () => {
    let toast;

    beforeEach(() => {
        document.body.innerHTML = '<div id="resource-list"></div>';
        library.elements.list = document.getElementById('resource-list');
        library.currentFolder = null;
        library.selectedIds = new Set();
        library._bulkBusy = false;
        toast = jest.spyOn(common, 'showToast').mockImplementation(() => {});
        jest.spyOn(library, 'renderHome').mockImplementation(() => {});
        jest.spyOn(library, 'renderFolder').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
        store.state = { ...store.state, resources: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], pinned: [] };
    });

    afterEach(() => {
        library.selectedIds = new Set();
        library._bulkBusy = false;
        library.currentFolder = null;
        document.body.innerHTML = '';
        jest.restoreAllMocks();
    });

    test('pins only what is not pinned and reports exact counts', async () => {
        jest.spyOn(store, 'isPinned').mockImplementation((id) => id === 'a');
        const togglePin = jest.spyOn(store, 'togglePin').mockResolvedValue(true);
        library.selectedIds = new Set(['a', 'b', 'c']);

        await library._bulkPin();

        expect(togglePin.mock.calls.map(call => call[0])).toEqual(['b', 'c']);
        expect(toast).toHaveBeenCalledWith('2 files pinned, 1 already pinned', 'success', 3300);
        expect(library.selectedIds.size).toBe(0);
        expect(library.renderHome).toHaveBeenCalled();
    });

    test('a failure is counted, warned about, and keeps the selection for a retry', async () => {
        jest.spyOn(store, 'isPinned').mockReturnValue(false);
        jest.spyOn(store, 'togglePin').mockImplementation((id) => (id === 'c' ? Promise.reject(new Error('x')) : Promise.resolve(true)));
        library.selectedIds = new Set(['b', 'c']);

        await library._bulkPin();

        expect(toast).toHaveBeenCalledWith('1 file pinned, 1 failed', 'warning', 6000);
        expect(library.selectedIds.size).toBe(2);
    });

    test('when everything fails the toast is an error', async () => {
        jest.spyOn(store, 'isPinned').mockReturnValue(false);
        jest.spyOn(store, 'togglePin').mockRejectedValue(new Error('x'));
        library.selectedIds = new Set(['a']);

        await library._bulkPin();

        expect(toast).toHaveBeenCalledWith('1 failed', 'error', 6000);
    });

    test('buttons are disabled while it runs and a second run does not start', async () => {
        jest.spyOn(store, 'isPinned').mockReturnValue(false);
        let finish;
        const togglePin = jest.spyOn(store, 'togglePin').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
        library.selectedIds = new Set(['a']);
        library._refreshSelectionUI();

        const run = library._bulkPin();
        const buttons = [...document.querySelectorAll('#selection-bar button')];
        expect(buttons.length).toBeGreaterThan(0);
        expect(buttons.every(button => button.disabled)).toBe(true);

        await library._bulkPin();
        expect(togglePin).toHaveBeenCalledTimes(1);

        finish(true);
        await run;
        expect(library._bulkBusy).toBe(false);
    });

    test('inside a category it re-renders that category, not the home list', async () => {
        jest.spyOn(store, 'isPinned').mockReturnValue(false);
        jest.spyOn(store, 'togglePin').mockResolvedValue(true);
        library.currentFolder = 'pdf';
        library.selectedIds = new Set(['a']);

        await library._bulkPin();

        expect(library.renderFolder).toHaveBeenCalledWith('pdf', { push: false });
        expect(library.renderHome).not.toHaveBeenCalled();
    });

    test('downloads count what started and what failed', async () => {
        jest.spyOn(store, 'getResources').mockReturnValue([{ id: 'a' }, { id: 'b' }]);
        jest.spyOn(store, 'downloadResource').mockImplementation((resource) => (
            resource.id === 'b' ? Promise.reject(new Error('x')) : Promise.resolve()
        ));
        library.selectedIds = new Set(['a', 'b']);

        await library._bulkDownload();

        expect(toast).toHaveBeenCalledWith('1 file downloading, 1 failed', 'warning', 6000);
    });
});
