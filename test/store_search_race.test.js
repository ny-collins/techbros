import { store } from '../src/store.js';

class FakeWorker {
  constructor() {
    this.sent = [];
    FakeWorker.instances.push(this);
  }
  postMessage(message) { this.sent.push(message); }
  terminate() { this.terminated = true; }
  reply(id, results) { this.onmessage({ data: { id, results } }); }
}
FakeWorker.instances = [];

describe('store.search with a worker', () => {
  const realWorker = global.Worker;

  beforeEach(() => {
    FakeWorker.instances = [];
    global.Worker = FakeWorker;
    store.searchWorker = null;
    store._searchPending = new Map();
    store.state = {
      ...store.state,
      resources: [
        { title: 'Calculus', type: 'pdf', url: '/c.pdf' },
        { title: 'Physics', type: 'pdf', url: '/p.pdf' }
      ]
    };
  });

  afterEach(() => {
    global.Worker = realWorker;
    store.searchWorker = null;
  });

  test('each query receives its own answer when replies arrive out of order', async () => {
    const first = store.search('calc');
    const second = store.search('phys');
    const worker = FakeWorker.instances[0];
    const [a, b] = worker.sent;

    worker.reply(b.id, ['answer for phys']);
    worker.reply(a.id, ['answer for calc']);

    await expect(first).resolves.toEqual(['answer for calc']);
    await expect(second).resolves.toEqual(['answer for phys']);
  });

  test('a late answer to an earlier query does not resolve a later one', async () => {
    const first = store.search('calc');
    const second = store.search('phys');
    const worker = FakeWorker.instances[0];
    const [a, b] = worker.sent;

    worker.reply(a.id, ['answer for calc']);
    let secondDone = false;
    second.then(() => { secondDone = true; });
    await Promise.resolve();
    expect(secondDone).toBe(false);

    worker.reply(b.id, ['answer for phys']);
    await expect(second).resolves.toEqual(['answer for phys']);
    await expect(first).resolves.toEqual(['answer for calc']);
  });

  test('reuses one worker for every query', () => {
    store.search('calc');
    store.search('phys');
    expect(FakeWorker.instances).toHaveLength(1);
  });

  test('a worker error answers waiting searches on the main thread and discards the worker', async () => {
    const pending = store.search('calc');
    const worker = FakeWorker.instances[0];

    worker.onerror(new Event('error'));

    const results = await pending;
    expect(results.map(r => r.title)).toEqual(['Calculus']);
    expect(worker.terminated).toBe(true);
    expect(store.searchWorker).toBe(null);
  });
});
