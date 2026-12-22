import fs from 'fs';
import path from 'path';
import { store } from '../src/store.js';
import { common } from '../src/ui/common.js';
import { library } from '../src/ui/library.js';

const source = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
const doc = new DOMParser().parseFromString(source, 'text/html');

const readBlob = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(JSON.parse(reader.result));
    reader.onerror = reject;
    reader.readAsText(blob);
});

describe('index.html content', () => {
    test('the version is filled in by code, not typed into three places', () => {
        expect(doc.querySelector('.splash-version').textContent).toBe('');
        expect(doc.getElementById('app-version-sidebar').textContent).toBe('');
        expect(doc.getElementById('app-version-about').textContent).toBe('');
    });

    test('the About page no longer repeats the feature list and personas', () => {
        expect(doc.querySelectorAll('.feature-card')).toHaveLength(0);
        expect(doc.querySelectorAll('.user-type')).toHaveLength(0);
    });

    test('the data page can restore a settings backup it exports', () => {
        expect(doc.getElementById('btn-import-settings')).not.toBeNull();
        expect(doc.getElementById('input-import-settings').getAttribute('type')).toBe('file');
        expect(doc.getElementById('btn-clear-all-data').textContent).toContain('Erase all app data');
    });

    test('destructive actions use one name each', () => {
        expect(source).not.toContain('Clear Cache');
        expect(source).not.toContain('Clear All Data');
        expect(source).not.toContain('Clear Downloads');
        expect(doc.getElementById('btn-clear-cache').getAttribute('aria-label')).toBe('Remove downloaded files');
    });

    test('the help page lists the real search shortcut', () => {
        const keys = [...doc.querySelectorAll('.shortcut kbd')].map(node => node.textContent);
        expect(keys).toContain('/');
        expect(keys).not.toContain('Ctrl');
    });
});

describe('common: version, theme label, storage, import and export', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        document.body.innerHTML = '';
        delete navigator.storage;
    });

    test('applyVersion fills every place from one source', () => {
        document.body.innerHTML = '<small class="splash-version"></small><small id="app-version-sidebar"></small><span id="app-version-about"></span>';
        common.applyVersion();
        expect(document.querySelector('.splash-version').textContent).toBe('v2.0.0');
        expect(document.getElementById('app-version-sidebar').textContent).toBe('v2.0.0');
        expect(document.getElementById('app-version-about').textContent).toBe('Version 2.0.0');
    });

    test('the theme button names the action it will perform', () => {
        document.body.innerHTML = '<button id="theme-toggle"><i></i></button>';
        common.updateTheme('dark');
        expect(document.getElementById('theme-toggle').getAttribute('aria-label')).toBe('Switch to light theme');
        common.updateTheme('light');
        expect(document.getElementById('theme-toggle').getAttribute('aria-label')).toBe('Switch to dark theme');
    });

    test('storage shows what the app uses, not the browser quota', async () => {
        document.body.innerHTML = '<p id="storage-info"></p>';
        Object.defineProperty(navigator, 'storage', {
            configurable: true,
            value: { estimate: jest.fn().mockResolvedValue({ usage: 5 * 1024 * 1024, quota: 285000 * 1024 * 1024 }) }
        });

        await common.updateStorageInfo();

        const text = document.getElementById('storage-info').textContent;
        expect(text).toContain('5.00 MB');
        expect(text).not.toContain('available');
        expect(text).not.toContain('nearly full');
    });

    test('storage warns when the browser allowance is nearly used', async () => {
        document.body.innerHTML = '<p id="storage-info"></p>';
        Object.defineProperty(navigator, 'storage', {
            configurable: true,
            value: { estimate: jest.fn().mockResolvedValue({ usage: 90, quota: 100 }) }
        });

        await common.updateStorageInfo();

        expect(document.getElementById('storage-info').textContent).toContain('nearly full');
    });

    test('exported settings carry the real version and no phantom search history', async () => {
        let blob;
        jest.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b; return 'blob:x'; });
        jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        jest.spyOn(common, 'showToast').mockImplementation(() => {});

        common.exportSettings();
        const data = await readBlob(blob);

        expect(data.version).toBe('2.0.0');
        expect('searchHistory' in data).toBe(false);
    });

    describe('importSettings', () => {
        let toast;
        let reload;

        beforeEach(() => {
            jest.useFakeTimers();
            toast = jest.spyOn(common, 'showToast').mockImplementation(() => {});
            reload = jest.spyOn(common, 'reloadPage').mockImplementation(() => {});
            jest.spyOn(common, 'updateTheme').mockImplementation(() => {});
            store.state = { ...store.state, settings: { theme: 'dark', layout: 'list', sortBy: 'recent' } };
            jest.spyOn(store, '_saveSettings').mockImplementation(() => {});
        });

        afterEach(() => jest.useRealTimers());

        const fileOf = (content) => new File([content], 'settings.json', { type: 'application/json' });

        test('applies known values, ignores unknown ones, then reloads', async () => {
            const ok = await common.importSettings(fileOf(JSON.stringify({ theme: 'light', layout: 'grid', sortBy: 'bogus', extra: 1 })));

            expect(ok).toBe(true);
            expect(store.state.settings).toMatchObject({ theme: 'light', layout: 'grid', sortBy: 'recent' });
            expect(toast).toHaveBeenCalledWith('Restored 2 settings. Reloading...', 'success');
            expect(reload).not.toHaveBeenCalled();
            jest.advanceTimersByTime(1300);
            expect(reload).toHaveBeenCalled();
        });

        test('rejects a file that is not JSON', async () => {
            const ok = await common.importSettings(fileOf('not json'));
            expect(ok).toBe(false);
            expect(toast).toHaveBeenCalledWith('That file is not valid JSON.', 'error');
        });

        test('rejects JSON with no TechBros settings in it', async () => {
            const ok = await common.importSettings(fileOf('{"hello":"world"}'));
            expect(ok).toBe(false);
            expect(toast).toHaveBeenCalledWith('That file has no TechBros settings in it.', 'error');
        });

        test('rejects a file that is far too large', async () => {
            const ok = await common.importSettings(fileOf('x'.repeat(200 * 1024)));
            expect(ok).toBe(false);
            expect(toast).toHaveBeenCalledWith('That file is too large to be a settings backup.', 'error');
        });
    });
});

describe('library: sort control and load failure', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        store.state.loadFailed = false;
        jest.restoreAllMocks();
    });

    test('the sort control shows only inside a list of files', () => {
        document.body.innerHTML = '<div class="view-toggles"></div><select id="library-sort"></select>';
        const sort = document.getElementById('library-sort');

        library._toggleViewControls(false);
        expect(sort.style.display).toBe('none');

        library._toggleViewControls(true);
        expect(sort.style.display).toBe('');
    });

    test('a library that could not be loaded is not described as empty', () => {
        document.body.innerHTML = '<div class="view-toggles"></div><div id="list"></div><div id="filters"></div>';
        library.elements.list = document.getElementById('list');
        library.elements.filterContainer = document.getElementById('filters');
        store.state = { resources: [], pinned: [], recent: [], settings: { layout: 'grid', sortBy: 'recent' }, loadFailed: true };

        library.renderHome();

        expect(document.querySelector('.error-boundary-state')).not.toBeNull();
        expect(document.querySelector('.empty-library-state')).toBeNull();
    });

    test('a genuinely empty library still says so', () => {
        document.body.innerHTML = '<div class="view-toggles"></div><div id="list"></div><div id="filters"></div>';
        library.elements.list = document.getElementById('list');
        library.elements.filterContainer = document.getElementById('filters');
        store.state = { resources: [], pinned: [], recent: [], settings: { layout: 'grid', sortBy: 'recent' }, loadFailed: false };

        library.renderHome();

        expect(document.querySelector('.empty-library-state')).not.toBeNull();
    });
});
