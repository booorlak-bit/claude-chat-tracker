// What every chat did, day by day, for the Tracker's report. The chat-tracker mod runs this script
// once a minute and gives it the list of chats as JSON on stdin:
//
//   { "chats": [{ "id": "local_…", "title": "…", "group": "…", "archived": false }] }
//
// It reads each chat's transcript, only the part added since the last run, and writes three files to .data:
//   history.state.json  what it found so far and where it stopped in each transcript;
//   history.json        the same by day, the newest day first, for the mod;
//   pages.json          how often each chat changed each Notion page, so the mod can tell its project.
//
// A chat ends each piece of work with a wrap-up: one or two sentences on what is now true. Those are
// the report's lines. A turn without one counts by its closing message. Nothing here calls a model or
// the network, and nothing is removed when a chat is archived or deleted: the days keep what it did.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Days older than this are dropped. */
const KEEP_DAYS = 60;
const CHUNK = 8 * 1024 * 1024;

const HOME = process.env.TRACKER_HOME || os.homedir();
const DATA = process.env.TRACKER_DATA || path.join(path.dirname(fileURLToPath(import.meta.url)), '.data');
const DESK = path.join(HOME, 'Library/Application Support/Claude/claude-code-sessions');
const STATE = path.join(DATA, 'history.state.json');
const OUT = path.join(DATA, 'history.json');
const PAGES = path.join(DATA, 'pages.json');
/** What a kept transcript holds. One read before a field was added is read again from its start. */
const VERSION = 2;

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

/** Writes a file whole, and only if it changed. */
const write = (file, text) => {
  let old = null;
  try {
    old = fs.readFileSync(file, 'utf8');
  } catch {
    // The first write.
  }
  if (old === text) return false;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return true;
};

const clip = (s, n) => {
  const t = s.replace(/\s+\n/g, '\n').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** The day on this Mac, as 2026-12-23. */
const dayOf = (iso) => {
  const d = new Date(iso);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

/** The person's own words, or null for what the app or another chat sent. The mod's cleanPrompt has the same rules. */
function promptOf(o) {
  const content = o.message?.content;
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }];
  if (blocks.some((b) => b.type === 'tool_result')) return undefined;
  const raw = blocks.map((b) => (b.type === 'text' ? String(b.text ?? '') : '')).join('\n');
  if (raw.includes('<cross-session-message') || raw.includes('<side-sessions-event')) return null;
  const t = raw
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<\/?pasted_content[^>]*>/g, '')
    .trim();
  if (t === '' || t.startsWith('<') || t.startsWith('Caveat:') || t.startsWith('[Image: source')) return null;
  if (t.startsWith('This session is being continued from a previous conversation')) return null;
  // A comment left on an artifact comes with a long note around it: keep what the person wrote.
  if (t.startsWith('[Artifact comment sent to Claude]')) {
    const said = t.match(/=== BEGIN ARTIFACT COMMENT \w+ ===\n([\s\S]*?)\n=== END/)?.[1];
    return said ? said.replace(/^> ?/gm, '').trim() : null;
  }
  return t;
}

/** Every finished line of a file from `offset` on, with the byte it starts at. */
function* linesFrom(file, offset) {
  const fd = fs.openSync(file, 'r');
  try {
    let at = offset;
    let rest = Buffer.alloc(0);
    for (;;) {
      const chunk = Buffer.alloc(CHUNK);
      const n = fs.readSync(fd, chunk, 0, CHUNK, at + rest.length);
      if (n === 0) return;
      const buf = rest.length ? Buffer.concat([rest, chunk.subarray(0, n)]) : chunk.subarray(0, n);
      let from = 0;
      for (let end = buf.indexOf(10, from); end >= 0; end = buf.indexOf(10, from)) {
        yield [at + from, buf.subarray(from, end)];
        from = end + 1;
      }
      at += from;
      rest = Buffer.from(buf.subarray(from));
    }
  } finally {
    fs.closeSync(fd);
  }
}

const USER = Buffer.from('"type":"user"');
const ASSISTANT = Buffer.from('"type":"assistant"');
const RESULT = Buffer.from('"tool_result"');
/** Records that are no message start with their type; messages only do in a test. */
const OTHER = /^\{"type":"(?!user"|assistant")/;

const ARTIFACT = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9-]+/;
const PULL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/;
/** The Notion connector's tools that change a page, and the ids of the pages a call names. */
const NOTION_WRITE = /notion-(update-page|create-pages|create-comment|create-suggested-edit|move-pages|update-data-source)$/;
const PAGE_ID = /\b[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}\b/g;

/**
 * Reads what a transcript gained. The last turn may still be going, so the next run starts from
 * its first line again: `kept.offset` is that line, and what was found after it is found anew.
 */
function readOn(file, kept) {
  const found = { v: VERSION, file, offset: kept.offset, size: 0, entries: [], links: [], pages: [] };
  for (const what of ['entries', 'links', 'pages']) found[what] = kept[what].filter((e) => e.o < kept.offset);

  let turn = null;
  /** Calls whose answer names a link: a page put online, a pull request opened. */
  const pending = new Map();
  const close = () => {
    if (turn && turn.asked !== null && !turn.wrapped && turn.ended && turn.said) {
      found.entries.push({ id: `t:${turn.at}`, o: turn.o, at: turn.endedAt, asked: clip(turn.asked, 280), did: clip(turn.said, 420), said: true });
    }
  };

  for (const [o, line] of linesFrom(file, kept.offset)) {
    found.size = o + line.length + 1;
    const user = line.includes(USER);
    if (!user && !line.includes(ASSISTANT)) continue;
    if (user && line.includes(RESULT) && ![...pending.keys()].some((id) => line.includes(id))) continue;
    if (OTHER.test(line.subarray(0, 24).toString('latin1'))) continue;
    let r;
    try {
      r = JSON.parse(line.toString('utf8'));
    } catch {
      continue;
    }
    if (r.isSidechain === true || r.isMeta === true || !r.timestamp) continue;
    const content = r.message?.content;

    if (r.type === 'user') {
      const asked = promptOf(r);
      if (asked === undefined) {
        for (const b of content) {
          const call = pending.get(b.tool_use_id);
          if (!call) continue;
          pending.delete(b.tool_use_id);
          const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '');
          const url = b.is_error ? null : (text.match(call.what)?.[0] ?? null);
          const title = call.title || text.match(/\\?"title\\?":\s*\\?"([^"\\]+)/)?.[1] || null;
          if (url) found.links.push({ o, at: r.timestamp, url, title });
        }
        continue;
      }
      close();
      turn = { o, at: r.timestamp, asked, wrapped: false, ended: false, said: null, endedAt: r.timestamp };
      found.offset = o;
    } else if (r.type === 'assistant' && Array.isArray(content)) {
      for (const b of content) {
        if (b.type === 'text' && b.text?.trim() && turn) {
          turn.said = b.text;
          turn.endedAt = r.timestamp;
          turn.ended = r.message.stop_reason === 'end_turn';
        } else if (b.type === 'tool_use') {
          const name = String(b.name ?? '');
          const input = b.input ?? {};
          if (turn) turn.ended = false;
          if (name.endsWith('ccd_turn__wrap_up') && typeof input.recap === 'string') {
            const asked = turn?.asked ?? null;
            found.entries.push({ id: b.id, o, at: r.timestamp, asked: asked && clip(asked, 280), did: clip(input.recap, 600) });
            if (turn) turn.wrapped = true;
          } else if (/(publish_files|publish_version|edit_version)$/.test(name) || name === 'Artifact') {
            pending.set(b.id, { what: ARTIFACT, title: typeof input.title === 'string' ? input.title : null });
          } else if (typeof input.command === 'string' && /\bgh pr create\b/.test(input.command)) {
            pending.set(b.id, { what: PULL, title: null });
          } else if (NOTION_WRITE.test(name)) {
            const ids = JSON.stringify(input).match(PAGE_ID) ?? [];
            for (const id of new Set(ids.map((x) => x.replace(/-/g, '')))) found.pages.push({ o, id });
          }
        }
      }
    }
  }
  close();
  return found;
}

/** Each chat's desktop record: where its transcript is and when it was started. */
function deskRecords() {
  const out = new Map();
  const list = (dir) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
  };
  for (const a of list(DESK)) {
    if (!a.isDirectory()) continue;
    for (const b of list(path.join(DESK, a.name))) {
      if (!b.isDirectory()) continue;
      for (const f of list(path.join(DESK, a.name, b.name))) {
        if (/^local_.*\.json$/.test(f.name)) out.set(f.name.slice(0, -5), path.join(DESK, a.name, b.name, f.name));
      }
    }
  }
  return out;
}

function run(chats) {
  const state = readJson(STATE, { chats: {} });
  const desk = deskRecords();
  /** Page titles by link: an update of a page often leaves its title out. */
  const titles = (state.titles ??= {});

  for (const c of chats) {
    if (typeof c?.id !== 'string') continue;
    const was = state.chats[c.id] ?? { files: {} };
    const record = desk.has(c.id) ? readJson(desk.get(c.id), {}) : {};
    state.chats[c.id] = {
      title: c.title || was.title || '',
      group: c.group ?? was.group ?? '',
      archived: c.archived === true,
      created: record.createdAt ?? was.created ?? 0,
      files: was.files,
    };
    for (const a of record.publishedArtifacts ?? []) if (a?.url && a.title) titles[a.url.split(/[?#]/)[0]] = a.title;
    const cli = record.lastAssistantCliSessionId || record.cliSessionId || c.id.replace(/^local_/, '');
    const cwd = record.cwd || c.cwd || '';
    const file = path.join(HOME, '.claude/projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), `${cli}.jsonl`);
    // A chat that moved to another folder takes its transcript along: known by its name, not its path.
    const fresh = { offset: 0, size: 0, entries: [], links: [], pages: [] };
    const kept = was.files[cli]?.v === VERSION ? was.files[cli] : fresh;
    let size;
    try {
      size = fs.statSync(file).size;
    } catch {
      continue;
    }
    if (size === kept.size) continue;
    // Shorter than before: it was written anew.
    state.chats[c.id].files[cli] = readOn(file, size < kept.size ? fresh : kept);
  }

  // A fork starts with a copy of its parent's transcript: the work stays with the chat that is older.
  const taken = new Set();
  const days = new Map();
  const oldest = dayOf(Date.now() - KEEP_DAYS * 24 * 3600_000);
  const byAge = Object.entries(state.chats).sort((a, b) => a[1].created - b[1].created);
  for (const [id, c] of byAge) {
    const files = Object.values(c.files);
    const mine = (list, key) =>
      list
        .filter((e) => dayOf(e.at) >= oldest && !taken.has(key(e)) && taken.add(key(e)))
        .sort((a, b) => a.at.localeCompare(b.at));
    const entries = mine(files.flatMap((f) => f.entries), (e) => e.id);
    for (const l of files.flatMap((f) => f.links)) if (l.title) titles[l.url] ??= l.title;
    const links = mine(files.flatMap((f) => f.links), (l) => `${l.url} ${l.at}`);
    for (const e of entries) {
      const day = dayOf(e.at);
      if (!days.has(day)) days.set(day, new Map());
      const chats = days.get(day);
      if (!chats.has(id)) chats.set(id, { id, title: c.title, group: c.group, archived: c.archived, entries: [], links: [] });
      const { o, ...rest } = e;
      chats.get(id).entries.push(rest);
    }
    for (const l of links) {
      const chat = days.get(dayOf(l.at))?.get(id);
      if (!chat) continue;
      const same = chat.links.find((x) => x.url === l.url);
      if (same) same.title = l.title ?? same.title;
      else chat.links.push({ url: l.url, title: l.title });
    }
  }

  for (const chats of days.values()) {
    for (const l of [...chats.values()].flatMap((c) => c.links)) l.title ??= titles[l.url] ?? null;
  }
  write(STATE, JSON.stringify(state));
  const pages = {};
  for (const [id, c] of Object.entries(state.chats)) {
    const count = {};
    for (const p of Object.values(c.files).flatMap((f) => f.pages ?? [])) count[p.id] = (count[p.id] ?? 0) + 1;
    if (Object.keys(count).length > 0) pages[id] = count;
  }
  write(PAGES, JSON.stringify(pages));
  const out = [...days.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([day, chats]) => ({ day, chats: [...chats.values()] }));
  return { changed: write(OUT, JSON.stringify({ days: out })), days: out.length };
}

let input = '';
for await (const piece of process.stdin) input += piece;
fs.mkdirSync(DATA, { recursive: true });
console.log(JSON.stringify(run(JSON.parse(input).chats ?? [])));
