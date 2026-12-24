import { common } from '../src/ui/common.js';

describe('sidebar edge', () => {
    let sidebar, brand, rail, original;

    beforeEach(() => {
        document.body.innerHTML = `
            <aside id="main-sidebar" class="sidebar">
                <button id="brand-toggle" aria-expanded="true"></button>
                <div id="sidebar-rail" class="sidebar-rail" aria-hidden="true"></div>
            </aside>
            <div id="sidebar-overlay"></div>`;
        sidebar = document.getElementById('main-sidebar');
        brand = document.getElementById('brand-toggle');
        rail = document.getElementById('sidebar-rail');
        common.elements = { ...common.elements, sidebar, overlay: document.getElementById('sidebar-overlay') };
        original = window.innerWidth;
        window.innerWidth = 1280;
    });
    afterEach(() => { window.innerWidth = original; document.body.innerHTML = ''; });

    test('toggling collapses and expands, and the toggle button says which', () => {
        common.toggleSidebar();
        expect(sidebar.classList.contains('collapsed')).toBe(true);
        expect(brand.getAttribute('aria-expanded')).toBe('false');
        expect(rail.title).toBe('Expand sidebar');
        common.toggleSidebar();
        expect(sidebar.classList.contains('collapsed')).toBe(false);
        expect(brand.getAttribute('aria-expanded')).toBe('true');
        expect(rail.title).toBe('Collapse sidebar');
    });

    test('on a phone, expanded means the drawer is open', () => {
        window.innerWidth = 500;
        common.toggleSidebar();
        expect(sidebar.classList.contains('open')).toBe(true);
        expect(brand.getAttribute('aria-expanded')).toBe('true');
        common.closeSidebar();
        expect(brand.getAttribute('aria-expanded')).toBe('false');
    });

    test('the edge is hidden from assistive technology and not focusable', () => {
        expect(rail.getAttribute('aria-hidden')).toBe('true');
        expect(rail.hasAttribute('tabindex')).toBe(false);
        expect(rail.tagName).toBe('DIV');
    });
});
