// Spike 2 test server: serves WebWallGL, workshop items, WE assets; collects reports.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const PORT = 8787;
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const LIB = process.env.WEBWALLGL_DIR || path.resolve(HERE, '../pkg/ww/package'); // npm pack webwallgl@3.2.0, extracted
const WS = 'C:/Program Files (x86)/Steam/steamapps/workshop/content/431960';
const WE = 'C:/Program Files (x86)/Steam/steamapps/common/wallpaper_engine';
const ASSETS = WE + '/assets';
const OUT = path.join(HERE, 'out');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
function safe(root, rel) { const p = path.resolve(root, rel); return p.startsWith(path.resolve(root)) ? p : null; }
function send(res, code, body, type = 'application/json') { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); }
function sendFile(req, res, file) {
  fs.stat(file, (e, st) => {
    if (e || !st.isFile()) return send(res, 404, { error: 'not found' });
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    if (range) {
      const start = range[1] ? +range[1] : 0, end = range[2] ? +range[2] : st.size - 1;
      res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1, 'accept-ranges': 'bytes' });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'accept-ranges': 'bytes' });
    fs.createReadStream(file).pipe(res);
  });
}
let names = null;
function listNames() {
  if (names) return names; names = [];
  const root = path.join(ASSETS, 'materials');
  const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith('.tex')) names.push(path.relative(root, p).split(path.sep).join('/').replace(/\.tex$/, '')); } };
  walk(root); return names;
}
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const p = decodeURIComponent(u.pathname);
  if (req.method === 'POST') {
    const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      if (p === '/report') { fs.appendFileSync(path.join(OUT, 'results.jsonl'), body.trim() + '\n'); return send(res, 200, { ok: true }); }
      if (p.startsWith('/shot/')) { const name = p.slice(6).replace(/[^\w.-]/g, '_'); const b64 = body.replace(/^data:image\/\w+;base64,/, ''); fs.writeFileSync(path.join(OUT, name), Buffer.from(b64, 'base64')); return send(res, 200, { ok: true }); }
      send(res, 404, {});
    }); return;
  }
  if (p === '/' || p === '/harness.html') return sendFile(req, res, path.join(HERE, 'harness.html'));
  if (p.startsWith('/lib/')) { const f = safe(LIB, p.slice(5)); return f ? sendFile(req, res, f) : send(res, 403, {}); }
  if (p.startsWith('/wp/default/')) { const f = safe(WE + '/projects/defaultprojects', p.slice(12)); return f ? sendFile(req, res, f) : send(res, 403, {}); }
  if (p.startsWith('/wp/')) { const f = safe(WS, p.slice(4)); return f ? sendFile(req, res, f) : send(res, 403, {}); }
  if (p === '/api/local-assets') return send(res, 200, process.env.NO_ASSETS ? { ok: false, roots: [] } : { ok: true, roots: [{ id: 'we', dir: ASSETS }] });
  if (p.startsWith('/api/local-assets/we/')) {
    if (process.env.NO_ASSETS) return send(res, 404, {});
    const rel = p.slice('/api/local-assets/we/'.length);
    if (rel === 'materials/index.json') return send(res, 200, { names: listNames() });
    const f = safe(ASSETS, rel); return f ? sendFile(req, res, f) : send(res, 403, {});
  }
  send(res, 404, { error: 'no route' });
}).listen(PORT, '127.0.0.1', () => console.log('spike2 server on http://127.0.0.1:' + PORT, 'assets:', !process.env.NO_ASSETS));
