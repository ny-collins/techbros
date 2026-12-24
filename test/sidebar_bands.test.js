import fs from 'fs';
import path from 'path';
import { common } from '../src/ui/common.js';

const css = fs.readFileSync(path.join(process.cwd(), 'src/style.css'), 'utf8');

describe('sidebar at every width', () => {
    let sidebar, overlay, main, opener, original;
    const at = (width) => {
        window.innerWidth = width;
        common._applySidebarBand();
        common._syncSidebarState();
    };

    beforeEach(() => {
        document.body.innerHTML = `
            <aside id="main-sidebar" class="sidebar">
                <button id="brand-toggle"></button>
                <nav>
                    <a href="#library" class="nav-link active"><i></i> <span>Library</span></a>
                    <a href="#p2p" class="nav-link"><i></i> <span>Airshare</span></a>
                </nav>
            </aside>
            <div id="sidebar-overlay"></div>
            <main id="main-content"><button id="mobile-menu-toggle"></button></main>`;
        sidebar = document.getElementById('main-sidebar');
        overlay = document.getElementById('sidebar-overlay');
        main = document.getElementById('main-content');
        opener = document.getElementById('mobile-menu-toggle');
        common.elements = { ...common.elements, sidebar, overlay };
        common._band = undefined;
        original = window.innerWidth;
    });
    afterEach(() => { window.innerWidth = original; document.body.innerHTML = ''; });

    test('a desktop starts expanded and a tablet starts narrow, and the toggle works on both', () => {
        at(1280);
        expect(sidebar.classList.contains('collapsed')).toBe(false);

        common._band = undefined;
        at(900);
        expect(sidebar.classList.contains('collapsed')).toBe(true);
        common.toggleSidebar();
        expect(sidebar.classList.contains('collapsed')).toBe(false);
        expect(document.getElementById('brand-toggle').getAttribute('aria-expanded')).toBe('true');
        expect(opener.getAttribute('aria-expanded')).toBe('true');
    });

    test('a choice made inside a band survives resizing within it', () => {
        at(900);
        common.toggleSidebar();
        at(1000);
        expect(sidebar.classList.contains('collapsed')).toBe(false);
    });

    test('crossing into another band starts from that band\'s default', () => {
        at(1280);
        common.toggleSidebar();
        expect(sidebar.classList.contains('collapsed')).toBe(true);
        at(500);
        expect(sidebar.classList.contains('collapsed')).toBe(false);
        common.toggleSidebar();
        expect(sidebar.classList.contains('open')).toBe(true);
        at(1280);
        expect(sidebar.classList.contains('open')).toBe(false);
        expect(overlay.classList.contains('active')).toBe(false);
        expect(main.hasAttribute('inert')).toBe(false);
    });

    test('collapsed links keep their text and gain a tooltip; expanded ones have none', () => {
        at(900);
        const links = [...sidebar.querySelectorAll('.nav-link')];
        expect(links.map(link => link.title)).toEqual(['Library', 'Airshare']);
        expect(links.every(link => link.querySelector('span'))).toBe(true);
        common.toggleSidebar();
        expect(links.every(link => !link.hasAttribute('title'))).toBe(true);
    });

    test('the phone drawer makes the page inert, takes focus, and gives it back', () => {
        at(500);
        opener.focus();
        common.toggleSidebar();
        expect(main.hasAttribute('inert')).toBe(true);
        expect(overlay.classList.contains('active')).toBe(true);
        expect(document.activeElement).toBe(sidebar.querySelector('.nav-link.active'));

        common.closeSidebar();
        expect(main.hasAttribute('inert')).toBe(false);
        expect(document.activeElement).toBe(opener);
        expect(opener.getAttribute('aria-expanded')).toBe('false');
    });
});

describe('sidebar stylesheet', () => {
    test('no media query pins the sidebar narrow whatever the toggle says', () => {
        expect(css).not.toMatch(/@media \(min-width: 769px\) and \(max-width: 1024px\) \{\s*\.sidebar \{ width: var\(--sidebar-mini\)/);
    });

    test('collapsed labels are visually hidden, not removed from the accessibility tree', () => {
        const rule = css.match(/\.sidebar\.collapsed \.nav-link span,\s*\.sidebar\.collapsed \.status-indicator \.text \{([^}]*)\}/)[1];
        expect(rule).toMatch(/clip-path:\s*inset\(50%\)/);
        expect(rule).not.toMatch(/display\s*:\s*none/);
    });

    test('the drawer close button is hidden unless the drawer is in use', () => {
        const rule = css.match(/\n\.sidebar-close-btn \{([^}]*)\}/)[1];
        expect(rule).toMatch(/display:\s*none/);
        expect(rule).not.toMatch(/display:\s*(flex|block)/);
    });

    test('the link list scrolls on a short window', () => {
        expect(css.match(/\n\.nav-menu \{([^}]*)\}/)[1]).toMatch(/overflow-y:\s*auto/);
    });
});
