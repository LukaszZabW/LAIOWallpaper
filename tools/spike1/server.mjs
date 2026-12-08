// Spike 1 probe server: serves probe.html and collects POST /report lines into out/results.jsonl.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const OUT = path.join(HERE, 'out'); fs.mkdirSync(OUT, { recursive: true });
http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (req.method === 'POST' && p === '/report') {
    const c = []; req.on('data', d => c.push(d)); req.on('end', () => { fs.appendFileSync(path.join(OUT, 'results.jsonl'), Buffer.concat(c).toString().trim() + '\n'); res.end('ok'); }); return;
  }
  if (p === '/probe.html') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); return fs.createReadStream(path.join(HERE, 'probe.html')).pipe(res); }
  res.writeHead(404); res.end();
}).listen(8788, '127.0.0.1', () => console.log('spike1 probe server on http://127.0.0.1:8788'));
