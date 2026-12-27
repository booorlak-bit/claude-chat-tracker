// The private copy of the page (`vite build --mode cloud`): a claude.ai artifact that only its
// owner can open. It cannot reach this Mac, so it reads what the mod copied into the artifact's
// database (docs/LINK.md). It only shows: everything that changes something stays on the Mac's
// own page.

import type { Book, Detail, Prefs, ReportDay, Row, Snapshot } from './types';

export const CLOUD = import.meta.env.MODE === 'cloud';

/** Nothing from the database for this long: say so. The listeners keep trying by themselves. */
const QUIET = 10_000;

interface Doc {
  id: string;
  data(): Record<string, unknown> | undefined;
  metadata: { fromCache: boolean };
}
interface Listenable<T> {
  onSnapshot(next: (snap: T) => void, error?: (e: { code: string }) => void): () => void;
}
interface Db {
  doc(path: string): Listenable<Doc>;
  collection(path: string): Listenable<{ docs: Doc[] }>;
}

/** What the mod writes to `board/main`. Each chat's detail is a document of its own in `chats`. */
interface Board {
  rows: Row[];
  prefs: Prefs;
  error: string | null;
  at: string;
}

export interface CloudFeed {
  snap: Snapshot | null;
  prefs: Prefs;
  serverDown: boolean;
  loaded: boolean;
}

const useDb = async (): Promise<Db | null> => {
  const host = (window as { claude?: { use(name: string): Promise<unknown> } }).claude;
  return ((await host?.use('db')) ?? null) as Db | null;
};

/** Follows the report. Each day is a document of its own in `days`, named by its date. */
export function watchDays(show: (days: ReportDay[]) => void): () => void {
  let alive = true;
  let stop: (() => void) | undefined;
  // If it fails, the board's own listener says that the data can't be reached.
  const fail = () => undefined;
  void useDb()
    .then((db) => {
      if (!alive || !db) return;
      stop = db.collection('days').onSnapshot((snap) => {
        const days = snap.docs.map((d) => d.data() as unknown as ReportDay);
        show(days.sort((a, b) => b.day.localeCompare(a.day)));
      }, fail);
    })
    .catch(fail);
  return () => {
    alive = false;
    stop?.();
  };
}

/** Follows the projects, which the mod keeps in `board/projects`. */
export function watchProjects(show: (book: Book) => void): () => void {
  let alive = true;
  let stop: (() => void) | undefined;
  const fail = () => undefined;
  void useDb()
    .then((db) => {
      if (!alive || !db) return;
      stop = db.doc('board/projects').onSnapshot((snap) => {
        const book = snap.data() as unknown as Book | undefined;
        if (book) show(book);
      }, fail);
    })
    .catch(fail);
  return () => {
    alive = false;
    stop?.();
  };
}

const pictures = new Map<string, string>();

/** One picture, which the mod keeps in `shots`. A picture never changes: once here, it is kept. */
export function watchShot(id: string, show: (src: string) => void): () => void {
  const kept = pictures.get(id);
  if (kept) {
    show(kept);
    return () => undefined;
  }
  let alive = true;
  let stop: (() => void) | undefined;
  const fail = () => undefined;
  void useDb()
    .then((db) => {
      if (!alive || !db) return;
      stop = db.doc(`shots/${id}`).onSnapshot((snap) => {
        const src = snap.data()?.src;
        if (typeof src !== 'string' || !src.startsWith('data:image/jpeg;base64,')) return;
        pictures.set(id, src);
        show(src);
      }, fail);
    })
    .catch(fail);
  return () => {
    alive = false;
    stop?.();
  };
}

/** Follows the board and the chats, and calls `show` with both on every change. */
export function watchCloud(show: (feed: CloudFeed) => void): () => void {
  let alive = true;
  let board: Board | null = null;
  let details: Record<string, Detail> = {};
  let down = false;
  let loaded = false;
  const stops: (() => void)[] = [];

  const emit = () => {
    if (!alive) return;
    show({
      snap: board && { rows: board.rows, error: board.error, at: board.at, details },
      prefs: board?.prefs ?? { tracked: [], untracked: [] },
      serverDown: down,
      loaded,
    });
  };
  const fail = () => {
    down = true;
    loaded = true;
    emit();
  };
  const quiet = window.setTimeout(fail, QUIET);

  void useDb()
    .then((db) => {
      if (!alive) return;
      if (!db) return fail();
      stops.push(
        db.doc('board/main').onSnapshot((snap) => {
          board = (snap.data() as unknown as Board | undefined) ?? null;
          if (!snap.metadata.fromCache) {
            window.clearTimeout(quiet);
            down = false;
          }
          loaded ||= board !== null || !snap.metadata.fromCache;
          emit();
        }, fail),
        db.collection('chats').onSnapshot((snap) => {
          details = Object.fromEntries(snap.docs.map((c) => [c.id, c.data() as unknown as Detail]));
          emit();
        }, fail),
      );
    })
    .catch(fail);

  return () => {
    alive = false;
    window.clearTimeout(quiet);
    for (const stop of stops) stop();
  };
}
