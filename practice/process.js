// Libraries made for Node.js look at process. A browser has none.
export const process = { env: {}, platform: 'browser', versions: {}, cwd: () => '/' };
