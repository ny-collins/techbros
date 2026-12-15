import { store } from '../src/store.js';
import { library } from '../src/ui/library.js';

beforeEach(() => {
    document.body.innerHTML = `
        <div class="library-header">
            <div class="view-toggles">
                <button id="view-grid"></button>
                <button id="view-list"></button>
            </div>
        </div>
        <div id="resource-list"></div>
        <div id="filter-container"></div>
        <input id="search-input" type="search" />
        <button id="btn-clear-cache"></button>
    `;
});

describe('Library UI', () => {
    beforeEach(() => {
        store.state = {
            resources: [],
            settings: { layout: 'grid', sortBy: 'recent' }
        };
        library.elements.list = document.getElementById('resource-list');
        library.elements.filterContainer = document.getElementById('filter-container');
        library.elements.btnGrid = document.getElementById('view-grid');
        library.elements.btnList = document.getElementById('view-list');
        library.elements.sortSelect = null;
        library.currentListResources = null;

        jest.clearAllMocks();
    });

    afterEach(() => {
        document.body.innerHTML = '';
        library.viewer = null;
        library.router = null;
        jest.restoreAllMocks();
    });

    describe('Resource Rendering', () => {
        test('opens images with the sorted photo gallery', () => {
            const photoB = { id: 'b.jpg', title: 'B', type: 'image' };
            const photoA = { id: 'a.jpg', title: 'A', type: 'image' };
            const open = jest.fn();
            const router = {};
            store.state.resources = [photoB, { id: 'clip.mp4', type: 'video' }, photoA];
            store.state.settings.sortBy = 'name';
            library.viewer = { open };
            library.router = router;

            library._openResource(photoB);

            expect(open).toHaveBeenCalledWith(photoB, router, [photoA, photoB]);
        });

        test('clears the recently opened section from the home view', () => {
            const photo = { id: 'photo.jpg', title: 'Photo', type: 'image', url: '/photo.jpg' };
            store.state.resources = [photo];
            store.state.recent = [photo];
            store.state.pinned = [];
            library.elements.list = document.getElementById('resource-list');
            library.elements.filterContainer = document.getElementById('filter-container');

            library.renderHome();
            expect(document.querySelector('.recent-section')).not.toBeNull();

            document.querySelector('[data-action="clear-recent"]').click();

            expect(store.getRecentResources()).toEqual([]);
            expect(localStorage.setItem).toHaveBeenCalledWith('techbros_recent', '[]');
            expect(document.querySelector('.recent-section')).toBeNull();
        });

        test('keeps Browse all files separate from format categories', () => {
            store.state.resources = [
                { id: 'notes.pdf', title: 'Notes.pdf', type: 'pdf', size: 1024 },
                { id: 'photo.jpg', title: 'Photo.jpg', type: 'image', url: '/photo.jpg', size: 2048 }
            ];
            store.state.pinned = [];
            store.state.recent = [];

            library.renderHome();

            expect([...document.querySelectorAll('.category-grid .category-info h3')].map(node => node.textContent))
                .not.toContain('All Files');
            const browseAll = document.querySelector('.browse-all-files');
            expect(browseAll.textContent).toContain('2 files');
            expect(browseAll.closest('.category-grid')).toBeNull();

            browseAll.click();

            expect(document.querySelector('.breadcrumb-item.active').textContent).toBe('All Files');
            expect(library.elements.list.querySelectorAll('.resource-card')).toHaveLength(2);
        });

        test('renders resource details in the default file list', () => {
            const resource = {
                id: 'notes.pdf',
                title: 'Notes.pdf',
                type: 'pdf',
                size: 1024,
                added: '2026-12-01T00:00:00.000Z'
            };
            store.state.settings = {};
            store.state.pinned = [];
            library.elements.list = document.getElementById('resource-list');

            library.renderList([resource]);

            const list = library.elements.list;
            const row = list.querySelector('.resource-card');
            expect(list.classList.contains('list-view')).toBe(true);
            expect(list.querySelector('.resource-list-header').textContent).toContain('Date added');
            expect(row.querySelector('.card-content h3').textContent).toBe('Notes.pdf');
            expect(row.querySelector('.resource-meta-type').textContent).toContain('PDF');
            expect(row.querySelector('.resource-meta-size').textContent).toContain('1.00 KB');
        });

        test('shows thumbnails for image files', () => {
            store.state.pinned = [];

            const card = library._createResourceCard({
                id: 'photo.jpg',
                title: 'Photo.jpg',
                type: 'image',
                url: '/photo.jpg'
            });

            expect(card.querySelector('.resource-thumbnail').getAttribute('src')).toBe('/photo.jpg');
            expect(card.querySelector('.resource-thumbnail').loading).toBe('lazy');
        });

        test('keeps file rows as groups with an accessible open control', () => {
            const open = jest.fn();
            library.viewer = { open };
            library.router = {};
            store.state.pinned = [];
            const resource = { id: 'notes.pdf', title: 'Notes.pdf', type: 'pdf' };
            const card = library._createResourceCard(resource);

            expect(card.getAttribute('role')).toBe('group');
            expect(card.querySelector('.resource-open-title').getAttribute('aria-label')).toBe('Open Notes.pdf');

            card.querySelector('.resource-open-title').click();

            expect(open).toHaveBeenCalledWith(resource, library.router, undefined);
        });

        test('restores the selected layout and applies view-toggle changes', () => {
            library.elements.list = document.getElementById('resource-list');
            library.elements.btnGrid = document.getElementById('view-grid');
            library.elements.btnList = document.getElementById('view-list');
            store.state.settings.layout = 'grid';

            library._bindViewToggles();
            expect(library.elements.list.classList.contains('list-view')).toBe(false);
            expect(library.elements.btnGrid.classList.contains('active')).toBe(true);

            library.elements.btnList.click();

            expect(library.elements.list.classList.contains('list-view')).toBe(true);
            expect(store.state.settings.layout).toBe('list');
        });

        test('keeps the active category when sorting its files', () => {
            store.state.resources = [
                { id: 'b.pdf', title: 'Beta', type: 'pdf', size: 1024 },
                { id: 'a.pdf', title: 'Alpha', type: 'pdf', size: 2048 }
            ];
            store.state.pinned = [];
            library._bindSortControl();
            library.renderFolder('pdf');
            const sort = document.getElementById('library-sort');

            sort.value = 'name';
            sort.dispatchEvent(new Event('change'));

            expect(library.currentFolder).toBe('pdf');
            expect([...library.elements.list.querySelectorAll('.resource-card h3')].map(node => node.textContent))
                .toEqual(['Alpha', 'Beta']);
        });

        test('calculates stats correctly', () => {
            const resources = [
                { id: '1', title: 'Test PDF', type: 'pdf', size: 1024 * 1024 },
                { id: '2', title: 'Test Audio', type: 'audio', size: 2 * 1024 * 1024 },
                { id: '3', title: 'Test Video', type: 'video', size: 5 * 1024 * 1024 }
            ];

            const stats = {
                total: resources.length,
                pdf: resources.filter(r => r.type === 'pdf').length,
                audio: resources.filter(r => r.type === 'audio').length,
                video: resources.filter(r => r.type === 'video').length,
                totalSize: resources.reduce((sum, r) => sum + (r.size || 0), 0)
            };

            expect(stats.total).toBe(3);
            expect(stats.pdf).toBe(1);
            expect(stats.audio).toBe(1);
            expect(stats.video).toBe(1);
            expect(stats.totalSize).toBe(8 * 1024 * 1024);
        });

        test('formats file size correctly', () => {
            const formatSize = (bytes) => {
                if (bytes === 0) return '0 B';
                const k = 1024;
                const sizes = ['B', 'KB', 'MB', 'GB'];
                const i = Math.floor(Math.log(bytes) / Math.log(k));
                return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
            };

            expect(formatSize(0)).toBe('0 B');
            expect(formatSize(1024)).toBe('1 KB');
            expect(formatSize(1024 * 1024)).toBe('1 MB');
            expect(formatSize(5.5 * 1024 * 1024)).toBe('5.5 MB');
        });

        test('groups resources by category', () => {
            const resources = [
                { id: '1', category: 'Mathematics' },
                { id: '2', category: 'Physics' },
                { id: '3', category: 'Mathematics' }
            ];

            const byCategory = resources.reduce((acc, resource) => {
                const cat = resource.category || 'Uncategorized';
                if (!acc[cat]) acc[cat] = [];
                acc[cat].push(resource);
                return acc;
            }, {});

            expect(byCategory['Mathematics']).toHaveLength(2);
            expect(byCategory['Physics']).toHaveLength(1);
        });
    });

    describe('Pinned Resources', () => {
        test('filters pinned resources correctly', () => {
            const resources = [
                { id: '1', title: 'Pinned 1', pinned: true },
                { id: '2', title: 'Not Pinned', pinned: false },
                { id: '3', title: 'Pinned 2', pinned: true }
            ];

            const pinned = resources.filter(r => r.pinned);

            expect(pinned).toHaveLength(2);
            expect(pinned[0].title).toBe('Pinned 1');
            expect(pinned[1].title).toBe('Pinned 2');
        });
    });

    describe('Search and Filter', () => {
        test('filters resources by search query', () => {
            const resources = [
                { id: '1', title: 'Calculus Textbook', type: 'pdf' },
                { id: '2', title: 'Physics Notes', type: 'pdf' },
                { id: '3', title: 'Calculus Video', type: 'video' }
            ];

            const query = 'calculus';
            const filtered = resources.filter(r =>
                r.title.toLowerCase().includes(query.toLowerCase())
            );

            expect(filtered).toHaveLength(2);
            expect(filtered[0].title).toContain('Calculus');
            expect(filtered[1].title).toContain('Calculus');
        });

        test('filters resources by type', () => {
            const resources = [
                { id: '1', type: 'pdf' },
                { id: '2', type: 'audio' },
                { id: '3', type: 'pdf' }
            ];

            const pdfOnly = resources.filter(r => r.type === 'pdf');

            expect(pdfOnly).toHaveLength(2);
        });
    });

    describe('DOM Utilities', () => {
        test('escapes HTML to prevent XSS', () => {
            const escapeHtml = (str) => {
                const div = document.createElement('div');
                div.textContent = str;
                return div.innerHTML;
            };

            const malicious = '<script>alert("xss")</script>';
            const escaped = escapeHtml(malicious);

            expect(escaped).not.toContain('<script>');
            expect(escaped).toContain('&lt;script&gt;');
        });

        test('creates DOM element safely', () => {
            const container = document.createElement('div');
            container.className = 'test-container';
            container.innerHTML = '<span>Test Content</span>';

            expect(container.querySelector('span')).not.toBeNull();
            expect(container.querySelector('span').textContent).toBe('Test Content');
        });
    });
});
