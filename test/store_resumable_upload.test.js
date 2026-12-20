import { store } from '../src/store.js';

function ok(body) {
  return { ok: true, status: 200, json: async () => body };
}

function fail(status, error = 'refused') {
  return { ok: false, status, json: async () => ({ error }) };
}

function makeFile(size = 10, extra = {}) {
  return {
    name: 'a.pdf',
    size,
    type: 'application/pdf',
    lastModified: 111,
    slice: (start, end) => ({ size: end - start }),
    ...extra
  };
}

describe('resumable multipart uploads', () => {
  let memory;
  let calls;
  let behaviour;
  let uploads;

  const kinds = () => calls.map(call => call.kind);
  const partsFor = (uploadId) => calls.filter(c => c.kind === 'part' && c.uploadId === uploadId).map(c => c.partNumber);

  beforeEach(() => {
    memory = {};
    calls = [];
    uploads = 0;
    behaviour = () => undefined;

    localStorage.getItem.mockImplementation(key => (key in memory ? memory[key] : null));
    localStorage.setItem.mockImplementation((key, value) => { memory[key] = String(value); });
    localStorage.removeItem.mockImplementation(key => { delete memory[key]; });

    store.state = { ...store.state, resources: [] };
    store._uploadChunkSize = 4;
    store._uploadBackoff = () => 0;

    global.fetch = jest.fn(async (url, options = {}) => {
      const target = String(url);
      const kind = ['init', 'part', 'complete', 'abort'].find(name => target.includes(`upload_${name}`)) || 'other';
      const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
      const query = new URL(target, 'http://localhost').searchParams;
      const context = {
        partNumber: Number(query.get('partNumber')) || null,
        uploadId: query.get('uploadId'),
        body
      };
      calls.push({ kind, ...context });

      const custom = behaviour(kind, context);
      if (custom) return custom;

      if (kind === 'init') {
        uploads += 1;
        return ok({ uploadId: `u${uploads}`, key: 'a.pdf', token: `t${uploads}` });
      }
      if (kind === 'part') return ok({ partNumber: context.partNumber, etag: `e${context.partNumber}` });
      if (kind === 'complete') return ok({ key: 'a.pdf' });
      return ok({ success: true });
    });
  });

  afterEach(() => {
    delete store._uploadChunkSize;
    delete store._uploadBackoff;
    localStorage.getItem.mockReset();
    localStorage.setItem.mockReset();
    localStorage.removeItem.mockReset();
  });

  async function interruptAtPartTwo(file = makeFile()) {
    behaviour = (kind, { partNumber }) => {
      if (kind === 'part' && partNumber === 2) throw new TypeError('network down');
    };
    await expect(store._multipartUpload(file, 'a.pdf', 'pin')).rejects.toThrow();
    behaviour = () => undefined;
    calls = [];
  }

  test('a network failure keeps the upload so it can be resumed', async () => {
    behaviour = (kind, { partNumber }) => {
      if (kind === 'part' && partNumber === 2) throw new TypeError('network down');
    };

    await expect(store._multipartUpload(makeFile(), 'a.pdf', 'pin'))
      .rejects.toThrow(/Choose the same file again to resume/);

    expect(kinds()).not.toContain('abort');
    expect(calls.filter(c => c.kind === 'part' && c.partNumber === 2)).toHaveLength(3);
    expect(JSON.parse(memory.techbros_upload_session).parts).toEqual([{ partNumber: 1, etag: 'e1' }]);
  });

  test('choosing the same file again uploads only the missing parts', async () => {
    await interruptAtPartTwo();

    const resource = await store._multipartUpload(makeFile(), 'a.pdf', 'pin');

    expect(resource.id).toBe('a.pdf');
    expect(kinds()).not.toContain('init');
    expect(partsFor('u1')).toEqual([2, 3]);
    const complete = calls.find(c => c.kind === 'complete');
    expect(complete.body.parts).toEqual([
      { partNumber: 1, etag: 'e1' },
      { partNumber: 2, etag: 'e2' },
      { partNumber: 3, etag: 'e3' }
    ]);
    expect(memory.techbros_upload_session).toBeUndefined();
  });

  test('progress on a resumed upload starts from the bytes already stored', async () => {
    await interruptAtPartTwo();
    const progress = jest.fn();

    await store._multipartUpload(makeFile(), 'a.pdf', 'pin', progress);

    expect(progress.mock.calls.map(call => call[0])).toEqual([40, 80, 100]);
  });

  test('a resumed upload the server no longer knows is restarted from scratch', async () => {
    await interruptAtPartTwo();
    behaviour = (kind, { uploadId }) => (kind === 'part' && uploadId === 'u1' ? fail(500, 'Failed to upload part') : undefined);

    const resource = await store._multipartUpload(makeFile(), 'a.pdf', 'pin');

    expect(resource.id).toBe('a.pdf');
    const abort = calls.find(c => c.kind === 'abort');
    expect(abort.body.uploadId).toBe('u1');
    expect(kinds().filter(k => k === 'init')).toHaveLength(1);
    expect(partsFor('u2')).toEqual([1, 2, 3]);
    expect(memory.techbros_upload_session).toBeUndefined();
  });

  test('an upload the server refuses is aborted and forgotten', async () => {
    behaviour = (kind) => (kind === 'part' ? fail(413, 'Part is too large') : undefined);

    await expect(store._multipartUpload(makeFile(), 'a.pdf', 'pin')).rejects.toThrow(/Part is too large/);

    expect(calls.filter(c => c.kind === 'part')).toHaveLength(1);
    expect(kinds()).toContain('abort');
    expect(memory.techbros_upload_session).toBeUndefined();
  });

  test('a saved upload for a different file is aborted before a new one starts', async () => {
    await interruptAtPartTwo();

    await store._multipartUpload(makeFile(12), 'a.pdf', 'pin');

    const order = kinds();
    expect(order.indexOf('abort')).toBeGreaterThan(-1);
    expect(order.indexOf('abort')).toBeLessThan(order.indexOf('init'));
    expect(calls.find(c => c.kind === 'abort').body.uploadId).toBe('u1');
  });

  test('a saved upload older than the token lifetime is not resumed', async () => {
    await interruptAtPartTwo();
    const saved = JSON.parse(memory.techbros_upload_session);
    saved.savedAt = Date.now() - 6 * 60 * 60 * 1000;
    memory.techbros_upload_session = JSON.stringify(saved);

    await store._multipartUpload(makeFile(), 'a.pdf', 'pin');

    expect(kinds()).toContain('init');
    expect(partsFor('u2')).toEqual([1, 2, 3]);
  });
});
