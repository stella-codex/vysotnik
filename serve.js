const http = require('http');
const fs = require('fs');
const path = require('path');
const mime = { html: 'text/html', js: 'application/javascript', json: 'application/json' };
http.createServer((q, r) => {
  const f = q.url === '/' ? '/index.html' : q.url;
  try {
    const c = fs.readFileSync(path.join('.', f));
    const ext = f.split('.').pop();
    r.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream', 'Access-Control-Allow-Origin': '*' });
    r.end(c);
  } catch (e) {
    r.writeHead(404);
    r.end('404');
  }
}).listen(8767, () => console.log('OK'));
