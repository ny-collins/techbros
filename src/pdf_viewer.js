import * as pdfjsLib from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.js';

export class PDFViewer {
    constructor(container, url, filename = 'document.pdf') {
        this.container = container;
        this.url = url;
        this.filename = filename;
        this.pdfDoc = null;
        this.pageNum = 1;
        this.pageRendering = false;
        this.pageNumPending = null;
        this.scale = 1.0;
        this.canvas = null;
        this.ctx = null;
        this.pageLabel = null;
        this.touchStartDist = 0;
        this.touchStartScale = 1;
        this.isPinching = false;
        this.currentTransform = 1;
        this.pageElements = new Map();
        this.renderedPages = new Set();
        this.pageRenderTasks = new Map();
        this.pageRotations = new Map();
    }

    async init() {
        this._renderUI();

        try {
            this.container.classList.add('loading');

            const loadingTask = pdfjsLib.getDocument({
                url: this.url,
                disableAutoFetch: true,
                disableStream: true,
            });

            this.pdfDoc = await loadingTask.promise;
            this.container.classList.remove('loading');

            const savedPage = Number(localStorage.getItem(`techbros_pdf_page_${this.url}`));
            if (savedPage >= 1 && savedPage <= this.pdfDoc.numPages) {
                this.pageNum = savedPage;
            }
            this._loadPageRotations();
            this._updatePageLabel();
            this._updateNavigationControls();
            this._createScrollablePages();
            await this._renderVisiblePages();
            this._scrollToPage(this.pageNum, false);

        } catch (error) {
            console.error('[PDFViewer] Error loading PDF:', error);
            this.container.classList.remove('loading');
            this.container.innerHTML = `
                <div class="error-state">
                    <i class="ph ph-warning-circle"></i>
                    <p>Failed to load PDF.</p>
                </div>
            `;
            const openExternally = document.createElement('a');
            openExternally.href = this.url;
            openExternally.target = '_blank';
            openExternally.rel = 'noopener noreferrer';
            openExternally.className = 'btn secondary';
            openExternally.textContent = 'Open Externally';
            this.container.querySelector('.error-state').appendChild(openExternally);
        }
    }

    _renderUI() {
        this.container.innerHTML = '';
        this.container.className = 'pdf-viewer-container';

        const toolbar = document.createElement('div');
        toolbar.className = 'pdf-toolbar';
        toolbar.innerHTML = `
            <div class="pdf-controls">
                <button id="prev" class="btn-icon small" aria-label="Previous page" title="Previous (←)">
                    <i class="ph ph-caret-left"></i>
                </button>
                <div class="page-input-group">
                    <input type="number" id="page_input" min="1" value="1" aria-label="Page number" />
                    <span> / </span>
                    <span id="page_count" aria-live="polite">--</span>
                </div>
                <button id="next" class="btn-icon small" aria-label="Next page" title="Next (→)">
                    <i class="ph ph-caret-right"></i>
                </button>
            </div>
            <div class="pdf-zoom">
                <button id="fit_width" class="btn-icon small" aria-label="Fit to width" title="Fit Width">
                    <i class="ph ph-arrows-horizontal"></i>
                </button>
                <button id="zoom_out" class="btn-icon small" aria-label="Zoom out" title="Zoom Out (-)">
                    <i class="ph ph-minus"></i>
                </button>
                <span id="zoom_level" class="zoom-percentage">100%</span>
                <button id="zoom_in" class="btn-icon small" aria-label="Zoom in" title="Zoom In (+)">
                    <i class="ph ph-plus"></i>
                </button>
            </div>
            <div class="pdf-actions">
                <button id="rotate_page_left" class="btn-icon small" aria-label="Rotate current page left" title="Rotate page left">
                    <i class="ph ph-arrow-counter-clockwise"></i>
                </button>
                <button id="rotate_page_right" class="btn-icon small" aria-label="Rotate current page right" title="Rotate page right">
                    <i class="ph ph-arrow-clockwise"></i>
                </button>
                <button id="download_pdf" class="btn-icon small" aria-label="Download PDF" title="Download">
                    <i class="ph ph-download-simple"></i>
                </button>
                <button id="print_pdf" class="btn-icon small" aria-label="Print PDF" title="Print">
                    <i class="ph ph-printer"></i>
                </button>
                <button id="shortcuts_help" class="btn-icon small" aria-label="Keyboard shortcuts" title="Shortcuts (?)">
                    <i class="ph ph-keyboard"></i>
                </button>
            </div>
            <div class="pdf-search">
                <input id="pdf_search_input" type="search" placeholder="Find in PDF" aria-label="Find in PDF" />
                <button id="pdf_search_next" class="btn-icon small" aria-label="Find next" title="Find next">
                    <i class="ph ph-magnifying-glass"></i>
                </button>
            </div>
            <button id="pdf_outline" class="btn-icon small" aria-label="Table of contents" title="Table of contents">
                <i class="ph ph-list-bullets"></i>
            </button>
        `;

        const canvasWrapper = document.createElement('div');
        canvasWrapper.className = 'pdf-canvas-wrapper';
        canvasWrapper.setAttribute('aria-label', 'Scrollable PDF pages');
        canvasWrapper.tabIndex = 0;
        canvasWrapper.setAttribute('role', 'region');

        const status = document.createElement('div');
        status.className = 'pdf-status';
        status.id = 'pdf_status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        this.container.appendChild(toolbar);
        this.container.appendChild(status);
        this.container.appendChild(canvasWrapper);

        this.container.setAttribute('tabindex', '0');
        this.container.setAttribute('role', 'application');
        this.container.setAttribute('aria-label', 'PDF Viewer');

        this.container.addEventListener('keydown', (e) => {
            if (e.target.closest('input, textarea, select, button, [contenteditable="true"]')) return;
            switch(e.key) {
                case 'ArrowLeft':
                case 'PageUp':
                    e.preventDefault();
                    this.onPrevPage();
                    break;
                case 'ArrowRight':
                case 'PageDown':
                    e.preventDefault();
                    this.onNextPage();
                    break;
                case '+':
                case '=':
                    e.preventDefault();
                    this.fitToWidth = false;
                    this.scale = Math.min(3.0, this.scale + 0.2);
                    this.renderedPages?.clear();
                    this.renderPage(this.pageNum);
                    break;
                case '-':
                    e.preventDefault();
                    this.fitToWidth = false;
                    this.scale = Math.max(0.5, this.scale - 0.2);
                    this.renderedPages?.clear();
                    this.renderPage(this.pageNum);
                    break;
                case ' ':
                    e.preventDefault();
                    canvasWrapper.scrollBy({
                        top: canvasWrapper.clientHeight * 0.8,
                        behavior: 'smooth'
                    });
                    break;
            }
        });

        toolbar.querySelector('#prev').addEventListener('click', () => this.onPrevPage());
        toolbar.querySelector('#next').addEventListener('click', () => this.onNextPage());

        const pageInput = toolbar.querySelector('#page_input');
        pageInput.disabled = true;
        toolbar.querySelector('#prev').disabled = true;
        toolbar.querySelector('#next').disabled = true;
        pageInput.addEventListener('change', (e) => {
            const pageNum = parseInt(e.target.value);
            if (this.pdfDoc && pageNum >= 1 && pageNum <= this.pdfDoc.numPages) {
                this.pageNum = pageNum;
                this.queueRenderPage(this.pageNum);
            } else {
                e.target.value = this.pageNum;
            }
        });

        toolbar.querySelector('#fit_width').addEventListener('click', () => {
            this.fitToWidth = true;
            this.scale = 1.0;
            this.renderedPages?.clear();
            this.renderPage(this.pageNum);
        });

        toolbar.querySelector('#zoom_out').addEventListener('click', () => {
            this.fitToWidth = false;
            this.scale = Math.max(0.5, this.scale - 0.2);
            this.renderedPages?.clear();
            this.renderPage(this.pageNum);
        });
        toolbar.querySelector('#zoom_in').addEventListener('click', () => {
            this.fitToWidth = false;
            this.scale = Math.min(3.0, this.scale + 0.2);
            this.renderedPages?.clear();
            this.renderPage(this.pageNum);
        });

        toolbar.querySelector('#download_pdf').addEventListener('click', () => {
            const link = document.createElement('a');
            link.href = this.url;
            link.download = this.filename;
            link.click();
        });

        toolbar.querySelector('#print_pdf').addEventListener('click', () => {
            window.open(this.url, '_blank');
        });

        toolbar.querySelector('#rotate_page_left').addEventListener('click', () => this._rotateCurrentPage(-90));
        toolbar.querySelector('#rotate_page_right').addEventListener('click', () => this._rotateCurrentPage(90));
        toolbar.querySelector('#shortcuts_help').addEventListener('click', () => {
            this._showShortcutsDialog();
        });

        const searchInput = toolbar.querySelector('#pdf_search_input');
        searchInput.addEventListener('input', () => {
            searchInput.removeAttribute('aria-invalid');
            searchInput.removeAttribute('title');
            this._setStatus('');
        });
        toolbar.querySelector('#pdf_search_next').addEventListener('click', () => {
            this._searchPDF(searchInput.value);
        });
        searchInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') this._searchPDF(searchInput.value);
        });
        toolbar.querySelector('#pdf_outline').addEventListener('click', () => {
            this._showOutline();
        });

        this.pageInput = pageInput;
        this.zoomLabel = toolbar.querySelector('#zoom_level');
        this.status = status;
        this._setupInteraction(canvasWrapper);
    }

    _showShortcutsDialog() {
        const dialog = document.createElement('div');
        dialog.className = 'shortcuts-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'pdf-shortcuts-title');
        dialog.innerHTML = `
            <div class="shortcuts-content">
                <h3 id="pdf-shortcuts-title">Keyboard Shortcuts</h3>
                <div class="shortcuts-list">
                    <div class="shortcut-item">
                        <kbd>←</kbd><kbd>→</kbd>
                        <span>Previous / Next page</span>
                    </div>
                    <div class="shortcut-item">
                        <kbd>+</kbd><kbd>-</kbd>
                        <span>Zoom in / out</span>
                    </div>
                    <div class="shortcut-item">
                        <kbd>Ctrl</kbd> + <kbd>Wheel</kbd>
                        <span>Zoom with mouse</span>
                    </div>
                    <div class="shortcut-item">
                        <kbd>Space</kbd>
                        <span>Scroll down</span>
                    </div>
                </div>
                <button class="btn secondary" id="close-shortcuts">Got it</button>
            </div>
        `;

        const returnFocus = this.container.querySelector('#shortcuts_help');
        document.body.appendChild(dialog);

        const closeBtn = dialog.querySelector('#close-shortcuts');
        const close = () => {
            dialog.remove();
            returnFocus?.focus();
        };
        closeBtn.addEventListener('click', close);
        closeBtn.focus();

        dialog.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
            }
        });
        dialog.addEventListener('click', (event) => {
            if (event.target === dialog) close();
        });
    }

    _setStatus(message) {
        if (!this.status) return;
        this.status.textContent = message;
        this.status.classList.toggle('has-message', Boolean(message));
    }

    _setupInteraction(element) {
        element.addEventListener('touchstart', (e) => {
            if (e.touches.length === 2) {
                this.isPinching = true;
                this.touchStartDist = this._getTouchDistance(e.touches);
                this.touchStartScale = this.scale;
                e.preventDefault();
            }
        }, { passive: false });

        element.addEventListener('touchmove', (e) => {
            if (this.isPinching && e.touches.length === 2) {
                const dist = this._getTouchDistance(e.touches);
                const ratio = dist / this.touchStartDist;
                this.currentTransform = Math.max(0.5, Math.min(3.0, this.touchStartScale * ratio));
                e.preventDefault();
            }
        }, { passive: false });

        element.addEventListener('touchend', (e) => {
            if (this.isPinching && e.touches.length < 2) {
                this.isPinching = false;
                if (this.currentTransform) {
                    this.scale = this.currentTransform;
                    this.renderedPages?.clear();
                    this.renderPage(this.pageNum);
                }
            }
        });

        element.addEventListener('wheel', (e) => {
            if (e.ctrlKey) {
                e.preventDefault();

                const delta = e.deltaY * -0.01;
                const newScale = Math.min(Math.max(0.5, this.scale + delta), 3.0);

                if (Math.abs(newScale - this.scale) > 0.1) {
                    this.scale = newScale;
                    this.renderedPages?.clear();
                    this.renderPage(this.pageNum);
                }
            }
        }, { passive: false });
    }

    _getTouchDistance(touches) {
        return Math.hypot(
            touches[0].clientX - touches[1].clientX,
            touches[0].clientY - touches[1].clientY
        );
    }

    _rotationStorageKey() {
        return `techbros_pdf_rotations_${this.url}`;
    }

    _loadPageRotations() {
        try {
            const saved = JSON.parse(localStorage.getItem(this._rotationStorageKey()) || '{}');
            if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return;
            Object.entries(saved).forEach(([page, rotation]) => {
                const pageNumber = Number(page);
                if (
                    Number.isInteger(pageNumber) &&
                    pageNumber >= 1 &&
                    pageNumber <= this.pdfDoc.numPages &&
                    [90, 180, 270].includes(rotation)
                ) {
                    this.pageRotations.set(pageNumber, rotation);
                }
            });
        } catch (error) {
            console.warn('[PDFViewer] Saved page rotations could not be loaded:', error);
        }
    }

    async _rotateCurrentPage(direction) {
        if (!this.pdfDoc) return;
        const rotation = ((this.pageRotations.get(this.pageNum) || 0) + direction + 360) % 360;
        if (rotation === 0) this.pageRotations.delete(this.pageNum);
        else this.pageRotations.set(this.pageNum, rotation);
        localStorage.setItem(this._rotationStorageKey(), JSON.stringify(Object.fromEntries(this.pageRotations)));
        this._setStatus(`Page ${this.pageNum} rotated ${rotation}° from its original orientation.`);
        this.renderedPages.delete(this.pageNum);
        await this.renderPage(this.pageNum);
    }

    _createScrollablePages() {
        const wrapper = this.container.querySelector('.pdf-canvas-wrapper');
        if (!wrapper || !this.pdfDoc) return;
        wrapper.innerHTML = '';
        this.pageElements = new Map();
        this.renderedPages = new Set();

        for (let pageNumber = 1; pageNumber <= this.pdfDoc.numPages; pageNumber++) {
            const pageElement = document.createElement('section');
            pageElement.className = 'pdf-page';
            pageElement.dataset.pageNumber = String(pageNumber);
            pageElement.setAttribute('aria-label', `Page ${pageNumber}`);

            const canvas = document.createElement('canvas');
            canvas.setAttribute('aria-label', `PDF page ${pageNumber}`);
            pageElement.appendChild(canvas);

            const label = document.createElement('span');
            label.className = 'pdf-page-label';
            label.textContent = `${pageNumber}`;
            pageElement.appendChild(label);

            wrapper.appendChild(pageElement);
            this.pageElements.set(pageNumber, pageElement);
        }

        if ('IntersectionObserver' in window) {
            this.pageObserver = new IntersectionObserver(entries => {
                const visible = entries
                    .filter(entry => entry.isIntersecting)
                    .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
                if (visible.length === 0) return;

                const pageNumber = Number(visible[0].target.dataset.pageNumber);
                if (pageNumber !== this.pageNum) {
                    this.pageNum = pageNumber;
                    localStorage.setItem(`techbros_pdf_page_${this.url}`, String(pageNumber));
                    this._updateNavigationControls();
                }
                this._renderVisiblePages();
            }, { root: wrapper, threshold: [0.25, 0.5, 0.75] });

            this.pageElements.forEach(element => this.pageObserver.observe(element));
        }

        let scrollFrame = null;
        wrapper.addEventListener('scroll', () => {
            if (scrollFrame) cancelAnimationFrame(scrollFrame);
            scrollFrame = requestAnimationFrame(() => {
                const wrapperRect = wrapper.getBoundingClientRect();
                let closest = null;
                let closestDistance = Infinity;

                this.pageElements.forEach((element, pageNumber) => {
                    const rect = element.getBoundingClientRect();
                    const distance = Math.abs(rect.top - wrapperRect.top);
                    if (distance < closestDistance) {
                        closestDistance = distance;
                        closest = pageNumber;
                    }
                });

                if (closest && closest !== this.pageNum) {
                    this.pageNum = closest;
                    localStorage.setItem(`techbros_pdf_page_${this.url}`, String(closest));
                    this._updateNavigationControls();
                }
                this._renderVisiblePages();
            });
        });
    }

    async _renderVisiblePages() {
        if (!this.pdfDoc) return;
        const first = Math.max(1, this.pageNum - 2);
        const last = Math.min(this.pdfDoc.numPages, this.pageNum + 2);
        for (let pageNumber = first; pageNumber <= last; pageNumber++) {
            await this._renderSinglePage(pageNumber);
        }
    }

    async _renderSinglePage(num) {
        if (!this.pdfDoc || this.renderedPages?.has(num)) return;
        const pageElement = this.pageElements?.get(num);
        if (!pageElement) return;

        try {
            const page = await this.pdfDoc.getPage(num);
            const wrapper = this.container.querySelector('.pdf-canvas-wrapper');
            const canvas = pageElement.querySelector('canvas');
            const context = canvas.getContext('2d', { alpha: false });

            const existingTask = this.pageRenderTasks.get(num);
            if (existingTask) {
                existingTask.cancel?.();
                this.pageRenderTasks.delete(num);
            }

            if (this.scale === 1.0 && wrapper && !this.isPinching) {
                const availWidth = wrapper.clientWidth || window.innerWidth;
                const baseViewport = page.getViewport({ scale: 1.0 });
                if (baseViewport.width > availWidth - 40) {
                    this.scale = (availWidth - 40) / baseViewport.width;
                }
            }

            const rotation = ((Number(page.rotate) || 0) + (this.pageRotations.get(num) || 0) + 360) % 360;
            const viewport = page.getViewport({ scale: this.scale, rotation });
            const outputScale = window.devicePixelRatio || 1;
            canvas.width = Math.floor(viewport.width * outputScale);
            canvas.height = Math.floor(viewport.height * outputScale);
            canvas.style.width = `${Math.floor(viewport.width)}px`;
            canvas.style.height = `${Math.floor(viewport.height)}px`;
            context.setTransform?.(1, 0, 0, 1, 0, 0);
            context.clearRect?.(0, 0, canvas.width, canvas.height);
            const renderContext = {
                canvasContext: context,
                viewport,
                transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null
            };
            const renderTask = page.render(renderContext);
            this.pageRenderTasks.set(num, renderTask);
            await renderTask.promise;
            if (this.pageRenderTasks.get(num) === renderTask) {
                this.pageRenderTasks.delete(num);
            }
            this.renderedPages.add(num);
            this.canvas = canvas;
            this.ctx = context;
        } catch (error) {
            if (error?.name !== 'RenderingCancelledException') {
                console.error('[PDFViewer] Page render failed:', error);
            }
        }
    }

    _scrollToPage(num, smooth = true) {
        const pageElement = this.pageElements?.get(num);
        if (!pageElement) return;
        pageElement.scrollIntoView?.({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
    }

    async renderPage(num) {
        if (!this.pdfDoc) return;
        this.pageRendering = true;
        this.pageNum = num;
        localStorage.setItem(`techbros_pdf_page_${this.url}`, String(num));

        this.renderedPages?.delete(num);
        await this._renderSinglePage(num);
        await this._renderVisiblePages();
        this._scrollToPage(num);
        this.pageRendering = false;

        this._updateNavigationControls();
        if (this.zoomLabel) this.zoomLabel.textContent = `${Math.round(this.scale * 100)}%`;
        this._updatePageLabel();
        this._prefetchNextPage(num + 1);
        if (this.pageNumPending !== null) {
            const pendingPage = this.pageNumPending;
            this.pageNumPending = null;
            this.queueRenderPage(pendingPage);
        }
    }

    _prefetchNextPage(num) {
        if (this.pdfDoc && num <= this.pdfDoc.numPages) {
            this.pdfDoc.getPage(num).then(page => {
            }).catch(() => {});
        }
    }

    queueRenderPage(num) {
        if (this.pageRendering) {
            this.pageNumPending = num;
        } else {
            this.renderPage(num);
        }
    }

    onPrevPage() {
        if (!this.pdfDoc || this.pageNum <= 1) return;
        this.pageNum--;
        this.queueRenderPage(this.pageNum);
    }

    onNextPage() {
        if (!this.pdfDoc || this.pageNum >= this.pdfDoc.numPages) return;
        this.pageNum++;
        this.queueRenderPage(this.pageNum);
    }

    _updateNavigationControls() {
        if (this.pageInput) this.pageInput.value = String(this.pageNum);
        const previous = this.container?.querySelector('#prev');
        const next = this.container?.querySelector('#next');
        if (previous) previous.disabled = !this.pdfDoc || this.pageNum <= 1;
        if (next) next.disabled = !this.pdfDoc || this.pageNum >= this.pdfDoc.numPages;
    }

    _updatePageLabel() {
        const countSpan = this.container.querySelector('#page_count');
        if (countSpan && this.pdfDoc) countSpan.textContent = this.pdfDoc.numPages;
    }

    async _searchPDF(query) {
        const term = (query || '').trim().toLowerCase();
        if (!term || !this.pdfDoc) return;

        const searchInput = this.container.querySelector('#pdf_search_input');
        searchInput?.removeAttribute('aria-invalid');
        searchInput?.removeAttribute('title');
        this._setStatus('Searching…');

        try {
            for (let pageNumber = 1; pageNumber <= this.pdfDoc.numPages; pageNumber++) {
                if (pageNumber < this.pageNum && this._lastSearchTerm === term) continue;
                const page = await this.pdfDoc.getPage(pageNumber);
                const content = await page.getTextContent();
                const text = content.items.map(item => item.str || '').join(' ').toLowerCase();
                if (text.includes(term)) {
                    this._lastSearchTerm = term;
                    this.pageNum = pageNumber;
                    this.queueRenderPage(pageNumber);
                    this.container.querySelector('#page_input').value = pageNumber;
                    this._setStatus(`Found “${query.trim()}” on page ${pageNumber}.`);
                    return;
                }
            }
            searchInput?.setAttribute('aria-invalid', 'true');
            searchInput?.setAttribute('title', 'No matches found');
            this._setStatus(`No matches found for “${query.trim()}”.`);
        } catch (error) {
            console.error('[PDFViewer] PDF search failed:', error);
            this._setStatus('Could not search this PDF.');
        }
    }

    async _showOutline() {
        if (!this.pdfDoc) return;
        const outline = await this.pdfDoc.getOutline();
        if (!outline || outline.length === 0) {
            this._setStatus('This PDF does not include a table of contents.');
            return;
        }

        const dialog = document.createElement('div');
        dialog.className = 'shortcuts-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'pdf-outline-title');
        const content = document.createElement('div');
        content.className = 'shortcuts-content pdf-outline-content';
        const header = document.createElement('div');
        header.className = 'pdf-outline-header';
        header.innerHTML = `
            <h3 id="pdf-outline-title">Table of contents</h3>
            <button type="button" class="btn-icon pdf-outline-close" aria-label="Close table of contents">
                <i class="ph ph-x"></i>
            </button>
        `;
        const list = document.createElement('div');
        list.className = 'pdf-outline-list';
        const returnFocus = this.container.querySelector('#pdf_outline');

        const addItem = (item) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = item.title;
            button.addEventListener('click', async () => {
                if (item.dest) {
                    const dest = typeof item.dest === 'string'
                        ? await this.pdfDoc.getDestination(item.dest)
                        : item.dest;
                    if (dest) {
                        const pageIndex = await this.pdfDoc.getPageIndex(dest[0]);
                        this.pageNum = pageIndex + 1;
                        this.queueRenderPage(this.pageNum);
                    }
                }
                close();
            });
            list.appendChild(button);
            if (item.items) item.items.forEach(addItem);
        };
        outline.forEach(addItem);

        const close = () => {
            dialog.remove();
            returnFocus?.focus();
        };
        const closeButton = header.querySelector('.pdf-outline-close');
        closeButton.addEventListener('click', close);
        content.appendChild(header);
        content.appendChild(list);
        dialog.appendChild(content);
        document.body.appendChild(dialog);
        closeButton.focus();
        dialog.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
            }
        });
        dialog.addEventListener('click', (event) => {
            if (event.target === dialog) close();
        });
    }

    cleanup() {
        if (this.pageObserver) {
            this.pageObserver.disconnect();
            this.pageObserver = null;
        }
        this.pageRenderTasks?.forEach(task => {
            try { task.cancel(); } catch (_) {}
        });
        this.pageRenderTasks?.clear();
        this.pageElements?.clear();
        this.renderedPages?.clear();
        const prevBtn = this.container.querySelector('#prev');
        const nextBtn = this.container.querySelector('#next');

        if (prevBtn) prevBtn.replaceWith(prevBtn.cloneNode(true));
        if (nextBtn) nextBtn.replaceWith(nextBtn.cloneNode(true));

        if (this.pdfDoc) {
            this.pdfDoc.destroy && this.pdfDoc.destroy();
            this.pdfDoc = null;
        }

        if (this.ctx && this.canvas) {
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }

        this.canvas = null;
        this.ctx = null;
        this.container = null;
    }
}
