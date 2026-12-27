// The Report view: the days on the left, what each chat got done in the middle, and how one chat's
// day went, update by update, on the right.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { SquareArrowOutUpRight } from 'lucide-react';

import { Button, Card, Chip, CopyButton, Skeleton, TextLink } from '@/parts/kit/ui';

import { NavItem } from './nav';
import { Prose, flat } from './prose';
import {
  asText,
  askedOf,
  didOf,
  groupsOf,
  isToday,
  linkName,
  longDay,
  shortDay,
  spanOf,
  sumOf,
  timeOf,
  titleOf,
  useReport,
} from './days';
import type { DayChat } from './types';
import type { Lang, Words } from './words';

/** This many links fit under a card; the open chat shows them all. */
const LINKS = 4;
/** Days in the left column before the earlier ones fold away. */
const DAYS = 10;

export interface ReportView {
  days: ReturnType<typeof useReport>;
  day: string | null;
  /** The day's chats, all of them or one group's. */
  chats: DayChat[];
  all: DayChat[];
  group: string | null;
  chat: DayChat | null;
  setDay: (day: string) => void;
  setGroup: (group: string | null) => void;
  setChat: (id: string | null) => void;
}

/** What the report shows: the newest day until another is picked. On a wide page its first chat is open at once. */
export function useReportView(on: boolean, wide: boolean): ReportView {
  const days = useReport(on);
  const [pickedDay, setDay] = useState<string | null>(null);
  const [pickedGroup, setGroup] = useState<string | null>(null);
  const [pickedChat, setChat] = useState<string | null>(null);

  const shown = days?.find((d) => d.day === pickedDay) ?? days?.[0] ?? null;
  const all = shown?.chats ?? [];
  // A group with no work that day would leave the page empty: show the whole day.
  const group = pickedGroup !== null && all.some((c) => c.group === pickedGroup) ? pickedGroup : null;
  const chats = group === null ? all : all.filter((c) => c.group === group);
  const first = groupsOf(chats)[0]?.chats[0] ?? null;
  return {
    days,
    day: shown?.day ?? null,
    chats,
    all,
    group,
    chat: chats.find((c) => c.id === pickedChat) ?? (wide ? first : null),
    setDay: (day) => {
      setDay(day);
      setChat(null);
    },
    setGroup,
    setChat,
  };
}

const updatesIn = (chats: DayChat[]) => chats.reduce((n, c) => n + c.entries.length, 0);

export function ReportNav({ view, lang, w, now }: { view: ReportView; lang: Lang; w: Words; now: number }) {
  const [earlier, setEarlier] = useState(false);
  const groups = groupsOf(view.all);
  const days = view.days ?? [];
  const shown = earlier ? days : days.slice(0, DAYS);
  return (
    <>
      <p className="tr-label">{w.days}</p>
      <ul className="tr-nav">
        {shown.map((d) => (
          <li key={d.day}>
            <NavItem
              label={shortDay(d.day, now, lang, w)}
              count={d.chats.length}
              current={d.day === view.day}
              onPick={() => view.setDay(d.day)}
            />
          </li>
        ))}
        {shown.length < days.length && (
          <li>
            <NavItem label={w.earlier} count={days.length - shown.length} current={false} onPick={() => setEarlier(true)} />
          </li>
        )}
      </ul>
      {groups.length > 1 && (
        <>
          <p className="tr-label">{w.groups}</p>
          <ul className="tr-nav">
            <li>
              <NavItem label={w.allGroups} count={view.all.length} current={view.group === null} onPick={() => view.setGroup(null)} />
            </li>
            {groups.map((g) => (
              <li key={g.name || '-'}>
                <NavItem
                  label={g.name || w.noGroup}
                  count={g.chats.length}
                  current={view.group === g.name}
                  onPick={() => view.setGroup(g.name)}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** The same choice of day as a row of chips, for a page without the left column. */
export function ReportChips({ view, lang, w, now }: { view: ReportView; lang: Lang; w: Words; now: number }) {
  const row = useRef<HTMLDivElement>(null);
  const at = view.days?.findIndex((d) => d.day === view.day) ?? -1;
  useEffect(() => {
    // Bring the picked day into view, sideways only: the page itself stays where it is.
    const chip = row.current?.children[at] as HTMLElement | undefined;
    if (row.current && chip) row.current.scrollLeft = chip.offsetLeft - (row.current.clientWidth - chip.offsetWidth) / 2;
  }, [at]);
  return (
    <div ref={row} className="tr-chips tr-chips-days" role="group" aria-label={w.days}>
      {(view.days ?? []).map((d) => (
        <Chip key={d.day} picked={d.day === view.day} onClick={() => view.setDay(d.day)}>
          {shortDay(d.day, now, lang, w)} <span className="tr-chip-count">{d.chats.length}</span>
        </Chip>
      ))}
    </div>
  );
}

export function ReportHead({ view, lang, w, now }: { view: ReportView; lang: Lang; w: Words; now: number }) {
  if (!view.day) return <h1>{w.view.report}</h1>;
  const updates = w.updates(updatesIn(view.chats));
  return (
    <>
      <h1>{longDay(view.day, lang)}</h1>
      <p className="tr-sub">
        {w.chats(view.chats.length)} · {isToday(view.day, now) ? w.soFar(updates) : updates}
      </p>
    </>
  );
}

export function CopyReport({ view, lang, w }: { view: ReportView; lang: Lang; w: Words }) {
  if (!view.day) return null;
  return (
    <CopyButton
      variant="primary"
      size="small"
      label={w.copyReport}
      copiedLabel={w.copied}
      text={asText(view.day, view.chats, lang, w)}
    />
  );
}

export function ReportDay({ view, lang, w }: { view: ReportView; lang: Lang; w: Words }) {
  if (view.days === null) {
    return (
      <ul className="tr-cards" aria-busy="true" aria-label={w.reportWaiting}>
        {[0, 1, 2].map((i) => (
          <li key={i}>
            <Card className="tr-work tr-card-bones">
              <Skeleton width="36%" height={16} />
              <Skeleton width="88%" height={12} />
              <Skeleton width="72%" height={12} />
            </Card>
          </li>
        ))}
      </ul>
    );
  }
  if (view.chats.length === 0) return <p className="tr-empty">{w.reportWaiting}</p>;
  const groups = groupsOf(view.chats);
  return (
    <div className="tr-day">
      {groups.map((g) => (
        <section key={g.name || '-'}>
          {groups.length > 1 && <h2 className="tr-day-group">{g.name || w.noGroup}</h2>}
          <ul className="tr-cards">
            {g.chats.map((c) => (
              <li key={c.id}>
                <WorkCard chat={c} lang={lang} w={w} picked={view.chat?.id === c.id} onPick={() => view.setChat(c.id)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function WorkCard(props: { chat: DayChat; lang: Lang; w: Words; picked: boolean; onPick: () => void }) {
  const { chat, lang, w, picked, onPick } = props;
  const { did, open } = sumOf(chat, lang);
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    // A link inside the card keeps its own Enter.
    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    onPick();
  };
  return (
    <Card
      className="tr-card tr-work"
      data-picked={picked}
      role="button"
      tabIndex={0}
      aria-pressed={picked}
      onClick={onPick}
      onKeyDown={keys}
    >
      <div className="tr-work-top">
        <h3 className="tr-card-title">{titleOf(chat, lang, w)}</h3>
        <span className="tr-work-time">
          {spanOf(chat, lang)} · {w.updates(chat.entries.length)}
        </span>
      </div>
      <ul className="tr-did">
        {did.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
      {open && (
        <p className="tr-open">
          <span>{w.stillOpen}</span> {open}
        </p>
      )}
      {chat.links.length > 0 && (
        <p className="tr-work-links">
          {chat.links.slice(0, LINKS).map((l) => (
            <TextLink key={l.url} href={l.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              {linkName(l, w)}
            </TextLink>
          ))}
          {chat.links.length > LINKS && <span className="tr-faint">+{chat.links.length - LINKS}</span>}
        </p>
      )}
    </Card>
  );
}

export function WorkDetail(props: {
  chat: DayChat;
  day: string;
  lang: Lang;
  w: Words;
  inPanel: boolean;
  /** Opens the chat in the app; left out where the page can't, or the chat is gone from the app. */
  onOpen?: () => void;
  opening: boolean;
}) {
  const { chat, day, lang, w, inPanel, onOpen, opening } = props;
  return (
    <div className="tr-detail">
      <Card className="tr-head">
        {!inPanel && <h2 className="tr-head-title">{titleOf(chat, lang, w)}</h2>}
        <p className="tr-head-meta">
          {[longDay(day, lang), chat.group || w.noGroup, chat.archived ? w.inArchive : null].filter(Boolean).join(' · ')}
        </p>
        {chat.links.length > 0 && (
          <ul className="tr-links">
            {chat.links.map((l) => (
              <li key={l.url}>
                <TextLink href={l.url} target="_blank" rel="noreferrer">
                  {linkName(l, w)}
                </TextLink>
              </li>
            ))}
          </ul>
        )}
        {onOpen && (
          <div className="tr-head-keys">
            <Button variant="primary" size="small" busy={opening} busyLabel={w.sending} onClick={onOpen}>
              <SquareArrowOutUpRight />
              {w.openChat}
            </Button>
          </div>
        )}
      </Card>

      <Card className="tr-block">
        <div className="tr-block-head">
          <h3>{w.howItWent}</h3>
          <span className="tr-faint">{w.updates(chat.entries.length)}</span>
        </div>
        <ol className="tr-hours">
          {chat.entries.map((e) => {
            const asked = askedOf(e, lang);
            return (
              <li key={e.id}>
                <time dateTime={e.at}>{timeOf(e.at, lang)}</time>
                <div>
                  {asked && <p className="tr-asked">{flat(asked)}</p>}
                  <Prose text={didOf(e, lang)} />
                </div>
              </li>
            );
          })}
        </ol>
      </Card>
    </div>
  );
}
