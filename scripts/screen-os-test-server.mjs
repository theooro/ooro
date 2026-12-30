import { createServer } from 'node:http';
import { build } from 'esbuild';
const bundle = await build({ entryPoints: ['tests/fixtures/screen-os-entry.tsx'], bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"', 'process.env': '{}' } });
const server = createServer((request, response) => {
  if (request.url === '/bundle.js') { response.setHeader('Content-Type', 'application/javascript'); response.end(bundle.outputFiles[0].contents); }
  else { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><html lang="en"><head><title>Screen OS test fixture</title></head><body><main id="root"></main><script src="/bundle.js"></script></body></html>'); }
});
const port = Number(process.env.SCREEN_OS_TEST_PORT ?? '3151');
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid isolated browser test port');
server.listen(port, '127.0.0.1');
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
