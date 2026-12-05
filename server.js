// Optional: serve the quiz locally instead of from GitHub Pages.
// Node built-ins only. Run: node server.js   then open http://127.0.0.1:8888
const http = require('http');
const fs = require('fs');
const path = require('path');

const HOST = '127.0.0.1';
const PORT = 8888;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

http
  .createServer((req, res) => {
    let file;
    try {
      const { pathname } = new URL(req.url, `http://${HOST}:${PORT}`);
      file = path.normalize(path.join(PUBLIC_DIR, decodeURIComponent(pathname === '/' ? 'index.html' : pathname)));
    } catch {
      file = null; // malformed URL encoding
    }
    if (!file || !file.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('Bad path');
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Not found');
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
    });
  })
  .listen(PORT, HOST, () => {
    console.log(`Family Quiz running at http://${HOST}:${PORT}`);
    console.log('Use 127.0.0.1 (not localhost) so the Spotify login redirect matches.');
  });
