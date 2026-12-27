import fs from 'fs';

const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('src/style.css', 'utf8');

describe('phone keyboard', () => {
    test('the page resizes above the on-screen keyboard instead of scrolling', () => {
        expect(html).toMatch(/<meta name="viewport"[^>]*interactive-widget=resizes-content/);
    });
    test('pinch zoom is still allowed', () => {
        expect(html).not.toMatch(/user-scalable=no|maximum-scale=1\b/);
    });
});

describe('send button', () => {
    test('only tilts-free hover, and only where hover exists', () => {
        expect(css).not.toMatch(/\.send-btn:hover \{[^}]*rotate/);
        expect(css).toMatch(/@media \(hover: hover\) \{ \.send-btn:hover/);
    });
});
