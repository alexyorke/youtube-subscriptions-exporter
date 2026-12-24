// Local-only debug/control server for the extension (development aid).
// Binds 127.0.0.1 only. The extension service worker polls GET /state,
// streams exporter debug events to POST /log (appended to dist/debug-log.txt),
// and posts remotely-triggered export results to POST /result
// (written to dist/debug-export.txt). Control actions are driven by
// tools/debug-state.json: { "build": <n>, "action": { "id": ..., "type": "export" | "reload" } | null }
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 17379;
const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(toolsDir);
const distDir = path.join(repoRoot, 'dist');
const stateFile = path.join(toolsDir, 'debug-state.json');
const logFile = path.join(distDir, 'debug-log.txt');
const resultFile = path.join(distDir, 'debug-export.txt');
fs.mkdirSync(distDir, { recursive: true });

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    return { build: 1, action: null };
  }
}

function logLine(obj) {
  const line = `${new Date().toISOString()} ${JSON.stringify(obj)}\n`;
  fs.appendFileSync(logFile, line);
  process.stdout.write(line);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 10 * 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  try {
    if (req.method === 'GET' && req.url === '/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(readState()));
    } else if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, build: readState().build ?? null }));
    } else if (req.method === 'POST' && req.url === '/log') {
      const body = JSON.parse((await readBody(req)) || '{}');
      logLine(body);
      res.writeHead(204).end();
    } else if (req.method === 'POST' && req.url === '/result') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const extByFormat = { text: 'txt', urls: 'txt', csv: 'csv', opml: 'opml', newpipe: 'json', takeout: 'json', freetube: 'db', invidious: 'json' };
      const format = Object.hasOwn(extByFormat, body.format) ? body.format : 'text';
      const file = format === 'text' ? resultFile : path.join(distDir, `debug-export-${format}.${extByFormat[format]}`);
      fs.writeFileSync(file, String(body.text ?? ''));
      logLine({ type: 'result-received', format, count: body.count ?? null, file });
      res.writeHead(204).end();
    } else if (req.method === 'POST' && req.url === '/ack') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const state = readState();
      if (state.action && body.id === state.action.id) {
        state.action = null;
        fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n');
        logLine({ type: 'ack', id: body.id });
      }
      res.writeHead(204).end();
    } else {
      res.writeHead(404).end('not found');
    }
  } catch (e) {
    logLine({ type: 'server-error', message: String(e?.message || e) });
    res.writeHead(500).end('error');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const msg = `debug server listening on http://127.0.0.1:${PORT} (log: ${logFile})`;
  console.log(msg);
  fs.appendFileSync(logFile, `${new Date().toISOString()} {\"type\":\"server-start\",\"port\":${PORT}}\n`);
});
