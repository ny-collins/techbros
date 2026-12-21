import { store } from '../src/store.js';
import { common } from '../src/ui/common.js';
import { library } from '../src/ui/library.js';

const key = (k, extra = {}) => new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra });

describe('Escape and the sidebar', () => {
    let sidebar;

    beforeEach(() => {
        sidebar = document.createElement('aside');
        common.elements = { ...common.elements, sidebar, overlay: null };
    });

    test('does not collapse the desktop sidebar', () => {
        common._handleEscape(key('Escape'));
        expect(sidebar.classList.contains('collapsed')).toBe(false);
    });

    test('closes the open mobile drawer', () => {
        sidebar.classList.add('open');
        const original = window.innerWidth;
        window.innerWidth = 500;
        common._handleEscape(key('Escape'));
        window.innerWidth = original;
        expect(sidebar.classList.contains('open')).toBe(false);
    });

    test('leaves an Escape that something else already handled alone', () => {
        sidebar.classList.add('open');
        const event = key('Escape');
        event.preventDefault();
        common._handleEscape(event);
        expect(sidebar.classList.contains('open')).toBe(true);
    });
});

describe('unhandled rejections', () => {
    let showError;

    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        showError = jest.spyOn(common, 'showError').mockImplementation(() => {});
    });

    afterEach(() => jest.restoreAllMocks());

    const reject = (reason) => {
        const event = { reason, preventDefault: jest.fn() };
        common._handleRejection(event);
        return event;
    };

    test('a dismissed dialog is silent', () => {
        const event = reject('cancelled');
        expect(showError).not.toHaveBeenCalled();
        expect(event.preventDefault).toHaveBeenCalled();
    });

    test('a failed fetch is silent', () => {
        reject(new TypeError('Failed to fetch'));
        expect(showError).not.toHaveBeenCalled();
    });

    test('anything else shows one generic toast, never the raw message', () => {
        reject(new Error('db exploded at 0x1f'));
        expect(showError).toHaveBeenCalledTimes(1);
        expect(showError.mock.calls[0][0]).toBe('An unexpected error occurred. Please try again.');
    });
});

describe('toast timing', () => {
    let container;

    beforeEach(() => {
        jest.useFakeTimers();
        container = document.createElement('div');
        document.body.appendChild(container);
        common.elements = { ...common.elements, toastContainer: container };
    });

    afterEach(() => {
        jest.useRealTimers();
        container.remove();
    });

    test('disappears after its duration', () => {
        common.showToast('hello', 'info', 1000);
        jest.advanceTimersByTime(1001);
        expect(container.children).toHaveLength(0);
    });

    test('stays while hovered and goes after the pointer leaves', () => {
        const toast = common.showToast('hello', 'info', 1000);
        jest.advanceTimersByTime(500);
        toast.dispatchEvent(new Event('mouseenter'));
        jest.advanceTimersByTime(10000);
        expect(container.children).toHaveLength(1);

        toast.dispatchEvent(new Event('mouseleave'));
        jest.advanceTimersByTime(1499);
        expect(container.children).toHaveLength(1);
        jest.advanceTimersByTime(2);
        expect(container.children).toHaveLength(0);
    });

    test('stays while it holds keyboard focus', () => {
        const toast = common.showToast('hello', 'error', 1000);
        toast.dispatchEvent(new Event('focusin'));
        jest.advanceTimersByTime(10000);
        expect(container.children).toHaveLength(1);
        toast.dispatchEvent(new Event('focusout'));
        jest.advanceTimersByTime(1600);
        expect(container.children).toHaveLength(0);
    });
});

describe('library keyboard shortcuts and menus', () => {
    let input;

    beforeEach(() => {
        document.body.innerHTML = '<div id="list"></div><div id="bar"><input id="s" type="search"></div>';
        input = document.getElementById('s');
        library.elements = { list: document.getElementById('list'), searchInput: input, filterContainer: document.createElement('div') };
        jest.spyOn(library, '_applyViewLayout').mockImplementation(() => {});
        jest.spyOn(store, 'isPinned').mockReturnValue(false);
    });

    afterEach(() => jest.restoreAllMocks());

    test('"/" focuses search; Ctrl+F is left to the browser', () => {
        library._bindSearch();

        const slash = key('/');
        document.body.dispatchEvent(slash);
        expect(document.activeElement).toBe(input);
        expect(slash.defaultPrevented).toBe(true);

        input.blur();
        const find = key('f', { ctrlKey: true });
        document.body.dispatchEvent(find);
        expect(find.defaultPrevented).toBe(false);
        expect(document.activeElement).not.toBe(input);
    });

    test('"/" typed into another field stays there', () => {
        library._bindSearch();
        const other = document.createElement('input');
        document.body.appendChild(other);
        other.focus();
        other.dispatchEvent(key('/'));
        expect(document.activeElement).toBe(other);
    });

    test('opening a menu closes the others; outside click and Esc close it', () => {
        library._bindMenuDismissal();
        library.renderList([
            { id: 'a', title: 'A', type: 'pdf', size: 1, url: '/a.pdf' },
            { id: 'b', title: 'B', type: 'pdf', size: 1, url: '/b.pdf' }
        ]);
        const [first, second] = [...document.querySelectorAll('.resource-menu-btn')];

        first.click();
        second.click();
        const menus = document.querySelectorAll('.resource-actions-menu');
        expect(menus[0].classList.contains('open')).toBe(false);
        expect(first.getAttribute('aria-expanded')).toBe('false');
        expect(menus[1].classList.contains('open')).toBe(true);

        document.body.click();
        expect(menus[1].classList.contains('open')).toBe(false);

        second.click();
        const esc = key('Escape');
        second.dispatchEvent(esc);
        expect(menus[1].classList.contains('open')).toBe(false);
        expect(document.activeElement).toBe(second);
    });
});

describe('categories and the Back button', () => {
    beforeEach(() => {
        document.body.innerHTML = '<div id="list"></div>';
        library.elements = { list: document.getElementById('list'), filterContainer: document.createElement('div') };
        library.currentFolder = null;
        history.replaceState({ view: 'library' }, '');
        jest.spyOn(store, 'getResources').mockReturnValue([]);
        jest.spyOn(library, '_applyViewLayout').mockImplementation(() => {});
    });

    afterEach(() => jest.restoreAllMocks());

    test('opening a category adds one history entry; re-rendering it adds none', () => {
        const before = history.length;
        library.renderFolder('pdf');
        expect(history.state).toEqual({ view: 'library', folder: 'pdf' });
        expect(history.length).toBe(before + 1);

        library.renderFolder('pdf');
        expect(history.length).toBe(before + 1);
    });

    test('Back to Home uses history when a category entry is current', () => {
        const back = jest.spyOn(history, 'back').mockImplementation(() => {});
        library.renderFolder('pdf');
        library.goHome();
        expect(back).toHaveBeenCalled();
    });

    test('Back to Home renders directly when there is no category entry', () => {
        const home = jest.spyOn(library, 'renderHome').mockImplementation(() => {});
        library.goHome();
        expect(home).toHaveBeenCalled();
    });

    test('popstate restores the category or the home list without adding entries', () => {
        library._bindHistory();
        const home = jest.spyOn(library, 'renderHome').mockImplementation(() => {});
        const length = history.length;

        window.dispatchEvent(new PopStateEvent('popstate', { state: { view: 'library', folder: 'video' } }));
        expect(library.currentFolder).toBe('video');
        expect(history.length).toBe(length);

        window.dispatchEvent(new PopStateEvent('popstate', { state: { view: 'library' } }));
        expect(home).toHaveBeenCalledTimes(1);
    });
});
