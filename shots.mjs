// Takes the pictures the page shows under a reply: a site, a Claude artifact, or an image.
//
// The mod runs it (bridge/chat-tracker/hooks/previews.ts) with the work on its standard input:
//   { "out": "…/.data/shots", "jobs": [{ "id": "k3…", … one of:
//       "site":  "https://…"                         a public page or a local server
//       "page":  { "dir": "…", "hash": "#costs" }    an artifact's files, saved in a folder
//       "image": "/path/to.png" or "https://…"       a picture as it is
//   }] }
// It writes <out>/<id>.jpg for each and answers with one line of JSON:
//   [{ "id", "ok", "title", "why" }]
//
// It drives a Chromium that is already on this Mac, without a window, with an empty profile that
// is thrown away afterwards: nothing in it is signed in anywhere. No dependencies.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** The window a page is seen in. */
const PAGE = { width: 1280, height: 800 };
/** The longest side of an image's picture: it can be opened large. */
const IMAGE_SIDE = 1200;
const QUALITY = 78;
/** A picture has to fit one document of the private page's database, as base64. */
const MAX_BYTES = 165_000;
const MAX_IMAGE = 20 * 1024 * 1024;
const LOAD = 20_000;
/** Time for a page to draw itself once it has loaded. */
const SETTLE = 1_500;
/** Pages open at the same time. */
const TABS = 3;
/** What a page of an artifact may load from outside, as on claude.ai. */
const CDNS = new Set([
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'cdn.tailwindcss.com',
  'code.jquery.com',
  'cdn.plot.ly',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
]);
/** The address an artifact's saved files are served under. It never reaches the network. */
const HERE = 'https://artifact.invalid';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.jsx': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** What `work` comes to, or `late` once it has taken longer than `ms`. No timer outlives it. */
async function within(ms, work, late) {
  let timer;
  const clock = new Promise((done) => (timer = setTimeout(done, ms, late)));
  try {
    return await Promise.race([work, clock]);
  } finally {
    clearTimeout(timer);
  }
}
const typeOf = (name) => TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream';

// ---------------------------------------------------------------------------
// The browser

/** Files called `name` a few folders down from `dir`, the newest folder first. */
function inside(dir, name, depth = 5) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = entries.filter((e) => e.name === name && !e.isDirectory()).map((e) => path.join(dir, e.name));
  if (depth === 0) return found;
  const folders = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  folders.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  return [...found, ...folders.flatMap((f) => inside(path.join(dir, f), name, depth - 1))];
}

/** A Chromium to use: the one TRACKER_BROWSER names, one a test tool installed, or an app. */
export function findBrowser(home = os.homedir()) {
  const app = (name) => `/Applications/${name}.app/Contents/MacOS/${name}`;
  const caches = [`${home}/Library/Caches/ms-playwright`, `${home}/.cache/ms-playwright`, `${home}/.cache/puppeteer`];
  const known = [process.env.TRACKER_BROWSER, ...caches.flatMap((dir) => inside(dir, 'chrome-headless-shell'))];
  const apps = [
    ...['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'].map(app),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  return [...known, ...apps].find((file) => file && fs.existsSync(file)) ?? null;
}

/** Starts the browser and speaks its DevTools protocol over a pipe, so it opens no port. */
function launch(file) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-browser-'));
  const child = spawn(
    file,
    [
      '--headless',
      '--remote-debugging-pipe',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--mute-audio',
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      // Pages that draw in 3D need the Mac's graphics chip.
      '--use-angle=metal',
      '--enable-gpu',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  const [, , , input, output] = child.stdio;
  const waiting = new Map();
  const listeners = new Set();
  let last = 0;
  let rest = '';
  let gone = null;
  const end = (error) => {
    gone ??= error;
    for (const { fail } of waiting.values()) fail(gone);
    waiting.clear();
  };
  child.on('error', end);
  child.on('exit', () => end(new Error('The browser stopped')));
  input.on('error', () => undefined);
  output.setEncoding('utf8');
  output.on('data', (piece) => {
    const parts = (rest + piece).split('\0');
    rest = parts.pop() ?? '';
    for (const part of parts) {
      const message = JSON.parse(part);
      if (message.id === undefined) {
        for (const hear of listeners) hear(message);
        continue;
      }
      const call = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) call?.fail(new Error(message.error.message));
      else call?.done(message.result);
    }
  });
  return {
    call: (method, params = {}, sessionId) =>
      new Promise((done, fail) => {
        if (gone) return fail(gone);
        const id = ++last;
        waiting.set(id, { done, fail });
        input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
      }),
    hear: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: async () => {
      if (!gone) {
        const exited = new Promise((done) => child.once('exit', done));
        child.kill();
        await within(3_000, exited);
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

// ---------------------------------------------------------------------------
// One picture

/** Opens a tab of its own, shut off from the others, and closes it once `work` is done. */
async function inTab(browser, size, work) {
  const { browserContextId } = await browser.call('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => browser.call(method, params, sessionId);
  const hears = [];
  const on = (method, act) => {
    hears.push(browser.hear((m) => m.sessionId === sessionId && m.method === method && act(m.params)));
  };
  try {
    await call('Page.enable');
    await call('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false });
    // Things that fly in are where they end up.
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await browser.call('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId });
    on('Page.javascriptDialogOpening', () => void call('Page.handleJavaScriptDialog', { accept: false }).catch(() => undefined));
    return await work({ call, on });
  } finally {
    for (const stop of hears) stop();
    await browser.call('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
  }
}

/** Goes to `url` and waits until it has loaded, or for as long as a slow page is given. */
async function open({ call, on }, url) {
  let status = 0;
  let main = null;
  const loaded = new Promise((done) => on('Page.loadEventFired', done));
  on('Network.responseReceived', (e) => {
    if (e.type === 'Document' && e.requestId === e.loaderId && (main === null || main === e.frameId)) status = e.response.status;
  });
  await call('Network.enable');
  main = (await call('Page.getFrameTree')).frameTree.frame.id;
  const went = await within(LOAD, call('Page.navigate', { url }), { errorText: 'It took too long' });
  if (went.errorText) throw new Error(went.errorText);
  await within(LOAD, loaded);
  await sleep(SETTLE);
  if (status >= 400) throw new Error(`It answered ${status}`);
}

async function evaluate({ call }, expression) {
  const { result } = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return result?.value;
}

/** Saves what the tab shows, in lower quality if it would come out too heavy. */
async function save({ call }, file, size) {
  let bytes = Buffer.alloc(0);
  for (const quality of [QUALITY, 60, 42, 25]) {
    const { data } = await call('Page.captureScreenshot', { format: 'jpeg', quality, clip: { x: 0, y: 0, ...size, scale: 1 } });
    bytes = Buffer.from(data, 'base64');
    if (bytes.length <= MAX_BYTES) break;
  }
  fs.writeFileSync(`${file}.tmp`, bytes, { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

const TITLE = 'document.title.trim().slice(0, 160)';
/** True for a page that drew nothing: no words, no pictures, no canvas. */
const EMPTY = `!document.body || (document.body.innerText.trim() === '' && !document.querySelector('img,svg,canvas,video,iframe'))`;

const SIGN_IN = /\/(log-?in|sign-?in|sso|auth)(\/|$)/i;
const bare = (host) => host.replace(/^www\./, '');

async function shootSite(browser, url, file) {
  return inTab(browser, PAGE, async (tab) => {
    await open(tab, url);
    const at = new URL(await evaluate(tab, 'location.href'));
    // Sent somewhere else: a sign-in page, most often, which says nothing about the link.
    if (bare(at.host) !== bare(new URL(url).host)) throw new Error(`It led to ${at.host}`);
    if (SIGN_IN.test(at.pathname) && !SIGN_IN.test(new URL(url).pathname)) throw new Error('It asks to sign in');
    if (await evaluate(tab, EMPTY)) throw new Error('The page is empty');
    await save(tab, file, PAGE);
    return evaluate(tab, TITLE);
  });
}

const read = (...at) => JSON.parse(fs.readFileSync(path.join(...at), 'utf8'));
const inTag = (text) => String(text).replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * A deck or a canvas made in Claude keeps only its content in its files, and the page that shows it
 * works nowhere but on claude.ai. This is a page of the same content: the deck's cover, or the part
 * of the canvas around its first board. Null for an artifact with a page of its own.
 */
export function coverPage(dir, out) {
  const { width, height } = PAGE;
  const there = (name) => fs.existsSync(path.join(dir, name));
  const page = (style, body) => `<!doctype html><meta charset="utf-8"><style>body{margin:0;height:100vh;overflow:hidden}${style}</style>${body}`;

  if (there('project/deck.json')) {
    const deck = read(dir, 'project/deck.json');
    const slide = `project/slides/${path.basename(String(deck.cover ?? deck.order?.[0]))}.html`;
    if (!there(slide)) throw new Error('The deck has no cover');
    const fonts = Object.values(deck.faces ?? {}).map((f) => `<link rel="stylesheet" href="${inTag(f.href)}">`);
    const styles = (deck.format?.shared ?? ['project/deck.css']).map((name) => `<link rel="stylesheet" href="/${inTag(name)}">`);
    return page(
      `section{position:relative;box-sizing:border-box;width:1920px;height:${(1920 * height) / width}px;zoom:${width / 1920}}aside{display:none}`,
      [...fonts, ...styles, fs.readFileSync(path.join(dir, slide), 'utf8')].join('\n'),
    );
  }

  if (there('project/canvas.json')) {
    const { boards = {}, notes = {}, order = [] } = read(dir, 'project/canvas.json');
    const first = boards[order.find((name) => boards[name]) ?? Object.keys(boards)[0]];
    if (!first) throw new Error('The canvas is empty');
    // As wide as the board. A narrow one, a phone's, is seen whole, with what stands beside it.
    const wide = first.w >= 1000 ? first.w : Math.max(first.w, Math.min(first.h, 1200) * (width / height));
    const seen = { x: first.x, y: first.y, w: wide, h: (wide * height) / width };
    const inside = (b) => b.x < seen.x + seen.w && b.x + b.w > seen.x && b.y < seen.y + seen.h && b.y + b.h > seen.y;
    const box = (b) => `style="left:${b.x - seen.x}px;top:${b.y - seen.y}px;width:${b.w}px;height:${b.h}px"`;
    let known = {};
    try {
      known = read(out, 'index.json');
    } catch {
      // No pictures yet.
    }
    const parts = [];
    for (const [name, b] of Object.entries(boards)) {
      if (inside(b) && there(`project/${name}`)) parts.push(`<iframe src="/project/${encodeURIComponent(name)}" scrolling="no" ${box(b)}></iframe>`);
    }
    for (const note of Object.values(notes)) {
      // An artifact on the canvas is shown by the picture it already has.
      const id = note.kind === 'link' && String(note.href).match(/^https:\/\/claude\.ai\/artifact\/(\w+)$/)?.[1];
      const picture = id && known[`artifact:${id}`]?.id;
      if (!id || !inside(note)) continue;
      if (picture) fs.copyFileSync(path.join(out, `${picture}.jpg`), path.join(dir, `${picture}.jpg`));
      parts.push(picture ? `<img src="/${picture}.jpg" ${box(note)}>` : `<div ${box(note)}></div>`);
    }
    // The files of a board ask for this one by name.
    if (there('artifact-type/dc-runtime.js')) fs.copyFileSync(path.join(dir, 'artifact-type/dc-runtime.js'), path.join(dir, 'project/support.js'));
    return page(
      `body{background:#f0eee6}main{position:relative;zoom:${width / wide}}main>*{position:absolute;border:0;background:#fff;object-fit:cover;object-position:top}`,
      `<main>${parts.join('')}</main>`,
    );
  }
  return null;
}

async function shootPage(browser, { dir, hash = '' }, file, out) {
  const cover = coverPage(dir, out);
  if (cover !== null) fs.writeFileSync(path.join(dir, 'index.html'), cover);
  return inTab(browser, PAGE, async (tab) => {
    const { call, on } = tab;
    on('Fetch.requestPaused', ({ requestId, request }) => {
      const url = new URL(request.url);
      let answer;
      if (url.origin === HERE) {
        const name = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
        const from = path.join(dir, name);
        const there = from.startsWith(dir + path.sep) && fs.existsSync(from) && fs.statSync(from).isFile();
        answer = call('Fetch.fulfillRequest', {
          requestId,
          responseCode: there ? 200 : 404,
          responseHeaders: [{ name: 'content-type', value: there ? typeOf(from) : 'text/plain' }],
          body: there ? fs.readFileSync(from).toString('base64') : '',
        });
      } else if (CDNS.has(url.hostname) || url.protocol === 'data:' || url.protocol === 'blob:') {
        answer = call('Fetch.continueRequest', { requestId });
      } else {
        answer = call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      }
      answer.catch(() => undefined);
    });
    await call('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await open(tab, `${HERE}/${hash}`);
    if (await evaluate(tab, EMPTY)) throw new Error('The page is empty');
    await save(tab, file, PAGE);
    return evaluate(tab, TITLE);
  });
}

async function imageBytes(from) {
  if (!/^https?:/.test(from)) {
    if (fs.statSync(from).size > MAX_IMAGE) throw new Error('The image is too large');
    return { bytes: fs.readFileSync(from), type: typeOf(from) };
  }
  const res = await fetch(from, { signal: AbortSignal.timeout(LOAD) });
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.startsWith('image/')) throw new Error(`Not an image: ${res.status} ${type}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE) throw new Error('The image is too large');
  return { bytes: Buffer.from(await res.arrayBuffer()), type };
}

async function shootImage(browser, from, file) {
  const { bytes, type } = await imageBytes(from);
  if (!type.startsWith('image/') || bytes.length > MAX_IMAGE) throw new Error('Not an image');
  return inTab(browser, { width: IMAGE_SIDE, height: IMAGE_SIDE }, async (tab) => {
    const { call, on } = tab;
    const page = `<!doctype html><style>html{background:#1b1b1b}body{margin:0}img{display:block;max-width:${IMAGE_SIDE}px;max-height:${IMAGE_SIDE}px}</style><img src="/image">`;
    on('Fetch.requestPaused', ({ requestId, request }) => {
      const image = new URL(request.url).pathname === '/image';
      call('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'content-type', value: image ? type : 'text/html' }],
        body: (image ? bytes : Buffer.from(page)).toString('base64'),
      }).catch(() => undefined);
    });
    await call('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await open(tab, `${HERE}/`);
    const box = await evaluate(tab, `((img, { width, height }) => img.naturalWidth > 0 && { width, height })(document.images[0], document.images[0].getBoundingClientRect())`);
    if (!box?.width || !box.height) throw new Error('The image does not open');
    await save(tab, file, box);
    return '';
  });
}

export async function shoot({ out, jobs }, file = findBrowser()) {
  if (!file) return jobs.map((job) => ({ id: job.id, ok: false, title: '', why: 'no-browser' }));
  fs.mkdirSync(out, { recursive: true });
  const browser = launch(file);
  const results = [];
  const left = jobs.map((job, i) => [i, job]);
  const worker = async () => {
    for (let next = left.shift(); next; next = left.shift()) {
      const [i, job] = next;
      const to = path.join(out, `${job.id}.jpg`);
      try {
        const work = job.site
          ? shootSite(browser, job.site, to)
          : job.page
            ? shootPage(browser, job.page, to, out)
            : shootImage(browser, job.image, to);
        results[i] = { id: job.id, ok: true, title: (await work) ?? '' };
      } catch (error) {
        results[i] = { id: job.id, ok: false, title: '', why: error instanceof Error ? error.message : String(error) };
      } finally {
        // The mod saved these files only to be drawn.
        if (job.page?.dir.startsWith(path.join(out, 'tmp') + path.sep)) fs.rmSync(job.page.dir, { recursive: true, force: true });
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: TABS }, worker));
  } finally {
    await browser.close();
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  let text = '';
  for await (const piece of process.stdin) text += piece;
  console.log(JSON.stringify(await shoot(JSON.parse(text))));
}
