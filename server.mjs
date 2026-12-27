// The Tracker's local server: the built page, the snapshot, the report and the projects the chat-tracker
// mod writes, the person's tracked list, the Notion databases to follow, and a queue of actions (open, split, archive, unarchive,
// delete) that the mod picks up and runs through the app. No dependencies.
//
// It listens on 127.0.0.1 only, answers only its own Host, and takes a POST only as JSON
// from its own origin, so another site open in a browser cannot queue an action.

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.TRACKER_PORT || 3484);
const DATA = path.join(ROOT, '.data');
const DIST = path.join(ROOT, 'dist');

const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
const KINDS = new Set(['open', 'split', 'archive', 'unarchive', 'delete']);
const SESSION = /^local_[A-Za-z0-9-]{8,64}$/;
/** A Notion page's id, and "" for a chat the person took out of every project. */
const PLACE = /^(?:[0-9a-f]{32})?$/;
const MAX_LINKS = 5;
const ACTION_ID = /^[0-9a-f-]{36}$/;
const SHOT_ID = /^[a-z0-9]{8,40}$/;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

for (const dir of ['actions', 'done', 'results']) fs.mkdirSync(path.join(DATA, dir), { recursive: true });

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

function send(res, code, value) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 100_000) throw new Error('Body too large');
  }
  return text === '' ? {} : JSON.parse(text);
}

const ids = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string' && SESSION.test(x)).slice(0, 500) : []);

/** Which project the person put each chat under. A page from before projects sends none: what is kept stays. */
function places(sent, kept) {
  if (sent === null || typeof sent !== 'object') return kept ?? {};
  const good = Object.entries(sent).filter(([id, project]) => SESSION.test(id) && typeof project === 'string' && PLACE.test(project));
  return Object.fromEntries(good.slice(0, 1000));
}

/** A link to a Notion page or database, without what a copied link carries along; null for any other. */
function notionLink(text) {
  try {
    const url = new URL(String(text).trim());
    const known = /(^|\.)notion\.(so|com|site)$/.test(url.hostname);
    if (url.protocol !== 'https:' || !known || !/[0-9a-f]{32}$/i.test(url.pathname.replace(/-/g, ''))) return null;
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

function serveFile(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = path.normalize(path.join(DIST, rel));
  if (!file.startsWith(DIST + path.sep)) return send(res, 403, { error: 'Outside the page' });
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) return send(res, 503, { error: 'The page is not built yet: run npm run build in the Tracker folder' });
  const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
  const cache = file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-store';
  res.writeHead(200, { 'content-type': type, 'cache-control': cache });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  if (!HOSTS.has(req.headers.host ?? '')) return send(res, 403, { error: 'Unknown host' });
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  const post = req.method === 'POST';
  if (post) {
    const origin = req.headers.origin;
    if (origin !== undefined && !ORIGINS.has(origin)) return send(res, 403, { error: 'Unknown origin' });
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
      return send(res, 415, { error: 'JSON only' });
    }
  }
  try {
    if (url.pathname === '/api/snapshot' && req.method === 'GET') {
      return send(res, 200, {
        snap: readJson(path.join(DATA, 'snapshot.json'), null),
        prefs: readJson(path.join(DATA, 'prefs.json'), { tracked: [], untracked: [] }),
        now: new Date().toISOString(),
      });
    }
    if (url.pathname === '/api/report' && req.method === 'GET') {
      // The report is long and changes seldom: the page names the version it has, and gets only a newer one.
      const file = path.join(DATA, 'report.json');
      const version = fs.existsSync(file) ? String(fs.statSync(file).mtimeMs) : '';
      if (version === '' || url.searchParams.get('have') === version) return send(res, 200, { version });
      return send(res, 200, { version, days: readJson(file, { days: [] }).days });
    }
    if (url.pathname === '/api/projects' && req.method === 'GET') {
      const file = path.join(DATA, 'projects.json');
      const version = fs.existsSync(file) ? String(fs.statSync(file).mtimeMs) : '';
      const { links } = readJson(path.join(DATA, 'sources.json'), { links: [] });
      if (version === '' || url.searchParams.get('have') === version) return send(res, 200, { version, links });
      return send(res, 200, { version, links, book: readJson(file, null) });
    }
    if (url.pathname === '/api/sources' && post) {
      const { links } = await readBody(req);
      const good = Array.isArray(links) ? links.map(notionLink) : [null];
      if (good.includes(null) || good.length > MAX_LINKS) return send(res, 400, { error: 'Not a Notion link' });
      const kept = { links: [...new Set(good)] };
      writeJson(path.join(DATA, 'sources.json'), kept);
      return send(res, 200, kept);
    }
    if (url.pathname === '/api/sync' && post) {
      // The mod watches this file: a newer one means "read Notion now".
      writeJson(path.join(DATA, 'sync.json'), { at: new Date().toISOString() });
      return send(res, 202, {});
    }
    if (url.pathname === '/api/prefs' && post) {
      const body = await readBody(req);
      const old = readJson(path.join(DATA, 'prefs.json'), {});
      const prefs = { tracked: ids(body.tracked), untracked: ids(body.untracked), placed: places(body.placed, old.placed) };
      writeJson(path.join(DATA, 'prefs.json'), prefs);
      return send(res, 200, prefs);
    }
    if (url.pathname === '/api/action' && post) {
      const body = await readBody(req);
      if (!KINDS.has(body.kind) || typeof body.session !== 'string' || !SESSION.test(body.session)) {
        return send(res, 400, { error: 'Unknown action' });
      }
      const id = crypto.randomUUID();
      const action = { id, kind: body.kind, session: body.session, at: new Date().toISOString() };
      writeJson(path.join(DATA, 'actions', `${id}.json`), action);
      return send(res, 202, action);
    }
    const match = url.pathname.match(/^\/api\/action\/([^/]+)$/);
    if (match && req.method === 'GET') {
      const id = match[1];
      if (!ACTION_ID.test(id)) return send(res, 400, { error: 'Unknown action' });
      const result = readJson(path.join(DATA, 'results', `${id}.json`), null);
      return send(res, 200, result ?? { id, state: 'pending' });
    }
    const shot = url.pathname.match(/^\/api\/shot\/([^/]+)$/)?.[1];
    if (shot && req.method === 'GET') {
      // A picture of something a chat points at. A new one gets a new id, so the browser keeps each for good.
      const file = SHOT_ID.test(shot) ? path.join(DATA, 'shots', `${shot}.jpg`) : '';
      if (file === '' || !fs.existsSync(file)) return send(res, 404, { error: 'No such picture' });
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' });
      return fs.createReadStream(file).pipe(res);
    }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'GET only' });
    return serveFile(res, url.pathname);
  } catch (error) {
    return send(res, 500, { error: error instanceof Error ? error.message : String(error) });
  }
});

let waiting = false;
server.on('error', (error) => {
  // Another server holds the port (a second session's mod, or a preview): stand by and take
  // over once it goes, so the page never stays down.
  if (error.code === 'EADDRINUSE') {
    if (!waiting) console.log(`Port ${PORT} is busy: standing by`);
    waiting = true;
    setTimeout(() => server.listen(PORT, '127.0.0.1'), 10_000);
    return;
  }
  console.error(error.message);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => console.log(`Tracker on http://localhost:${PORT}`));
