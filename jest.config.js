const shared = {
  transform: {
    '^.+\\.js$': 'babel-jest',
  },
  transformIgnorePatterns: [
    'node_modules/(?!(jest-environment-jsdom)/)'
  ],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
};

export default {
  collectCoverageFrom: [
    'src/**/*.js',
    '!src/**/*.test.js'
  ],
  projects: [
    {
      ...shared,
      displayName: 'browser',
      testEnvironment: 'jsdom',
      testMatch: ['<rootDir>/test/**/*.test.js'],
      testPathIgnorePatterns: ['<rootDir>/test/server/'],
      setupFilesAfterEnv: ['<rootDir>/test/setup.js'],
    },
    {
      ...shared,
      displayName: 'server',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/test/server/**/*.test.js'],
    },
  ],
};
