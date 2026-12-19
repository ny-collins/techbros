import { ReadableStream as NodeReadableStream, TransformStream as NodeTransformStream } from 'node:stream/web';
import { store } from '../src/store.js';
import { errorHandler } from '../src/utils/errorHandler.js';

function headers(map) {
  return { get: (name) => map[name.toLowerCase()] ?? null };
}

class FakeResponse {
  constructor(body, init = {}) {
    this.body = body;
    this.status = init.status ?? 200;
    this.statusText = init.statusText ?? '';
    this.headers = init.headers && typeof init.headers.get === 'function' ? init.headers : headers({});
    this.ok = this.status >= 200 && this.status < 300;
  }

  async blob() {
    const parts = await readAll(this.body);
    return new Blob(parts, { type: this.headers.get('content-type') || '' });
  }
}

async function readAll(stream) {
  const reader = stream.getReader();
  const parts = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return parts;
    parts.push(value);
  }
}

function source(chunks, { failAfter } = {}) {
  let sent = 0;
  return new NodeReadableStream({
    pull(controller) {
      if (failAfter !== undefined && sent === failAfter) {
        controller.error(new Error('connection lost'));
        return;
      }
      if (sent === chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[sent++]);
    }
  });
}

function upstream(chunks, map = {}, options) {
  return new FakeResponse(source(chunks, options), { headers: headers(map) });
}

describe('streaming downloads and pins', () => {
  const realResponse = global.Response;
  const realTransform = global.TransformStream;
  const realCaches = global.caches;
  let cache;
  let stored;

  beforeEach(() => {
    global.Response = FakeResponse;
    global.TransformStream = NodeTransformStream;
    stored = {};
    cache = {
      put: jest.fn(async (url, response) => {
        stored[url] = await readAll(response.body);
      }),
      delete: jest.fn(async () => true),
      match: jest.fn(async () => undefined)
    };
    global.caches = { open: async () => cache };
    store.state = {
      ...store.state,
      resources: [{ id: 'r1', title: 'Notes', url: '/cdn/r1.pdf', size: 6 }],
      pinned: [],
      pinnedMeta: {},
      pinnedMissing: []
    };
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    global.Response = realResponse;
    global.TransformStream = realTransform;
    global.caches = realCaches;
    jest.restoreAllMocks();
  });

  const bytes = (...n) => new Uint8Array(n);

  test('pinning hands the cache a stream and reports progress as it flows', async () => {
    const response = upstream([bytes(1, 2), bytes(3, 4), bytes(5, 6)], { 'content-length': '6' });
    jest.spyOn(errorHandler, 'safeFetch').mockResolvedValue(response);
    const progress = jest.fn();

    const pinned = await store.togglePin('r1', progress);

    expect(pinned).toBe(true);
    const [, putResponse] = cache.put.mock.calls[0];
    expect(typeof putResponse.body.getReader).toBe('function');
    expect(progress.mock.calls).toEqual([[33, 2, 6], [67, 4, 6], [100, 6, 6]]);
    expect(stored['/cdn/r1.pdf'].flatMap(part => [...part])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(store.state.pinned).toContain('r1');
  });

  test('pinning without a progress callback caches the original response untouched', async () => {
    const response = upstream([bytes(1, 2, 3)]);
    jest.spyOn(errorHandler, 'safeFetch').mockResolvedValue(response);

    await store.togglePin('r1');

    expect(cache.put.mock.calls[0][1]).toBe(response);
  });

  test('a connection that drops mid-pin leaves the resource unpinned', async () => {
    const response = upstream([bytes(1, 2), bytes(3, 4)], { 'content-length': '4' }, { failAfter: 1 });
    jest.spyOn(errorHandler, 'safeFetch').mockResolvedValue(response);

    await expect(store.togglePin('r1', jest.fn())).rejects.toThrow();

    expect(store.state.pinned).not.toContain('r1');
    expect(store.state.pinnedMeta.r1).toBeUndefined();
  });

  test('progress never exceeds 100 when Content-Length understates the decoded size', async () => {
    const response = upstream([bytes(1, 2, 3), bytes(4, 5, 6)], { 'content-length': '4' });
    jest.spyOn(errorHandler, 'safeFetch').mockResolvedValue(response);
    const progress = jest.fn();

    await store.togglePin('r1', progress);

    const percents = progress.mock.calls.map(call => call[0]);
    expect(Math.max(...percents)).toBe(100);
  });

  test('download reports progress and returns the complete file', async () => {
    const response = upstream([bytes(1, 2), bytes(3, 4), bytes(5, 6)], {
      'content-length': '6',
      'content-type': 'application/pdf'
    });
    jest.spyOn(errorHandler, 'safeFetch').mockResolvedValue(response);
    const progress = jest.fn();

    const blob = await store.downloadResource(store.state.resources[0], progress);

    expect(blob.size).toBe(6);
    expect(blob.type).toBe('application/pdf');
    expect(progress.mock.calls.map(call => call[0])).toEqual([33, 67, 100]);
  });

  test('download without a callback still returns the file', async () => {
    const response = upstream([bytes(1, 2, 3)], { 'content-type': 'application/pdf' });
    jest.spyOn(errorHandler, 'safeFetch').mockResolvedValue(response);

    const blob = await store.downloadResource(store.state.resources[0]);

    expect(blob.size).toBe(3);
  });
});
