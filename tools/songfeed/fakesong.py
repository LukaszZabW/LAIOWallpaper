# Test only. A stand-in for Trakt Revampt's /api/spotify/stream (made-up songs and lyrics only), on 127.0.0.1:6072.
# GET /api/spotify/stream: SSE, the current state first, then every pushed one. POST /push {...}: sets the state
# (receivedAt is filled in with now, in ms since 1970). GET /clients: how many streams are open.
import json, threading, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
state = {"isPlaying": False}
clients = []; lock = threading.Lock()
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.startswith('/api/spotify/stream'):
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.send_header('Cache-Control', 'no-cache'); self.end_headers()
            q = []; ev = threading.Event()
            with lock: clients.append((q, ev))
            try:
                self.wfile.write(f"data: {json.dumps(state)}\n\n".encode()); self.wfile.flush()
                while True:
                    ev.wait(15); ev.clear()
                    with lock: items, q[:] = q[:], []
                    if not items: self.wfile.write(b": heartbeat\n\n")
                    for s in items: self.wfile.write(f"data: {json.dumps(s)}\n\n".encode())
                    self.wfile.flush()
            except Exception: pass
            finally:
                with lock: clients[:] = [c for c in clients if c[0] is not q]
        elif self.path == '/clients':
            self.send_response(200); self.end_headers(); self.wfile.write(str(len(clients)).encode())
        else: self.send_response(404); self.end_headers()
    def do_POST(self):
        global state
        n = int(self.headers.get('Content-Length', 0)); s = json.loads(self.rfile.read(n))
        s['receivedAt'] = int(time.time() * 1000) - int(s.pop('ago', 0)); state = s
        with lock:
            for q, ev in clients: q.append(s); ev.set()
        self.send_response(204); self.end_headers()
ThreadingHTTPServer(('127.0.0.1', 6072), H).serve_forever()
