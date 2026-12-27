// The report: what every chat did, day by day. Reading it, picking what to show, and its plain-text copy.

import { useEffect, useRef, useState } from 'react';

import { CLOUD, watchDays } from './cloud';
import { DEMO, demoReport } from './demo';
import { flat } from './prose';
import type { DayChat, DaySummary, ReportDay, Work } from './types';
import type { Lang, Words } from './words';

const POLL = 5000;
/** Mostly Cyrillic: a text whose translation has not come yet. */
const FOREIGN = /[\u0400-\u04FF]/;

/** The report's days, the newest first, or null until the first read. Follows them only while `on`. */
export function useReport(on: boolean): ReportDay[] | null {
  const [days, setDays] = useState<ReportDay[] | null>(null);
  const seen = useRef('');

  useEffect(() => {
    if (!on) return;
    if (DEMO) {
      setDays(demoReport(Date.now()));
      return;
    }
    if (CLOUD) return watchDays(setDays);
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const res = await fetch(`/api/report?have=${encodeURIComponent(seen.current)}`, { cache: 'no-store' });
        const body = (await res.json()) as { version: string; days?: ReportDay[] };
        if (alive && body.days) {
          seen.current = body.version;
          setDays(body.days);
        }
      } catch {
        // The server blinked: the page already says when it is down. Keep the last days.
      }
      if (alive) timer = window.setTimeout(tick, POLL);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [on]);

  return days;
}

// ---------------------------------------------------------------------------
// Words of a day

/** The date as a local one: "2026-12-23" alone would be read as UTC. */
const dateOf = (day: string) => new Date(`${day}T12:00:00`);
const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const isToday = (day: string, now: number) => day === keyOf(new Date(now));

/** "Wednesday, December 23". */
export const longDay = (day: string, lang: Lang) =>
  upper(new Intl.DateTimeFormat(lang, { weekday: 'long', month: 'long', day: 'numeric' }).format(dateOf(day)));

/** "Today", "Yesterday", "Mon, Dec 21". */
export function shortDay(day: string, now: number, lang: Lang, w: Words): string {
  if (isToday(day, now)) return w.today;
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  if (day === keyOf(before)) return w.yesterday;
  return upper(new Intl.DateTimeFormat(lang, { weekday: 'short', month: 'short', day: 'numeric' }).format(dateOf(day)));
}

export const timeOf = (iso: string, lang: Lang) =>
  new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** "10:24–22:41", or one time when it finished one thing. */
export function spanOf(chat: DayChat, lang: Lang): string {
  const times = chat.entries.map((e) => timeOf(e.at, lang));
  const first = times[0] ?? '';
  const last = times[times.length - 1] ?? '';
  return first === last ? first : `${first}–${last}`;
}

// ---------------------------------------------------------------------------
// What a chat did, in the page's language

export const titleOf = (c: DayChat, lang: Lang, w: Words) => (lang === 'en' && c.enTitle) || c.title || w.untitled;

/** What was asked. In English, nothing until its translation is there. */
export function askedOf(e: Work, lang: Lang): string | null {
  if (!e.asked) return null;
  if (lang === 'ru') return e.asked;
  return e.enAsked ?? (FOREIGN.test(e.asked) ? null : e.asked);
}

export const didOf = (e: Work, lang: Lang) => (lang === 'en' && e.enDid) || e.did;

/** The first sentence, or as much of it as a line of the report holds. */
function brief(text: string): string {
  const t = flat(text);
  const end = t.search(/[.!?](\s|$)/);
  const first = end >= 24 ? t.slice(0, end + 1) : t;
  return first.length > 180 ? `${first.slice(0, 179)}…` : first;
}

/** The summary the mod wrote, or the latest results as they are until it is written. */
export function sumOf(c: DayChat, lang: Lang): DaySummary {
  const ready = lang === 'ru' ? (c.ru ?? c.en) : c.en;
  if (ready) return ready;
  const wraps = c.entries.filter((e) => !e.said);
  return { did: (wraps.length ? wraps : c.entries).slice(-3).map((e) => brief(didOf(e, lang))), open: '' };
}

/** "Pricing · Preview", or "app #7" for a pull request. */
export function linkName(l: DayChat['links'][number], w: Words): string {
  const pull = l.url.match(/github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/);
  return l.title ?? (pull ? `${pull[1]} #${pull[2]}` : w.artifact);
}

/** A day's chats by sidebar group: the group with the most work first, chats outside any group last. */
export function groupsOf(chats: DayChat[]): { name: string; chats: DayChat[]; updates: number }[] {
  const by = new Map<string, DayChat[]>();
  for (const c of chats) by.set(c.group, [...(by.get(c.group) ?? []), c]);
  return [...by.entries()]
    .map(([name, list]) => ({
      name,
      chats: list.slice().sort((a, b) => b.entries.length - a.entries.length),
      updates: list.reduce((n, c) => n + c.entries.length, 0),
    }))
    .sort((a, b) => (a.name === '' ? 1 : b.name === '' ? -1 : b.updates - a.updates));
}

/** The day as plain text, to paste into Slack, Notion or an email. */
export function asText(day: string, chats: DayChat[], lang: Lang, w: Words): string {
  const groups = groupsOf(chats);
  const parts = [longDay(day, lang)];
  for (const g of groups) {
    if (groups.length > 1) parts.push((g.name || w.noGroup).toUpperCase());
    for (const c of g.chats) {
      const { did, open } = sumOf(c, lang);
      parts.push(
        [
          titleOf(c, lang, w),
          ...did.map((line) => `• ${line}`),
          ...(open ? [`${w.stillOpen}: ${open}`] : []),
          ...c.links.map((l) => `${linkName(l, w)}: ${l.url}`),
        ].join('\n'),
      );
    }
  }
  return parts.join('\n\n');
}
