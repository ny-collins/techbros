import fs from 'fs';
import { SnowSystem } from '../src/ui/snow.js';

const css = fs.readFileSync('src/style.css', 'utf8');
const library = fs.readFileSync('src/ui/library.js', 'utf8');
const common = fs.readFileSync('src/ui/common.js', 'utf8');

describe('home previews', () => {
    test('Pinned and Recent are capped, with See all pages for each', () => {
        expect(library).toMatch(/const homeLimit = /);
        expect(library).toMatch(/pinnedResources\.slice\(0, homeLimit\)/);
        expect(library).toMatch(/recentResources\.slice\(0, homeLimit\)/);
        expect(library).toMatch(/renderFolder\('pinned'\)/);
        expect(library).toMatch(/renderFolder\('recent'\)/);
        expect(library).toMatch(/pinned: 'Pinned Files'/);
    });
});

describe('phone rows', () => {
    test('pin and menu buttons are positioned so their hit areas stay small', () => {
        expect(css).toMatch(/\.pinned-scroll-container \.btn-pin,\n\s+\.pinned-scroll-container \.resource-menu-btn \{ position: relative; \}/);
    });
});

describe('transitions', () => {
    test('only the animated panels keep "transition: all"', () => {
        const left = css.split('\n').filter(line => line.includes('transition: all'));
        expect(left.length).toBeLessThanOrEqual(6);
    });
});

describe('sidebar memory', () => {
    test('a manual toggle is stored per width band and read on band entry', () => {
        expect(common).toMatch(/techbros_sidebar_\$\{this\._sidebarBand\(\)\}/);
        expect(common).toMatch(/techbros_sidebar_\$\{band\}/);
    });
});

describe('snow switch', () => {
    test('an off switch survives pause and resume', () => {
        const snow = new SnowSystem();
        snow.canvas = { style: {} };
        snow.loop = jest.fn();
        snow.setEnabled(false);
        expect(snow.canvas.style.display).toBe('none');
        snow.resume();
        expect(snow.canvas.style.display).toBe('none');
        snow.setEnabled(true);
        expect(snow.canvas.style.display).toBe('block');
        expect(snow.loop).toHaveBeenCalled();
    });
});
