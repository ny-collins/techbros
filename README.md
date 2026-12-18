<h1><img src="public/favicon.png" alt="" width="40" height="40" valign="middle"> TechBros Library</h1>

**Offline-First Educational Resource Platform with Peer-to-Peer Sharing**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node Version](https://img.shields.io/badge/node-%3E%3D22.12.0-brightgreen)](package.json)
[![Tests](https://img.shields.io/badge/tests-207%20passing-success)](test/)

TechBros Library is an offline-first Progressive Web App for finding, pinning, viewing, and sharing educational resources. Cloudflare Pages and R2 provide the public library, while Airshare lets nearby devices share files directly.

## Features

**Offline library**
- The app shell and previously loaded catalog can be used offline after they have been cached.
- Pin selected library files for offline use; pinned bytes are stored in the Cache API.
- IndexedDB is used for Airshare transfer chunks, not as the general file catalog.

**Airshare**
- Pair online by showing a QR code and scanning it once; entering a 16-character code is the fallback.
- Pair without internet using a two-way QR exchange when both devices share Wi-Fi or a hotspot.
- After pairing, either device can chat or send files. Incoming files require recipient approval.
- Chunked transfers report progress and verify size and SHA-256 when a transfer includes a hash.

**File browsing and viewing**
- Separate pinned and recently opened files from category browsing and the all-files list.
- Choose grid or list layout, sort and select files, and clear recent history.
- View PDFs with PDF.js, play supported audio/video formats, and browse images in a swipeable gallery.
- Local catalog scripts can extract audio metadata and embedded cover art.

**Progressive Web App**
- Installable on supported mobile and desktop browsers.
- Responsive layouts, dark and light themes, and touch-friendly controls.

## Technology Stack

- **Frontend:** Vanilla JavaScript ES modules, CSS, Service Worker API, Cache API, IndexedDB, WebRTC
- **Build:** Vite 7; Babel is used by the Jest test setup
- **Tests:** Jest 30 with JSDOM and Node test projects
- **Hosting and storage:** Cloudflare Pages Functions and R2
- **Libraries:** PDF.js, PeerJS, html5-qrcode, qrcode; Phosphor icons are vendored

The dependency manifest and lockfile are the source of truth for package versions.

## Architecture Overview

The browser owns the interface, offline cache, and direct device-to-device transfers. Cloudflare serves the app and public catalog, handles upload/catalog endpoints, and stores library files in R2.

```
Browser PWA ── HTTPS (/api, /cdn) ── Cloudflare Pages Functions ── R2
    │
    ├── Cache API: app shell and pinned file bytes
    ├── IndexedDB: Airshare transfer chunks
    └── WebRTC DataChannel ◄──────────────────────────────► another browser
                PeerJS provides online signaling
```

**Key Components:**

- **`src/store.js`:** catalog, settings, recent history, and pin management
- **`src/p2p.js`:** online/offline pairing, chat, and file transfer
- **`src/db.js`:** IndexedDB storage for transfer chunks
- **`src/ui/viewer.js` and `src/pdf_viewer.js`:** media and PDF viewers
- **`public/sw.js`:** app-shell caching and offline file handling
- **`src/ui/router.js`:** single-page application navigation

For detailed technical documentation, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Installation

### Prerequisites

- Node.js >= 22.12.0
- npm >= 10.0.0

### Setup

```bash
# Clone repository
git clone https://github.com/ny-collins/techbros.git
cd techbros

# Install dependencies
npm install

# Start development server
npm run dev
```

The application will be available at `http://localhost:5173`.

## Usage

### Development Mode

```bash
# Start the Vite frontend with hot reload
npm run dev

# Run tests
npm test

# Watch tests
npm run test:watch

# Run tests with coverage
npm run test:coverage
```

The Vite server does not run Cloudflare Pages Functions. To exercise the Pages Functions and local R2 binding, build first and then run:

```bash
npm run build
npm run dev:preview
```

The local Pages preview listens on port `3000`.

### Production Build

```bash
# Build optimized bundle
npm run build

# Preview production build
npm run preview
```

Build output will be generated in the `dist/` directory.

### Deployment

Deploy manually to Cloudflare Pages with Wrangler:

```bash
npx wrangler login
npm run deploy
```

`npm run deploy` builds the project and deploys `dist/` to the Pages project named `techbros`. GitHub-triggered deployments require separate Pages/GitHub configuration.

**Secrets and R2 configuration:**

- The R2 bucket binding `BUCKET` and bucket name `techbros-uploads` are configured in `wrangler.toml`.
- Configure `UPLOAD_SECRET` as a Cloudflare Pages secret. Do not commit production secrets or use the example placeholder.
- `METERED_APP` and `METERED_SECRET_KEY` are Pages secrets. `/api/turn` uses them to issue 24-hour TURN credentials; no TURN credential is compiled into the client bundle.

See `.env.example` for the expected variable names. Follow Wrangler's Pages local-development guidance for local secrets.

### Resource Management

```bash
# Add files to the local resource catalog
npm run add

# Upload catalog resources to R2
npm run upload
```

The upload command requires the appropriate Cloudflare/R2 credentials.

## Project Structure

```
techbros/
├── src/                    # Browser application, UI, viewers, and utilities
├── public/                 # Static assets, vendored libraries, and service worker
├── functions/
│   ├── _lib/                # Shared Pages Function helpers
│   ├── api/                 # Catalog and upload endpoints
│   └── cdn/                 # R2 file delivery endpoint
├── scripts/                # Catalog, upload, build, and deployment tools
├── test/
│   └── server/              # Pages Function and upload-flow tests
├── docs/                   # Current and archived documentation
├── index.html              # Application shell
├── wrangler.toml           # Pages output directory and R2 binding
└── dist/                   # Generated build output (ignored by Git)
```

## Testing

The project includes comprehensive unit tests covering core functionality:

```bash
# Run all tests
npm test

# Run tests in watch mode
npm run test:watch

# Generate coverage report
npm run test:coverage
```

The suite is split into browser/JSDOM and Node/server projects. The latest recorded run passed 20 suites and 207 tests.

**Coverage includes:**

- Store state management
- P2P transfer logic and IndexedDB integration
- PDF viewer functionality
- Error handling and recovery
- File integrity verification
- Upload flow integration

## Core Modules

The application modules are internal implementation APIs rather than a separately versioned library:

- `src/store.js` manages catalog data, settings, recent history, and pinned resources.
- `src/p2p.js` manages Airshare pairing, chat, approval, and file transfer.
- `src/db.js` stores and streams Airshare transfer chunks in IndexedDB.
- `src/ui/viewer.js` selects the appropriate file viewer; `src/pdf_viewer.js` renders PDFs with PDF.js.
- `functions/api/` and `functions/cdn/` implement the Cloudflare Pages catalog, upload, and file-delivery endpoints.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for data flows, endpoint behavior, and the current implementation roadmap.

## Performance and Limits

- PDF.js and Airshare modules are loaded on demand; search runs in a Web Worker.
- The CDN endpoint supports byte-range requests for media seeking and PDF access.
- Large incoming Airshare files are read from IndexedDB in chunks; file hashing currently reads the full file into memory.
- Published benchmark figures are not maintained. Measure on target devices before making performance guarantees.

## Security

**Current safeguards and limits:**

- A Content Security Policy is configured in `public/_headers`; it reduces the allowed script and connection sources but is not a guarantee against every XSS issue.
- Upload routes fail closed when `UPLOAD_SECRET` is not configured. Multipart upload parts, completion, and abort use a time-limited HMAC token.
- New Airshare transfers include size and SHA-256 checks, and the recipient must approve incoming files. Older hashless transfers can only be size-checked.
- The public library does not require reader accounts. Temporary Airshare device names are labels, not verified identities; only accept files from a peer you trust.
- Effective rate limiting and upload quota enforcement still need attention. See the [remaining work](docs/ARCHITECTURE.md#38-remaining-work-and-validation).

## Browser Support

There is no maintained browser-version compatibility matrix. Use a current browser with ES modules, IndexedDB, Service Workers, Web Workers, and WebRTC DataChannels. QR scanning also requires camera access (`getUserMedia`) in a secure context such as HTTPS; typed-code pairing remains available when scanning is unavailable. Test camera and WebRTC behavior on the target mobile devices.

## Contributing

Contributions are welcome. Please follow these guidelines:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/enhancement`)
3. Commit changes with descriptive messages
4. Run the tests and production build (`npm test && npm run build`)
5. Push to your fork and submit a pull request

**Coding Standards:**

- Follow the existing formatting and module patterns
- Write unit tests for new features
- Update documentation for API changes
- Use semantic commit messages

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.

## Acknowledgments

- **PDF.js** by Mozilla for PDF rendering
- **PeerJS** for WebRTC abstraction
- **Phosphor Icons** for UI iconography
- **Cloudflare** for edge infrastructure

## Support

For issues, feature requests, or questions:

- **Issues:** [GitHub Issues](https://github.com/ny-collins/techbros/issues)
- **Email:** mwangicollins391@gmail.com
- **Repository:** [github.com/ny-collins/techbros](https://github.com/ny-collins/techbros)

## Remaining Work

- Validate online and offline QR pairing, camera permissions, chat, and bidirectional transfers on real phones and desktop browsers.
- Align multipart upload's current 1 GiB initialization limit with the intended 500 MB cap; add effective rate limiting and enforce storage quotas.
- Design and implement the proposed stable file IDs, D1 catalog, contributor invites, and removal/migration flow.
- Address service-worker method/fallback behavior, resumable cloud uploads, bounded-memory transfer hashing, and TURN credential exposure.
- Decide how removed-but-pinned files should behave, and document copyright, takedown, and personal-data policies.

These are tracked with status and context in the [architecture document](docs/ARCHITECTURE.md#38-remaining-work-and-validation). Course-based organization and restricted collections remain deferred until needed.

The package version is currently `3.0.0`; see `package.json` for the release version.

---

**Built with care for students everywhere.**
