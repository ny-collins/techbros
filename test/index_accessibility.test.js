import fs from 'fs';
import path from 'path';

const source = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
const doc = new DOMParser().parseFromString(source, 'text/html');

describe('index.html accessibility structure', () => {
    test('has exactly one h1 and it is inside the main landmark', () => {
        const headings = doc.querySelectorAll('h1');
        expect(headings).toHaveLength(1);
        expect(headings[0].closest('main')).not.toBeNull();
    });

    test('uses no positive tabindex values', () => {
        const positive = [...doc.querySelectorAll('[tabindex]')].filter(el => Number(el.getAttribute('tabindex')) > 0);
        expect(positive).toHaveLength(0);
    });

    test('the main element relies on its native landmark role', () => {
        expect(doc.querySelector('main').hasAttribute('role')).toBe(false);
    });

    test('the skip link targets main content and is not clipped when focused', () => {
        const link = doc.querySelector('a.skip-link');
        expect(link.getAttribute('href')).toBe('#main-content');
        expect(doc.getElementById('main-content')).not.toBeNull();
        expect(link.classList.contains('visually-hidden')).toBe(false);
    });

    test('no heading is nested inside a button', () => {
        expect(doc.querySelectorAll('button h1, button h2, button h3, button h4, button h5, button h6')).toHaveLength(0);
    });

    test('the transfer feed is one polite live region for added messages', () => {
        const feed = doc.getElementById('transfer-feed');
        expect(feed.getAttribute('role')).toBe('log');
        expect(feed.getAttribute('aria-live')).toBe('polite');
        expect(feed.getAttribute('aria-relevant')).toBe('additions');
    });

    test('help text names the upload secret, not an admin PIN', () => {
        expect(source).not.toMatch(/admin PIN/i);
        expect(source).toMatch(/upload secret/i);
    });

    test('Airshare copy does not claim it always works without internet', () => {
        expect(source).not.toMatch(/Share files directly between devices without internet/);
    });
});
