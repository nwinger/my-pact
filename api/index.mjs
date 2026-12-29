// The one function on Vercel. `npm run build:api` puts the whole server in one
// file first: Vercel compiles TypeScript file by file to CommonJS, and that
// can't load the packages that are ES modules only.
export { app as default } from '../dist/server.mjs';
