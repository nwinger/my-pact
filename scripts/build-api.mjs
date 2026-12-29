// Puts the server in one ES module for Vercel; api/index.mjs serves it.
import { mkdir, writeFile } from 'node:fs/promises';

import { build } from 'esbuild';

// What Vercel serves as files. Without a folder of its own, that is the whole
// repo, and Vercel refuses an empty one.
await mkdir('dist/public', { recursive: true });
await writeFile('dist/public/robots.txt', 'User-agent: *\nDisallow: /\n');

await build({
  entryPoints: ['server/app.ts'],
  outfile: 'dist/server.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // CommonJS packages in the bundle still call require() for Node's own modules.
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
