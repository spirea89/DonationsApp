import { createServer } from 'node:http';
import { renderPage } from './render-page.mjs';
const port = Number(process.env.PORT || 3000);
createServer(async (request, response) => {
  if (request.method !== 'GET' || request.url.split('?')[0] !== '/') { response.writeHead(404); response.end('Not found'); return; }
  try { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); response.end(await renderPage()); }
  catch (error) { console.error(error); response.writeHead(500); response.end('Could not load the preview.'); }
}).listen(port, '127.0.0.1', () => console.log(`Local: http://127.0.0.1:${port}\nBrowser data is separate from the live GitHub Pages site.`));
