import fs from 'fs';

const css = fs.readFileSync('src/style.css', 'utf8');
const ui = fs.readFileSync('src/ui.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');

describe('skip link', () => {
    test('is parked far enough above the page that no edge shows', () => {
        const rule = css.match(/\.skip-link \{([^}]*)\}/)[1];
        expect(rule).toMatch(/top: -100px/);
    });
    test('jumps within the page instead of becoming a route', () => {
        expect(html).toMatch(/<a href="#main-content" class="skip-link">/);
        expect(ui).toMatch(/querySelector\('\.skip-link'\)\?\.addEventListener\('click'/);
        expect(ui).toMatch(/event\.preventDefault\(\);\n\s+const main = document\.getElementById\('main-content'\)/);
    });
});
