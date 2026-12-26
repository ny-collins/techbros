import fs from 'fs';
import path from 'path';

const source = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(process.cwd(), 'src/style.css'), 'utf8');
const doc = new DOMParser().parseFromString(source, 'text/html');
const headings = (id, tag = 'h3') => [...doc.querySelectorAll(`#${id} ${tag}`)].map(h => h.textContent.trim());

describe('reading pages: Your data, About and Help', () => {
    test('are plain sections, not boxes', () => {
        for (const id of ['export-view', 'about-view', 'help-view']) {
            expect(doc.getElementById(id).classList.contains('page-prose')).toBe(true);
        }
        expect(doc.querySelectorAll('.setting-item, .help-item, .about-block, .help-tip, .help-icon, .setting-icon')).toHaveLength(0);
        const section = css.match(/\n\.prose-section \{([^}]*)\}/)[1];
        expect(section).not.toMatch(/background|border-radius|box-shadow/);
        expect(css).not.toMatch(/\.(about-block|help-item|setting-item)\b/);
    });

    test('Your data goes from backing up, to looking, to erasing, with the danger action last', () => {
        expect(headings('export-view')).toEqual(['Settings backup', 'Library catalog', 'Storage', 'Erase everything']);
        const danger = [...doc.querySelectorAll('#export-view .btn.danger')];
        expect(danger).toHaveLength(1);
        expect(danger[0].closest('.prose-section').querySelector('h3').textContent).toBe('Erase everything');
    });

    test('Help follows the order in which a person uses the app', () => {
        expect(headings('help-view')).toEqual([
            'Find and open files', 'View files', 'Use files offline', 'Share with Airshare',
            'Add files to the library', 'Settings and your data', 'Keyboard shortcuts', 'Troubleshooting'
        ]);
    });

    test('Help says each thing once', () => {
        const text = doc.getElementById('help-view').textContent;
        expect(text.match(/same Wi-Fi network or hotspot/g)).toHaveLength(1);
        expect(text.match(/trash button/g)).toHaveLength(1);
        expect(text.match(/MKV and AVI/g)).toHaveLength(1);
        expect(text).not.toMatch(/Need storage space/);
        expect(text).not.toMatch(/saved automatically/);
    });

    test('About states what leaves the device and keeps the install control', () => {
        const text = doc.getElementById('about-view').textContent;
        expect(text).toMatch(/relay server/);
        expect(text).toMatch(/no accounts and no analytics/);
        expect(doc.getElementById('install-container').querySelector('#btn-install-pwa')).not.toBeNull();
        expect(doc.getElementById('app-version-about')).not.toBeNull();
        expect(doc.querySelectorAll('#about-view .footer-links a')).toHaveLength(2);
    });

    test('shortcuts are a description list with real keys', () => {
        const list = doc.querySelector('#help-view dl.shortcut-list');
        const keys = [...list.querySelectorAll('dt kbd')].map(k => k.textContent);
        expect(keys).toEqual(['Esc', '\u2190', '\u2192', 'Space', '\u2191', '\u2193', '/']);
        expect(list.querySelectorAll('dd')).toHaveLength(5);
    });
});
