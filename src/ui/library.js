import { store } from '../store.js';
import { common } from './common.js';
import { security } from '../utils/security.js';
import { SMALL_IMAGE_BYTES, needsThumbnail } from '../thumbnail.js';

export const library = {
    elements: {
        list: document.getElementById('resource-list'),
        filterContainer: document.getElementById('filter-container'),
        searchInput: document.getElementById('search-input'),
        btnGrid: document.getElementById('view-grid'),
        btnList: document.getElementById('view-list'),
        btnClearCache: document.getElementById('btn-clear-cache'),
        fileInput: null,
        sortSelect: null
    },
    activeFilter: 'all',
    currentFolder: null,
    currentListResources: null,
    selectedIds: new Set(),

    _isAdmin() {
        try {
            return localStorage.getItem('techbros_admin') === '1';
        } catch {
            return false;
        }
    },

    // Visiting /?admin=1 shows the admin controls on this browser; /?admin=0 hides them.
    _syncAdminFlag() {
        try {
            const params = new URLSearchParams(location.search);
            if (!params.has('admin')) return;
            if (params.get('admin') === '1') localStorage.setItem('techbros_admin', '1');
            else localStorage.removeItem('techbros_admin');
            params.delete('admin');
            const query = params.toString();
            history.replaceState(history.state, '', location.pathname + (query ? `?${query}` : '') + location.hash);
        } catch (error) {
            console.warn('[Library] Could not update the admin flag:', error);
        }
    },

    init(router, viewer) {
        this.viewer = viewer;
        this.router = router;
        this._syncAdminFlag();

        this._bindMenuDismissal();
        this._bindHistory();
        this._bindSearch();
        this._bindViewToggles();
        this._bindCacheClear();
        this._bindUpload();
        this._bindSortControl();
        this._bindSelectionActions();
        this._bindRowStops();

        this.renderHome();
    },

    reset() {
        if (this.elements.searchInput) {
            this.elements.searchInput.value = '';
        }
        // Coming back from a file lands on the entry that was current when it
        // was opened, which carries the category; any other entry is the home.
        const folder = history.state?.folder;
        if (folder) this.renderFolder(folder, { push: false });
        else this.renderHome();
    },

    _bindSortControl() {
        const header = document.querySelector('.library-header');
        if (!header || document.getElementById('library-sort')) return;

        const select = document.createElement('select');
        select.id = 'library-sort';
        select.className = 'library-sort';
        select.setAttribute('aria-label', 'Sort library');
        select.innerHTML = `
            <option value="recent">Recently added</option>
            <option value="name">Name</option>
            <option value="size-desc">Largest first</option>
            <option value="size-asc">Smallest first</option>
        `;
        select.value = store.state.settings?.sortBy || 'recent';
        select.addEventListener('change', () => {
            store.updateSetting('sortBy', select.value);
            if (this.currentListResources) this.renderList(this.currentListResources);
            else this.renderHome();
        });

        const toggles = header.querySelector('.view-toggles');
        if (toggles) toggles.before(select);
        this.elements.sortSelect = select;
    },

    _sortResources(resources) {
        const sortBy = store.state.settings?.sortBy || 'recent';
        return [...resources].sort((a, b) => {
            if (sortBy === 'name') return (a.title || '').localeCompare(b.title || '');
            if (sortBy === 'size-desc') return (b.size || 0) - (a.size || 0);
            if (sortBy === 'size-asc') return (a.size || 0) - (b.size || 0);
            return new Date(b.date || b.added || 0).getTime() - new Date(a.date || a.added || 0).getTime();
        });
    },

    _openResource(resource) {
        if (!this.viewer || !this.router) return;
        const imageGallery = resource.type === 'image'
            ? this._sortResources(store.getResources().filter(item => item.type === 'image'))
            : undefined;
        this.viewer.open(resource, this.router, imageGallery);
    },

    _closeMenus(except = null) {
        document.querySelectorAll('.resource-actions-menu.open').forEach((menu) => {
            if (menu === except) return;
            menu.classList.remove('open');
            menu.parentElement?.querySelector('.resource-menu-btn')?.setAttribute('aria-expanded', 'false');
        });
    },

    _bindMenuDismissal() {
        document.addEventListener('click', (event) => {
            if (!event.target.closest?.('.resource-menu-wrap')) this._closeMenus();
        });
        // Capture phase, so the Esc that closes a menu is not also acted on
        // by the selection, search or viewer handlers.
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            const open = document.querySelector('.resource-actions-menu.open');
            if (!open) return;
            const button = open.parentElement?.querySelector('.resource-menu-btn');
            event.preventDefault();
            event.stopPropagation();
            this._closeMenus();
            button?.focus();
        }, true);
    },

    _bindSelectionActions() {
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && this.selectedIds.size > 0) {
                this.selectedIds.clear();
                this._refreshSelectionUI();
            }
        });
    },

    _refreshSelectionUI() {
        this.elements.list?.querySelectorAll('.resource-card').forEach(card => {
            card.classList.toggle('selected', this.selectedIds.has(card.dataset.resourceId));
            const checkbox = card.querySelector('.resource-select');
            if (checkbox) checkbox.checked = this.selectedIds.has(card.dataset.resourceId);
        });

        let bar = document.getElementById('selection-bar');
        if (this.selectedIds.size === 0) {
            bar?.remove();
            return;
        }
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'selection-bar';
            bar.className = 'selection-bar';
            document.body.appendChild(bar);
        }
        bar.innerHTML = `
            <span>${this.selectedIds.size} selected</span>
            <button class="btn secondary small" data-selection="pin"><i class="ph ph-push-pin"></i> Pin offline</button>
            <button class="btn secondary small" data-selection="airshare"><i class="ph ph-share-network"></i> Send via Airshare</button>
            <button class="btn primary small" data-selection="download"><i class="ph ph-download-simple"></i> Download</button>
            <button class="btn-icon" data-selection="clear" aria-label="Clear selection"><i class="ph ph-x"></i></button>
        `;
        bar.querySelector('[data-selection="pin"]').onclick = () => this._bulkPin();
        bar.querySelector('[data-selection="download"]').onclick = () => this._bulkDownload();
        bar.querySelector('[data-selection="airshare"]').onclick = () => this._bulkAirshare();
        if (this._bulkBusy) this._setBulkBusy(true);
        bar.querySelector('[data-selection="clear"]').onclick = () => {
            this.selectedIds.clear();
            this._refreshSelectionUI();
        };
    },

    _setBulkBusy(busy) {
        this._bulkBusy = busy;
        document.querySelectorAll('#selection-bar button').forEach((button) => { button.disabled = busy; });
    },

    _bulkSummary(done, doneWord, already, failed) {
        const files = (n) => `${n} ${n === 1 ? 'file' : 'files'}`;
        const parts = [];
        if (done) parts.push(`${files(done)} ${doneWord}`);
        if (already) parts.push(`${already} already pinned`);
        if (failed) parts.push(`${failed} failed`);
        return parts.join(', ') || 'Nothing to do';
    },

    async _bulkPin() {
        if (this._bulkBusy) return;
        const ids = [...this.selectedIds];
        this._setBulkBusy(true);

        let pinned = 0;
        let already = 0;
        let failed = 0;
        try {
            for (const id of ids) {
                if (store.isPinned(id)) {
                    already++;
                    continue;
                }
                try {
                    await store.togglePin(id);
                    pinned++;
                } catch (error) {
                    console.error('[Library] Bulk pin failed:', id, error);
                    failed++;
                }
            }
        } finally {
            this._setBulkBusy(false);
        }

        common.showToast(
            this._bulkSummary(pinned, 'pinned', already, failed),
            failed ? (pinned ? 'warning' : 'error') : 'success',
            failed ? 6000 : 3300
        );
        // Keep the selection when something failed, so the same action retries it.
        if (!failed) this.selectedIds.clear();
        this._refreshSelectionUI();
        if (this.currentFolder) this.renderFolder(this.currentFolder, { push: false });
        else this.renderHome();
    },

    // Fetches each resource as a File. A failure is counted and the rest go on.
    async _collectAirshareFiles(resources, onProgress) {
        const files = [];
        let failed = 0;
        for (const resource of resources) {
            try {
                files.push(await store.fetchResourceFile(resource, onProgress));
            } catch (error) {
                console.error('[Library] Could not prepare for Airshare:', resource?.id, error);
                failed++;
            }
        }
        return { files, failed };
    },

    // The UI manager owns the lazily loaded Airshare modules; it queues the
    // files, opens the Airshare view and sends once a device is connected.
    _handOffToAirshare(files) {
        window.dispatchEvent(new CustomEvent('airshare:send', { detail: { files } }));
    },

    async _sendOneToAirshare(resource) {
        if (!store.canAirshare(resource)) {
            common.showToast('Airshare cannot send this type of file', 'error');
            return;
        }
        const { files } = await this._collectAirshareFiles([resource], (percent) => {
            common.showToast(`Preparing for Airshare ${percent}%`, 'info', 800);
        });
        if (!files.length) {
            common.showToast('Could not read this file. Check your connection and try again.', 'error');
            return;
        }
        this._handOffToAirshare(files);
    },

    async _bulkAirshare() {
        if (this._bulkBusy) return;
        const resources = [...this.selectedIds]
            .map(id => store.getResources().find(item => item.id === id))
            .filter(Boolean);
        const sendable = resources.filter(item => store.canAirshare(item));
        const skipped = this.selectedIds.size - sendable.length;
        this._setBulkBusy(true);

        let collected = { files: [], failed: 0 };
        try {
            collected = await this._collectAirshareFiles(sendable);
        } finally {
            this._setBulkBusy(false);
        }

        const failed = skipped + collected.failed;
        if (!collected.files.length) {
            common.showToast(this._bulkSummary(0, 'ready to send', 0, failed), 'error', 6000);
            return;
        }
        if (failed) {
            common.showToast(this._bulkSummary(collected.files.length, 'ready to send', 0, failed), 'warning', 6000);
        }
        // Sending twice would ask the other device twice, so the selection is
        // cleared once the files have been handed over, even if some failed.
        this.selectedIds.clear();
        this._refreshSelectionUI();
        this._handOffToAirshare(collected.files);
    },

    async _bulkDownload() {
        if (this._bulkBusy) return;
        const ids = [...this.selectedIds];
        this._setBulkBusy(true);

        let started = 0;
        let failed = 0;
        try {
            for (const id of ids) {
                const resource = store.getResources().find(item => item.id === id);
                if (!resource) {
                    failed++;
                    continue;
                }
                try {
                    await store.downloadResource(resource);
                    started++;
                } catch (error) {
                    console.error('[Library] Bulk download failed:', id, error);
                    failed++;
                }
                await new Promise(resolve => setTimeout(resolve, 150));
            }
        } finally {
            this._setBulkBusy(false);
        }

        common.showToast(
            this._bulkSummary(started, 'downloading', 0, failed),
            failed ? (started ? 'warning' : 'error') : 'success',
            failed ? 6000 : 3300
        );
    },

    renderHome() {
        try {
            this._renderHomeContent();
        } catch (error) {
            console.error('[Library] Error rendering home:', error);
            this._renderErrorState('home', error.message);
        }
    },

    _showLoadingSkeletons() {
        if (!this.elements.list) return;

        this.elements.list.innerHTML = '';
        this.elements.list.className = '';

        const pinnedSection = document.createElement('section');
        pinnedSection.className = 'dashboard-section';
        pinnedSection.innerHTML = `
            <div class="section-header">
                <h2>Pinned Files</h2>
            </div>
            <div class="pinned-scroll-container">
                ${Array(3).fill('<div class="resource-card skeleton"></div>').join('')}
            </div>
        `;

        const categoriesSection = document.createElement('section');
        categoriesSection.className = 'dashboard-section';
        categoriesSection.innerHTML = `
            <div class="section-header">
                <h2>Categories <span class="header-count skeleton-text">Loading...</span></h2>
            </div>
            <div class="category-grid">
                ${Array(6).fill('<div class="category-card skeleton"></div>').join('')}
            </div>
        `;

        this.elements.list.appendChild(pinnedSection);
        this.elements.list.appendChild(categoriesSection);
    },

    _renderHomeContent() {
        this.currentFolder = null;
        // Showing home from a category by any route other than Back leaves the
        // category entry behind; relabel it so Back is not a dead press.
        if (history.state?.folder) history.replaceState({ view: 'library' }, '');
        this.currentListResources = null;
        if (!this.elements.list) return;

        this._toggleViewControls(false);

        this.elements.filterContainer.innerHTML = '';
        this.elements.list.innerHTML = '';
        this.elements.list.className = '';

        // The home page previews a few files so the categories stay in reach;
        // "See all" opens the full list as its own page.
        const homeLimit = window.matchMedia?.('(max-width: 768px)').matches ? 3 : 8;
        const pinnedResources = store.getPinnedResources();
        const pinnedWrapper = document.createElement('section');
        pinnedWrapper.className = 'dashboard-section';
        pinnedWrapper.innerHTML = `
            <div class="section-header">
                <h2>Pinned Files</h2>
                ${pinnedResources.length > homeLimit ? `<button class="btn text-btn" type="button" data-action="see-all-pinned">See all ${pinnedResources.length}</button>` : ''}
            </div>
        `;
        pinnedWrapper.querySelector('[data-action="see-all-pinned"]')
            ?.addEventListener('click', () => this.renderFolder('pinned'));

        if (pinnedResources.length > 0) {
            const scrollContainer = document.createElement('div');
            scrollContainer.className = 'pinned-scroll-container';
            pinnedResources.slice(0, homeLimit).forEach(res => {
                scrollContainer.appendChild(this._createResourceCard(res));
            });
            pinnedWrapper.appendChild(scrollContainer);
        } else {
            const empty = document.createElement('div');
            empty.className = 'empty-pinned-state';
            empty.innerHTML = `
                <i class="ph ph-push-pin"></i>
                <p><strong>No pinned files yet.</strong><br>Your pinned files appear here for quick access and even offline use.</p>
            `;
            pinnedWrapper.appendChild(empty);
        }

        this.elements.list.appendChild(pinnedWrapper);

        const recentResources = store.getRecentResources();
        if (recentResources.length > 0) {
            const recentWrapper = document.createElement('section');
            recentWrapper.className = 'dashboard-section recent-section';
            recentWrapper.innerHTML = `
                <div class="section-header">
                    <h2>Recently Opened</h2>
                    <div class="section-header-actions">
                        ${recentResources.length > homeLimit ? `<button class="btn text-btn" type="button" data-action="see-all-recent">See all ${recentResources.length}</button>` : ''}
                        <button class="btn text-btn" type="button" data-action="clear-recent" aria-label="Clear recently opened history">
                            <i class="ph ph-trash"></i> Clear
                        </button>
                    </div>
                </div>
            `;
            recentWrapper.querySelector('[data-action="see-all-recent"]')
                ?.addEventListener('click', () => this.renderFolder('recent'));
            recentWrapper.querySelector('[data-action="clear-recent"]').addEventListener('click', () => {
                store.clearRecent();
                this.renderHome();
            });
            const recentScroll = document.createElement('div');
            recentScroll.className = 'pinned-scroll-container';
            recentResources.slice(0, homeLimit).forEach(resource => {
                recentScroll.appendChild(this._createResourceCard(resource));
            });
            recentWrapper.appendChild(recentScroll);
            this.elements.list.appendChild(recentWrapper);
        }

        const resources = store.getResources();

        if (resources.length === 0) {
            if (store.state.loadFailed) {
                this._renderErrorState('home', 'The library could not be loaded. Check your connection and try again.');
                return;
            }
            const emptyLibrary = document.createElement('div');
            emptyLibrary.className = 'empty-library-state';
            emptyLibrary.innerHTML = `
                <div class="empty-library-icon">
                    <i class="ph ph-books"></i>
                </div>
                <h2>Welcome to TechBros Library</h2>
                <p>Your library is empty. Get started by adding your first resource!</p>
                <div class="empty-library-actions">
                    <button class="btn primary" data-action="upload">
                        <i class="ph ph-cloud-arrow-up"></i> Upload File
                    </button>
                    <p class="empty-library-hint">
                        <i class="ph ph-info"></i>
                        Supported formats: PDF, Word, PowerPoint, Excel, Video, Audio, Images
                    </p>
                </div>
            `;
            if (this._isAdmin()) {
                emptyLibrary.querySelector('[data-action="upload"]')
                    ?.addEventListener('click', () => this.triggerUploadFlow());
            } else {
                emptyLibrary.querySelector('p').textContent = 'No files are available yet. Check back soon.';
                emptyLibrary.querySelector('.empty-library-actions')?.remove();
            }
            this.elements.list.appendChild(emptyLibrary);
            return;
        }

        const stats = this._calculateStats(resources);
        const categoriesWrapper = document.createElement('section');
        categoriesWrapper.className = 'dashboard-section';
        categoriesWrapper.innerHTML = `
            <div class="section-header">
                <h2>Categories <span class="header-count">${resources.length} files total</span></h2>
            </div>
        `;

        const grid = document.createElement('div');
        grid.className = 'category-grid';

        const categories = [
            { id: 'video', name: 'Videos', icon: 'video', count: stats.video },
            { id: 'audio', name: 'Audio', icon: 'music-note', count: stats.audio },
            { id: 'pdf', name: 'PDFs', icon: 'file-pdf', count: stats.pdf },
            { id: 'word', name: 'Word Documents', icon: 'file-doc', count: stats.word },
            { id: 'presentation', name: 'Presentations', icon: 'file-ppt', count: stats.presentation },
            { id: 'spreadsheet', name: 'Spreadsheets', icon: 'file-xls', count: stats.spreadsheet },
            { id: 'image', name: 'Images', icon: 'image', count: stats.image },
            { id: 'other', name: 'Other Files', icon: 'file', count: stats.other }
        ];

        categories.forEach(cat => {
            if (cat.count > 0) {
                grid.appendChild(this._createCategoryCard(cat));
            }
        });

        if (this._isAdmin()) {
            grid.appendChild(this._createCategoryCard({
                id: 'upload',
                name: 'Upload File',
                icon: 'cloud-arrow-up',
                count: 'Add New'
            }));
        }

        categoriesWrapper.appendChild(grid);
        this.elements.list.appendChild(categoriesWrapper);

        const allFilesSection = document.createElement('section');
        allFilesSection.className = 'all-files-section';
        const allFilesButton = document.createElement('button');
        allFilesButton.type = 'button';
        allFilesButton.className = 'browse-all-files';
        allFilesButton.setAttribute('aria-label', `Browse all ${resources.length} files`);
        allFilesButton.innerHTML = `
            <span class="browse-all-files-icon"><i class="ph ph-files"></i></span>
            <span class="browse-all-files-copy">
                <strong>Browse all files</strong>
                <span>See every resource in one list</span>
            </span>
            <span class="browse-all-files-count">${resources.length} files</span>
            <i class="ph ph-arrow-right browse-all-files-arrow"></i>
        `;
        allFilesButton.addEventListener('click', () => this.renderFolder('all'));
        allFilesSection.appendChild(allFilesButton);
        this.elements.list.appendChild(allFilesSection);
    },

    renderFolder(folderId, { push = true } = {}) {
        this.currentFolder = folderId;
        if (push && history.state?.folder !== folderId) {
            history.pushState({ view: 'library', folder: folderId }, '');
        }
        this.elements.list.className = 'resource-grid';

        this._toggleViewControls(true);

        const allResources = store.getResources();
        let filtered;
        if (folderId === 'pinned') filtered = this._sortResources(store.getPinnedResources());
        else if (folderId === 'recent') filtered = [...store.getRecentResources()];
        else {
            filtered = this._sortResources(
                folderId === 'all'
                    ? allResources
                    : allResources.filter(resource => this._categoryOfResource(resource) === folderId)
            );
        }

        this._renderBreadcrumbs(folderId);
        this.renderList(filtered);
    },

    _toggleViewControls(show) {
        const controls = document.querySelector('.view-toggles');
        if (controls) controls.style.display = show ? 'flex' : 'none';
        // Sorting only means something inside a list of files.
        const sort = document.getElementById('library-sort');
        if (sort) sort.style.display = show ? '' : 'none';
    },

    goHome() {
        if (history.state?.folder) history.back();
        else this.renderHome();
    },

    _bindHistory() {
        window.addEventListener('popstate', (event) => {
            const folder = event.state?.folder;
            if (folder) {
                if (this.currentFolder !== folder) this.renderFolder(folder, { push: false });
            } else if (event.state?.view === 'library' && this.currentFolder !== null) {
                this.renderHome();
            }
        });
    },

    _renderBreadcrumbs(folderName) {
        this.elements.filterContainer.innerHTML = '';

        const nav = document.createElement('div');
        nav.className = 'breadcrumb';

        const backBtn = document.createElement('button');
        backBtn.className = 'btn-back';
        backBtn.innerHTML = '<i class="ph ph-arrow-left"></i> Back to Home';
        backBtn.onclick = () => this.goHome();
        backBtn.setAttribute('aria-label', 'Back to Home');

        const separator = document.createElement('span');
        separator.className = 'breadcrumb-separator';
        separator.innerHTML = '<i class="ph ph-caret-right"></i>';

        const labels = {
            all: 'All Files',
            pinned: 'Pinned Files',
            recent: 'Recently Opened',
            video: 'Videos',
            audio: 'Audio',
            pdf: 'PDFs',
            word: 'Word Documents',
            presentation: 'Presentations',
            spreadsheet: 'Spreadsheets',
            image: 'Images',
            other: 'Other Files'
        };
        const current = document.createElement('span');
        current.className = 'breadcrumb-item active';
        current.textContent = labels[folderName] || folderName;

        nav.appendChild(backBtn);
        nav.appendChild(separator);
        nav.appendChild(current);

        const missing = folderName === 'image' && this._isAdmin() ? store.getResources().filter(needsThumbnail).length : 0;
        if (missing > 0) nav.appendChild(this._createThumbnailButton(missing));

        this.elements.filterContainer.appendChild(nav);
    },

    // One Tab stop for the whole list. The row that holds it shows its own
    // controls (select, pin, menu) to Tab, so a keyboard user does not have to
    // cross several stops per file to get past the list. Arrow keys still move
    // between rows (see _enableKeyboardNavigation).
    _bindRowStops() {
        const list = this.elements.list;
        if (!list || list._rowStops) return;
        list._rowStops = true;
        const controls = (card) => card.querySelectorAll('button, input');

        list.addEventListener('focusin', (event) => {
            const card = event.target.closest?.('.resource-card');
            if (!card) return;
            if (this._stopCard !== card) {
                if (this._stopCard?.isConnected) {
                    this._stopCard.tabIndex = -1;
                    controls(this._stopCard).forEach(el => { el.tabIndex = -1; });
                }
                this._stopCard = card;
                card.tabIndex = 0;
            }
            controls(card).forEach(el => { el.tabIndex = 0; });
        });
        list.addEventListener('focusout', (event) => {
            const card = event.target.closest?.('.resource-card');
            if (card && !card.contains(event.relatedTarget)) controls(card).forEach(el => { el.tabIndex = -1; });
        });

        const ensureStop = () => {
            if (this._stopCard?.isConnected && list.contains(this._stopCard)) return;
            this._stopCard = null;
            const first = list.querySelector('.resource-card');
            if (first) {
                first.tabIndex = 0;
                this._stopCard = first;
            }
        };
        new MutationObserver(ensureStop).observe(list, { childList: true, subtree: true });
    },

    _createResourceCard(data) {
        const div = document.createElement('div');
        div.className = 'resource-card';
        div.dataset.resourceId = data.id;
        div.setAttribute('tabindex', '-1');
        div.setAttribute('role', 'group');
        div.setAttribute('aria-label', `File: ${data.title}`);

        div.addEventListener('click', (e) => {
            if (e.target.closest('.btn-pin')) return;
            this._openResource(data);
        });

        div.addEventListener('keydown', (event) => {
            if (event.target === div && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                this._openResource(data);
            }
        });

        const isPinned = store.isPinned(data.id);
        const select = document.createElement('input');
        select.type = 'checkbox';
        select.className = 'resource-select';
        select.setAttribute('aria-label', `Select ${data.title}`);
        select.checked = this.selectedIds.has(data.id);
        select.onclick = (event) => {
            event.stopPropagation();
            if (select.checked) this.selectedIds.add(data.id);
            else this.selectedIds.delete(data.id);
            this._refreshSelectionUI();
        };
        div.appendChild(select);

        const pinBtn = document.createElement('button');
        pinBtn.className = `btn-pin ${isPinned ? 'active' : ''}`;
        pinBtn.setAttribute('aria-label', isPinned ? `Unpin ${data.title}` : `Pin ${data.title} offline`);
        pinBtn.title = isPinned ? 'Remove offline copy' : 'Pin for offline use';
        pinBtn.innerHTML = `<i class="ph ph-push-pin"></i>`;

        pinBtn.onclick = async (e) => {
            e.stopPropagation();

            pinBtn.disabled = true;
            const originalIcon = pinBtn.innerHTML;
            pinBtn.innerHTML = '<i class="ph ph-spinner ph-spin"></i>';

            try {
                const newState = await store.togglePin(data.id, (percent, received, total) => {
                    pinBtn.innerHTML = `<span class="pin-progress">${percent}%</span>`;
                    pinBtn.title = total ? `Downloading ${common.formatBytes(received)} of ${common.formatBytes(total)}` : 'Downloading offline copy';
                });
                pinBtn.classList.toggle('active', newState);
                pinBtn.innerHTML = `<i class="ph ph-push-pin"></i>`;

                if (newState) {
                    common.showToast('Saved for offline use', 'success');
                } else {
                    common.showToast('Removed from offline files', 'info');
                }

                if (this.currentFolder === null) {
                    this.renderHome();
                } else if (this.currentFolder === 'pinned') {
                    this.renderFolder('pinned', { push: false });
                }
            } catch (err) {
                common.showToast('Failed to pin file. Check connection.', 'error');
                pinBtn.innerHTML = originalIcon;
            } finally {
                pinBtn.disabled = false;
            }
        };
        div.appendChild(pinBtn);

        const menuWrap = document.createElement('div');
        menuWrap.className = 'resource-menu-wrap';
        const menuBtn = document.createElement('button');
        menuBtn.className = 'resource-menu-btn';
        menuBtn.setAttribute('aria-label', `Actions for ${data.title}`);
        menuBtn.setAttribute('aria-expanded', 'false');
        menuBtn.innerHTML = '<i class="ph ph-dots-three-vertical"></i>';

        // The menu is built on first use: a list of 80 rows would otherwise
        // create 80 hidden menus (about 400 nodes and 320 closures) up front.
        let menu = null;
        const buildMenu = () => {
            menu = document.createElement('div');
            menu.className = 'resource-actions-menu';
            menu.setAttribute('role', 'menu');
            menu.innerHTML = `
                <button type="button" role="menuitem" data-action="open"><i class="ph ph-eye"></i><span>Open</span></button>
                <button type="button" role="menuitem" data-action="pin"><i class="ph ph-push-pin"></i><span>${pinBtn.classList.contains('active') ? 'Unpin' : 'Pin offline'}</span></button>
                <button type="button" role="menuitem" data-action="download"><i class="ph ph-download-simple"></i><span>Download</span></button>
                <button type="button" role="menuitem" data-action="share"><i class="ph ph-link"></i><span>Share link</span></button>
                ${store.canAirshare(data) ? '<button type="button" role="menuitem" data-action="airshare"><i class="ph ph-share-network"></i><span>Send via Airshare</span></button>' : ''}
            `;
            menu.onclick = (event) => event.stopPropagation();
            menu.querySelector('[data-action="open"]').onclick = () => {
                this._closeMenus();
                this._openResource(data);
            };
            menu.querySelector('[data-action="pin"]').onclick = () => {
                menu.classList.remove('open');
                menuBtn.setAttribute('aria-expanded', 'false');
                pinBtn.click();
            };
            menu.querySelector('[data-action="download"]').onclick = async () => {
                menu.classList.remove('open');
                try {
                    await store.downloadResource(data, (percent) => {
                        common.showToast(`Downloading ${percent}%`, 'info', 800);
                    });
                    common.showToast('Download started', 'success');
                } catch (error) {
                    common.showToast(error.message || 'Download failed', 'error');
                }
            };
            const airshareItem = menu.querySelector('[data-action="airshare"]');
            if (airshareItem) {
                airshareItem.onclick = () => {
                    this._closeMenus();
                    this._sendOneToAirshare(data);
                };
            }
            menu.querySelector('[data-action="share"]').onclick = async () => {
                menu.classList.remove('open');
                if (navigator.share) {
                    try {
                        await navigator.share({ title: data.title, url: new URL(data.url, location.href).href });
                    } catch (error) {
                        if (error.name !== 'AbortError') common.showToast('Could not share file', 'error');
                    }
                } else if (navigator.clipboard) {
                    await navigator.clipboard.writeText(new URL(data.url, location.href).href);
                    common.showToast('Link copied to clipboard', 'success');
                }
            };
            menuWrap.appendChild(menu);
            return menu;
        };

        menuBtn.onclick = (event) => {
            event.stopPropagation();
            const target = menu || buildMenu();
            this._closeMenus(target);
            const isOpen = target.classList.toggle('open');
            menuBtn.setAttribute('aria-expanded', String(isOpen));
        };

        menuWrap.appendChild(menuBtn);
        div.appendChild(menuWrap);

        const addedValue = data.added || data.date;
        const addedDate = addedValue ? new Date(addedValue) : null;
        const hasDate = addedDate !== null && !isNaN(addedDate.getTime());

        const iconDiv = document.createElement('div');
        iconDiv.className = 'card-icon';
        // A large library image without a thumbnail would be downloaded and decoded
        // in full just to fill 56 px, so it shows its icon until one exists.
        const previewable = data.thumb || !data.isCloud || !(Number(data.size) > SMALL_IMAGE_BYTES);
        if (data.type === 'image' && data.url && previewable) {
            const thumbnail = document.createElement('img');
            thumbnail.className = 'resource-thumbnail';
            thumbnail.src = data.thumb || data.url;
            thumbnail.alt = '';
            thumbnail.width = 56;
            thumbnail.height = 56;
            thumbnail.loading = 'lazy';
            thumbnail.decoding = 'async';
            thumbnail.addEventListener('error', () => {
                thumbnail.remove();
                iconDiv.innerHTML = this._getIconForType(data.type);
            });
            iconDiv.appendChild(thumbnail);
        } else {
            iconDiv.innerHTML = this._getIconForType(data.type);
        }

        const contentDiv = document.createElement('div');
        contentDiv.className = 'card-content';

        const title = document.createElement('h3');
        const openButton = document.createElement('button');
        openButton.type = 'button';
        openButton.className = 'resource-open-title';
        openButton.setAttribute('aria-label', `Open ${data.title}`);
        openButton.textContent = data.title;
        openButton.addEventListener('click', (event) => {
            event.stopPropagation();
            this._openResource(data);
        });
        title.appendChild(openButton);

        const meta = document.createElement('div');
        meta.className = 'meta';

        const typeName = data.type.toUpperCase();
        const typeSpan = document.createElement('span');
        typeSpan.className = 'resource-meta-type';
        typeSpan.innerHTML = `<i class="ph ph-file"></i> ${security.sanitizeText(typeName)}`;

        const sizeSpan = document.createElement('span');
        sizeSpan.className = 'resource-meta-size';
        sizeSpan.innerHTML = `<i class="ph ph-package"></i> ${common.formatBytes(data.size || 0)}`;

        const dateSpan = document.createElement('span');
        dateSpan.className = 'resource-meta-date';
        if (hasDate) {
            const date = addedDate;
            const now = new Date();
            const diffDays = Math.floor((now - date) / (1000 * 60 * 60 * 24));
            let dateStr;
            if (diffDays === 0) dateStr = 'Today';
            else if (diffDays === 1) dateStr = 'Yesterday';
            else if (diffDays < 7) dateStr = `${diffDays} days ago`;
            else dateStr = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
            dateSpan.innerHTML = `<i class="ph ph-clock"></i> ${dateStr}`;
            meta.appendChild(dateSpan);
        }

        meta.appendChild(typeSpan);
        meta.appendChild(sizeSpan);

        contentDiv.appendChild(title);
        contentDiv.appendChild(meta);

        const quickActions = document.createElement('div');
        quickActions.className = 'resource-card-actions';
        quickActions.innerHTML = `
            <button type="button" data-card-action="open"><i class="ph ph-eye"></i><span>Open</span></button>
            <button type="button" data-card-action="download"><i class="ph ph-download-simple"></i><span>Download</span></button>
        `;
        quickActions.querySelector('[data-card-action="open"]').onclick = (event) => {
            event.stopPropagation();
            this._openResource(data);
        };
        quickActions.querySelector('[data-card-action="download"]').onclick = async (event) => {
            event.stopPropagation();
            try {
                await store.downloadResource(data);
                common.showToast('Download started', 'success');
            } catch (error) {
                common.showToast(error.message || 'Download failed', 'error');
            }
        };
        contentDiv.appendChild(quickActions);

        div.appendChild(iconDiv);
        div.appendChild(contentDiv);

        div.querySelectorAll('button, input').forEach(el => { el.tabIndex = -1; });
        return div;
    },

    _createCategoryCard(cat) {
        const div = document.createElement('div');
        div.className = 'category-card';
        div.setAttribute('tabindex', '0');
        div.setAttribute('role', 'button');

        if (cat.id === 'upload') {
            div.classList.add('special-action');
            div.setAttribute('aria-label', `Upload new file`);
            div.onclick = () => this.triggerUploadFlow();
            div.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    this.triggerUploadFlow();
                }
            });
        } else {
            div.setAttribute('aria-label', `Open ${cat.name} category with ${cat.count} items`);
            div.onclick = () => this.renderFolder(cat.id);
            div.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    this.renderFolder(cat.id);
                }
            });
        }

        div.innerHTML = `
            <div class="category-icon">
                <i class="ph ph-${cat.icon}"></i>
            </div>
            <div class="category-info">
                <h3>${cat.name}</h3>
                <p>${cat.count} ${cat.id === 'upload' ? '' : Number(cat.count) === 1 ? 'item' : 'items'}</p>
            </div>
        `;
        return div;
    },

    _categoryOf(type, filename = '') {
        const name = filename.toLowerCase();
        if (type === 'pdf' || name.endsWith('.pdf')) return 'pdf';
        if (type === 'word' || name.match(/\.(doc|docx)$/)) return 'word';
        if (type === 'presentation' || name.match(/\.(ppt|pptx)$/)) return 'presentation';
        if (type === 'spreadsheet' || name.match(/\.(xls|xlsx)$/)) return 'spreadsheet';
        if (type === 'video' || type === 'audio' || type === 'image') return type;
        return 'other';
    },

    _categoryOfResource(resource) {
        return this._categoryOf(resource.type, resource.id || resource.url || resource.title || '');
    },

    _calculateStats(resources) {
        const stats = { video: 0, audio: 0, pdf: 0, word: 0, presentation: 0, spreadsheet: 0, image: 0, other: 0 };
        resources.forEach(r => {
            stats[this._categoryOfResource(r)]++;
        });
        return stats;
    },

    _createThumbnailButton(count) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn secondary btn-thumbnails';
        button.textContent = `Create thumbnails (${count})`;
        button.addEventListener('click', async () => {
            const pin = await this._askForSecret();
            if (!pin) return;

            button.disabled = true;
            try {
                const summary = await store.generateThumbnails(pin, ({ done, failed, total }) => {
                    button.textContent = `Creating thumbnails ${done + failed} of ${total}`;
                });
                const skipped = summary.failed ? `, ${summary.failed} skipped` : '';
                common.showToast(`Created ${summary.done} thumbnail${summary.done === 1 ? '' : 's'}${skipped}`, summary.failed ? 'info' : 'success');
            } catch (error) {
                common.showToast(error.message || 'Could not create thumbnails', 'error');
            }
            this.renderFolder('image');
        });
        return button;
    },

    renderList(resources) {
        if (!this.elements.list) return;
        this.elements.list.innerHTML = '';
        this.elements.list.className = 'resource-grid';
        this._applyViewLayout(store.state.settings?.layout);
        this.currentListResources = [...resources];
        resources = this._sortResources(resources);

        if (resources.length === 0) {
            this.elements.list.innerHTML = `
                <div class="empty-state" style="grid-column: 1/-1; text-align:center; padding: 4rem; color: var(--text-muted);">
                    <i class="ph ph-ghost" style="font-size: 64px; margin-bottom: 1rem; opacity: 0.8;"></i>
                    <p style="color: var(--text-main); font-weight: 500;">No resources found in this category.</p>
                    <button class="btn secondary" style="margin-top: 1rem;" data-action="back-home">
                        <i class="ph ph-arrow-left"></i> Back to Home
                    </button>
                </div>`;
            this.elements.list.querySelector('[data-action="back-home"]')
                ?.addEventListener('click', () => this.goHome());
            return;
        }

        const fragment = document.createDocumentFragment();
        const header = document.createElement('div');
        header.className = 'resource-list-header';
        header.setAttribute('aria-hidden', 'true');
        header.innerHTML = `
            <span></span>
            <span></span>
            <span>Name</span>
            <span class="list-heading-date">Date added</span>
            <span class="list-heading-type">Type</span>
            <span>Size</span>
            <span></span>
            <span></span>
        `;
        fragment.appendChild(header);
        const token = this._renderToken = (this._renderToken || 0) + 1;
        const FIRST_CHUNK = 40;
        const NEXT_CHUNK = 60;
        const list = this.elements.list;
        let next = 0;
        const appendChunk = (size) => {
            const part = document.createDocumentFragment();
            for (const end = Math.min(next + size, resources.length); next < end; next++) {
                part.appendChild(this._createResourceCard(resources[next]));
            }
            list.appendChild(part);
        };
        const fillRest = () => {
            if (token !== this._renderToken || next >= resources.length) return;
            appendChunk(NEXT_CHUNK);
            this._scheduleIdle(fillRest);
        };

        list.appendChild(fragment);
        appendChunk(FIRST_CHUNK);
        if (next < resources.length) this._scheduleIdle(fillRest);

        this._enableKeyboardNavigation();
    },

    _scheduleIdle(callback) {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(callback, { timeout: 200 });
        else setTimeout(callback, 16);
    },

    _enableKeyboardNavigation() {
        const list = this.elements.list;
        if (!list || list._keyboardNavigation) return;
        list._keyboardNavigation = true;

        // One listener for the whole list instead of one per card.
        list.addEventListener('keydown', (e) => {
            const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 'row', ArrowUp: '-row' }[e.key];
            if (step === undefined) return;
            const card = e.target.closest?.('.resource-card, .category-card');
            if (!card) return;

            const cards = [...list.querySelectorAll('.resource-card, .category-card')];
            const index = cards.indexOf(card);
            const cols = getComputedStyle(list).gridTemplateColumns?.split(' ').length || 3;
            const delta = step === 'row' ? cols : step === '-row' ? -cols : step;

            e.preventDefault();
            const target = Math.max(0, Math.min(index + delta, cards.length - 1));
            cards[target]?.focus();
        });
    },

    _getIconForType(type) {
        const map = {
            video: 'video',
            audio: 'music-note',
            pdf: 'file-pdf',
            word: 'file-doc',
            presentation: 'file-ppt',
            spreadsheet: 'file-xls',
            image: 'image',
            archive: 'file-archive',
            text: 'file-text',
            document: 'file-doc'
        };
        return `<i class="ph ph-${map[type] || 'file'}"></i>`;
    },

    _bindUpload() {
        this.elements.fileInput = document.createElement('input');
        this.elements.fileInput.type = 'file';
        this.elements.fileInput.style.display = 'none';
        document.body.appendChild(this.elements.fileInput);

        this.elements.fileInput.multiple = true;
        this.elements.fileInput.addEventListener('change', async (e) => {
            const files = Array.from(e.target.files || []);
            if (files.length === 0) return;

            try {
                await this._uploadFiles(files);
            } finally {
                this.elements.fileInput.value = '';
            }
        });
    },

    async _uploadFiles(files) {
        const pin = await this._askForSecret();
        if (!pin) return;

        const batch = files.length > 1;
        const uploaded = [];
        const skipped = [];
        const failed = [];
        let stoppedAt = -1;

        for (let index = 0; index < files.length; index++) {
            const file = files[index];

            // Already in the library (for example, an earlier batch was interrupted).
            if (batch && store.hasResource(file)) {
                skipped.push(file.name);
                continue;
            }

            const title = batch ? `(${index + 1} of ${files.length}) ${file.name}` : file.name;
            const modal = this._createProgressModal(title, file.size);
            document.body.appendChild(modal);

            try {
                await this._uploadOne(file, pin, modal, batch);
                uploaded.push(file.name);

                if (batch) {
                    modal.remove();
                } else {
                    this._showUploadSuccess(modal, file.name, file.size);
                }
            } catch (error) {
                modal.remove();
                if (error === 'cancelled') return;

                console.error(error);
                if (!batch) {
                    common.showToast('Upload failed: ' + error.message, 'error');
                    return;
                }

                failed.push({ name: file.name, message: error.message });
                // A wrong secret, disabled uploads or a lost connection would fail
                // every remaining file too, so stop and report.
                if (error.status === 401 || error.status === 503 || error.status === undefined) {
                    stoppedAt = index;
                    break;
                }
            }
        }

        if (uploaded.length > 0) this.renderHome();
        if (batch) this._reportBatch(files.length, uploaded, skipped, failed, stoppedAt);
    },

    // Uploads one file, showing progress in its modal. A 429 means the upload
    // limit for the minute was reached, so it waits and tries once more.
    async _uploadOne(file, pin, modal, batch) {
        const bar = modal.querySelector('.upload-progress-fill');
        const text = modal.querySelector('.upload-progress-text');
        const bytes = modal.querySelector('.upload-progress-bytes');

        const progressCallback = (percent, uploaded, total) => {
            if (bar) bar.style.width = `${percent}%`;
            if (text) text.textContent = `${percent}%`;
            if (bytes) {
                const uploadedMB = (uploaded / (1024 * 1024)).toFixed(2);
                const totalMB = (total / (1024 * 1024)).toFixed(2);
                bytes.textContent = `${uploadedMB} MB / ${totalMB} MB`;
            }
        };

        const INSTANT_THRESHOLD = 5 * 1024 * 1024;
        let animateInterval = null;
        if (file.size <= INSTANT_THRESHOLD) {
            let currentProgress = 0;
            animateInterval = setInterval(() => {
                currentProgress += 10;
                if (currentProgress <= 90) {
                    progressCallback(currentProgress, file.size * currentProgress / 100, file.size);
                } else {
                    clearInterval(animateInterval);
                }
            }, 40);
        }

        const options = { patientThumbnail: batch };
        try {
            try {
                return await store.uploadResource(file, pin, progressCallback, options);
            } catch (error) {
                if (error.status !== 429) throw error;
                const hint = modal.querySelector('.upload-hint');
                if (hint) hint.textContent = 'Upload limit reached. Waiting a minute before trying again...';
                await new Promise(resolve => setTimeout(resolve, this._uploadRateWait ?? 61000));
                if (hint) hint.textContent = 'Please wait while your file is being uploaded...';
                return await store.uploadResource(file, pin, progressCallback, options);
            }
        } finally {
            if (animateInterval) clearInterval(animateInterval);
        }
    },

    _reportBatch(total, uploaded, skipped, failed, stoppedAt) {
        const parts = [`Uploaded ${uploaded.length} of ${total} files`];
        if (skipped.length) parts.push(`${skipped.length} already in the library`);
        if (failed.length) parts.push(`${failed.length} failed`);
        let message = parts.join(', ');

        if (failed.length) message += `. ${failed[0].name}: ${failed[0].message}`;
        if (stoppedAt >= 0 && stoppedAt < total - 1) {
            const remaining = total - stoppedAt - 1;
            message += `. Stopped before the remaining ${remaining} file${remaining === 1 ? '' : 's'}; choose them again to continue.`;
        }

        common.showToast(message, failed.length ? 'error' : 'success', 8000);
    },

    _createProgressModal(filename, fileSize) {
        const modal = document.createElement('div');
        modal.className = 'modal upload-progress-modal';
        modal.style.display = 'flex';

        const sizeMB = (fileSize / (1024 * 1024)).toFixed(2);

        modal.innerHTML = `
            <div class="modal-content upload-widget" data-state="uploading">
                <div class="upload-header">
                    <h3>Uploading File</h3>
                    <div class="upload-controls">
                        <button class="btn-minimize" title="Minimize">
                            <i class="ph ph-minus"></i>
                        </button>
                    </div>
                </div>
                <div class="upload-body">
                    <p class="upload-filename">${this._escapeHtml(filename)}</p>
                    <div class="upload-progress-container">
                        <div class="upload-progress-bar">
                            <div class="upload-progress-fill"></div>
                        </div>
                        <div class="upload-progress-info">
                            <span class="upload-progress-text">0%</span>
                            <span class="upload-progress-bytes">0 MB / ${sizeMB} MB</span>
                        </div>
                    </div>
                    <p class="upload-hint">
                        Please wait while your file is being uploaded...
                    </p>
                </div>
            </div>
        `;

        const minimizeBtn = modal.querySelector('.btn-minimize');
        const widget = modal.querySelector('.upload-widget');

        minimizeBtn.addEventListener('click', () => {
            if (modal.classList.contains('minimized')) {
                modal.classList.remove('minimized');
                minimizeBtn.innerHTML = '<i class="ph ph-minus"></i>';
                minimizeBtn.title = 'Minimize';
            } else {
                modal.classList.add('minimized');
                minimizeBtn.innerHTML = '<i class="ph ph-arrows-out-simple"></i>';
                minimizeBtn.title = 'Expand';
            }
        });

        widget.addEventListener('click', (e) => {
            if (modal.classList.contains('minimized') && !e.target.closest('.upload-controls')) {
                minimizeBtn.click();
            }
        });

        return modal;
    },

    _showUploadSuccess(modal, filename, fileSize) {
        const widget = modal.querySelector('.upload-widget');
        const header = modal.querySelector('.upload-header h3');
        const controls = modal.querySelector('.upload-controls');
        const body = modal.querySelector('.upload-body');
        const sizeMB = (fileSize / (1024 * 1024)).toFixed(2);

        widget.setAttribute('data-state', 'success');
        header.textContent = 'Upload Complete!';

        controls.innerHTML = `
            <button class="btn-close" title="Close">
                <i class="ph ph-x"></i>
            </button>
        `;

        body.innerHTML = `
            <div class="upload-success-icon">
                <i class="ph ph-check-circle"></i>
            </div>
            <p class="upload-filename">${this._escapeHtml(filename)}</p>
            <p class="upload-success-size">${sizeMB} MB uploaded successfully</p>
        `;

        const closeBtn = controls.querySelector('.btn-close');
        closeBtn.addEventListener('click', () => {
            modal.remove();
        });

        setTimeout(() => {
            if (modal && !modal.classList.contains('minimized')) {
                modal.classList.add('minimized');
            }
        }, 2000);

        setTimeout(() => {
            modal.remove();
        }, 5000);
    },

    _escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    },

    _renderErrorState(context, message) {
        if (!this.elements.list) return;

        this.elements.list.innerHTML = '';
        const errorDiv = document.createElement('div');
        errorDiv.className = 'error-boundary-state';
        errorDiv.innerHTML = `
            <div class="error-icon">
                <i class="ph ph-warning-circle"></i>
            </div>
            <h3>Something went wrong</h3>
            <p>${this._escapeHtml(message)}</p>
            <button class="btn primary" data-action="reload">
                <i class="ph ph-arrow-clockwise"></i> Reload Page
            </button>
        `;
        errorDiv.querySelector('[data-action="reload"]')
            ?.addEventListener('click', () => location.reload());
        this.elements.list.appendChild(errorDiv);
    },

    // requestPin() rejects with 'cancelled' when the dialog is dismissed.
    // Callers that treat a dismissal as "do nothing" use this wrapper.
    async _askForSecret() {
        try {
            return await this.requestPin();
        } catch (error) {
            if (error === 'cancelled') return null;
            throw error;
        }
    },

    requestPin() {
        return new Promise((resolve, reject) => {
            const modal = document.getElementById('pin-modal');
            const form = document.getElementById('pin-form');
            const input = document.getElementById('upload-pin-input');
            const confirmBtn = document.getElementById('btn-pin-confirm');
            const cancelBtn = document.getElementById('btn-pin-cancel');
            const dialog = modal?.querySelector('.confirmation-dialog');

            if (!modal || !input || !form || !confirmBtn || !cancelBtn || !dialog) {
                return reject(new Error('Modal missing'));
            }

            const previousFocus = document.activeElement;
            input.value = '';
            modal.classList.remove('hidden');
            input.focus();

            const close = () => {
                modal.classList.add('hidden');
                form.onsubmit = null;
                cancelBtn.onclick = null;
                dialog.removeEventListener('keydown', handleKeydown);
                if (previousFocus?.isConnected) previousFocus.focus();
            };

            const handleKeydown = (event) => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    close();
                    reject('cancelled');
                } else if (event.key === 'Tab') {
                    if (event.shiftKey && document.activeElement === input) {
                        event.preventDefault();
                        confirmBtn.focus();
                    } else if (event.shiftKey && document.activeElement === cancelBtn) {
                        event.preventDefault();
                        input.focus();
                    } else if (!event.shiftKey && document.activeElement === confirmBtn) {
                        event.preventDefault();
                        input.focus();
                    }
                }
            };

            const submit = (e) => {
                if (e) e.preventDefault();
                const val = input.value;
                if (val) {
                    close();
                    resolve(val);
                }
            };

            form.onsubmit = submit;

            cancelBtn.onclick = () => {
                close();
                reject('cancelled');
            };

            dialog.addEventListener('keydown', handleKeydown);
        });
    },

    triggerUploadFlow() {
        if (this.elements.fileInput) {
            this.elements.fileInput.click();
        }
    },

    _bindSearch() {
        if (!this.elements.searchInput) return;
        this.elements.searchInput.setAttribute('aria-keyshortcuts', '/');
        let timeout;
        document.addEventListener('keydown', (event) => {
            const typing = event.target?.closest?.('input, textarea, select, [contenteditable="true"]');
            const hidden = this.elements.searchInput.closest('.hidden');
            if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !typing && !hidden) {
                event.preventDefault();
                this.elements.searchInput.focus();
                this.elements.searchInput.select();
            }
            if (event.key === 'Escape' && document.activeElement === this.elements.searchInput) {
                this.elements.searchInput.value = '';
                this.elements.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
                this.elements.searchInput.blur();
            }
        });
        let searchSeq = 0;
        this.elements.searchInput.addEventListener('input', (e) => {
            clearTimeout(timeout);
            const mySeq = ++searchSeq;
            const query = e.target.value.trim();

            timeout = setTimeout(async () => {
                if (query === '') {
                    this.renderHome();
                } else {
                    this.currentFolder = null;
                    const results = await store.search(query);
                    if (mySeq !== searchSeq) return;
                    this._renderBreadcrumbs('Search Results');
                    const count = document.createElement('span');
                    count.className = 'search-result-count';
                    count.textContent = `${results.length} result${results.length === 1 ? '' : 's'}`;
                    this.elements.filterContainer.appendChild(count);
                    this.renderList(results);
                }
            }, 300);
        });
    },

    _bindViewToggles() {
        this._applyViewLayout(store.state.settings?.layout);

        if (this.elements.btnGrid) {
            this.elements.btnGrid.addEventListener('click', () => {
                store.updateSetting('layout', 'grid');
                this._applyViewLayout('grid');
            });
        }
        if (this.elements.btnList) {
            this.elements.btnList.addEventListener('click', () => {
                store.updateSetting('layout', 'list');
                this._applyViewLayout('list');
            });
        }
    },

    _applyViewLayout(layout) {
        const isList = layout !== 'grid';
        this.elements.list?.classList.toggle('list-view', isList);
        this.elements.btnList?.classList.toggle('active', isList);
        this.elements.btnGrid?.classList.toggle('active', !isList);
        this.elements.btnList?.setAttribute('aria-pressed', String(isList));
        this.elements.btnGrid?.setAttribute('aria-pressed', String(!isList));
    },

    _bindCacheClear() {
        if (this.elements.btnClearCache) {
            this.elements.btnClearCache.addEventListener('click', () => {
                common.showConfirmationDialog(
                    'Remove all downloaded files from this device? Your settings stay.',
                    async () => {
                        try {
                            this.elements.btnClearCache.innerHTML = '<i class="ph ph-spinner ph-spin"></i>';

                            await caches.delete('techbros-resources-v1');
                            await caches.delete('techbros-pinned-v1');
                            localStorage.removeItem('techbros_pinned');
                            localStorage.removeItem('techbros_pinned_meta');
                            common.showToast('Downloaded files removed. Reloading...', 'success');
                            setTimeout(() => location.reload(), 1500);
                        } catch (error) {
                            common.showToast('Could not remove downloaded files', 'error');
                            this.elements.btnClearCache.innerHTML = '<i class="ph ph-trash"></i>';
                        }
                    }
                );
            });
        }
    }
};
