import { router } from '../src/ui/router.js';

describe('Router navigation', () => {
    let p2pUI;

    beforeEach(() => {
        document.body.innerHTML = `
            <header id="main-header"></header>
            <section id="p2p-view" class="view-section active"></section>
            <section id="library-view" class="view-section"></section>
        `;
        router.elements = {
            navLinks: [],
            views: document.querySelectorAll('.view-section'),
            topBar: document.getElementById('main-header')
        };
        router.currentView = 'p2p';
        router.guard = null;
        p2pUI = {
            cleanup: jest.fn(),
            hasActiveTransfers: jest.fn(() => true)
        };
        router.p2pUI = p2pUI;
        router.onViewChange = jest.fn();
        window.scrollTo = jest.fn();
    });

    afterEach(() => {
        document.body.innerHTML = '';
        router.guard = null;
        router.p2pUI = null;
    });

    test('does not clean up P2P state when navigation is cancelled', async () => {
        router.setGuard(() => false);

        await router.navigateTo('library', false);

        expect(p2pUI.cleanup).not.toHaveBeenCalled();
        expect(router.currentView).toBe('p2p');
        expect(document.getElementById('p2p-view').classList.contains('active')).toBe(true);
    });

    test('cleans up P2P state after navigation is approved', async () => {
        router.setGuard(() => true);

        await router.navigateTo('library', false);

        expect(p2pUI.cleanup).toHaveBeenCalledTimes(1);
        expect(router.currentView).toBe('library');
        expect(document.getElementById('library-view').classList.contains('active')).toBe(true);
    });
});
