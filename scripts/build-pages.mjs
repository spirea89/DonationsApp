import { mkdir, cp, writeFile } from 'node:fs/promises';
import { renderPage } from './render-page.mjs';
await mkdir('dist/pages', { recursive: true });
const html = await renderPage({ storage: 'github', repository: 'spirea89/DonationsApp', home: '/DonationsApp/', sharedApi: 'https://donations-app-spirea.grassybrass6.chatgpt.site' });
await writeFile('dist/pages/index.html', html);
await writeFile('dist/pages/.nojekyll', '');
await cp('data', 'dist/pages/data', { recursive: true });
console.log('Built dist/pages for https://spirea89.github.io/DonationsApp/');
