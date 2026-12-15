import { PDFViewer } from '../src/pdf_viewer.js';

jest.mock('pdfjs-dist', () => ({
    GlobalWorkerOptions: { workerSrc: '' },
    getDocument: jest.fn(() => ({
        promise: Promise.resolve({
            numPages: 5,
            getPage: jest.fn(() => Promise.resolve({
                rotate: 180,
                getViewport: jest.fn(() => ({ width: 600, height: 800 })),
                render: jest.fn(() => ({ promise: Promise.resolve() })),
                getTextContent: jest.fn(() => Promise.resolve({ items: [{ str: 'sample content' }] }))
            })),
            getOutline: jest.fn(() => Promise.resolve(null))
        })
    }))
}));

describe('PDFViewer', () => {
    let container;
    let viewer;

    beforeEach(() => {
        document.body.innerHTML = '';
        container = document.createElement('div');
        document.body.appendChild(container);
        viewer = new PDFViewer(container, 'mock.pdf');

        HTMLCanvasElement.prototype.getContext = jest.fn(() => ({
            drawImage: jest.fn(),
            save: jest.fn(),
            restore: jest.fn(),
            scale: jest.fn()
        }));
    });

    test('initializes and renders UI', async () => {
        await viewer.init();

        expect(container.querySelector('.pdf-toolbar')).not.toBeNull();
        expect(container.querySelector('canvas')).not.toBeNull();
        expect(container.querySelector('#page_count').textContent).toBe('5');
        expect(container.querySelector('#page_input').value).toBe('1');
    });

    test('navigates pages', async () => {
        await viewer.init();

        viewer.onNextPage();
        expect(viewer.pageNum).toBe(2);

        viewer.onPrevPage();
        expect(viewer.pageNum).toBe(1);
    });

    test('handles zoom', async () => {
        await viewer.init();
        const initialScale = viewer.scale;

        container.querySelector('#zoom_in').click();
        expect(viewer.scale).toBeGreaterThan(initialScale);

        container.querySelector('#zoom_out').click();
        expect(viewer.scale).toBe(initialScale);
    });

    test('creates a scrollable page sequence', async () => {
        await viewer.init();

        const pages = container.querySelectorAll('.pdf-page');
        const wrapper = container.querySelector('.pdf-canvas-wrapper');
        expect(pages).toHaveLength(5);
        expect(pages[0].dataset.pageNumber).toBe('1');
        expect(pages[4].dataset.pageNumber).toBe('5');
        expect(wrapper.getAttribute('aria-label')).toBe('Scrollable PDF pages');
    });

    test('keyboard shortcuts navigate pages and ignore form fields', async () => {
        await viewer.init();

        container.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'ArrowRight',
            bubbles: true,
            cancelable: true
        }));
        expect(viewer.pageNum).toBe(2);

        const pageInput = container.querySelector('#page_input');
        pageInput.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'ArrowRight',
            bubbles: true,
            cancelable: true
        }));
        expect(viewer.pageNum).toBe(2);
    });

    test('shows accessible feedback for PDF searches and missing outlines', async () => {
        await viewer.init();
        const searchInput = container.querySelector('#pdf_search_input');

        await viewer._searchPDF('sample');
        expect(container.querySelector('#pdf_status').textContent).toContain('Found');

        await viewer._searchPDF('not present');
        expect(searchInput.getAttribute('aria-invalid')).toBe('true');
        expect(container.querySelector('#pdf_status').textContent).toContain('No matches');

        await viewer._showOutline();
        expect(container.querySelector('#pdf_status').textContent).toContain('does not include a table of contents');
    });

    test('closes the shortcuts dialog with Escape and returns focus', async () => {
        await viewer.init();
        const shortcutsButton = container.querySelector('#shortcuts_help');

        viewer._showShortcutsDialog();
        const dialog = document.querySelector('.shortcuts-dialog');
        expect(dialog.getAttribute('role')).toBe('dialog');
        expect(dialog.getAttribute('aria-modal')).toBe('true');

        dialog.querySelector('#close-shortcuts').dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true
        }));

        expect(document.querySelector('.shortcuts-dialog')).toBeNull();
        expect(document.activeElement).toBe(shortcutsButton);
    });

    test('rotates only the current page and persists correction to rotation metadata', async () => {
        await viewer.init();
        viewer.pageNum = 2;

        await viewer._rotateCurrentPage(90);
        await viewer._rotateCurrentPage(90);

        const getPage = viewer.pdfDoc.getPage;
        const pageResult = getPage.mock.results
            .filter((_, index) => getPage.mock.calls[index][0] === 2)
            .at(-1);
        const correctedPage = await pageResult.value;

        expect(correctedPage.getViewport).toHaveBeenLastCalledWith({
            scale: viewer.scale,
            rotation: 0
        });
        expect(viewer.pageRotations.get(2)).toBe(180);
        expect(viewer.pageRotations.has(1)).toBe(false);
        expect(localStorage.setItem).toHaveBeenCalledWith(
            'techbros_pdf_rotations_mock.pdf',
            JSON.stringify({ 2: 180 })
        );
    });
});
