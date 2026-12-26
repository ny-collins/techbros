import fs from 'fs';
import { SnowSystem } from '../src/ui/snow.js';
import { library } from '../src/ui/library.js';
import { store } from '../src/store.js';

const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('src/style.css', 'utf8');
const viewer = fs.readFileSync('src/ui/viewer.js', 'utf8');
const ui = fs.readFileSync('src/ui.js', 'utf8');

describe('snow motion', () => {
    test('a flake falls the same distance per second whatever the frame rate', () => {
        const fall = (dt, frames) => {
            const snow = new SnowSystem();
            snow.width = 1000; snow.height = 100000; snow.flakeCount = 1;
            snow.flakes = [{ x: 500, y: 0, speedX: 0, speedY: 100, radius: 2 }];
            for (let i = 0; i < frames; i++) snow.update(dt);
            return snow.flakes[0].y;
        };
        expect(fall(1 / 60, 60)).toBeCloseTo(fall(1 / 120, 120), 0);
    });
    test('the pointer nudges flakes gently and only up close', () => {
        const snow = new SnowSystem();
        snow.width = 1000; snow.height = 1000; snow.flakeCount = 2;
        snow.mouse = { x: 100, y: 100 };
        snow.flakes = [
            { x: 110, y: 100, speedX: 0, speedY: 0, radius: 2 },
            { x: 400, y: 100, speedX: 0, speedY: 0, radius: 2 }
        ];
        snow.update(1 / 60);
        expect(snow.flakes[0].x - 110).toBeGreaterThan(0);
        expect(snow.flakes[0].x - 110).toBeLessThan(2.5);
        expect(Math.abs(snow.flakes[1].x - 400)).toBeLessThan(1);
    });
});

describe('Airshare dashboard', () => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    test('sending files is a named action above the list, not a plus inside the message box', () => {
        const dashboard = doc.getElementById('p2p-dashboard-view');
        const attach = dashboard.querySelector('.send-zone #btn-attach');
        expect(attach.textContent).toMatch(/Send files/);
        expect(dashboard.querySelector('.chat-footer #btn-attach')).toBeNull();
        expect(dashboard.querySelectorAll('#file-upload')).toHaveLength(1);
    });
    test('the whole dashboard accepts dropped files', () => {
        expect(fs.readFileSync('src/ui/p2p_ui.js', 'utf8')).toMatch(/dashboardView, this\.elements\.transferFeed/);
    });
});

describe('library Tab stops', () => {
    const make = (n) => Array.from({ length: n }, (_, i) => ({
        id: `r${i}`, title: `File ${i}`, type: 'pdf', size: 1000, url: `/r${i}.pdf`, added: '2026-01-01'
    }));
    beforeEach(() => {
        document.body.innerHTML = '<div id="list"></div>';
        library.elements = { list: document.getElementById('list') };
        jest.spyOn(library, '_applyViewLayout').mockImplementation(() => {});
        jest.spyOn(store, 'isPinned').mockReturnValue(false);
        library._stopCard = null;
    });
    afterEach(() => jest.restoreAllMocks());

    const stops = () => [...document.querySelectorAll('#list [tabindex="0"]')];

    test('the list has one Tab stop, and the focused row shows its own controls', async () => {
        library._bindRowStops();
        library.renderList(make(3));
        await Promise.resolve();
        const cards = [...document.querySelectorAll('.resource-card')];
        expect(stops()).toEqual([cards[0]]);

        cards[0].focus();
        expect(stops().length).toBeGreaterThan(1);
        expect(stops().every(el => cards[0].contains(el))).toBe(true);

        cards[1].focus();
        expect(stops().every(el => cards[1].contains(el))).toBe(true);
        expect(cards[0].tabIndex).toBe(-1);
    });
});

describe('file addresses', () => {
    test('opening a file sets #file/<id>, and that address opens it again', () => {
        expect(viewer).toMatch(/#file\/\$\{encodeURIComponent\(resource\.id\)\}/);
        expect(viewer).toMatch(/history\.state\?\.fileId/);
        expect(ui).toMatch(/\^#file\\\/\(\.\+\)\$/);
        expect(ui).toMatch(/library\._openResource\(file\)/);
    });
});
