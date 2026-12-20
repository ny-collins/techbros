# TechBros Library: Architecture

| | |
|---|---|
| **Project** | TechBros Library (https://techbros.pages.dev) |
| **Document version** | 4.3-draft (supersedes the v3.0.0 document of 4 February 2026) |
| **Maintainer** | Collins |
| **Last updated** | 19 December 2026 |
| **Basis** | Repository review, hardening work and design discussions through 19 December 2026; source facts and remaining work are cross-referenced below. |

## 0. How to read this document

Every statement about the future carries a status tag, so that intent is never confused with fact.

| Tag | Meaning |
|---|---|
| **AS-BUILT** | Describes the code as it exists today. Derived from reading the source. |
| **DECIDED** | A choice the maintainer has made. |
| **PROPOSED** | A recommendation made during review that the maintainer has not yet accepted. |
| **OPEN** | A question that must be answered before the related work starts. |
| **DEFERRED** | Consciously postponed, with the trigger that would bring it back. |

Where AS-BUILT behaviour was inferred from reading code and not observed by running it, the text says "by reading". One defect (F1) was reproduced in isolation.

## 1. Purpose and scope

TechBros is a Progressive Web App for distributing study material among students. Its original goals, stated by the maintainer, are:

1. Hold large course files (PDF, PPTX, DOCX and similar) in object storage so they need not be sent person to person.
2. Let a user keep only chosen files on their own device, for offline access, without saving them as ordinary downloads.
3. Allow direct device-to-device transfer, without uploading to the cloud, including for temporary files.

This document records what exists, what has been decided, and the intended path if the project grows.

## 2. Decision log

| ID | Decision | Status | Notes |
|---|---|---|---|
| D1 | TechBros remains public. Reading and downloading require no account, email or credential. | DECIDED | Contributions are the only thing that may require a credential. |
| D2 | Contributions are by invite-only contributors, implemented first. | DECIDED | Replaces the single shared admin PIN. |
| D3 | Open uploads with an approval queue. | DEFERRED | Revisit when invite handling exceeds what the maintainer can administer, or when uninvited people ask to contribute. |
| D4 | Organisation by file type remains the primary layout. | DECIDED | Unit and week of study to be introduced later, initially for a restricted collection (see D7). |
| D5 | Share files device to device (one person's devices, or two people) without cloud upload, including temporary files. | DECIDED | Online QR is the quick-connect path (one scan); a typed code is the fallback. Offline pairing is an explicit two-QR exchange on the same Wi-Fi or hotspot. Either peer can send files or chat. |
| D6 | Purpose of pinning: keep chosen files available inside the app without a connection, without saving them as user-visible downloads. | DECIDED (purpose) | Semantics (durability, versions, eviction) are PROPOSED, see section 5.6. |
| D7 | Whether a restricted-access variant is a separate product or an access policy on collections of one product. | OPEN | Proposal: one product, access policy per collection (section 5.2). |
| D8 | Legal and policy posture (copyright, takedown, terms, personal data). | OPEN | Not yet examined. See section 7. |
| D10 | Invite codes are single-use, one per person (resolves O1). | DECIDED | `max_uses` stays in the schema at default 1, so reusable codes remain possible later without a migration. |
| D11 | Token recovery uses administrator re-link (A) and several device tokens per contributor (C). A self-service recovery string (B) is not built now. | DECIDED | B remains a documented option (section 5.4.3 and section 6) and needs no schema change. Resolves O2. |
| D12 | Only the administrator issues invites. `can_invite` stays in the schema, unused. | DECIDED | Resolves O3. |
| D13 | Contributors may upload and rename or remove their own files. Only the administrator removes others' files. Removed files are restorable until purged. | DECIDED | Resolves O4. |
| D14 | Per-contributor limits: 5 uploads per day, maximum file size (1 GiB here, amended to 500 MB by D16), and a byte quota (default figure not yet chosen, see O14). Sizes are verified against R2 at completion. | DECIDED | Resolves O5. The daily count of 5 is read as per calendar day (UTC); confirm if a different window was meant. |
| D15 | Invites expire after 7 days (`new`, `relink`) and 10 minutes (`device`). A redeemed code shows an "already used" message to the next person who tries it, and the administrator view shows when each invite was redeemed. | DECIDED | Resolves O6. |
| D16 | Storage limits: global ceiling of 8 GB, default quota of 500 MB per contributor, maximum single file of 500 MB (amends D14, which said 1 GiB), and removed files purged after 7 days. | DECIDED | Resolves O14 and O16. The bucket was reported at 204.87 MB in the Cloudflare dashboard on 13 November 2026 (to be cross-checked against the list endpoint). |
| D17 | File IDs are random and opaque, with a separate `sha256` column (not content-hash IDs). | DECIDED | Resolves O7. |
| D18 | Upload authentication: the secret is accepted only by `upload_init` and the small-file endpoint. Part, complete and abort calls use a signed token (HMAC-SHA256 keyed from the secret, valid 6 hours, bound to one key and upload id). | DECIDED | Implemented. This is the pattern Stage 1 contributor tokens will extend. |
| D19 | Rate limiting of the endpoints that accept the secret is done with counters in D1 (failed attempts per client address, checked before the comparison), not with Cloudflare's rate-limit binding. | PROPOSED | The binding is not available to Pages projects (wrangler 4.162.0 rejects `ratelimits`, 29 November 2026) and WAF rate-limiting rules need a zone, which `pages.dev` is not. The hook point is `checkUploadAuth`. |
| D20 | Toolchain: Node 22.12 or newer; wrangler `^4.162.0`. | DECIDED | Wrangler 4.162.0 requires Node 22.12 or newer. `engines` in `package.json` updated. |
| D9 | No full rewrite. Fix the data model first and migrate the server layer and `store.js`. | PROPOSED | Rationale in section 5.1. |

## 3. Current architecture (AS-BUILT)

State on 19 December 2026, after the changes listed in section 9. The 500 MiB per-file limit of D16 is enforced by the upload endpoints. Contributor quotas and the 8 GB ceiling are decided but not implemented; see the remaining-work summary and Stage 1.

### 3.1 Overview

A static single-page application served from Cloudflare Pages, with a small set of Pages Functions as the server, one R2 bucket for file bytes, and PeerJS (public signalling broker) plus WebRTC for peer-to-peer transfer. There is no database. The only server-side state is the set of objects in R2.

```
 Browser (PWA)                               Cloudflare
 +-----------------------------+        +-----------------------------------+
 | UI: router, library, viewer |        | Pages (static assets, _headers)   |
 | store.js (state, upload,    | -----> | Functions:                        |
 |   pin, search worker)       |        |   GET  /api/list                  |
 | sw.js (cache strategies,    |        |   PUT  /api/upload      (secret)  |
 |   ranges from pinned cache) |        |   POST /api/upload_init (secret)  |
 | db.js (IndexedDB: transfer) |        |   PUT  /api/upload_part (token)   |
 | p2p.js (PeerJS / manual)    |        |   POST /api/upload_complete (tok) |
 +--------------+--------------+        |   POST /api/upload_abort (token)  |
                |                       |   GET and HEAD /cdn/[[path]]      |
                | WebRTC data channel   +----------------+------------------+
                v                                        |
        Other browser                                    v
        (via PeerJS public broker)                  R2 bucket (binding BUCKET)
```

### 3.2 Technology

| Layer | Technology |
|---|---|
| Client | Vanilla JavaScript (ES modules), Service Worker, IndexedDB, Cache API, WebRTC |
| Build | Vite (public source maps), Babel; `scripts/update_sw.js` rewrites the service worker after the build |
| Tests | Jest with two projects: `browser` (jsdom) for client code and `server` (Node) for Functions and end-to-end upload tests |
| Hosting | Cloudflare Pages and Pages Functions |
| Storage | Cloudflare R2 (binding `BUCKET`, bucket `techbros-uploads`) |
| Tooling | Node 22.12 or newer, wrangler 4.162 |
| Libraries | PeerJS, PDF.js, QR code generation, music-metadata, Phosphor icons |

Configuration inputs: `UPLOAD_SECRET` (a Pages secret of at least 16 characters; a shorter value makes the upload endpoints answer 503), `METERED_APP` and `METERED_SECRET_KEY` (Pages secrets used by `/api/turn` to issue short-lived TURN credentials). Local preview reads `.env`; the preview bucket is a local simulation under `.wrangler/state` and is empty by design.

### 3.3 Server functions

| Endpoint | Behaviour |
|---|---|
| `GET /api/list` | Lists every object, following R2 paging. Title is the key without its last extension and with underscores shown as spaces. Type comes from the extension, ignoring case (`docx`, `pptx`, `xlsx` are `document`). `date` is the upload time. Covers are attached by the `.cover.jpg` naming convention. No authentication. |
| `PUT /api/upload` | Small files (the client uses it up to 10 MB). Requires the secret in `X-Custom-Auth`. Fails closed with 503 when `UPLOAD_SECRET` is unset. Constant-time comparison. Optional `UPLOAD_LIMITER` hook (see D19; the binding cannot be configured on Pages). Validates name, MIME type and size (500 MB). Refuses an existing name with 409. A per-isolate in-memory limiter remains and is ineffective. |
| `POST /api/upload_init` | Requires the secret, same hook and validation (declared size up to 500 MiB, D16). Refuses an existing name with 409. Returns `uploadId`, `key` and a signed upload token. |
| `PUT /api/upload_part`, `POST /api/upload_complete`, `POST /api/upload_abort` | Require `X-Upload-Token`, valid for the given key and upload id and for 6 hours. They do not accept the secret. Malformed bodies get 400. A part whose declared length exceeds 16 MiB gets 413. Completion checks the stored size; above 500 MiB it deletes the object and answers 413. |
| `GET /api/turn` | Issues short-lived TURN credentials for Airshare by calling the Metered REST API with `METERED_APP` and `METERED_SECRET_KEY`, which never reach the browser. Credentials are valid for 24 hours and the browser may reuse an answer for 6 hours. Answers 503 when the secrets are unset and an uncached 502 when Metered fails or answers with an unexpected shape. The client falls back to STUN only when the call fails. |
| `GET` and `HEAD /cdn/[[path]]` | Reads the R2 object named by the path. Supports `Range` (206, and 416 with the size), conditional requests (304), `Accept-Ranges`, `nosniff`, `Content-Security-Policy: sandbox` for HTML and SVG, and answers 404 for malformed paths. Cache lifetime is one year. |

The key of an object is its sanitised filename. There is no delete, rename or edit endpoint; removal is done in the dashboard or with wrangler. Rules in `public/_headers` do not apply to Functions responses (taken from prior knowledge, see section 8), which is why `/cdn` sets its own headers.

### 3.4 Client

- **Catalogue.** `store.js` fetches `/api/list` and `/resources.json` (currently an empty array). Both catalogues and both ingestion paths (wrangler scripts and the web uploader) still exist.
- **Library.** Pinned and recently opened files are distinct from category browsing and the explicit all-files list. The library supports grid/list layouts, file-type categories, sorting, selection/actions, and clearing recent history. Categories are Videos, Audio, Documents (PDF and Office files together), Images and Other. All click handlers are attached from script, because the CSP blocks inline handlers.
- **Viewers and responsive UI.** PDF.js, native audio/video, and image viewers are loaded as needed. Images can be browsed as a gallery with touch-swipe navigation. The phone layout adapts the library, help/about/export screens, file viewer, and Airshare chat to narrow viewports.
- **Pinning.** Pinned bytes live in the dedicated cache `techbros-pinned-v1`, which nothing trims. Pinned ids and a record of each pinned resource are kept in `localStorage`. At start-up pins are reconciled with the cache and any copies in the old cache are migrated. Pinned items remain listed when the catalogue is unavailable. Pins and downloads stream through a progress counter instead of being collected in memory, and a pin that fails part-way is not recorded. Persistent storage is requested on pinning. Clearing data removes both caches and the pin records.
- **Service worker.** The application shell, the lazy-loaded chunks, the PDF worker, PeerJS and the icon fonts are precached at install, one file at a time, so a single failed download does not discard the rest. The cache name is `techbros-app-` plus a content hash computed at build: an unchanged build keeps its cache and any change replaces it. Only `GET` requests are handled; uploads and `/api/turn` go straight to the network, and an offline API request gets 503 (the catalogue falls back to an empty list). Pinned and resource caches are consulted for `/cdn/*`. Range requests on cached files are answered by slicing one stored copy of the file and reusing it across seeks.
- **Upload.** Files above 10 MB use multipart in 6 MiB parts, one at a time, authorised by the per-upload token. Finished parts are saved in `localStorage`; if the connection drops, choosing the same file again within 5 hours uploads only the missing parts, and a saved upload the server no longer recognises is aborted and restarted. Smaller files use the single request endpoint with the secret.
- **Search.** A web worker receives the whole resource array on each query. Each query carries an id and answers are matched by id, so overlapping queries cannot receive each other's results; if the worker fails, the query is answered on the main thread.
- **IndexedDB (`db.js`).** Used only for P2P transfer chunks, read back in order through a real streaming generator that reports a missing chunk.
- **Response headers.** `public/_headers` sets a CSP that allows scripts only from this origin (no inline code or eval) and network connections only to this origin and `*.peerjs.com`; fonts are self-hosted. A test parses the file and fails if these are widened. Inline `style` attributes still require `style-src 'unsafe-inline'`.

### 3.5 Peer-to-peer

Online mode uses PeerJS on the public broker, with a cryptographically generated 16-character pairing code and an Airshare-specific peer-ID prefix. The host displays a connection QR; the other device scans once. Entering the code is the fallback. Offline mode uses a two-way QR offer/answer exchange and requires both devices to be on the same Wi-Fi or hotspot. After pairing, either peer can chat or send files; incoming files require explicit recipient approval. Real-device verification of the full flows remains outstanding.

| Packet | Direction | Purpose |
|---|---|---|
| `meta` | sender to receiver | Name, size, type, chunk count, transfer id, hash. |
| `transfer-accepted` | receiver to sender | Includes `resumeIndex`. `ack: true` marks a receiver that supports confirmation and flow control; without it the sender behaves as before. |
| `transfer-rejected` | receiver to sender | Quota exceeded. |
| `chunk` | sender to receiver | 64 KiB, in order. The receiver handles packets one at a time, in arrival order. |
| `transfer-progress` | receiver to sender | Chunks processed, sent every 8 chunks. The sender never gets more than 256 chunks ahead, and fails the transfer after 60 seconds without progress. |
| `transfer-complete` | receiver to sender | Sent after the file is saved and checked; carries whether the hash matched. The sender shows "Sent" only on receiving it. |
| `transfer-failed` | receiver to sender | A reason. The receiver deletes partial data, so a retry starts clean. |
| `transfer-cancel` | sender to receiver | The receiver deletes partial data. |
| `ping` | both | Every 5 seconds. A peer silent for 30 seconds is treated as gone and its transfers fail. |
| `chat` | both | Text. |

Files up to 100 chunks (6.4 MB) are assembled in memory and larger ones through a streaming read from IndexedDB. The sender supplies the integrity hash (S3); new transfers verify size and hash before delivery, while legacy hashless transfers can only be size-checked. Hash calculation still reads the whole file into memory, so bounded-memory hashing remains open.

### 3.6 Tests

Two Jest projects: `browser` (jsdom, with `test/setup.js`) and `server` (Node, under `test/server/`), which runs the Functions, a full client-to-server multipart upload, the `/cdn` behaviour, the upload tokens, the response headers and the build script that names the service worker cache. Run `npm test` for the current result; the 19 December 2026 run before the resumable-upload tests were added passed 31 suites and 266 tests. Verification scripts used during development (receive-race and delivery simulations, with fake database and bucket) are not part of the repository.

### 3.7 Differences from the original v3.0.0 document

1. Cloud downloads are stored in the Cache API, not IndexedDB.
2. The QR exchange is described there as complete in both directions; only the host side exists in the UI.
3. Per-chunk acknowledgement is described there but did not exist; a different, coarser mechanism now does (3.5).
4. Signalling uses the public PeerJS broker, not a TechBros function.
5. The serverless layer is Pages Functions, not Workers.

### 3.8 Remaining work and validation

The following items are not represented as completed merely because their code paths or unit tests exist.

| Priority | Remaining work | Current status |
|---|---|---|
| Before relying on Airshare broadly | Verify offline two-QR pairing, reject/cancel paths, camera permissions and large transfers on real Android, iOS and desktop devices. | Online pairing, chat, file transfer and emoji were verified between two devices on different networks on 19 December 2026. The remaining paths have automated tests only. |
| Upload correctness and abuse resistance | Enforce contributor quotas and daily limits; configure effective failed-attempt rate limiting for the deployed Pages project. | The 500 MiB file cap (at init and at completion), the 16 MiB part cap and the 16-character minimum secret are enforced. Contributor quotas and D1-backed limits are not implemented. |
| Stable catalog and ownership | Add D1 metadata with immutable file IDs, contributor/device tokens, invites, soft removal, and a migration/alias strategy for existing filename-keyed R2 objects. | Proposed in section 5; not started. |
| Offline and reliability hardening | Check the offline library on real devices after each deploy: load online once, reload, then go offline. | R4 to R6 (service worker, resumable uploads, search worker) are fixed and tested. |
| Security and operations | Delete the retired static TURN credential in the Metered dashboard; re-run `npm audit` after jest updates its glob range; confirm upload-secret rotation. | TURN credentials come from `/api/turn` and the CSP is narrowed. 18 moderate, dev-only advisories remain (glob and minimatch inside jest); jest 30.5 depends on glob ^13, below the fixed versions, so they need an upstream release. |
| Product and policy decisions | Decide whether removed files remain openable from existing pins; document copyright, takedown, acceptable-use, and personal-data handling; decide whether course/unit organization or restricted collections are needed. | Open decisions O8, O15; course organization and restricted collections are deferred. |

### 3.9 Repository layout

- `src/` contains the browser application, UI, viewers, and shared client utilities.
- `functions/api/` and `functions/cdn/` contain Cloudflare Pages Functions; `functions/_lib/` contains shared server helpers.
- `public/` contains static assets and the service worker; `scripts/` contains build, deployment, and catalog utilities.
- `test/` contains browser tests and `test/server/` contains server and upload-flow tests.
- `docs/ARCHITECTURE.md` is the current architecture; `docs/archive/` keeps historical documentation. `README.md` stays at the repository root.
- `dist/`, `node_modules/`, `.wrangler/`, and local `.env` files are generated or machine-specific and are ignored by Git.

## 4. Defect register

Severity is the effect on advertised behaviour or security. "By reading" means found in the source without running it. "Fixed" means changed and covered by tests; items needing a real-browser or real-R2 check say so.

| ID | Area | Finding | Severity | Status |
|---|---|---|---|---|
| F1 | P2P | Received files above 100 chunks became an empty blob (an async generator that returned a promise). Reproduced in isolation. | High | Fixed; regression tests pass. Real-browser transfer confirmation pending. |
| F2 | P2P | Offline QR handshake originally lacked a complete offer/answer exchange. | High | Implemented; two-device verification pending. Online QR pairing is also implemented as the one-scan default path. |
| F3 | P2P | Chat bubbles never rendered (a `const` used before its declaration). | Medium | Fixed; regression tests pass. Real-browser confirmation pending. |
| F4 | Offline | Pinned files could be deleted by the service worker's trimming, by the quota error path and by the activation cleanup; pins were not reconciled with the cache and had no stored metadata. | High | Fixed (dedicated cache, metadata, reconciliation, persistent storage). |
| F5 | Delivery | `/cdn` ignored `Range` and conditional requests; range reads of pinned files loaded the whole file each time. | Medium | Fixed. Real-R2 check pending (curl commands given). |
| F6 | Metadata | Titles cut at the first dot, `&amp;` shown in titles, no date on cloud files, Office files under "Other", extension matching case-sensitive, silent overwrites, list capped at 1,000 objects. | Medium | Fixed. Remaining root cause: the filename is the identity (Stage 1). |
| F7 | UI | Inline click handlers blocked by the CSP. | Medium | Fixed |
| F8 | UI | The upload secret input accepted only 4 characters. | Medium | Fixed |
| S1 | Auth | Default PIN `1234`, non-constant-time comparison, no rate limiting, secret accepted by five endpoints. | High | Mostly fixed: default removed, constant-time comparison, secret accepted only by init and the small-file endpoint (D18), and a secret shorter than 16 characters disables uploads. Open: failed-attempt lockout (D19, Stage 4). |
| S2 | P2P | Pairing codes now have 80 bits of cryptographic randomness and an Airshare-specific peer-ID prefix. | High | Fixed for new transfers: recipients must accept each incoming file; pending prompts expire and are rejected if the connection is lost. |
| S3 | P2P | New transfers require a sender hash and are size/hash checked before delivery; legacy hashless transfers are size-checked only. Hashing still reads the whole file into memory. | Medium | Partly fixed; bounded-memory hashing remains open |
| S4 | Misc | TURN credentials in the public bundle; unescaped download attribute; HTML and SVG served same-origin without a CSP; malformed paths threw; no list paging; untriaged npm advisories. | Medium | Fixed except the advisories: TURN credentials left the bundle, `/cdn` sets its own headers, `connect-src` is limited to this origin and PeerJS, and remaining `innerHTML` text is escaped. Open: 18 moderate dev-only advisories awaiting a jest release. |
| R1 | P2P | Race between chunk flushing and finalisation (files over about 3 MB arrived empty or truncated). Reproduced in simulation. | High | Fixed |
| R2 | P2P | Transfer ids could collide for different file contents with identical names, sizes, and modification times. | Low | Fixed by using the file hash in the transfer id |
| R3 | P2P | The sender reported completion when data was queued; cancel only removed the bubble; heartbeat never checked; no flow control. | Medium | Fixed; regression tests pass. Real-browser confirmation pending. |
| R4 | Upload | Parts were sequential and not resumable; declared length was not verified against the stored object. | Low | Fixed: completion verifies the stored size and an interrupted upload resumes from its saved parts (tests). Parts are still sent one at a time. |
| R5 | Search | The worker's `onmessage` was reassigned per query, so overlapping queries could receive each other's results. | Low | Fixed: answers are matched to queries by id (tests). |
| R6 | Service worker | Offline `/api/*` fallback returned `200 []` for every method; `cache.put` was attempted for non-GET requests; lazy chunks were cached only after online use. | Medium | Fixed (tests). |
| R7 | Structure | MIME allowlist duplicated in three files; two catalogues and two ingestion paths; hard-coded version string in `clearOldCache`. | Low | Open |
| R8 | P2P | After an integrity failure the receiver kept the chunks, so a retry sent nothing and hung. | Medium | Fixed |
| R9 | Client | Downloads and pins collected whole files in a JavaScript array before storing them. | Medium | Fixed: the body streams through a progress counter into the cache or a Blob (tests). |
| R10 | Service worker | Each build renamed the app cache, so every deploy emptied it and offline use failed until a second online visit. | Medium | Fixed: the cache name is a content hash and the PDF worker and icon fonts are precached (tests). |
| R11 | Accessibility | The skip link stayed invisible when focused, the page had two `h1` elements, a heading sat inside a button, and every chat bubble was its own live region. | Low | Fixed; the HTML structure is checked by tests. |

## 5. Target architecture (PROPOSED unless marked)

### 5.1 Strategy

Most of the application does not depend on how storage and identity work: the shell, viewers, service worker, pin UI and P2P are client-side. The parts that do depend on them are about six Functions and `store.js`. A rewrite is therefore not required if the data model is corrected first. The decisions that are expensive to change once many users hold pinned files and saved URLs are:

1. **File identity.** The key is currently the sanitised filename, and URLs, pins, caches and the one-year cache lifetime all depend on it. Change to an opaque, immutable file ID.
2. **A metadata store.** Move title, uploader, hash, status and optional study fields out of the filename and into a database (Cloudflare D1).
3. **A removal path.** Soft deletion through a `status` column and an administrative endpoint.
4. **Contributor identity** that is not a login (section 5.4).

Everything else (unit and week organisation, restricted collections, P2P redesign, serving public files directly from R2, search) can follow without changing these four.

### 5.2 Invariants and access model

| ID | Invariant |
|---|---|
| I1 | The bytes stored under a file ID never change. A replacement is a new file ID. |
| I2 | Reading a public file requires no credential. |
| I3 | Every write is attributable to a contributor record. |
| I4 | Removal is a status change first. Bytes are deleted from R2 as a separate, later step. |
| I5 | The server's list is a cache on the client. The set of pinned files is local truth and is stored with its own metadata. |
| I6 | Access policy is data (`visibility`, `status`), not different code paths per deployment. |
| I7 | Total stored bytes (active files, removed files not yet purged, and in-progress uploads) never exceed a configured ceiling. Uploads that would cross it are refused. (DECIDED, see D16.) |

On decision D7: because of I6, a restricted collection is expected to be a policy applied to the same system rather than a second product. Restricting reads needs four changes together: an authorising read path, a filtered list, stable service-worker cache keys that ignore expiring tokens, and a shorter or revocable cache lifetime for restricted files.

### 5.3 Data model (D1)

Fields marked nullable exist from the start so that later features need no schema change.

```sql
CREATE TABLE files (
  id          TEXT PRIMARY KEY,          -- opaque, immutable
  r2_key      TEXT NOT NULL,             -- e.g. 'files/<id>'
  name        TEXT NOT NULL,             -- display name as uploaded
  kind        TEXT NOT NULL,             -- pdf | video | audio | document | other
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,          -- verified against R2 at completion
  sha256      TEXT,                      -- for verification of pinned copies
  uploader_id TEXT REFERENCES contributors(id),
  created_at  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active',   -- active | pending | removed
  visibility  TEXT NOT NULL DEFAULT 'public',   -- public | restricted
  unit        TEXT,                      -- nullable until organised by study unit
  week        INTEGER,                   -- nullable
  tags        TEXT,                      -- nullable JSON array
  cover_id    TEXT,                      -- nullable
  removed_at  INTEGER,
  removed_reason TEXT
);

CREATE TABLE contributors (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,             -- who this person is, as known to the maintainer
  invited_by  TEXT,
  created_at  INTEGER NOT NULL,
  revoked_at  INTEGER,
  can_invite  INTEGER NOT NULL DEFAULT 0,
  quota_bytes INTEGER,                   -- nullable: system default applies when null
  daily_limit INTEGER                    -- nullable: system default (5 per UTC day) applies when null
);

CREATE TABLE contributor_tokens (        -- one row per device or browser
  id             TEXT PRIMARY KEY,
  contributor_id TEXT NOT NULL REFERENCES contributors(id),
  token_hash     TEXT NOT NULL,          -- SHA-256 of a 128-bit random token
  label          TEXT,                   -- e.g. 'phone', 'laptop'
  created_at     INTEGER NOT NULL,
  last_used_at   INTEGER,
  revoked_at     INTEGER
);

CREATE TABLE invites (
  id             TEXT PRIMARY KEY,
  code_hash      TEXT NOT NULL,
  kind           TEXT NOT NULL DEFAULT 'new',  -- new | relink | device
  contributor_id TEXT,                   -- required for relink and device, null for new
  created_by     TEXT NOT NULL,          -- administrator, or the contributor for kind = device
  created_at     INTEGER NOT NULL,
  expires_at     INTEGER,                -- nullable; short for kind = device
  max_uses       INTEGER NOT NULL DEFAULT 1,
  uses           INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE uploads (                   -- in-progress multipart uploads
  id          TEXT PRIMARY KEY,
  contributor_id TEXT NOT NULL,
  r2_upload_id   TEXT NOT NULL,
  r2_key      TEXT NOT NULL,
  declared_size  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
```

`max_uses` on `invites` lets a single-use and a multi-use model share one schema (see O1).

### 5.4 Contributors and invites (implementation of D2, D10, D11)

Readers never see any of this.

#### 5.4.1 Joining (kind = `new`)

1. The administrator creates a single-use invite for one person and sends the code.
2. The person redeems it in the app. The server creates a contributor record and a first row in `contributor_tokens`, and returns the token once. The server stores only the SHA-256 hash. The browser stores the token.
3. Every upload, abort and removal of one's own file carries a token. The server resolves it to a contributor and rejects revoked or unknown tokens.

#### 5.4.2 Recovery and devices (D11)

| Situation | Route | Effect |
|---|---|---|
| Contributor gets a new device and the old one still works | **Add device (C).** The signed-in device creates a short-lived, single-use invite (`kind = device`, bound to its own contributor). Entering it on the new device adds a token row. | The old token stays valid. No administrator involvement. |
| Contributor has lost every device, cleared site data, or a token may have leaked | **Administrator re-link (A).** The administrator creates a single-use invite (`kind = relink`) bound to the existing contributor. | Redeeming it issues a new token and revokes all earlier tokens of that contributor. Files stay attributed to the same contributor. |
| A single device is lost but others still work | The contributor lists their devices and revokes the lost one. | The remaining devices are unaffected. |
| Contributor misbehaves | The administrator revokes the contributor. | All tokens stop working. Existing files stay attributable. |

#### 5.4.3 Recovery string (option B, not built)

At redemption the contributor would be shown a second secret, stored on the server as a hash, which later issues a new token without the administrator. It is not built now (D11). Adding it later needs no schema change: it is another way to create a `contributor_tokens` row, plus one hashed secret per contributor. The trade-off to weigh at that time is that it removes the administrator from recovery, but a recovery string that is lost cannot itself be recovered, so route A remains needed.

#### 5.4.4 Code and token strength (PROPOSED, see O12)

The invite code is the gate for uploading, so it must not be guessable like the former 4-digit PIN. Proposed: at least 80 bits of randomness, rate limiting on the redeem endpoint, and delivery as a link with the code in the URL fragment so it is not sent to the server or logged until the app posts it. Tokens are 128-bit random values, stored as a plain SHA-256 hash (a slow password hash is not needed for high-entropy secrets).

#### 5.4.5 Contributor policy (D12 to D15)

| Area | Rule |
|---|---|
| Who invites | Only the administrator. Device-link invites are created by a contributor but only add a device for that same contributor and never create a person. |
| What a contributor may do | Upload; rename or remove their own files. Removal sets `status = removed` and is restorable by the administrator until the bytes are purged from R2. |
| What a contributor may not do | Remove or edit other people's files, issue invites for other people, or replace the bytes of an existing file (a replacement is a new file ID, invariant I1). |
| Limits | 5 uploads per UTC day, 500 MB maximum per file (D16), a byte quota per contributor (default 500 MB, with a nullable per-contributor override), and a global ceiling of 8 GB (I7). |
| Quota accounting | Counts active files plus in-progress uploads. Checked at upload start against the declared size, including that contributor's other in-progress uploads, so parallel uploads cannot each pass. Checked again at completion against the real size read from R2. Only verified sizes count. In-progress uploads with no activity are cleaned up by a rule to be defined (Stage 1). |
| Invite expiry | 7 days for `new` and `relink`; 10 minutes for `device`. Enforced on the server through `expires_at`. |
| Interception | Single-use does not prevent a code being redeemed by the wrong person, but makes it detectable: the intended person sees "already used" and is told to inform the administrator. The administrator view shows redemption time per invite. |

Consequence for pinned copies: removal stops new downloads but cannot reach copies already pinned on other devices. The client shows such a file as "removed from library" instead of presenting it as current (see section 5.6).

### 5.5 API

| Endpoint | Purpose |
|---|---|
| `GET /api/files?cursor=&kind=&q=` | Paginated list of active public files from D1. Replaces `/api/list`. |
| `GET /cdn/<id>` | Reads the file. Honours `Range`, returns `ETag` (the file's hash or ID) and answers conditional requests with `304`. Because content under an ID is immutable (I1), `Cache-Control: public, max-age=31536000, immutable` is correct. |
| `POST /api/redeem` | Exchanges an invite code (any `kind`) for a contributor token. |
| `POST /api/devices/invite` | A signed-in contributor creates a short-lived device-link invite. |
| `GET /api/me/devices`, `DELETE /api/me/devices/<id>` | A contributor lists their own device tokens and revokes one. |
| `POST /api/uploads` (init), `PUT /api/uploads/<id>/parts/<n>`, `POST /api/uploads/<id>/complete`, `DELETE /api/uploads/<id>` | Multipart upload under a contributor token. Completion reads the stored object's real size from R2 and then inserts the `files` row. |
| `DELETE /api/files/<id>` | Soft removal by the uploader or the administrator. |
| Administrative endpoints | Create invites (`new`, `relink`), revoke invites and contributors, remove any file, restore. |

The legacy `/api/upload` is removed once the client no longer calls it (see O11).

### 5.6 Pinning and offline (implementation of D6)

- Pinned bytes live in a dedicated cache (for example `techbros-pinned-v1`) that no cleanup routine touches.
- A `pins` object store in IndexedDB records `id`, `name`, `size`, `sha256`, `pinnedAt` and `lastOpenedAt`, so pinned items can be listed and opened with no network access and no catalogue.
- At start-up, pins are reconciled with the cache. A pin whose bytes are missing is shown as needing re-download rather than as available.
- The app requests persistent storage and displays the space pinned files use.
- With immutable IDs, a pinned copy is always the same bytes as the server copy. A changed file is a new ID, which the app can offer as an update.
- A pinned file that is no longer in the library (removed, `status = removed`) is shown as "removed from library". Whether it stays openable on that device is not yet decided (see O15).
- Three levels of offline are stated separately: the app opens, pinned files open, the catalogue is browsable. The target is all three.

### 5.7 P2P (implementation of D5)

The pairing modes implement D5. Remaining reliability and hardening work is:

1. Core transfer completion, cancellation, flow control, dead-peer detection, and large-file chunk streaming are implemented; validate these on real devices and weak networks.
2. The 80-bit pairing code, Airshare-specific peer-ID prefix, and accept/reject prompt before bytes are stored are implemented.
3. New transfers are verified before delivery. Move hashing to a streaming or bounded-memory approach; legacy hashless peers remain size-only.
4. Both online one-scan and offline offer/answer QR flows are implemented. Verify the complete flows between real devices.
5. Done: TURN credentials are issued by `/api/turn` and are no longer in the bundle. The retired static credential must still be deleted in the Metered dashboard (maintainer action).

### 5.8 Stages

| Stage | Content | Status |
|---|---|---|
| 0. Stabilise | F1, F3, F4, F5, F6 (symptoms), F7, F8, R1, R3, R4 to R6, R8 to R11, S1 (mostly), S4, upload tokens, tests, toolchain update, and responsive UI work. | Code changes complete; real-device offline-QR and real-R2 checks remain. |
| 1. Data model and server | D1 schema, new endpoints, invites and contributors, soft removal, enforcement of D16 limits. Serve old objects through an alias until migrated. | Not started. Blocked on O8 to O13 where marked open. |
| 2. Client migration | Re-key client by file ID, new pin store, migration of existing pins. | Not started |
| 3. Invite UI and contributor experience | Redeem flow, token handling, recovery flow, own-file management. | Not started |
| 4. Hardening | Failed-attempt lockout with D1 counters (D19), response headers on Functions. | CSP narrowed and dependency triage done (section 3.8). Lockout not started. |
| 5. P2P | Validate offline QR and transfer paths on real devices; bounded-memory hashing. | TURN credentials are issued by a Function; online pairing verified once. Hashing and offline QR remain. |

Migration of existing objects: for each R2 object, assign an ID, copy the bytes to the new key (R2 has no rename), insert the `files` row, and keep an alias from the legacy filename path to the new ID for a transition period. The client detects legacy pins by URL and re-pins under the new ID. Copying doubles the stored bytes until the legacy objects are deleted. Because R2 bills the average of each day's peak storage, do the copy and the deletion within a day or two, and check the bucket's size first so the peak stays under the ceiling.

## 6. If the project grows (DEFERRED)

Nothing here is to be built now. Each item has the signal that would bring it back.

| Signal | Response |
|---|---|
| Functions requests approach the free daily limit | Serve public files directly from R2 through a custom domain, cache the list at the edge, or move to a paid plan. Restricted files stay behind the authorising Function. |
| R2 storage approaches the free allowance | Per-contributor quotas, deduplication by hash, expiry for temporary files. |
| People ask to contribute without being invited, or invite handling takes too much of the maintainer's time | Approval queue (`status = pending`), bot check on upload, contributors with `can_invite`. |
| Takedown request or abuse report | Report mechanism and a moderation view over `status` and `removed_reason`. |
| Need to browse by course | Populate `unit` and `week`, add collection filters in the UI. |
| Need for private material | `visibility = restricted` with an authorising read path and normalised cache keys (see 5.2). |
| Re-link requests become frequent or too slow for contributors | Add the self-service recovery string (option B, section 5.4.3). |
| Unauthenticated requests burn the Functions daily allowance | Attach a custom domain on a Cloudflare zone and add a WAF rate-limiting rule in front of the Functions (zone required; Free plan allows one rule with a 10 second window), or move the project from Pages to Workers with static assets, where the rate-limit binding is available. |
| Several institutions or classes | Separate collections with their own contributors and policies. |

## 7. Open decisions

Each has a proposal. A proposal is not a decision.

| ID | Question | Proposal |
|---|---|---|
| O1 | Invite codes: single-use per person, or reusable? | **Resolved as D10: single-use, one per person.** |
| O2 | How does a contributor regain access? | **Resolved as D11: administrator re-link (A) plus several device tokens per contributor (C). Option B documented, not built.** |
| O3 | Who may issue invites? | **Resolved as D12.** |
| O4 | What may a contributor do? | **Resolved as D13.** |
| O5 | Limits per contributor? | **Resolved as D14.** |
| O6 | Do invite codes expire? | **Resolved as D15.** |
| O7 | File ID scheme: random, or the content hash? | **Resolved as D17: random ID with a separate `sha256` column.** |
| O8 | Legal and policy posture: terms, takedown procedure, copyright and personal data in uploaded material, jurisdiction. | Not yet examined. Needs the maintainer's institution's rules on redistributing course material, and legal advice where the stakes require it. |
| O9 | Public and restricted: one product or two? | Still open. Proposal: one product with access policy per collection (see 5.2). |
| O10 | What is P2P required to deliver that cloud upload cannot: privacy (the file never reaches a server), avoiding upload data cost, or same-network speed? | **Resolved as D5:** direct device-to-device sharing is needed for both online quick pairing and same-network offline sharing; offline QR remains an explicit option. |
| O12 | Invite code format and delivery: length, alphabet, link versus typed code, expiry of unredeemed codes (overlaps O6). | At least 80 random bits, base32 shown in groups, delivered as a link with the code in the URL fragment, rate-limited redemption. |
| O13 | Where the token is stored in the browser: local storage or an HttpOnly cookie? | Not yet argued out. Local storage is simpler but readable by any script on the page if XSS occurs. An HttpOnly cookie cannot be read by script but needs cookie settings and CSRF protection on write endpoints. The choice also interacts with browser storage eviction (section 5.6). |
| O14 | Default byte quota per contributor, and a global storage ceiling. | **Resolved as D16.** |
| O15 | Should a pinned file that has been removed from the library stay openable on the device that pinned it? | Not yet argued out. Keeping it openable leaves copies of removed material on devices (relevant to takedowns). Making it unopenable removes the user's offline copy of something they chose to keep. |
| O16 | How long are removed files kept before purging? | **Resolved as D16: 7 days.** |
| O17 | How are failed upload attempts limited, given that neither the Workers rate-limit binding nor WAF rules are available on `pages.dev`? | D1 counters per client address, consulted before the comparison and incremented on failure (D19), once the database exists in Stage 1. |
| O11 | Keep `/api/upload` and `resources.json`, or remove them? | Remove after the client migration, to leave one catalogue and one upload path. |

## 8. Platform facts used in this document

Checked against Cloudflare documentation, pricing pages and tool output on the dates given. Re-check before relying on them.

- R2 free tier: 10 GB storage per month, 1 million Class A operations, 10 million Class B operations. Egress is free.
- R2 storage is billed as the average of each day's peak storage over a 30-day period, and billable usage is rounded up to the next whole unit. Beyond the free tier, standard storage costs $0.015 per GB-month. Free operations include `DeleteObject` and `AbortMultipartUpload`. `ListObjects`, `CreateMultipartUpload`, `UploadPart` and `CompleteMultipartUpload` are Class A operations (so each call to `/api/list` and each uploaded part counts toward the 1 million monthly allowance).
- Pages Functions requests count against the Workers free allowance of 100,000 requests per day. Static asset requests are free and unlimited.
- By default, when the daily Functions limit is reached, Functions are bypassed and requests fall through to static assets. For `/cdn/*` and `/api/*` this means downloads and uploads stop until the limit resets.
- Wrangler rejects a `ratelimits` block in a Pages project: "Configuration file for Pages projects does not support ratelimits" (observed with wrangler 4.162.0 on 29 November 2026).
- Cloudflare WAF rate-limiting rules belong to a zone. On the Free plan, per the documentation read on 29 November 2026, one rule is allowed with a 10 second counting period. Wrangler has no command for them, to the best of my knowledge.
- Wrangler 4.162.0 declares `engines.node >=22.12.0` (`npm view`, 29 November 2026).

Not checked in this session, and stated from prior knowledge: `_headers` rules apply to static assets and not to responses produced by Functions (sections 3.3 and S4 rely on this). Confirm against the Pages headers documentation, or test with `curl -I https://techbros.pages.dev/cdn/<name>`, before acting on it.

## 9. Change log

| Date | Change |
|---|---|
| 17 to 19 December 2026 | Repository review and hardening. Upload size caps enforced at init, per part and at completion, and a 16-character minimum secret; `/api/turn` replaces the TURN credential in the bundle; service worker fixes (non-GET requests, offline API answers, precached lazy chunks, PDF worker and icon fonts, per-asset install, content-hash cache name); streamed downloads and pins; search answers matched by id; narrower CSP and escaped `innerHTML` text; accessibility fixes; resumable multipart uploads; dev-dependency advisories reduced from 22 to 18; compression plugin removed; test output silenced; Airshare verified once between two devices on different networks. |
| 15 December 2026 | PDF.js upgraded; Airshare redesigned around online QR-first pairing with a typed-code fallback and a separate two-way offline QR flow; temporary device names, chat/file-sharing UI and transfer acceptance; image-gallery navigation and recent-history clearing; mobile and desktop responsive refinements, including viewer and connected-chat viewport fit. Last verified locally at 320px, 390px, and desktop width; live peer-to-peer validation remains pending. |
| 29 November 2026 | Pinning rebuilt (dedicated cache, metadata, reconciliation, persistent storage); `/cdn` range, conditional and HEAD support with response hardening; service worker range handling; metadata fixes (titles, dates, categories, case-insensitive types, paging, no silent overwrite); delivery confirmation, real cancel, flow control, dead-peer detection and truthful UI in P2P; receive-race fix; signed per-upload tokens (D18); optional rate-limit hook; Jest split into browser and server projects with end-to-end upload, `/cdn` and token tests; wrangler 4.162 and Node 22.12 (D20). The `ratelimits` binding was tried and rejected by wrangler for Pages projects (D19). |
| 13 November 2026 | Patch `stage0a`: shared upload authentication helper that refuses uploads when `UPLOAD_SECRET` is unset (removes the `1234` default) and compares in constant time; error details no longer returned from upload functions; `db.getFileChunkStream` rewritten as a real streaming generator and the receive path made pull-based with a missing-chunk check (F1); chat bubble ordering fix (F3); inline click handlers replaced (F7); regression tests `db_stream` and `upload_auth` added. |
