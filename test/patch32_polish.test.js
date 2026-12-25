import { SnowSystem } from '../src/ui/snow.js';
import fs from 'fs';

const css = fs.readFileSync('src/style.css', 'utf8');
const viewer = fs.readFileSync('src/ui/viewer.js', 'utf8');
const library = fs.readFileSync('src/ui/library.js', 'utf8');

describe('snow', () => {
    function fillFor(theme) {
        document.documentElement.setAttribute('data-theme', theme);
        const snow = new SnowSystem();
        snow.ctx = { clearRect() {}, beginPath() {}, moveTo() {}, arc() {}, fill() {}, fillStyle: '' };
        snow.flakes = [{ x: 5, y: 5, radius: 2 }];
        snow.flakeCount = 1;
        snow.draw();
        return snow.ctx.fillStyle;
    }
    test('flakes are visible on both themes', () => {
        expect(fillFor('light')).not.toBe(fillFor('dark'));
        expect(fillFor('light')).toMatch(/70, 110, 170/);
    });
});

describe('layout rules', () => {
    test('reading pages use columns, not a 44rem cap', () => {
        expect(css).not.toMatch(/\.page-prose > \* \{ max-width: 44rem; \}/);
        expect(css).toMatch(/\.prose-columns \{ column-gap: 4rem/);
    });
    test('list pin and menu buttons drop the card-corner offsets', () => {
        expect(css).toMatch(/\.btn-pin,\n\.resource-grid\.list-view \.resource-menu-btn \{ top: auto; right: auto;/);
    });
    test('the list heading row shares the file row tracks', () => {
        const heading = css.match(/\.resource-list-header,\n\s+\.resource-grid\.list-view \.resource-card \{\n\s+grid-template-columns/g) || [];
        expect(heading.length).toBeGreaterThanOrEqual(3);
    });
});

describe('back navigation', () => {
    test('Back and Escape go through _goBack, which uses history', () => {
        expect(viewer.match(/this\._goBack\(router\)/g).length).toBe(2);
        expect(viewer).toMatch(/history\.state\?\.view === 'resource'/);
    });
    test('library reset restores the category from history state', () => {
        expect(library).toMatch(/const folder = history\.state\?\.folder;/);
    });
});
