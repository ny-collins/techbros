import 'jest-environment-jsdom';

global.__APP_VERSION__ = '2.0.0';

const localStorageMock = {
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
  clear: jest.fn(),
};
Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
  writable: true,
});

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false; },
  }),
});

global.fetch = jest.fn();

global.URL.createObjectURL = jest.fn(() => 'mock-object-url');
global.URL.revokeObjectURL = jest.fn();

Object.defineProperty(navigator, 'serviceWorker', {
  value: {
    register: jest.fn(() => Promise.resolve({ scope: '/' })),
  },
  writable: true,
});

if (!global.crypto) {
  global.crypto = {};
}

if (!global.crypto.subtle) {
  global.crypto.subtle = {
    digest: jest.fn(async (algorithm, data) => {
      const buffer = data instanceof ArrayBuffer ? data : data.buffer;
      const view = new Uint8Array(buffer);

      let hash = 0;
      for (let i = 0; i < view.length; i++) {
        hash = ((hash << 5) - hash) + view[i];
        hash = hash & hash;
      }

      const hashBuffer = new ArrayBuffer(32);
      const hashView = new DataView(hashBuffer);
      for (let i = 0; i < 8; i++) {
        hashView.setUint32(i * 4, hash + i, false);
      }

      return hashBuffer;
    }),
  };
}
