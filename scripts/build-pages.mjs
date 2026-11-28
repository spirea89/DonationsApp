import { mkdir, writeFile, rm } from 'node:fs/promises';
import { renderPage } from './render-page.mjs';
await rm('dist/pages', { recursive: true, force: true });
await mkdir('dist/pages', { recursive: true });
await writeFile('dist/pages/index.html', await renderPage());
await writeFile('dist/pages/.nojekyll', '');
console.log('Built the single-laptop Zina donation desk in dist/pages.');
