// The projects from Notion: following them, connecting a database, and which chat works on which.

import { useCallback, useEffect, useRef, useState } from 'react';

import type { PillTone } from '@/parts/kit/ui';
import { CLOUD, watchProjects } from './cloud';
import { DEMO, demoBook } from './demo';
import type { Book, Linked, Prefs, Project, ReportDay, Stage } from './types';
import type { Lang } from './words';

const POLL = 5000;
/** A sync the mod does not answer for this long is given up on. */
const SYNC_WAIT = 40_000;

export interface Projects {
  /** What the mod read, or null until the first read. */
  book: Book | null;
  /** The databases the person connected; the mod may not have read the newest one yet. */
  links: string[];
  syncing: boolean;
  /** Connects or disconnects databases. False if the server took the link for something else. */
  connect: (links: string[]) => Promise<boolean>;
  sync: () => void;
}

const post = (path: string, body: object) =>
  fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** The time of the last answer from every database, good or bad: it changes when a sync is through. */
const readMark = (book: Book | null) => JSON.stringify(book?.sources ?? []);

export function useProjects(): Projects {
  const [book, setBook] = useState<Book | null>(null);
  const [links, setLinks] = useState<string[]>([]);
  const [waitsFor, setWaitsFor] = useState<string | null>(null);
  const seen = useRef('');
  const mark = readMark(book);

  useEffect(() => {
    const show = (b: Book) => {
      setBook(b);
      setLinks(b.sources.map((s) => s.link));
    };
    if (DEMO) return show(demoBook(Date.now()));
    if (CLOUD) return watchProjects(show);
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const res = await fetch(`/api/projects?have=${encodeURIComponent(seen.current)}`, { cache: 'no-store' });
        const body = (await res.json()) as { version: string; links: string[]; book?: Book };
        if (alive) {
          setLinks((old) => (old.join() === body.links.join() ? old : body.links));
          if (body.book) {
            seen.current = body.version;
            setBook(body.book);
          }
        }
      } catch {
        // The server blinked: the page already says when it is down.
      }
      if (alive) timer = window.setTimeout(tick, POLL);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (waitsFor === null) return;
    if (waitsFor !== mark) return setWaitsFor(null);
    const id = window.setTimeout(() => setWaitsFor(null), SYNC_WAIT);
    return () => window.clearTimeout(id);
  }, [waitsFor, mark]);

  const connect = useCallback(
    async (next: string[]) => {
      const res = await post('/api/sources', { links: next });
      if (!res.ok) return false;
      setLinks(((await res.json()) as { links: string[] }).links);
      setWaitsFor(mark);
      return true;
    },
    [mark],
  );
  const sync = useCallback(() => {
    setWaitsFor(mark);
    void post('/api/sync', {});
  }, [mark]);

  return { book, links, syncing: waitsFor !== null, connect, sync };
}

// ---------------------------------------------------------------------------
// Which chat works on which project

/** The project's id: the person's own word first, then what the mod found. */
export function placeOf(prefs: Prefs, book: Book | null, chat: string): string | null {
  const id = prefs.placed?.[chat] ?? book?.linked[chat] ?? '';
  return book?.projects.some((p) => p.id === id) ? id : null;
}

/** Puts a chat under a project, or under none with "". */
export const setPlace = (prefs: Prefs, chat: string, project: string): Prefs => ({
  ...prefs,
  placed: { ...prefs.placed, [chat]: project },
});

// ---------------------------------------------------------------------------
// What a project looks like

export const TONE: Record<Stage, PillTone> = { todo: 'neutral', active: 'neutral', stuck: 'waiting', done: 'done', dropped: 'neutral' };

const RANK: Record<Stage, number> = { active: 0, stuck: 1, todo: 2, done: 3, dropped: 4 };
export const isOver = (stage: Stage) => stage === 'done' || stage === 'dropped';

/** What is going on first, then the projects with the most chats, then by name. */
export function sortProjects(projects: Project[], chatsOf: (id: string) => number): Project[] {
  return projects
    .slice()
    .sort((a, b) => RANK[a.stage] - RANK[b.stage] || chatsOf(b.id) - chatsOf(a.id) || a.title.localeCompare(b.title));
}

/** Tasks done out of all but the called-off ones. */
export function tasksOf(p: Project): { done: number; total: number } {
  const real = p.tasks.filter((t) => t.stage !== 'dropped');
  return { done: real.filter((t) => t.stage === 'done').length, total: real.length };
}

const today = (now: number) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const isLate = (t: Linked, now: number) => t.due !== null && !isOver(t.stage) && t.due < today(now);
export const lateIn = (p: Project, now: number) => p.tasks.filter((t) => isLate(t, now)).length;

/** "Dec 22", or "Mar 1, 2027" in another year. */
export function shortDate(day: string, now: number, lang: Lang): string {
  const sameYear = day.slice(0, 4) === today(now).slice(0, 4);
  return new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }).format(
    new Date(`${day}T12:00:00`),
  );
}

export interface TaskGroup {
  status: string;
  stage: Stage;
  tasks: Linked[];
}

/** The tasks by status, in the order the mod put them: going on, to do, over. */
export function groupTasks(tasks: Linked[]): TaskGroup[] {
  const by = new Map<string, TaskGroup>();
  for (const t of tasks) {
    const status = t.status ?? '';
    const g = by.get(status) ?? { status, stage: t.stage, tasks: [] };
    g.tasks.push(t);
    by.set(status, g);
  }
  return [...by.values()];
}

/** The latest days with work by these chats, each with those chats only. */
export function workOf(days: ReportDay[] | null, isMine: (chat: string) => boolean, most: number): ReportDay[] {
  return (days ?? [])
    .map((d) => ({ day: d.day, chats: d.chats.filter((c) => isMine(c.id)) }))
    .filter((d) => d.chats.length > 0)
    .slice(0, most);
}
