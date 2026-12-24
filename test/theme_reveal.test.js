import fs from 'fs';
import path from 'path';
import { common } from '../src/ui/common.js';

const css = fs.readFileSync(path.join(process.cwd(), 'src/style.css'), 'utf8');
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('theme change reveal', () => {
    let button, root, originalMatchMedia, originalAnimate, originalWidth, originalHeight;

    const fakeTransition = () => {
        let finish;
        const transition = {
            ready: Promise.resolve(),
            finished: new Promise(resolve => { finish = resolve; })
        };
        return { transition, finish };
    };

    beforeEach(() => {
        document.body.innerHTML = '<button id="theme-toggle"></button>';
        button = document.getElementById('theme-toggle');
        button.getBoundingClientRect = () => ({ left: 100, top: 20, width: 40, height: 40 });
        root = document.documentElement;
        originalMatchMedia = window.matchMedia;
        originalAnimate = root.animate;
        originalWidth = window.innerWidth;
        originalHeight = window.innerHeight;
        window.innerWidth = 1024;
        window.innerHeight = 768;
        root.animate = jest.fn();
    });
    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        root.animate = originalAnimate;
        window.innerWidth = originalWidth;
        window.innerHeight = originalHeight;
        delete document.startViewTransition;
        root.classList.remove('theme-reveal');
    });

    test('without the View Transitions API the change is immediate', () => {
        const apply = jest.fn();
        common._themeReveal(apply, button);
        expect(apply).toHaveBeenCalledTimes(1);
        expect(root.classList.contains('theme-reveal')).toBe(false);
    });

    test('reduced motion skips the animation', () => {
        window.matchMedia = jest.fn(() => ({ matches: true }));
        document.startViewTransition = jest.fn();
        const apply = jest.fn();
        common._themeReveal(apply, button);
        expect(document.startViewTransition).not.toHaveBeenCalled();
        expect(apply).toHaveBeenCalledTimes(1);
    });

    test('the circle grows from the centre of the toggle to the furthest corner', async () => {
        const { transition, finish } = fakeTransition();
        const apply = jest.fn();
        document.startViewTransition = jest.fn((callback) => { callback(); return transition; });

        common._themeReveal(apply, button);
        expect(apply).toHaveBeenCalledTimes(1);
        expect(root.classList.contains('theme-reveal')).toBe(true);

        await flush();
        const radius = Math.hypot(Math.max(120, 1024 - 120), Math.max(40, 768 - 40));
        expect(root.animate).toHaveBeenCalledWith(
            { clipPath: ['circle(0px at 120px 40px)', `circle(${radius}px at 120px 40px)`] },
            expect.objectContaining({ pseudoElement: '::view-transition-new(root)' })
        );

        finish();
        await flush();
        expect(root.classList.contains('theme-reveal')).toBe(false);
    });

    test('a second toggle keeps the class until the latest transition has finished', async () => {
        const first = fakeTransition();
        const second = fakeTransition();
        document.startViewTransition = jest.fn()
            .mockImplementationOnce((callback) => { callback(); return first.transition; })
            .mockImplementationOnce((callback) => { callback(); return second.transition; });

        common._themeReveal(() => {}, button);
        common._themeReveal(() => {}, button);

        first.finish();
        await flush();
        expect(root.classList.contains('theme-reveal')).toBe(true);

        second.finish();
        await flush();
        expect(root.classList.contains('theme-reveal')).toBe(false);
    });

    test('the stylesheet stacks the two snapshots and pauses in-page transitions during the reveal', () => {
        const rule = css.match(/:root\.theme-reveal::view-transition-old\(root\),\s*:root\.theme-reveal::view-transition-new\(root\) \{([^}]*)\}/)[1];
        expect(rule).toMatch(/animation:\s*none/);
        expect(rule).toMatch(/mix-blend-mode:\s*normal/);
        expect(css).toMatch(/:root\.theme-reveal \*,[^{]*\{\s*transition:\s*none !important;/);
    });
});
