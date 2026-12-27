import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Archive, Columns2, Ellipsis, Eye, EyeOff, GitPullRequest, SquareArrowOutUpRight, Trash2 } from 'lucide-react';

import {
  Button,
  Card,
  Chip,
  Dialog,
  Disclosure,
  LinkButton,
  Menu,
  Meter,
  Pill,
  Popover,
  Segmented,
  Skeleton,
  Toaster,
  toast,
} from '@/parts/kit/ui';
import { Plan, type Step as PlanStep } from '@/parts/plan/plan';
import { Mark, type StepState } from '@/parts/step-states/step-states';
import { UndoWindow, type UndoState } from '@/parts/undo-window/undo-window';

import {
  DEFAULT_GROUP,
  STALE_AFTER,
  act,
  folderOf,
  inEnglish,
  isTracked,
  lookOf,
  marksOf,
  matches,
  nowLine,
  progressOf,
  setTracked,
  sortRows,
  stillForeign,
  treeOf,
  useFeed,
  useNow,
  type Filter,
  type TopicKey,
  type TreeNode,
} from './data';
import { CLOUD } from './cloud';
import { DEMO } from './demo';
import { NavItem } from './nav';
import { ArtifactList, Previews } from './previews';
import { Prose, flat } from './prose';
import { titleOf, useReport } from './days';
import {
  ConnectNotion,
  ProjectDetail,
  ProjectPick,
  ProjectsBoard,
  ProjectsNav,
  ProjectsSummary,
  SourceKey,
  TreeItem,
  sourceError,
} from './Projects';
import { placeOf, setPlace, sortProjects, useProjects } from './projects-data';
import { CopyReport, ReportChips, ReportDay, ReportHead, ReportNav, WorkDetail, useReportView } from './Report';
import { StatePill } from './state-pill';
import type { ActionKind, Detail, Prefs, Row } from './types';
import { WORDS, since, type Lang, type Words } from './words';

const TOPICS: TopicKey[] = ['tracked', 'attention', 'unread', 'working', 'all'];
/** Past this many steps a row of marks gets too long for a card: a bar stands in for it. */
const MARKS_MAX = 14;

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const q = window.matchMedia(query);
    const read = () => setOn(q.matches);
    q.addEventListener('change', read);
    return () => q.removeEventListener('change', read);
  }, [query]);
  return on;
}

const sameFilter = (a: Filter, b: Filter) => JSON.stringify(a) === JSON.stringify(b);

const LANG = 'tracker.lang';
const VIEW = 'tracker.view';
type View = 'chats' | 'report';

/** What this browser kept from the last visit, or the first of the choices. */
function readKept<T extends string>(key: string, first: T, other: T): T {
  try {
    return localStorage.getItem(key) === other ? other : first;
  } catch {
    return first;
  }
}

export function App() {
  const [feed, savePrefs] = useFeed();
  const now = useNow();
  const [lang, setLang] = useState<Lang>(() => readKept<Lang>(LANG, 'en', 'ru'));
  const [view, setView] = useState<View>(() => readKept<View>(VIEW, 'chats', 'report'));
  const w = WORDS[lang];
  const notion = useProjects();
  const { book } = notion;
  const [wanted, setFilter] = useState<Filter>({ kind: 'topic', key: 'tracked' });
  /** The open card: a chat's id or a project's. */
  const [selected, setSelected] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Row | null>(null);
  const [undo, setUndo] = useState<{ row: Row; state: UndoState } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const full = useMedia('(min-width: 1180px)');
  const mid = useMedia('(min-width: 820px)');
  const report = useReportView(view === 'report', mid);

  useEffect(() => {
    try {
      localStorage.setItem(LANG, lang);
      localStorage.setItem(VIEW, view);
    } catch {
      // A browser that keeps nothing still switches for this visit.
    }
    document.documentElement.lang = lang;
    document.title = w.tracker;
  }, [lang, view, w.tracker]);

  // In English, every chat reads in English, whatever language it is held in.
  const snap = useMemo(() => (feed.snap && lang === 'en' ? inEnglish(feed.snap) : feed.snap), [feed.snap, lang]);
  const rows = snap?.rows ?? [];
  const details = snap?.details ?? {};
  const prefs = feed.prefs;

  const place = useMemo(() => (chat: string) => placeOf(prefs, book, chat), [prefs, book]);
  const projects = useMemo(() => {
    const by = new Map<string | null, number>();
    for (const r of rows) by.set(place(r.id), (by.get(place(r.id)) ?? 0) + 1);
    const chatsOf = (id: string) => by.get(id) ?? 0;
    return { chatsOf, all: sortProjects(book?.projects ?? [], chatsOf) };
  }, [rows, book, place]);
  /** Without a database, "Projects" is the sidebar's group of that name and nothing more. */
  const connected = notion.links.length > 0;
  const filter = useMemo<Filter>(() => {
    if (wanted.kind === 'group' && wanted.name === DEFAULT_GROUP && connected) return { kind: 'projects' };
    if ((wanted.kind === 'projects' || wanted.kind === 'project') && !connected) return { kind: 'group', name: DEFAULT_GROUP };
    if (wanted.kind === 'project' && book && !book.projects.some((p) => p.id === wanted.id)) return { kind: 'projects' };
    return wanted;
  }, [wanted, connected, book]);
  const project = filter.kind === 'project' ? projects.all.find((p) => p.id === filter.id) : undefined;
  const onProjects = view === 'chats' && (filter.kind === 'projects' || filter.kind === 'project');
  const workDays = useReport(onProjects);

  const visible = useMemo(
    () =>
      sortRows(
        // On the board of projects, a project's own chats are under its card.
        rows.filter((r) => matches(filter, prefs, r, details[r.id], place(r.id)) && (filter.kind !== 'projects' || !place(r.id))),
        details,
      ),
    [rows, details, prefs, filter, place],
  );
  const tree = useMemo(() => treeOf(visible, rows, details), [visible, rows, details]);
  const counts = useMemo(() => {
    const c = {} as Record<TopicKey, number>;
    for (const key of TOPICS) c[key] = rows.filter((r) => matches({ kind: 'topic', key }, prefs, r, details[r.id], null)).length;
    return c;
  }, [rows, details, prefs]);
  const groups = useMemo(() => {
    const by = new Map<string, number>();
    for (const r of rows) by.set(r.group, (by.get(r.group) ?? 0) + 1);
    return [...by.entries()].sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : b[1] - a[1]));
  }, [rows]);

  // On a wide page the first card is open at once; on a phone-width page only one the person taps.
  const tapped = rows.find((r) => r.id === selected);
  const openProject =
    (onProjects && !tapped && (projects.all.find((p) => p.id === selected) ?? (mid ? (project ?? projects.all[0]) : undefined))) || null;
  const picked = openProject ? null : (tapped ?? (mid ? tree[0]?.row : undefined) ?? null);
  const pickedTracked = picked ? isTracked(prefs, picked) : false;
  const written = lang === 'en' && picked ? feed.snap?.rows.find((r) => r.id === picked.id) : undefined;
  const writtenDetail = written && feed.snap?.details[written.id];

  const track = (id: string, on: boolean) => savePrefs(setTracked(prefs, id, on));
  const put = (chat: string, id: string) => savePrefs(setPlace(prefs, chat, id));
  const showProject = (id: string) => {
    setFilter({ kind: 'project', id });
    setSelected(id);
  };
  const showProjects = () => {
    setFilter({ kind: 'projects' });
    setSelected(null);
  };

  const run = async (kind: ActionKind, row: Row) => {
    if (DEMO) {
      toast(w.demoAction, { id: `demo-${kind}`, detail: w.demoActionBody, duration: 5000 });
      return;
    }
    const tag = `${kind}:${row.id}`;
    setBusy(tag);
    const asks = kind === 'archive' || kind === 'delete';
    const note = `act-${tag}`;
    if (asks) toast(w.sending, { id: note, detail: w.approveCard, duration: 120_000 });
    const res = await act(kind, row.id);
    setBusy((b) => (b === tag ? null : b));
    if (res.state === 'done' && res.ok) {
      if (kind === 'archive') {
        toast.dismiss(note);
        setUndo({ row, state: 'counting' });
      } else if (kind === 'delete') {
        toast(w.confirmDelete, { id: note, tone: 'done', detail: res.text ?? '' });
      } else if (kind === 'open' || kind === 'split') {
        toast(w.opened, { id: note, duration: 2500 });
      }
      return;
    }
    toast(w.didNotGo, {
      id: note,
      tone: 'failed',
      detail: res.state === 'expired' ? w.noAnswer : (res.text ?? ''),
    });
  };

  const stale = feed.snap?.at ? now - new Date(feed.snap.at).getTime() > STALE_AFTER : false;
  const title =
    filter.kind === 'topic'
      ? w.topic[filter.key]
      : filter.kind === 'group'
        ? filter.name || w.noGroup
        : (project?.title ?? w.projectsTitle);
  const inProjects = rows.filter((r) => matches({ kind: 'projects' }, prefs, r, details[r.id], place(r.id))).length;
  const problem = onProjects ? sourceError(notion, w) : null;
  const untracked = rows.filter((r) => !isTracked(prefs, r));

  // The chat a day of the report shows, if the app still has it.
  const worked = report.chat && !CLOUD ? rows.find((r) => r.id === report.chat?.id) : undefined;

  const viewSwitch = (
    <Segmented
      label={w.viewLabel}
      value={view}
      onChange={setView}
      options={[
        { value: 'chats', label: w.view.chats },
        { value: 'report', label: w.view.report },
      ]}
      className="tr-view"
    />
  );

  const work = report.chat && report.day && (
    <WorkDetail
      key={`${report.day}/${report.chat.id}`}
      chat={report.chat}
      day={report.day}
      lang={lang}
      w={w}
      inPanel={!mid}
      onOpen={worked && (() => void run('open', worked))}
      opening={busy === `open:${report.chat.id}`}
    />
  );

  const projectDetail = openProject && (
    <ProjectDetail
      key={openProject.id}
      project={openProject}
      others={rows.filter((r) => !place(r.id))}
      days={workDays}
      isMine={(chat) => place(chat) === openProject.id}
      lang={lang}
      w={w}
      now={now}
      inPanel={!mid}
      onPlace={(chat) => put(chat, openProject.id)}
    />
  );

  const cards = (nodes: TreeNode[]) => (
    <ul className="tr-cards">
      {nodes.map(({ row: r, depth, rails, from }) => (
        <TreeItem key={r.id} depth={depth} rails={rails}>
          <SessionCard
            row={r}
            detail={details[r.id]}
            from={from}
            w={w}
            now={now}
            picked={picked?.id === r.id}
            onPick={() => setSelected(r.id)}
          />
        </TreeItem>
      ))}
    </ul>
  );

  const detail = picked ? (
    <DetailView
      key={picked.id}
      row={picked}
      detail={details[picked.id]}
      original={written && (written.enTitle || writtenDetail?.en) ? { row: written, detail: writtenDetail } : undefined}
      partly={lang === 'en' && stillForeign(picked, details[picked.id])}
      tracked={pickedTracked}
      w={w}
      now={now}
      busy={busy}
      inPanel={!mid}
      onAct={run}
      onTrack={(on) => track(picked.id, on)}
      onDelete={() => setToDelete(picked)}
      project={
        book &&
        book.projects.length > 0 && (
          <ProjectPick book={book} place={place(picked.id)} w={w} onPlace={(id) => put(picked.id, id)} onOpen={showProject} />
        )
      }
    />
  ) : (
    <div className="tr-pick">
      <p>{w.pickOne}</p>
    </div>
  );

  return (
    <div className="tr" data-layout={full ? 'full' : mid ? 'mid' : 'narrow'}>
      {full && (
        <nav className="tr-rail" aria-label={w.topics}>
          <div className="tr-brand">
            <img src={`${import.meta.env.BASE_URL}mark.svg`} alt="" width={18} height={18} />
            <span>{w.tracker}</span>
          </div>
          {viewSwitch}
          {view === 'report' ? (
            <ReportNav view={report} lang={lang} w={w} now={now} />
          ) : (
            <>
              <p className="tr-label">{w.topics}</p>
              <ul className="tr-nav">
                {TOPICS.map((key) => (
                  <li key={key}>
                    <NavItem
                      label={w.topic[key]}
                      count={counts[key]}
                      dot={<span className="tr-nav-dot" data-topic={key} aria-hidden />}
                      current={sameFilter(filter, { kind: 'topic', key })}
                      onPick={() => setFilter({ kind: 'topic', key })}
                    />
                  </li>
                ))}
              </ul>
              <p className="tr-label">{w.groups}</p>
              <ul className="tr-nav">
                {connected && (
                  <ProjectsNav
                    label={w.projectsTitle}
                    projects={projects.all}
                    chatsOf={projects.chatsOf}
                    count={inProjects}
                    current={filter.kind === 'projects' ? '' : filter.kind === 'project' ? filter.id : null}
                    onAll={showProjects}
                    onPick={showProject}
                  />
                )}
                {groups.filter(([name]) => !connected || name !== DEFAULT_GROUP).map(([name, n]) => (
                  <li key={name || '-'}>
                    <NavItem
                      label={name || w.noGroup}
                      count={n}
                      current={sameFilter(filter, { kind: 'group', name })}
                      onPick={() => setFilter({ kind: 'group', name })}
                    />
                  </li>
                ))}
              </ul>
              {!CLOUD && (
                <div className="tr-rail-add">
                  <AddChat rows={untracked} w={w} onAdd={(id) => track(id, true)} />
                  {!connected && <ConnectNotion from={notion} w={w} />}
                </div>
              )}
            </>
          )}
          <div className="tr-rail-foot">
            <LiveState w={w} feed={feed} stale={stale} now={now} />
            <Segmented
              label={w.language}
              value={lang}
              onChange={setLang}
              options={[
                { value: 'en', label: 'EN' },
                { value: 'ru', label: 'RU' },
              ]}
            />
          </div>
        </nav>
      )}

      <main className="tr-board">
        <header className="tr-board-head">
          <div className="tr-board-title">
            {view === 'report' ? (
              <ReportHead view={report} lang={lang} w={w} now={now} />
            ) : (
              <>
                <h1>{title}</h1>
                {filter.kind === 'projects' ? (
                  book && <ProjectsSummary projects={projects.all} w={w} now={now} />
                ) : (
                  <Summary rows={visible} details={details} w={w} />
                )}
              </>
            )}
          </div>
          {view === 'report' && <CopyReport view={report} lang={lang} w={w} />}
          {onProjects && <SourceKey from={notion} w={w} now={now} />}
          {!full && (
            <div className="tr-board-tools">
              {viewSwitch}
              <LiveState w={w} feed={feed} stale={stale} now={now} compact />
              <Segmented
                label={w.language}
                value={lang}
                onChange={setLang}
                options={[
                  { value: 'en', label: 'EN' },
                  { value: 'ru', label: 'RU' },
                ]}
              />
            </div>
          )}
        </header>

        {!full && view === 'report' && <ReportChips view={report} lang={lang} w={w} now={now} />}
        {!full && view === 'chats' && (
          <div className="tr-chips" role="group" aria-label={w.topics}>
            {TOPICS.map((key) => (
              <Chip
                key={key}
                picked={sameFilter(filter, { kind: 'topic', key })}
                onClick={() => setFilter({ kind: 'topic', key })}
              >
                {w.topic[key]} <span className="tr-chip-count">{counts[key]}</span>
              </Chip>
            ))}
            {connected && (
              <Chip picked={onProjects} onClick={showProjects}>
                {w.projectsTitle} <span className="tr-chip-count">{inProjects}</span>
              </Chip>
            )}
            {!CLOUD && <AddChat rows={untracked} w={w} onAdd={(id) => track(id, true)} compact />}
            {!CLOUD && !connected && <ConnectNotion from={notion} w={w} compact />}
          </div>
        )}

        {stale && (
          <Card className="tr-banner" data-tone="waiting" role="status">
            <strong>{w.stale}</strong>
            <span>{CLOUD ? w.staleCloud : w.staleBody}</span>
          </Card>
        )}

        {problem && (
          <Card className="tr-banner" data-tone="waiting" role="status">
            <strong>{w.syncFailed}</strong>
            <span>{problem}</span>
          </Card>
        )}

        {view === 'report' ? (
          <ReportDay view={report} lang={lang} w={w} />
        ) : !feed.loaded || (feed.snap === null && !feed.serverDown) ? (
          <Loading w={w} />
        ) : filter.kind === 'projects' ? (
          book === null ? (
            <Loading w={w} label={w.readingNotion} />
          ) : (
            <>
              {projects.all.length === 0 && !problem && <p className="tr-empty">{notion.syncing ? w.readingNotion : w.noProjects}</p>}
              <ProjectsBoard
                projects={projects.all}
                rows={rows}
                details={details}
                place={place}
                lang={lang}
                w={w}
                now={now}
                picked={openProject?.id ?? picked?.id ?? null}
                onPick={setSelected}
              />
              {tree.length > 0 && (
                <section className="tr-outside">
                  <h2 className="tr-day-group">{w.outside}</h2>
                  {cards(tree)}
                </section>
              )}
            </>
          )
        ) : visible.length === 0 ? (
          <p className="tr-empty">
            {filter.kind === 'project' ? w.emptyProject : filter.kind === 'topic' && filter.key === 'tracked' ? w.emptyTracked : w.emptyTopic}
          </p>
        ) : (
          cards(tree)
        )}

        {undo && (
          <div className="tr-dock">
            <UndoWindow
              title={w.archived(undo.row.title)}
              detail={w.archivedDetail}
              undoneTitle={w.undoneTitle}
              undoneDetail={w.undoneDetail}
              keptDetail={w.keptDetail}
              seconds={10}
              state={undo.state}
              words={w.undoWords}
              onUndo={() => {
                setUndo({ ...undo, state: 'undone' });
                void run('unarchive', undo.row);
                window.setTimeout(() => setUndo(null), 4000);
              }}
              onKeep={() => {
                setUndo((u) => (u ? { ...u, state: 'kept' } : u));
                window.setTimeout(() => setUndo(null), 2500);
              }}
            />
          </div>
        )}
      </main>

      {mid && <aside className="tr-detail-col">{view === 'report' ? work : (projectDetail ?? detail)}</aside>}

      {!mid && (
        <Dialog
          kind="panel"
          open={view === 'chats' && selected !== null && picked !== null}
          onOpenChange={(open) => !open && setSelected(null)}
          title={picked?.title ?? ''}
          closeLabel={w.close}
        >
          {detail}
        </Dialog>
      )}

      {!mid && (
        <Dialog
          kind="panel"
          open={openProject !== null}
          onOpenChange={(open) => !open && setSelected(null)}
          title={openProject?.title ?? ''}
          closeLabel={w.close}
        >
          {projectDetail}
        </Dialog>
      )}

      {!mid && (
        <Dialog
          kind="panel"
          open={view === 'report' && report.chat !== null}
          onOpenChange={(open) => !open && report.setChat(null)}
          title={report.chat ? titleOf(report.chat, lang, w) : ''}
          closeLabel={w.close}
        >
          {work}
        </Dialog>
      )}

      <Dialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title={toDelete ? w.deleteTitle(toDelete.title) : ''}
        description={w.deleteBody}
        tone="failed"
        icon={<Trash2 />}
        closeLabel={w.close}
        footer={
          <>
            <Button variant="secondary" onClick={() => setToDelete(null)}>
              {w.cancel}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const row = toDelete;
                setToDelete(null);
                if (row) void run('delete', row);
              }}
            >
              {w.confirmDelete}
            </Button>
          </>
        }
      />

      <Toaster label={w.notifications} closeLabel={w.close} />
    </div>
  );
}

// ---------------------------------------------------------------------------

function AddChat({ rows, w, onAdd, compact }: { rows: Row[]; w: Words; onAdd: (id: string) => void; compact?: boolean }) {
  return (
    <Popover
      label={w.addChat}
      title={w.addChatTitle}
      look={{ variant: compact ? 'secondary' : 'tertiary', size: 'small', wide: !compact }}
      align="start"
      side={compact ? 'bottom' : 'top'}
    >
      {rows.length === 0 ? (
        <p className="tr-faint tr-add-empty">{w.everyTracked}</p>
      ) : (
        <ul className="tr-add-list">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" className="tr-add-row" onClick={() => onAdd(r.id)}>
                <span className="tr-add-title">{r.title}</span>
                <span className="tr-add-group">{r.group || w.noGroup}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}

function LiveState({
  w,
  feed,
  stale,
  now,
  compact,
}: {
  w: Words;
  feed: ReturnType<typeof useFeed>[0];
  stale: boolean;
  now: number;
  compact?: boolean;
}) {
  if (DEMO) {
    return (
      <span className="tr-live">
        <Pill>{w.demo}</Pill>
        {!compact && <span className="tr-faint">{w.demoNote}</span>}
      </span>
    );
  }
  if (feed.serverDown) return <Pill tone="failed">{CLOUD ? w.cloudDown : w.serverDown}</Pill>;
  if (!feed.snap) return <Pill>{w.waitingFirst}</Pill>;
  const ago = since(feed.snap.at, now, w.ago);
  if (stale) {
    return (
      <span className="tr-live">
        <Pill tone="waiting">{w.stale}</Pill>
        {!compact && <span className="tr-faint">{w.updated(ago)}</span>}
      </span>
    );
  }
  return (
    <span className="tr-live">
      <Pill tone="done">
        <span className="tr-live-dot" aria-hidden />
        {w.live}
      </Pill>
      {!compact && <span className="tr-faint">{w.updated(ago)}</span>}
    </span>
  );
}

function Summary({ rows, details, w }: { rows: Row[]; details: Record<string, Detail>; w: Words }) {
  let working = 0;
  let needs = 0;
  let unread = 0;
  for (const r of rows) {
    const k = lookOf(r, details[r.id]).key;
    if (k === 'working') working++;
    else if (k === 'needs_input' || k === 'failed') needs++;
    else if (k === 'unread') unread++;
  }
  const parts = [w.chats(rows.length)];
  if (needs) parts.push(w.countNeeds(needs));
  if (unread) parts.push(w.countUnread(unread));
  if (working) parts.push(w.countWorking(working));
  return <p className="tr-sub">{parts.join(' · ')}</p>;
}

function Loading({ w, label = w.waitingFirst }: { w: Words; label?: string }) {
  return (
    <ul className="tr-cards" aria-busy="true" aria-label={label}>
      {[0, 1, 2].map((i) => (
        <li key={i}>
          <Card className="tr-card tr-card-bones">
            <div className="tr-card-main">
              <Skeleton width="40%" height={16} />
              <Skeleton width="80%" height={12} />
            </div>
            <Skeleton width={160} height={18} />
          </Card>
        </li>
      ))}
    </ul>
  );
}

function Marks({ marks, names, w }: { marks: StepState[]; names: string[]; w: Words }) {
  const wordOf = (m: StepState) =>
    m === 'done' ? w.plannedWords.done : m === 'waiting' ? w.plannedWords.waiting : m === 'running' ? w.look.working : '·';
  return (
    <ol className="tr-marks sp-steps">
      {marks.map((m, i) => (
        <li key={i} className="sp-step">
          {i > 0 && <span className="sp-link" data-lit={marks[i - 1] === 'done'} aria-hidden />}
          <span className="sp-dot" data-tip={`${names[i] ?? ''} · ${wordOf(m)}`}>
            <Mark state={m} />
          </span>
        </li>
      ))}
    </ol>
  );
}

function SessionCard(props: {
  row: Row;
  detail: Detail | undefined;
  from: Row | null;
  w: Words;
  now: number;
  picked: boolean;
  onPick: () => void;
}) {
  const { row, detail, from, w, now, picked, onPick } = props;
  const look = lookOf(row, detail);
  const marks = marksOf(row, detail);
  const { done, total } = progressOf(detail);
  const line = nowLine(row, detail, look);
  const meta = [from ? w.startedFrom(from.title) : null, row.group || w.noGroup, row.pr ? w.pr(row.pr) : null, folderOf(row.cwd)]
    .filter(Boolean)
    .join(' · ');
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onPick();
    }
  };
  return (
    <Card
      className="tr-card"
      data-picked={picked}
      data-look={look.key}
      role="button"
      tabIndex={0}
      aria-pressed={picked}
      onClick={onPick}
      onKeyDown={keys}
    >
      <div className="tr-card-main">
        <div className="tr-card-top">
          <StatePill look={look} w={w} />
          <h3 className="tr-card-title" title={row.title}>
            {row.title}
          </h3>
        </div>
        {line && <p className="tr-card-line">{flat(line)}</p>}
        <p className="tr-card-meta">
          {meta}
          <span className="tr-card-time"> · {since(row.at, now, w.short)}</span>
        </p>
      </div>
      <div className="tr-card-progress">
        {total === 0 ? (
          <span className="tr-faint">{w.noPlan}</span>
        ) : total <= MARKS_MAX ? (
          <Marks marks={marks} names={detail?.steps.map((s) => s.content) ?? []} w={w} />
        ) : (
          <Meter value={done / total} kind="progress" label={w.stepsOf(done, total)} className="tr-meter" />
        )}
        {total > 0 && (
          <span className="tr-card-count">
            {w.stepsOf(done, total)} · {Math.round((done / total) * 100)}%
          </span>
        )}
      </div>
    </Card>
  );
}

function DetailView(props: {
  row: Row;
  detail: Detail | undefined;
  /** The chat as it was written, when what is shown is a translation. */
  original: { row: Row; detail: Detail | undefined } | undefined;
  /** Some of what is shown waits for its translation. */
  partly: boolean;
  tracked: boolean;
  w: Words;
  now: number;
  busy: string | null;
  inPanel: boolean;
  onAct: (kind: ActionKind, row: Row) => Promise<void>;
  onTrack: (on: boolean) => void;
  onDelete: () => void;
  /** Which project it works on, once a database is connected. */
  project: ReactNode;
}) {
  const { original, partly, tracked, w, now, busy, inPanel, onAct, onTrack, onDelete, project } = props;
  const [asWritten, setAsWritten] = useState(false);
  const { row, detail } = asWritten && original ? original : props;
  const look = lookOf(row, detail);
  const marks = marksOf(row, detail);
  const steps: PlanStep[] = (detail?.steps ?? []).map((s, i) => ({
    id: String(i),
    text: s.content,
    state: (marks[i] ?? 'queued') as PlanStep['state'],
  }));
  const ask = look.key === 'needs_input' ? (detail?.ask ?? detail?.needsAction ?? detail?.statusDetail) : null;
  const scroller = useRef<HTMLDivElement>(null);

  return (
    <div className="tr-detail" ref={scroller}>
      <Card className="tr-head">
        <div className="tr-head-pills">
          <StatePill look={look} w={w} />
          {tracked && <Pill>{w.topic.tracked}</Pill>}
          {row.pr !== null && (
            <Pill>
              <GitPullRequest />
              {w.pr(row.pr)}
            </Pill>
          )}
        </div>
        {!inPanel && <h2 className="tr-head-title">{row.title}</h2>}
        <p className="tr-head-meta">
          {[row.group || w.noGroup, folderOf(row.cwd), since(row.at, now, w.ago)].filter(Boolean).join(' · ')}
        </p>
        {project}
        {detail?.intro && <p className="tr-head-intro">{flat(detail.intro)}</p>}
        {(original || partly) && (
          <p className="tr-head-meta">
            {asWritten && original ? w.asWritten : partly ? w.partly : w.translated}
            {original && (
              <>
                {' · '}
                <LinkButton tone="soft" onClick={() => setAsWritten((on) => !on)}>
                  {asWritten ? w.showEnglish : w.showOriginal}
                </LinkButton>
              </>
            )}
          </p>
        )}
        {!CLOUD && (
          <div className="tr-head-keys">
            <Button
              variant="primary"
              size="small"
              busy={busy === `open:${row.id}`}
              busyLabel={w.sending}
              onClick={() => void onAct('open', row)}
            >
              <SquareArrowOutUpRight />
              {w.openChat}
            </Button>
            <Button size="small" busy={busy === `split:${row.id}`} busyLabel={w.sending} onClick={() => void onAct('split', row)}>
              <Columns2 />
              {w.split}
            </Button>
            <Menu
              label={w.more}
              icon={<Ellipsis />}
              look={{ variant: 'secondary', size: 'small' }}
              align="end"
              items={[
                {
                  id: 'track',
                  label: tracked ? w.untrack : w.track,
                  icon: tracked ? <EyeOff /> : <Eye />,
                  onSelect: () => onTrack(!tracked),
                },
                { id: 'line', line: true },
                {
                  id: 'archive',
                  label: w.archive,
                  icon: <Archive />,
                  disabled: busy === `archive:${row.id}`,
                  onSelect: () => void onAct('archive', row),
                },
                { id: 'delete', label: w.deleteDots, icon: <Trash2 />, tone: 'danger', onSelect: onDelete },
              ]}
            />
          </div>
        )}
      </Card>

      {ask && (
        <Card className="tr-ask" data-tone="waiting">
          <p className="tr-ask-label">{w.waitsForYou}</p>
          <Prose text={ask} />
          {CLOUD ? (
            <p className="tr-faint">{w.answerInApp}</p>
          ) : (
            <Button size="small" onClick={() => void onAct('open', row)}>
              {w.answerInChat}
            </Button>
          )}
        </Card>
      )}

      {steps.length > 0 && <Plan key={row.id} title={w.plan} steps={steps} words={w.plannedWords} />}

      {detail?.lastText && (
        <Card className="tr-block" data-unread={look.key === 'unread'}>
          <div className="tr-block-head">
            <h3>{w.latestReply}</h3>
            {look.key === 'unread' && <Pill tone="done">{w.notRead}</Pill>}
          </div>
          <Prose text={detail.lastText} />
          <Previews items={detail.previews ?? []} artifacts={detail.artifacts} w={w} />
        </Card>
      )}

      {detail?.recap && detail.recap !== detail.lastText && (
        <Card className="tr-block">
          <div className="tr-block-head">
            <h3>{w.result}</h3>
          </div>
          <Prose text={detail.recap} />
        </Card>
      )}

      {(detail?.lastPrompt || detail?.report) && (
        <Card className="tr-block tr-folds">
          {detail?.lastPrompt && (
            <Disclosure summary={w.yourLast}>
              <Prose text={detail.lastPrompt} />
            </Disclosure>
          )}
          {detail?.report && (
            <Disclosure summary={w.lastReport}>
              <Prose text={detail.report} />
            </Disclosure>
          )}
        </Card>
      )}

      {detail && detail.artifacts.length > 0 && (
        <Card className="tr-block">
          <div className="tr-block-head">
            <h3>{w.artifacts}</h3>
          </div>
          <ArtifactList items={detail.artifacts} />
        </Card>
      )}

      {detail && !detail.transcriptFound && <p className="tr-faint tr-note">{w.noTranscript}</p>}
    </div>
  );
}

export type { Prefs };
