import fs from 'fs';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = process.env.TECHBROS_ROOT || path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SW_PATH = path.join(DIST_DIR, 'sw.js');
const PKG_PATH = path.join(ROOT_DIR, 'package.json');

console.log('🚧 Updating Service Worker assets...');

const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf-8'));

function listFiles(dir, base = dir) {
    return fs.readdirSync(dir, { withFileTypes: true })
        .flatMap(entry => {
            const full = path.join(dir, entry.name);
            return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full)];
        })
        .sort();
}

// The cache name is derived from the content of everything the worker can cache,
// so an unchanged build keeps its name (and its cache) and any change renames it.
function contentVersion(workerSource) {
    const hash = crypto.createHash('sha256');
    hash.update(workerSource);
    for (const rel of listFiles(DIST_DIR)) {
        if (rel === 'sw.js' || rel.endsWith('.gz') || rel.endsWith('.map')) continue;
        hash.update('\0' + rel.split(path.sep).join('/') + '\0');
        hash.update(fs.readFileSync(path.join(DIST_DIR, rel)));
    }
    return `v${pkg.version}-${hash.digest('hex').slice(0, 10)}`;
}

const assets = fs.readdirSync(path.join(DIST_DIR, 'assets'));
const cssFile = assets.find(f => (f.startsWith('main-') || f.startsWith('style-')) && f.endsWith('.css'));
const jsFile = assets.find(f => f.startsWith('main-') && f.endsWith('.js'));
const workerFile = assets.find(f => f.startsWith('search_worker-') && f.endsWith('.js'));

if (!cssFile || !jsFile) {
    console.error('❌ Could not find build assets in dist/assets/');
    process.exit(1);
}

console.log(`   Found JS: ${jsFile}`);
console.log(`   Found CSS: ${cssFile}`);

let swContent = fs.readFileSync(SW_PATH, 'utf-8');
const appVersion = contentVersion(swContent);

swContent = swContent
    .replace("'/src/style.css'", `'/assets/${cssFile}'`)
    .replace("'/src/app.js'", `'/assets/${jsFile}'`)
    .replace("const CACHE_VERSION = 'v3.0.0';", `const CACHE_VERSION = '${appVersion}';`);

if (workerFile) {
    swContent = swContent.replace("'/src/search_worker.js'", `'/assets/${workerFile}'`);
}

const lazyChunks = assets.filter(f => f.endsWith('.js') && !f.startsWith('main-') && !f.startsWith('search_worker-'));
const optionalMarker = 'const OPTIONAL_ASSETS = [\n';
if (!swContent.includes(optionalMarker)) {
    console.error('❌ Could not find OPTIONAL_ASSETS in dist/sw.js');
    process.exit(1);
}
swContent = swContent.replace(optionalMarker, optionalMarker + lazyChunks.map(f => `    '/assets/${f}',\n`).join(''));
console.log(`   Precaching ${lazyChunks.length} lazy chunk(s): ${lazyChunks.join(', ') || 'none'}`);

fs.writeFileSync(SW_PATH, swContent);

console.log(`✅ Service Worker updated: ${appVersion}`);
