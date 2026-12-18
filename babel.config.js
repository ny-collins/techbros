export default {
  presets: [
    [
      '@babel/preset-env',
      {
        targets: {
          node: 'current',
        },
      },
    ],
  ],
  plugins: [
    function () {
      return {
        visitor: {
          MetaProperty(path) {
            path.replaceWithSourceString(`({
              env: {
                MODE: 'test',
                DEV: true
              },
              url: 'file:///mock/src/file.js'
            })`);
          }
        }
      }
    }
  ]
};
