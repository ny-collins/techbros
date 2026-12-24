import fs from 'fs';
import path from 'path';

const source = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(process.cwd(), 'src/style.css'), 'utf8');
const doc = new DOMParser().parseFromString(source, 'text/html');

describe('page polish: Airshare, Your data, About and Help', () => {
    test('no button contains a paragraph', () => {
        expect(doc.querySelectorAll('button p')).toHaveLength(0);
        expect(doc.querySelectorAll('.role-card .role-card-desc')).toHaveLength(2);
    });

    test('every icon in the page is hidden from assistive technology', () => {
        const icons = [...doc.querySelectorAll('i.ph, i[class*="ph-"]')];
        expect(icons.length).toBeGreaterThan(50);
        expect(icons.filter(icon => icon.getAttribute('aria-hidden') !== 'true')).toHaveLength(0);
    });

    test('the About logo is decorative because the heading names the app', () => {
        expect(doc.querySelector('.about-logo').getAttribute('alt')).toBe('');
    });

    test('Help explains how to send a library file over Airshare', () => {
        const headings = [...doc.querySelectorAll('#help-view h4')].map(h => h.textContent.trim());
        expect(headings).toContain('To Send a Library File:');
        expect(doc.getElementById('help-view').textContent).toMatch(/Send via Airshare/);
    });

    test('the join panel no longer repeats the Scan QR card', () => {
        expect(doc.querySelector('#join-panel .connection-guide')).toBeNull();
        expect(doc.querySelector('#host-panel .connection-guide')).not.toBeNull();
    });

    test('the camera notice does not point at a button that is not named', () => {
        const notice = doc.querySelector('.qr-camera-notice').textContent;
        expect(notice).not.toMatch(/camera permission button/);
        expect(notice).toMatch(/Scan an Image File/);
    });

    test('static information cards do not lift on hover', () => {
        expect(css).not.toMatch(/\.setting-item:hover/);
        expect(css).not.toMatch(/\.help-item:hover/);
    });
});
