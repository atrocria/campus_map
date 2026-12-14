// Local-only helper for fitting Blender models onto the campus map.
// Run: node tools/model-fit/server.js [--port 5174]
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const webDir = path.join(root, 'web');
const configPath = path.join(webDir, 'campus-models.json');
const portArg = process.argv.indexOf('--port');
const port = Number(portArg > 0 ? process.argv[portArg + 1] : process.env.PORT || 5174);

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png'
};

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store'});
  res.end(body);
}

function serveFile(res, base, relative) {
  const file = path.resolve(base, '.' + path.sep + decodeURIComponent(relative));
  if (file !== base && !file.startsWith(base + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (error, data) => {
    if (error) return send(res, 404, 'Not found');
    send(res, 200, data, types[path.extname(file)] || 'application/octet-stream');
  });
}

const isPoint = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);

function validEntry(entry) {
  return entry && typeof entry.file === 'string' && /^models\/[^\\/]+\.glb$/i.test(entry.file) &&
    !entry.file.includes('..') && isPoint(entry.near) && isPoint(entry.origin) &&
    Number.isFinite(entry.rotationDegrees) && Number.isFinite(entry.altitudeMeters) &&
    entry.footprint?.type === 'Polygon' && Array.isArray(entry.footprint.coordinates);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 1e6) { reject(new Error('Body too large')); req.destroy(); } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const host = (req.headers.host || '').split(':')[0];
    if (host !== 'localhost' && host !== '127.0.0.1') return send(res, 403, 'Forbidden');

    if (req.method === 'GET' && url.pathname === '/api/state') {
      const modelsDir = path.join(webDir, 'models');
      const files = fs.existsSync(modelsDir)
        ? fs.readdirSync(modelsDir).filter(name => /\.glb$/i.test(name)).map(name => `models/${name}`) : [];
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return send(res, 200, JSON.stringify({files, config}), types['.json']);
    }
    if (req.method === 'POST' && url.pathname === '/api/save') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, 'Expected JSON');
      const entry = JSON.parse(await readBody(req));
      if (!validEntry(entry)) return send(res, 400, 'Invalid model entry');
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      const index = config.models.findIndex(model => model.file === entry.file);
      if (index >= 0) config.models[index] = entry; else config.models.push(entry);
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
      return send(res, 200, JSON.stringify({saved: entry.file, replaced: index >= 0}), types['.json']);
    }
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed');
    if (url.pathname === '/') return serveFile(res, __dirname, 'index.html');
    if (url.pathname === '/fit.js') return serveFile(res, __dirname, 'fit.js');
    if (url.pathname.startsWith('/web/')) return serveFile(res, webDir, url.pathname.slice(5));
    send(res, 404, 'Not found');
  } catch (error) {
    send(res, 500, String(error.message || error));
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Model fit tool: http://localhost:${port}/`);
});
