// node --test tests/
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { coverPage, findBrowser, shoot } from '../shots.mjs';

const skip = findBrowser() === null && 'no Chromium on this Mac';
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const isJpeg = (file) => fs.readFileSync(file).subarray(0, 3).toString('hex') === 'ffd8ff';

test('a deck shows its cover, and a canvas the part around its first board', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-covers-'));
  const write = (name, data) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data));
  };
  try {
    write('plain/index.html', '<p>Mine');
    assert.equal(coverPage(path.join(dir, 'plain'), dir), null);

    write('deck/project/deck.json', { cover: 'two', order: ['one', 'two'], faces: { a: { href: 'https://fonts.googleapis.com/css2?a=1&b="2"' } } });
    write('deck/project/slides/two.html', '<section>Second</section>');
    const deck = coverPage(path.join(dir, 'deck'), dir);
    assert.match(deck, /<section>Second<\/section>/);
    assert.match(deck, /href="\/project\/deck\.css"/);
    assert.match(deck, /href="https:\/\/fonts\.googleapis\.com\/css2\?a=1&#38;b=&#34;2&#34;"/);

    write('index.json', { 'artifact:Known': { id: 'shot1' } });
    write('shot1.jpg', 'a picture');
    const link = (id, x) => ({ kind: 'link', href: `https://claude.ai/artifact/${id}`, x, y: 500, w: 400, h: 200 });
    write('canvas/artifact-type/dc-runtime.js', 'draw()');
    write('canvas/project/Main.dc.html', '');
    write('canvas/project/Far.dc.html', '');
    write('canvas/project/canvas.json', {
      order: ['Main.dc.html', 'Far.dc.html'],
      boards: { 'Main.dc.html': { x: 100, y: 0, w: 1280, h: 400 }, 'Far.dc.html': { x: 5000, y: 0, w: 1280, h: 400 } },
      notes: { a: link('Known', 100), b: link('Other', 600), c: link('Known', 4000), d: { kind: 'title1', text: 'Hi', x: 0, y: 0 } },
    });
    const canvas = coverPage(path.join(dir, 'canvas'), dir);
    assert.match(canvas, /<main><iframe src="\/project\/Main\.dc\.html" scrolling="no" style="left:0px;top:0px;width:1280px;height:400px"><\/iframe><img src="\/shot1\.jpg" style="left:0px;top:500px;width:400px;height:200px"><div style="left:500px;[^"]+"><\/div><\/main>/);
    assert.ok(fs.existsSync(path.join(dir, 'canvas/shot1.jpg')));
    assert.ok(fs.existsSync(path.join(dir, 'canvas/project/support.js')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a site, an artifact and an image each get a picture, and what does not open gets none', { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-shots-'));
  const out = path.join(dir, 'out');
  const page = path.join(dir, 'page');
  fs.mkdirSync(path.join(page, 'js'), { recursive: true });
  // The page finds its own files, and nothing on the network but the known libraries.
  fs.writeFileSync(path.join(page, 'index.html'), '<title>Mine</title><p>…</p><script type="module" src="/js/a.js"></script>');
  fs.writeFileSync(
    path.join(page, 'js/a.js'),
    `const at = (u) => fetch(u).then((r) => r.status, () => 'blocked');
     document.title = [await at('/js/a.js'), await at('/none.js'), await at('http://127.0.0.1:' + location.hash.slice(1))].join(' ');`,
  );
  fs.writeFileSync(path.join(dir, 'dot.png'), Buffer.from(PIXEL, 'base64'));
  fs.writeFileSync(path.join(dir, 'fake.png'), 'not a picture');

  let hits = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Site</title><h1>Hello</h1>');
    if (req.url === '/empty') return res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Empty</title>');
    if (req.url === '/away') return res.writeHead(302, { location: `http://localhost:${server.address().port}/` }).end();
    if (req.url === '/private') return res.writeHead(302, { location: '/login' }).end();
    if (req.url === '/login') return res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Sign in</h1>');
    if (req.url === '/hit') hits++;
    return res.writeHead(404).end('no');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  const at = `http://127.0.0.1:${port}`;
  try {
    const results = await shoot({
      out,
      jobs: [
        { id: 'site', site: `${at}/` },
        { id: 'page', page: { dir: page, hash: `#${port}/hit` } },
        { id: 'image', image: path.join(dir, 'dot.png') },
        { id: 'missing', site: `${at}/none` },
        { id: 'empty', site: `${at}/empty` },
        { id: 'away', site: `${at}/away` },
        { id: 'private', site: `${at}/private` },
        { id: 'fake', image: path.join(dir, 'fake.png') },
        { id: 'gone', image: path.join(dir, 'gone.png') },
      ],
    });
    const got = Object.fromEntries(results.map((r) => [r.id, r.ok ? r.title : null]));
    assert.deepEqual(got, { site: 'Site', page: '200 404 blocked', image: '', missing: null, empty: null, away: null, private: null, fake: null, gone: null });
    assert.equal(hits, 0);
    assert.deepEqual(fs.readdirSync(out).sort(), ['image.jpg', 'page.jpg', 'site.jpg']);
    for (const name of fs.readdirSync(out)) assert.ok(isJpeg(path.join(out, name)), name);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
