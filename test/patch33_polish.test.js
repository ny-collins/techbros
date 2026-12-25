import fs from 'fs';

const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('src/style.css', 'utf8');
const doc = new DOMParser().parseFromString(html, 'text/html');

describe('reading pages', () => {
    test.each(['export-view', 'about-view', 'help-view'])('%s keeps its columns in an inner wrapper', (id) => {
        const section = doc.getElementById(id);
        const columns = section.querySelector(':scope > .prose-columns');
        expect(columns).not.toBeNull();
        expect(columns.querySelectorAll('.prose-section').length).toBeGreaterThan(1);
        expect(section.querySelectorAll('.prose-section').length).toBe(columns.querySelectorAll('.prose-section').length);
    });
    test('the footer and heading stay outside the columns', () => {
        expect(doc.querySelector('#about-view .about-footer').parentElement.id).toBe('about-view');
    });
    test('the section itself is never a multi-column box', () => {
        expect(css).not.toMatch(/\.page-prose \{[^}]*column-(count|width)/);
    });
});

describe('PDF zoom', () => {
    test('canvases are not squeezed to the screen width', () => {
        const rule = css.match(/\.pdf-canvas-wrapper canvas \{([^}]*)\}/)[1];
        expect(rule).not.toMatch(/max-width/);
        expect(rule).not.toMatch(/height: auto/);
    });
});

describe('Airshare pairing', () => {
    test('the code box is no longer inside a fixed-width radar frame', () => {
        expect(css).toMatch(/\.radar-container \{ width: 100%; height: auto;/);
        expect(css).toMatch(/\.radar-scan \{ display: none; \}/);
        expect(css).toMatch(/clamp\(1\.35rem, 6\.5vw, 2\.25rem\)/);
    });
});
