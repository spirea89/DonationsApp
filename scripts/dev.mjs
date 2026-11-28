import { createServer } from 'node:http';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { database } from './local-db.mjs';
import './build.mjs';
const { default: worker } = await import('../dist/server/index.js');
mkdirSync('.data', { recursive: true });
if (!existsSync('.dev.vars')) writeFileSync('.dev.vars', JSON.stringify({ ADMIN_TOKEN: randomBytes(32).toString('hex') }, null, 2), { mode: 0o600 });
const env = { ...JSON.parse(readFileSync('.dev.vars', 'utf8')), DB: database('.data/gather.sqlite'), LOCAL_PREVIEW: true };
const server = createServer(async (req, res) => {
  try {
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 8500000) { res.writeHead(413); res.end('Upload too large'); return; } chunks.push(chunk); }
    const request = new Request(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers: req.headers, ...(req.method === 'GET' || req.method === 'HEAD' ? {} : { body: Buffer.concat(chunks) }) });
    const response = await worker.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) { console.error(error); res.writeHead(500); res.end('Local server error'); }
});
const port = Number(process.env.PORT || 3000);
server.listen(port, '127.0.0.1', () => console.log(`Local: http://127.0.0.1:${port}\nOrganizer key: read ADMIN_TOKEN in the ignored .dev.vars file.\nLocal data stays in .data/gather.sqlite. Restart after editing source.`));
