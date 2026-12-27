// The Projects view: what Notion says about each project, with the chats that work on it under its card.

import { useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';

import { Button, Card, Disclosure, Field, LinkButton, Menu, Meter, Pill, Popover, TextLink, buttonLook, toast } from '@/parts/kit/ui';

import { CLOUD } from './cloud';
import { lookOf, treeOf, type TreeNode } from './data';
import { isToday, shortDay, sumOf } from './days';
import { DEMO } from './demo';
import { NavItem } from './nav';
import { TONE, groupTasks, isLate, isOver, lateIn, shortDate, tasksOf, workOf, type Projects } from './projects-data';
import { StatePill } from './state-pill';
import type { Book, Detail, Linked, Project, ReportDay, Row } from './types';
import { since, type Lang, type Words } from './words';

/** This many documents show before the rest folds away. */
const DOCS = 6;
/** Days of work in an open project, and lines in each of them. */
const DAYS = 4;
const LINES = 5;

// ---------------------------------------------------------------------------
// The left column

/** "Projects" and, under it, each project that is not over, joined to it like chats to their parent. */
export function ProjectsNav(props: {
  label: string;
  projects: Project[];
  chatsOf: (id: string) => number;
  count: number;
  /** The open project, "" for all of them, null when another list is open. */
  current: string | null;
  onAll: () => void;
  onPick: (id: string) => void;
}) {
  const { label, projects, chatsOf, count, current, onAll, onPick } = props;
  const going = projects.filter((p) => !isOver(p.stage));
  return (
    <li>
      <NavItem label={label} count={count} current={current === ''} onPick={onAll} />
      <ul className="tr-nav tr-nav-kids">
        {going.map((p) => (
          <li key={p.id}>
            <NavItem label={p.title} count={chatsOf(p.id)} current={current === p.id} dot={null} onPick={() => onPick(p.id)} />
          </li>
        ))}
      </ul>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Connecting a database

const wordsFor = (error: string, w: Words) =>
  error === 'no-notion' ? w.noNotion : error === 'not-a-database' ? w.notDatabase : w.notionSaid(error);

/** What went wrong with the databases, in the page's words, or null. */
export function sourceError(from: Projects, w: Words): string | null {
  const error = from.book?.sources.find((s) => s.error)?.error;
  return error ? wordsFor(error, w) : null;
}

function ConnectForm({ from, w }: { from: Projects; w: Words }) {
  const [link, setLink] = useState('');
  const [wrong, setWrong] = useState(0);
  const [busy, setBusy] = useState(false);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (DEMO) {
      toast(w.demoAction, { id: 'demo-connect', detail: w.demoActionBody, duration: 5000 });
      return;
    }
    setBusy(true);
    const ok = await from.connect([...from.links, link]).catch(() => false);
    setBusy(false);
    if (ok) setLink('');
    else setWrong((n) => n + 1);
  };
  return (
    <form className="tr-connect" onSubmit={(e) => void send(e)}>
      <Field
        label={w.notionLink}
        placeholder="https://www.notion.so/…"
        value={link}
        onChange={(e) => {
          setLink(e.target.value);
          setWrong(0);
        }}
        error={wrong > 0 ? w.notLink : undefined}
        shake={wrong}
        hint={w.notionLinkHint}
      />
      <Button type="submit" size="small" variant="primary" busy={busy} busyLabel={w.sending} disabled={link.trim() === ''}>
        {w.connect}
      </Button>
    </form>
  );
}

/** The key of a board with no database yet. */
export function ConnectNotion({ from, w, compact }: { from: Projects; w: Words; compact?: boolean }) {
  return (
    <Popover
      label={w.connectNotion}
      title={w.connectTitle}
      look={{ variant: compact ? 'secondary' : 'tertiary', size: 'small', wide: !compact }}
      align="start"
      side={compact ? 'bottom' : 'top'}
    >
      <ConnectForm from={from} w={w} />
    </Popover>
  );
}

/** Where the projects come from and when they were read; adds and removes databases. */
export function SourceKey({ from, w, now }: { from: Projects; w: Words; now: number }) {
  const sources = from.links.map((link) => from.book?.sources.find((s) => s.link === link) ?? { link, title: '', at: null, error: null });
  const failed = sources.some((s) => s.error);
  const at = sources.map((s) => s.at).sort()[0] ?? null;
  const label = from.syncing ? w.syncing : failed ? w.syncFailed : at ? w.syncedAgo(since(at, now, w.ago)) : w.syncing;
  return (
    <Popover label={label} title={w.sourcesTitle} look={{ size: 'small' }} align="end">
      <div className="tr-source-box">
        <ul className="tr-source-list">
          {sources.map((s) => (
            <li key={s.link}>
              <TextLink href={s.link} target="_blank" rel="noreferrer">
                {s.title || w.notionDatabase}
              </TextLink>
              {!CLOUD && !DEMO && (
                <LinkButton tone="soft" onClick={() => void from.connect(from.links.filter((l) => l !== s.link))}>
                  {w.disconnect}
                </LinkButton>
              )}
              {s.error && <p className="tr-source-error">{wordsFor(s.error, w)}</p>}
            </li>
          ))}
        </ul>
        {!CLOUD && (
          <>
            <Button
              size="small"
              busy={from.syncing}
              busyLabel={w.syncing}
              onClick={() => (DEMO ? toast(w.demoAction, { id: 'demo-sync', detail: w.demoActionBody, duration: 5000 }) : from.sync())}
            >
              <RefreshCw />
              {w.syncNow}
            </Button>
            <ConnectForm from={from} w={w} />
          </>
        )}
        <p className="tr-faint">{w.readOnly}</p>
      </div>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// The board

export function ProjectsSummary({ projects, w, now }: { projects: Project[]; w: Words; now: number }) {
  const all = projects.map(tasksOf);
  const total = all.reduce((n, t) => n + t.total, 0);
  const late = projects.reduce((n, p) => n + lateIn(p, now), 0);
  const parts = [w.projects(projects.length)];
  if (total) parts.push(w.tasksDone(all.reduce((n, t) => n + t.done, 0), total));
  if (late) parts.push(w.late(late));
  return <p className="tr-sub">{parts.join(' · ')}</p>;
}

function Progress({ project, w, now }: { project: Project; w: Words; now: number }) {
  const { done, total } = tasksOf(project);
  const late = lateIn(project, now);
  if (total === 0) return <span className="tr-faint">{w.noTasks}</span>;
  return (
    <>
      <Meter value={done / total} kind="progress" label={w.tasksDone(done, total)} className="tr-meter" />
      <span className="tr-card-count">
        {w.tasksDone(done, total)}
        {late > 0 && <span className="tr-late"> · {w.late(late)}</span>}
      </span>
    </>
  );
}

function ProjectCard(props: { project: Project; w: Words; lang: Lang; now: number; picked: boolean; onPick: () => void }) {
  const { project: p, w, lang, now, picked, onPick } = props;
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onPick();
  };
  const docs = p.docs.reduce((n, d) => n + d.items.length, 0);
  const meta = [p.owners.join(', '), datesOf(p, now, lang, w), docs ? w.documents(docs) : null].filter(Boolean).join(' · ');
  return (
    <Card
      className="tr-card"
      data-picked={picked}
      role="button"
      tabIndex={0}
      aria-pressed={picked}
      onClick={onPick}
      onKeyDown={keys}
    >
      <div className="tr-card-main">
        <div className="tr-card-top">
          {p.status && (
            <Pill tone={TONE[p.stage]} className="tr-state">
              {p.status}
            </Pill>
          )}
          <h2 className="tr-card-title" title={p.title}>
            {p.title}
          </h2>
        </div>
        {p.summary && <p className="tr-card-line">{p.summary}</p>}
        {meta && <p className="tr-card-meta">{meta}</p>}
      </div>
      <div className="tr-card-progress">
        <Progress project={p} w={w} now={now} />
      </div>
    </Card>
  );
}

function datesOf(p: Project, now: number, lang: Lang, w: Words): string | null {
  if (p.start && p.end) return `${shortDate(p.start, now, lang)} – ${shortDate(p.end, now, lang)}`;
  if (p.start) return w.sinceDate(shortDate(p.start, now, lang));
  return p.end ? w.byDate(shortDate(p.end, now, lang)) : null;
}

/** The trunk and the branch that join a card to the one it hangs under. */
export function TreeItem({ depth, rails, children }: { depth: number; rails: boolean[]; children: ReactNode }) {
  return (
    <li className="tr-node" style={{ '--tr-depth': depth } as CSSProperties}>
      {rails.map((on, i) =>
        on ? <span key={i} className="tr-trunk" style={{ '--tr-level': i + 1 } as CSSProperties} aria-hidden /> : null,
      )}
      {depth > 0 && <span className="tr-branch" style={{ '--tr-level': depth } as CSSProperties} aria-hidden />}
      {children}
    </li>
  );
}

/** The same family one level deeper: its top chats hang under the project's card. */
function under(tree: TreeNode[]): TreeNode[] {
  const lastTop = tree.map((n) => n.depth).lastIndexOf(0);
  return tree.map((n, i) => ({ ...n, depth: n.depth + 1, rails: [i < lastTop, ...n.rails] }));
}

/** Each project with its chats as single lines, so that every project fits on one screen. */
export function ProjectsBoard(props: {
  projects: Project[];
  rows: Row[];
  details: Record<string, Detail>;
  place: (chat: string) => string | null;
  lang: Lang;
  w: Words;
  now: number;
  /** The open chat's or project's id. */
  picked: string | null;
  onPick: (id: string) => void;
}) {
  const { projects, rows, details, place, lang, w, now, picked, onPick } = props;
  return (
    <div className="tr-projects">
      {projects.map((p) => {
        const mine = rows.filter((r) => place(r.id) === p.id);
        return (
          <section key={p.id} aria-label={p.title}>
            <ProjectCard project={p} w={w} lang={lang} now={now} picked={picked === p.id} onPick={() => onPick(p.id)} />
            {mine.length > 0 && (
              <ul className="tr-kin">
                {under(treeOf(mine, rows, details)).map(({ row: r, depth, rails }) => (
                  <TreeItem key={r.id} depth={depth} rails={rails}>
                    <button type="button" className="tr-line" aria-pressed={picked === r.id} onClick={() => onPick(r.id)}>
                      <StatePill look={lookOf(r, details[r.id])} w={w} />
                      <span className="tr-line-title">{r.title}</span>
                      <span className="tr-line-time">{since(r.at, now, w.short)}</span>
                    </button>
                  </TreeItem>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// One project, open on the right

export function ProjectDetail(props: {
  project: Project;
  /** Chats that could be put under this project. */
  others: Row[];
  days: ReportDay[] | null;
  isMine: (chat: string) => boolean;
  lang: Lang;
  w: Words;
  now: number;
  inPanel: boolean;
  onPlace: (chat: string) => void;
}) {
  const { project: p, others, days, isMine, lang, w, now, inPanel, onPlace } = props;
  const groups = groupTasks(p.tasks);
  const firstTodo = groups.find((g) => g.stage === 'todo');
  const { done, total } = tasksOf(p);
  const work = workOf(days, isMine, DAYS);
  return (
    <div className="tr-detail">
      <Card className="tr-head">
        <div className="tr-head-pills">
          {p.status && <Pill tone={TONE[p.stage]}>{p.status}</Pill>}
          {p.priority && <Pill>{w.priority(p.priority)}</Pill>}
        </div>
        {!inPanel && <h2 className="tr-head-title">{p.title}</h2>}
        <p className="tr-head-meta">{[p.owners.join(', '), datesOf(p, now, lang, w)].filter(Boolean).join(' · ')}</p>
        {p.summary && <p className="tr-head-intro">{p.summary}</p>}
        <div className="tr-head-keys">
          <a href={p.url} target="_blank" rel="noreferrer" {...buttonLook({ variant: 'primary', size: 'small' })}>
            <ArrowUpRight />
            {w.openNotion}
          </a>
          {!CLOUD && (
            <Popover label={w.linkChat} title={w.linkChatTitle} look={{ size: 'small' }} align="start">
              {others.length === 0 ? (
                <p className="tr-faint tr-add-empty">{w.everyLinked}</p>
              ) : (
                <ul className="tr-add-list">
                  {others.map((r) => (
                    <li key={r.id}>
                      <button type="button" className="tr-add-row" onClick={() => onPlace(r.id)}>
                        <span className="tr-add-title">{r.title}</span>
                        <span className="tr-add-group">{r.group || w.noGroup}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Popover>
          )}
        </div>
      </Card>

      <Card className="tr-block tr-tasks">
        <div className="tr-block-head">
          <h3>{w.tasks}</h3>
          {total > 0 && <span className="tr-faint">{w.tasksDone(done, total)}</span>}
        </div>
        {groups.length === 0 && <p className="tr-faint">{w.noTasks}</p>}
        <div>
          {groups.map((g) => (
            <Disclosure
              key={g.status}
              summary={g.status || w.noStatus}
              hint={g.tasks.length}
              defaultOpen={g.stage === 'active' || g.stage === 'stuck' || g === firstTodo}
            >
              <ul className="tr-task-list">
                {g.tasks.map((t) => (
                  <TaskLine key={t.id} task={t} owners={p.owners} lang={lang} w={w} now={now} />
                ))}
              </ul>
            </Disclosure>
          ))}
        </div>
      </Card>

      {work.length > 0 && (
        <Card className="tr-block">
          <div className="tr-block-head">
            <h3>{w.doneLately}</h3>
          </div>
          {work.map((d) => {
            const lines = d.chats.flatMap((c) => sumOf(c, lang).did);
            return (
              <div key={d.day} className="tr-lately">
                <h4>{isToday(d.day, now) ? w.today : shortDay(d.day, now, lang, w)}</h4>
                <ul className="tr-did">
                  {lines.slice(0, LINES).map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
                {lines.length > LINES && <p className="tr-faint">{w.andMore(lines.length - LINES)}</p>}
              </div>
            );
          })}
        </Card>
      )}

      {p.docs.map((d) => (
        <Card key={d.name} className="tr-block">
          <div className="tr-block-head">
            <h3>{d.name}</h3>
            <span className="tr-faint">{d.items.length}</span>
          </div>
          <LinkList items={d.items.slice(0, DOCS)} w={w} />
          {d.items.length > DOCS && (
            <Disclosure summary={w.moreDocs(d.items.length - DOCS)}>
              <LinkList items={d.items.slice(DOCS)} w={w} />
            </Disclosure>
          )}
        </Card>
      ))}
    </div>
  );
}

function LinkList({ items, w }: { items: Linked[]; w: Words }) {
  return (
    <ul className="tr-links">
      {items.map((i) => (
        <li key={i.id}>
          <TextLink href={i.url} target="_blank" rel="noreferrer">
            {i.title || w.untitledPage}
          </TextLink>
        </li>
      ))}
    </ul>
  );
}

function TaskLine({ task: t, owners, lang, w, now }: { task: Linked; owners: string[]; lang: Lang; w: Words; now: number }) {
  // Whose it is matters when it is not simply the project owner's.
  const others = t.people.join() === owners.join() ? [] : t.people.map((n) => n.split(' ')[0]);
  return (
    <li>
      <TextLink href={t.url} target="_blank" rel="noreferrer">
        {t.title || w.untitledPage}
      </TextLink>
      {(t.due || others.length > 0) && (
        <p className="tr-faint">
          {t.due && (
            <span className={isLate(t, now) ? 'tr-late' : undefined}>
              {isLate(t, now) ? w.wasDue(shortDate(t.due, now, lang)) : shortDate(t.due, now, lang)}
            </span>
          )}
          {t.due && others.length > 0 && ' · '}
          {others.join(', ')}
        </p>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------

/** In an open chat: its project, and a list to put it under another one. */
export function ProjectPick(props: { book: Book; place: string | null; w: Words; onPlace: (project: string) => void; onOpen: (id: string) => void }) {
  const { book, place, w, onPlace, onOpen } = props;
  const mine = book.projects.find((p) => p.id === place);
  const choices = book.projects.filter((p) => p.id === place || !isOver(p.stage));
  if (CLOUD) {
    return mine ? (
      <p className="tr-head-meta">
        <LinkButton onClick={() => onOpen(mine.id)}>{mine.title}</LinkButton>
      </p>
    ) : null;
  }
  return (
    <Menu
      label={mine?.title ?? w.noProject}
      look={{ size: 'small', variant: 'tertiary' }}
      className="tr-place"
      items={[
        ...(mine ? [{ id: 'open', label: w.openProject, onSelect: () => onOpen(mine.id) }, { id: 'line', line: true as const }] : []),
        ...choices.map((p) => ({
          id: p.id,
          label: p.title,
          ...(p.id === place ? { hint: '✓' } : {}),
          onSelect: () => onPlace(p.id),
        })),
        { id: 'none', label: w.noProject, ...(mine ? {} : { hint: '✓' }), onSelect: () => onPlace('') },
      ]}
    />
  );
}
