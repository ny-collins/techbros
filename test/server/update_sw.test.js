import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const script = path.join(process.cwd(), 'scripts', 'update_sw.js');
const template = fs.readFileSync(path.join(process.cwd(), 'public', 'sw.js'), 'utf8');

let root;

function write(rel, content) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
}

function buildFixture() {
    fs.rmSync(root, { recursive: true, force: true });
    write('package.json', JSON.stringify({ version: '9.9.9' }));
    write('dist/sw.js', template);
    write('dist/index.html', '<html></html>');
    write('dist/vendor/pdf.worker.min.js', 'worker v1');
    write('dist/assets/main-AAA.js', 'main');
    write('dist/assets/style-AAA.css', 'style');
    write('dist/assets/search_worker-AAA.js', 'search');
    write('dist/assets/p2p-AAA.js', 'p2p');
    write('dist/assets/main-AAA.js.map', 'map one');
    write('dist/assets/main-AAA.js.gz', 'gz one');
}

function runScript() {
    execFileSync(process.execPath, [script], {
        env: { ...process.env, TECHBROS_ROOT: root },
        stdio: 'pipe'
    });
    const built = fs.readFileSync(path.join(root, 'dist', 'sw.js'), 'utf8');
    return built.match(/const CACHE_VERSION = '([^']+)'/)[1];
}

describe('update_sw cache version', () => {
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'techbros-sw-'));
        buildFixture();
    });

    afterAll(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    test('the same build produces the same version', () => {
        const first = runScript();
        buildFixture();
        const second = runScript();
        expect(first).toBe(second);
        expect(first).toMatch(/^v9\.9\.9-[0-9a-f]{10}$/);
    });

    test('changing an unhashed file such as the PDF worker changes the version', () => {
        const before = runScript();
        buildFixture();
        write('dist/vendor/pdf.worker.min.js', 'worker v2');
        expect(runScript()).not.toBe(before);
    });

    test('changing a hashed bundle changes the version', () => {
        const before = runScript();
        buildFixture();
        write('dist/assets/main-AAA.js', 'main changed');
        expect(runScript()).not.toBe(before);
    });

    test('changing the worker source changes the version', () => {
        const before = runScript();
        buildFixture();
        write('dist/sw.js', template + '\n// edited');
        expect(runScript()).not.toBe(before);
    });

    test('source maps and precompressed copies do not affect the version', () => {
        const before = runScript();
        buildFixture();
        write('dist/assets/main-AAA.js.map', 'map two');
        write('dist/assets/main-AAA.js.gz', 'gz two');
        expect(runScript()).toBe(before);
    });
});
