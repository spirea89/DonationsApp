import { mkdir, readFile, writeFile, cp } from 'node:fs/promises';
import { renderPage } from './render-page.mjs';
await mkdir('dist/server', { recursive: true });
await mkdir('dist/.openai', { recursive: true });
const html = await renderPage();
const worker = await readFile('src/worker.js', 'utf8');
await writeFile('dist/server/index.js', `const HTML = ${JSON.stringify(html)};\n${worker.replace("import HTML from './page.js';", '')}`);
await cp('.openai/hosting.json', 'dist/.openai/hosting.json');
console.log('Built dist/server/index.js');
