const http = require('http');
const fs = require('fs');
const path = require('path');
const mime = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.json': 'application/json'
};
http.createServer((req, res) => {
  const file = req.url === '/' ? '/index.html' : req.url;
  const p = path.join('.', file);
  try {
    const c = fs.readFileSync(p);
    const ext = path.extname(p);
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    res.end(c);
  } catch(e) {
    res.writeHead(404);
    res.end('404');
  }
}).listen(8766, () => console.log('OK'));
