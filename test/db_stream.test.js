import { db } from '../src/db.js';

function compareKeys(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i] < b[i]) return -1;
        if (a[i] > b[i]) return 1;
    }
    return 0;
}

function fakeDatabase(rows) {
    return {
        transaction: () => ({
            objectStore: () => ({
                index: () => ({
                    getAll: (range) => {
                        const request = {};
                        queueMicrotask(() => {
                            request.result = rows.filter(row => row.file === range.value);
                            request.onsuccess();
                        });
                        return request;
                    }
                }),
                getAll: (range) => {
                    const request = {};
                    queueMicrotask(() => {
                        request.result = rows
                            .filter(r => compareKeys(range.lo, [r.file, r.index]) <= 0 &&
                                         compareKeys([r.file, r.index], range.hi) <= 0)
                            .sort((x, y) => x.index - y.index);
                        request.onsuccess();
                    });
                    return request;
                }
            })
        })
    };
}

const makeRows = (file, n) =>
    Array.from({ length: n }, (_, i) => ({ file, index: i, data: new Uint8Array([i % 256]) }));

async function collect(stream) {
    const out = [];
    for await (const batch of stream) out.push(...batch);
    return out;
}

describe('db.getFileChunkStream', () => {
    beforeAll(() => {
        global.IDBKeyRange = {
            bound: (lo, hi) => ({ lo, hi }),
            only: value => ({ value })
        };
    });

    describe('db.getChunkIndices', () => {
        beforeAll(() => {
            global.IDBKeyRange = {
                bound: (lo, hi) => ({ lo, hi }),
                only: value => ({ value })
            };
        });

        afterEach(() => {
            db._connection = null;
        });

        test('returns saved chunk indexes in ascending order', async () => {
            db._connection = fakeDatabase([
                { file: 'a', index: 4, data: new ArrayBuffer(1) },
                { file: 'a', index: 1, data: new ArrayBuffer(1) },
                { file: 'other', index: 0, data: new ArrayBuffer(1) }
            ]);

            await expect(db.getChunkIndices('a')).resolves.toEqual([1, 4]);
        });
    });

    afterEach(() => {
        db._connection = null;
    });

    test('yields every chunk in order across batches', async () => {
        db._connection = fakeDatabase([...makeRows('a', 23), ...makeRows('other', 5)]);
        const chunks = await collect(db.getFileChunkStream('a', 5, 23));
        expect(chunks).toHaveLength(23);
        chunks.forEach((chunk, i) => expect(chunk[0]).toBe(i % 256));
    });

    test('works without an expected chunk count', async () => {
        db._connection = fakeDatabase(makeRows('a', 23));
        expect(await collect(db.getFileChunkStream('a', 5))).toHaveLength(23);
    });

    test('throws when a chunk in the middle is missing', async () => {
        db._connection = fakeDatabase(makeRows('g', 23).filter(r => r.index !== 12));
        await expect(collect(db.getFileChunkStream('g', 5, 23))).rejects.toThrow(/Missing chunk 12/);
    });

    test('throws when the tail is missing', async () => {
        db._connection = fakeDatabase(makeRows('t', 20));
        await expect(collect(db.getFileChunkStream('t', 5, 23))).rejects.toThrow(/Missing chunk 20/);
    });
});
