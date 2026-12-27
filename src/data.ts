// Reading the snapshot, keeping the tracked list, sending actions, and the rules that turn a
// chat's raw state into what the page shows.

import { useCallback, useEffect, useRef, useState } from 'react';

import type { StepState } from '@/parts/step-states/step-states';
import type { PillTone } from '@/parts/kit/ui';
import { CLOUD, watchCloud } from './cloud';
import { DEMO, demoSnapshot } from './demo';
import type { ActionKind, ActionResult, Detail, Prefs, Row, Snapshot } from './types';
import type { LookKey } from './words';

const POLL = 2000;
/**
 * Past this the page says it is not updating. The mod writes for this Mac at least every 10 s,
 * and for the private page at least every minute.
 */
export const STALE_AFTER = CLOUD ? 150_000 : 45_000;
export const DEFAULT_GROUP = 'Projects';

export interface Feed {
  snap: Snapshot | null;
  prefs: Prefs;
  serverDown: boolean;
  loaded: boolean;
}

const EMPTY_PREFS: Prefs = { tracked: [], untracked: [] };
const DEMO_PREFS = 'tracker-demo-prefs';

function readDemoPrefs(): Prefs {
  try {
    const saved = JSON.parse(window.localStorage.getItem(DEMO_PREFS) ?? 'null') as Prefs | null;
    if (saved && Array.isArray(saved.tracked) && Array.isArray(saved.untracked)) return saved;
  } catch {
    // Nothing kept, or something unreadable: start from the default.
  }
  return EMPTY_PREFS;
}

export function useFeed(): [Feed, (prefs: Prefs) => void] {
  const [feed, setFeed] = useState<Feed>({ snap: null, prefs: EMPTY_PREFS, serverDown: false, loaded: false });
  const last = useRef('');

  useEffect(() => {
    if (DEMO) {
      // The public build: sample chats, kept fresh so the page reads as live, and the tracked list kept in this browser.
      const show = () =>
        setFeed((f) => ({ snap: demoSnapshot(Date.now()), prefs: f.loaded ? f.prefs : readDemoPrefs(), serverDown: false, loaded: true }));
      show();
      const id = window.setInterval(show, 10_000);
      return () => window.clearInterval(id);
    }
    if (CLOUD) return watchCloud(setFeed);
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const res = await fetch('/api/snapshot', { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { snap: Snapshot | null; prefs: Prefs };
        const key = JSON.stringify(body.snap) + JSON.stringify(body.prefs);
        if (alive && (key !== last.current || !feed.loaded)) {
          last.current = key;
          setFeed({ snap: body.snap, prefs: body.prefs ?? EMPTY_PREFS, serverDown: false, loaded: true });
        }
      } catch {
        if (alive) setFeed((f) => (f.serverDown ? f : { ...f, serverDown: true, loaded: true }));
      }
      if (alive) timer = window.setTimeout(tick, POLL);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // The loop reads `feed.loaded` once, on its first pass.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const savePrefs = useCallback((prefs: Prefs) => {
    setFeed((f) => ({ ...f, prefs }));
    if (DEMO) {
      try {
        window.localStorage.setItem(DEMO_PREFS, JSON.stringify(prefs));
      } catch {
        // A browser that keeps nothing still works for this visit.
      }
      return;
    }
    void fetch('/api/prefs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(prefs),
    });
  }, []);

  return [feed, savePrefs];
}

/** A clock for "2 min ago" labels, ticking every few seconds. */
export function useNow(every = 5000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(id);
  }, [every]);
  return now;
}

const sleep = (ms: number) => new Promise((done) => window.setTimeout(done, ms));

/** Queues an action for the mod and waits for its answer. Deletes wait on the app's own card, so up to two minutes. */
export async function act(kind: ActionKind, session: string): Promise<ActionResult> {
  const res = await fetch('/api/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, session }),
  });
  if (!res.ok) return { id: '', state: 'failed', ok: false, text: `HTTP ${res.status}` };
  const { id } = (await res.json()) as { id: string };
  const until = Date.now() + (kind === 'delete' || kind === 'archive' ? 180_000 : 30_000);
  while (Date.now() < until) {
    await sleep(500);
    try {
      const result = (await (await fetch(`/api/action/${id}`, { cache: 'no-store' })).json()) as ActionResult;
      if (result.state !== 'pending') return result;
    } catch {
      // The server blinked: ask again.
    }
  }
  return { id, state: 'expired', ok: false };
}

// ---------------------------------------------------------------------------
// English for chats held in another language

function englishOf(d: Detail): Detail {
  if (!d.en) return d;
  const { steps, artifacts, ...texts } = d.en;
  return {
    ...d,
    ...texts,
    steps: d.steps.map((s, i) => ({ ...s, content: steps?.[i] ?? s.content })),
    artifacts: d.artifacts.map((a, i) => ({ ...a, title: artifacts?.[i] ?? a.title })),
  };
}

/** The same chats with every text the mod has translated put in English. The rest stays as written. */
export function inEnglish(snap: Snapshot): Snapshot {
  return {
    ...snap,
    rows: snap.rows.map((r) => (r.enTitle ? { ...r, title: r.enTitle } : r)),
    details: Object.fromEntries(Object.entries(snap.details).map(([id, d]) => [id, englishOf(d)])),
  };
}

/** True if a text the page shows is still mostly in Cyrillic: its translation has not come yet. */
export function stillForeign(r: Row, d: Detail | undefined): boolean {
  const texts = [r.title, d?.intro, d?.ask, d?.recap, d?.lastText, d?.lastPrompt, d?.report, ...(d?.steps.map((s) => s.content) ?? [])];
  return texts.some((t) => t && (t.match(/[\u0400-\u04FF]/g)?.length ?? 0) > t.length * 0.3);
}

// ---------------------------------------------------------------------------
// What a chat looks like

export interface Look {
  key: LookKey;
  tone: PillTone;
}

export function lookOf(r: Row, d: Detail | undefined): Look {
  if (r.state === 'needs_input') return { key: 'needs_input', tone: 'waiting' };
  if (r.state === 'failed') return { key: 'failed', tone: 'failed' };
  if (r.state === 'working') return { key: 'working', tone: 'neutral' };
  if (r.state === 'unread') return { key: 'unread', tone: 'done' };
  if (d?.asksUser) return { key: 'needs_input', tone: 'waiting' };
  if (d?.wrapped) return { key: 'done', tone: 'neutral' };
  return { key: 'idle', tone: 'neutral' };
}

/** One mark per step: a step in hand runs while the chat works, and waits on the person once it stops. */
export function marksOf(r: Row, d: Detail | undefined): StepState[] {
  if (!d) return [];
  return d.steps.map((s) =>
    s.status === 'completed' ? 'done' : s.status === 'in_progress' ? (r.state === 'working' ? 'running' : 'waiting') : 'queued',
  );
}

export function progressOf(d: Detail | undefined): { done: number; total: number } {
  const total = d?.steps.length ?? 0;
  const done = d?.steps.filter((s) => s.status === 'completed').length ?? 0;
  return { done, total };
}

/** The one line under a card: what it asks, what it does, or what came of it. */
export function nowLine(r: Row, d: Detail | undefined, look: Look): string | null {
  if (!d) return null;
  const current = d.steps.find((s) => s.status === 'in_progress')?.content ?? null;
  switch (look.key) {
    case 'needs_input':
      return d.ask ?? d.needsAction ?? d.statusDetail ?? current;
    case 'working':
      return current ?? d.intro ?? d.lastPrompt;
    case 'unread':
    case 'done':
      return d.recap ?? d.statusDetail ?? d.lastText;
    case 'failed':
      return d.statusDetail ?? d.lastText;
    default:
      return d.statusDetail ?? d.recap ?? current ?? d.lastPrompt;
  }
}

export function isTracked(prefs: Prefs, r: Row): boolean {
  if (prefs.untracked.includes(r.id)) return false;
  return prefs.tracked.includes(r.id) || r.group === DEFAULT_GROUP;
}

export function setTracked(prefs: Prefs, id: string, on: boolean): Prefs {
  const tracked = new Set(prefs.tracked);
  const untracked = new Set(prefs.untracked);
  if (on) {
    tracked.add(id);
    untracked.delete(id);
  } else {
    tracked.delete(id);
    untracked.add(id);
  }
  return { ...prefs, tracked: [...tracked], untracked: [...untracked] };
}

export type TopicKey = 'tracked' | 'attention' | 'working' | 'unread' | 'all';
export type Filter =
  | { kind: 'topic'; key: TopicKey }
  | { kind: 'group'; name: string }
  /** Every project, then the chats of the "Projects" group that belong to none. */
  | { kind: 'projects' }
  | { kind: 'project'; id: string };

/** `place` is the id of the project the chat works on, or null. */
export function matches(filter: Filter, prefs: Prefs, r: Row, d: Detail | undefined, place: string | null): boolean {
  if (filter.kind === 'group') return r.group === filter.name;
  if (filter.kind === 'project') return place === filter.id;
  if (filter.kind === 'projects') return place !== null || r.group === DEFAULT_GROUP;
  const look = lookOf(r, d);
  switch (filter.key) {
    case 'tracked':
      return isTracked(prefs, r);
    case 'attention':
      return look.key === 'needs_input' || look.key === 'failed';
    case 'working':
      return look.key === 'working';
    case 'unread':
      return look.key === 'unread';
    default:
      return true;
  }
}

const RANK: Record<LookKey, number> = { needs_input: 0, failed: 1, unread: 2, working: 3, idle: 4, done: 5 };

/** What needs the person first, then new replies, then what is working, each newest first. */
export function sortRows(rows: Row[], details: Record<string, Detail>): Row[] {
  return rows.slice().sort((a, b) => {
    const ra = RANK[lookOf(a, details[a.id]).key];
    const rb = RANK[lookOf(b, details[b.id]).key];
    if (ra !== rb) return ra - rb;
    return (b.at || '').localeCompare(a.at || '');
  });
}

/** One card on the list, placed in its family. */
export interface TreeNode {
  row: Row;
  /** 0 for a chat nobody on the list started; 1 for its children, and so on. */
  depth: number;
  /** For each level from 1 to `depth`: whether the trunk at that level runs on past this card. */
  rails: boolean[];
  /** The chat this one was started from, when that chat is not on the list. */
  from: Row | null;
}

/**
 * Puts each chat under the chat it was started from, when both are on the list. A family takes
 * the place of its most pressing member, so a child that needs the person lifts its parent.
 */
export function treeOf(rows: Row[], all: Row[], details: Record<string, Detail>): TreeNode[] {
  const byId = new Map(all.map((r) => [r.id, r]));
  const shown = new Set(rows.map((r) => r.id));
  // The nearest ancestor on the list: a parent that is filtered out hands its children up.
  const upOf = (r: Row): string | null => {
    const seen = new Set([r.id]);
    let p = r.parent ?? null;
    while (p && !seen.has(p)) {
      if (shown.has(p)) return p;
      seen.add(p);
      p = byId.get(p)?.parent ?? null;
    }
    return null;
  };
  const kids = new Map<string | null, Row[]>();
  for (const r of rows) {
    const up = upOf(r);
    const list = kids.get(up) ?? [];
    list.push(r);
    kids.set(up, list);
  }
  const keys = new Map<string, { rank: number; at: string }>();
  const keyOf = (r: Row, path = new Set<string>()): { rank: number; at: string } => {
    const known = keys.get(r.id);
    if (known) return known;
    let rank = RANK[lookOf(r, details[r.id]).key];
    let at = r.at || '';
    path.add(r.id);
    for (const k of kids.get(r.id) ?? []) {
      if (path.has(k.id)) continue;
      const kk = keyOf(k, path);
      if (kk.rank < rank) rank = kk.rank;
      if (kk.at > at) at = kk.at;
    }
    path.delete(r.id);
    const key = { rank, at };
    keys.set(r.id, key);
    return key;
  };
  const order = (list: Row[]) =>
    list.slice().sort((a, b) => {
      const ka = keyOf(a);
      const kb = keyOf(b);
      return ka.rank !== kb.rank ? ka.rank - kb.rank : kb.at.localeCompare(ka.at);
    });

  const out: TreeNode[] = [];
  const placed = new Set<string>();
  const walk = (list: Row[], depth: number, rails: boolean[]) => {
    const sorted = order(list.filter((r) => !placed.has(r.id)));
    sorted.forEach((r, i) => {
      placed.add(r.id);
      const own = depth === 0 ? [] : [...rails, i < sorted.length - 1];
      const parent = r.parent ? (byId.get(r.parent) ?? null) : null;
      out.push({ row: r, depth, rails: own, from: depth === 0 ? parent : null });
      walk(kids.get(r.id) ?? [], depth + 1, own);
    });
  };
  walk(kids.get(null) ?? [], 0, []);
  // A loop in the data leaves chats nobody reaches: they go last, on their own.
  walk(rows.filter((r) => !placed.has(r.id)), 0, []);
  return out;
}

export const folderOf = (cwd: string) => cwd.split('/').filter(Boolean).pop() ?? cwd;
