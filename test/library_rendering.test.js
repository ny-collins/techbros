import { store } from '../src/store.js';
import { library } from '../src/ui/library.js';

const make = (n) => Array.from({ length: n }, (_, i) => ({
    id: `r${i}`, title: `File ${i}`, type: 'pdf', size: 1000, url: `/r${i}.pdf`, added: '2026-01-01'
}));

describe('library list rendering', () => {
    beforeEach(() => {
        document.body.innerHTML = '<div id="list"></div>';
        library.elements = { list: document.getElementById('list') };
        jest.spyOn(library, '_applyViewLayout').mockImplementation(() => {});
        jest.spyOn(store, 'isPinned').mockReturnValue(false);
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        delete library._renderToken;
    });

    test('renders the first 40 rows at once and the rest in later chunks', () => {
        library.renderList(make(130));
        const count = () => library.elements.list.querySelectorAll('.resource-card').length;
        expect(count()).toBe(40);
        jest.runAllTimers();
        expect(count()).toBe(130);
    });

    test('a newer render cancels the remaining chunks of the older one', () => {
        library.renderList(make(130));
        library.renderList(make(3));
        jest.runAllTimers();
        expect(library.elements.list.querySelectorAll('.resource-card')).toHaveLength(3);
    });

    test('builds the action menu only when it is first opened', () => {
        library.renderList(make(2));
        const card = library.elements.list.querySelector('.resource-card');
        expect(card.querySelector('.resource-actions-menu')).toBeNull();

        const button = card.querySelector('.resource-menu-btn');
        button.click();
        const menu = card.querySelector('.resource-actions-menu');
        expect(menu.classList.contains('open')).toBe(true);
        expect(button.getAttribute('aria-expanded')).toBe('true');
        expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(4);

        button.click();
        expect(card.querySelectorAll('.resource-actions-menu')).toHaveLength(1);
        expect(menu.classList.contains('open')).toBe(false);
    });

    test('arrow keys move focus between cards through one list listener', () => {
        library.renderList(make(3));
        const cards = library.elements.list.querySelectorAll('.resource-card');
        cards[0].focus();
        cards[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        expect(document.activeElement).toBe(cards[1]);

        library.renderList(make(3));
        const again = library.elements.list.querySelectorAll('.resource-card');
        again[1].focus();
        again[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        expect(document.activeElement).toBe(again[0]);
    });

    test('the pin button never uses a class that no stylesheet defines', () => {
        store.isPinned.mockReturnValue(true);
        library.renderList(make(1));
        expect(library.elements.list.querySelector('.btn-pin i').className).toBe('ph ph-push-pin');
    });
});
