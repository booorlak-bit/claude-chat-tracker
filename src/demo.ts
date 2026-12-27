// Sample chats for the public build (`vite build --mode demo`). They are made up: the real
// Tracker reads your own chats through the chat-tracker mod and the local server.

import collider from './demo-shots/collider.jpg';
import contrast from './demo-shots/contrast.jpg';
import pricing from './demo-shots/pricing.jpg';
import type { Book, DayChat, Detail, Linked, Project, ReportDay, Row, Snapshot, Stage, Step, StepStatus } from './types';

export const DEMO = import.meta.env.MODE === 'demo';

/** The pictures the sample replies point at. */
export const DEMO_SHOTS: Record<string, string> = { collider, contrast, pricing };

const MIN = 60_000;

type Spec = {
  title: string;
  enTitle?: string;
  state: Row['state'];
  group: string;
  ago: number;
  folder: string;
  pr?: number;
  prState?: string;
  /** The chat this one was started from: its place in SPECS, counted from 1. */
  parent?: number;
  steps?: [string, StepStatus][];
} & Partial<Omit<Detail, 'steps'>>;

const demoId = (place: number) => `local_demo-${String(place).padStart(4, '0')}`;

const c = 'completed' as const;
const ip = 'in_progress' as const;
const p = 'pending' as const;

const SPECS: Spec[] = [
  {
    title: 'Billing: retry failed webhooks',
    state: 'needs_input',
    group: 'Projects',
    ago: 9 * MIN,
    folder: 'billing',
    pr: 412,
    prState: 'open',
    steps: [
      ['Find where webhooks fail today', c],
      ['Add a retry queue with backoff', c],
      ['Cover the queue with tests', c],
      ['Open the pull request', c],
      ['Pick the retry limit', ip],
    ],
    intro: 'Adding retries to outgoing webhooks so one timeout no longer loses an event.',
    ask: 'Retry a failed webhook 3 times or 5 before it alerts the team?',
    asksUser: true,
    lastPrompt: 'Failed webhooks should retry before anyone gets paged.',
    lastText:
      'The retry queue is in place and the tests pass.\n\n- **3 retries**: alerts after about 4 minutes, a little more noise.\n- **5 retries**: alerts after about 30 minutes, fewer false alarms.\n\nWhich limit should it use?',
  },
  {
    title: 'Flaky checkout end-to-end test',
    parent: 1,
    state: 'failed',
    group: 'Ops',
    ago: 41 * MIN,
    folder: 'web-app',
    pr: 398,
    prState: 'open',
    steps: [
      ['Run the checkout test 20 times', c],
      ['Find which step times out', ip],
      ['Fix the wait and run it again', p],
    ],
    statusDetail: 'The run stopped: the test browser lost its session halfway through checkout.',
    lastPrompt: 'Why does the checkout test fail one run in five?',
    lastText: 'It failed 4 of 20 runs, always on the payment step. The last run stopped before I could read the trace.',
  },
  {
    title: 'Pricing page copy pass',
    parent: 5,
    state: 'unread',
    group: 'Projects',
    ago: 23 * MIN,
    folder: 'web-app',
    steps: [
      ['Read the current pricing page', c],
      ['Rewrite the three plan cards', c],
      ['Answer the top support questions in the FAQ', c],
      ['Check the copy on a phone', c],
    ],
    wrapped: true,
    recap:
      'The pricing copy is rewritten for all three plans: one-line headlines, one benefit per line, and an FAQ that answers the two questions support gets most. Nothing is published yet.',
    lastPrompt: 'Make the pricing page shorter and clearer.',
    lastText:
      'Rewrote the pricing page copy.\n\n- **Plan cards**: one headline each, the three benefits that matter, no feature soup.\n- **FAQ**: now answers *Can I switch plans?* and *What happens when the trial ends?*\n\nThe draft is in `copy/pricing.md`, and `pricing.png` shows it on the page.',
    previews: [{ kind: 'image', url: null, title: 'pricing.png', shot: 'pricing' }],
  },
  {
    title: 'Dark theme contrast in the tokens',
    parent: 7,
    state: 'unread',
    group: 'Design system',
    ago: 52 * MIN,
    folder: 'design-system',
    pr: 377,
    prState: 'open',
    steps: [
      ['Measure every text token on dark surfaces', c],
      ['Lighten the grays that fail', c],
      ['Update the token docs', c],
      ['Open the pull request', c],
    ],
    wrapped: true,
    recap: 'Every text token now passes 4.5:1 on dark surfaces. Two muted grays went one step lighter; nothing else moved.',
    lastPrompt: 'Check the dark theme for contrast problems.',
    lastText:
      'All text tokens pass **4.5:1** on `surface` and `page` now.\n\n- `text-muted` and `text-faint` went one step lighter.\n- The docs show the new ratios next to each token.\n\nSee them in use on https://collider-ui.vercel.app, and before and after in `contrast.png`.',
    previews: [
      { kind: 'site', url: 'https://collider-ui.vercel.app', title: 'Collider UI', shot: 'collider' },
      { kind: 'image', url: null, title: 'contrast.png', shot: 'contrast' },
    ],
    artifacts: [{ url: 'https://collider-ui.vercel.app', title: 'Collider UI · the parts this page is built from', shot: 'collider' }],
  },
  {
    title: 'Onboarding checklist redesign',
    state: 'working',
    group: 'Projects',
    ago: 2 * MIN,
    folder: 'web-app',
    steps: [
      ['Read the current onboarding flow', c],
      ['List where people drop off', c],
      ['Sketch the new checklist', c],
      ['Build the checklist in the app', ip],
      ['Check it at phone width', p],
      ['Write up what changed', p],
    ],
    intro: 'Rebuilding onboarding as a checklist people can finish in three minutes.',
    lastPrompt: 'Redo onboarding as a short checklist. Most people quit at the team invite step.',
    lastText: 'Half the drop-off is at the team invite, so it moves to the end and becomes optional.',
  },
  {
    title: 'Search ranking experiment',
    parent: 3,
    state: 'working',
    group: 'Projects',
    ago: 1 * MIN,
    folder: 'search',
    steps: [
      ['Add a recency boost behind a flag', c],
      ['Replay last week’s queries', ip],
      ['Compare clicks with and without it', p],
      ['Write the result', p],
    ],
    intro: 'Trying a recency boost on search results and measuring clicks.',
    lastPrompt: 'Do newer posts rank too low in search?',
  },
  {
    title: 'Icon set audit',
    state: 'idle',
    group: 'Design system',
    ago: 3 * 60 * MIN,
    folder: 'design-system',
    pr: 366,
    prState: 'merged',
    steps: [
      ['List every icon in use', c],
      ['Check strokes and corners', c],
      ['Redraw the uneven ones', c],
      ['Remove duplicates', c],
      ['Merge the pull request', c],
    ],
    wrapped: true,
    recap: 'All 212 icons are checked: 14 with uneven strokes are redrawn and 6 duplicates are gone. The pull request is merged.',
    lastText: 'Done: 14 redrawn, 6 removed, merged.',
  },
  {
    title: 'Changelog for 2.3',
    parent: 5,
    state: 'idle',
    group: 'Ideas',
    ago: 2 * 24 * 60 * MIN,
    folder: 'web-app',
    lastPrompt: 'Collect what shipped since 2.2 into a changelog draft.',
    lastText: 'Started a list of 18 changes. It waits for the release date before it is finished.',
  },
  // A chat held in Russian, with the English the mod adds to it.
  {
    title: 'Тексты для писем о продлении',
    enTitle: 'Copy for the renewal emails',
    state: 'idle',
    group: 'Projects',
    ago: 4 * 60 * MIN,
    folder: 'billing',
    steps: [
      ['Собрать все письма о продлении', c],
      ['Переписать три самых длинных', c],
      ['Проверить их в почте на телефоне', c],
    ],
    wrapped: true,
    recap: 'Три письма о продлении стали вдвое короче, и в каждом теперь одна кнопка. Клиентам ещё ничего не отправлено.',
    lastPrompt: 'Сделай письма о продлении короче, их никто не дочитывает.',
    lastText:
      'Переписал три письма.\n\n- **За неделю:** дата, сумма и одна кнопка.\n- **В день оплаты:** только чек.\n- **Если оплата не прошла:** что случилось и как исправить.',
    en: {
      steps: ['Collect every renewal email', 'Rewrite the three longest', 'Check them in a phone mail app'],
      recap: 'Three renewal emails are half as long, and each now has one button. Nothing has gone out to customers yet.',
      lastPrompt: 'Make the renewal emails shorter, nobody reads them to the end.',
      lastText:
        'Rewrote three emails.\n\n- **A week before:** the date, the amount and one button.\n- **On the day of payment:** just the receipt.\n- **If the payment fails:** what happened and how to fix it.',
    },
  },
];

function detailOf(s: Spec): Detail {
  const steps: Step[] = (s.steps ?? []).map(([content, status]) => ({ content, status }));
  return {
    steps,
    intro: s.intro ?? null,
    wrapped: s.wrapped ?? false,
    recap: s.recap ?? null,
    ask: s.ask ?? null,
    lastText: s.lastText ?? null,
    lastPrompt: s.lastPrompt ?? null,
    statusCategory: null,
    statusDetail: s.statusDetail ?? null,
    needsAction: s.ask ?? null,
    asksUser: s.asksUser ?? false,
    report: null,
    artifacts: s.artifacts ?? [],
    previews: s.previews ?? [],
    transcriptFound: true,
    ...(s.en ? { en: s.en } : {}),
  };
}

type DaySpec = {
  /** Its place in SPECS, counted from 1. */
  chat: number;
  did: string[];
  open?: string;
  /** When, what was asked, what came of it. */
  work: [string, string | null, string][];
  links?: DayChat['links'];
};

/** Today, yesterday and the day before. */
const DAYS: DaySpec[][] = [
  [
    {
      chat: 1,
      did: ['Added a retry queue for failed webhooks, so one timeout no longer loses an event.', 'Opened the pull request with tests for the queue.'],
      open: 'The retry limit: 3 tries or 5 before the team is alerted.',
      work: [
        ['09:20', 'Failed webhooks should retry before anyone gets paged.', 'Webhooks fail on any timeout over 5 seconds, and the event is lost. A queue with growing pauses would catch 9 of 10.'],
        ['11:05', null, 'The retry queue is in place and covered by tests. The pull request is open.'],
        ['11:40', 'What does the limit change?', 'With 3 tries the alert comes after about 4 minutes, with 5 after about 30. The choice is yours.'],
      ],
      links: [{ url: 'https://github.com/acme/billing/pull/412', title: null }],
    },
    {
      chat: 3,
      did: ['Rewrote the three plan cards: one headline each and only the benefits that matter.', 'Added an FAQ that answers the two questions support gets most.'],
      open: 'The new copy waits to be read before it goes live.',
      work: [
        ['10:12', 'Make the pricing page shorter and clearer.', 'The plan cards are rewritten, with one headline and three benefits each.'],
        ['10:48', 'Add the top support questions.', 'The FAQ covers switching plans and what happens after the trial. Nothing is published yet.'],
      ],
    },
    {
      chat: 9,
      did: ['Cut three renewal emails to half their length, with one button in each.'],
      work: [['13:30', 'Make the renewal emails shorter, nobody reads them to the end.', 'Three renewal emails are half as long, and each has one button. Nothing has gone out to customers yet.']],
    },
  ],
  [
    {
      chat: 4,
      did: ['Raised the contrast of two muted greys, so every text color now passes on dark surfaces.', 'Added the new ratios to the token docs.'],
      work: [
        ['14:02', 'Check the dark theme for contrast problems.', 'Two muted greys fail on dark surfaces. Everything else passes.'],
        ['15:26', 'Fix them.', 'Both greys went one step lighter, and all text passes 4.5:1. The docs show the ratios.'],
      ],
      links: [{ url: 'https://collider-ui.vercel.app', title: 'Collider UI' }],
    },
    {
      chat: 5,
      did: ['Found that half of the people who quit onboarding do so at the team invite.', 'Sketched a checklist with the invite at the end, as an optional step.'],
      open: 'The checklist is not built in the app yet.',
      work: [
        ['10:15', 'Redo onboarding as a short checklist.', 'Half the drop-off is at the team invite. It moves to the end and becomes optional.'],
        ['16:40', null, 'The new checklist is sketched for desktop and phone.'],
      ],
    },
  ],
  [
    {
      chat: 7,
      did: ['Checked all 212 icons: 14 uneven ones are redrawn and 6 duplicates are gone.'],
      work: [['17:10', 'Audit the icon set.', 'All 212 icons are checked. 14 are redrawn, 6 duplicates are removed, and the pull request is merged.']],
      links: [{ url: 'https://github.com/acme/design-system/pull/366', title: null }],
    },
    {
      chat: 8,
      did: ['Collected 18 changes since 2.2 into a changelog draft.'],
      open: 'The draft waits for the release date.',
      work: [['12:20', 'Collect what shipped since 2.2 into a changelog draft.', 'The draft lists 18 changes. It waits for the release date.']],
    },
  ],
];

/** The sample report, dated from `now`. */
export function demoReport(now: number): ReportDay[] {
  return DAYS.map((chats, ago) => {
    const date = new Date(now);
    date.setDate(date.getDate() - ago);
    const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    return {
      day,
      chats: chats.map((c) => {
        const spec = SPECS[c.chat - 1];
        return {
          id: demoId(c.chat),
          title: spec?.title ?? '',
          ...(spec?.enTitle ? { enTitle: spec.enTitle } : {}),
          group: spec?.group ?? '',
          archived: false,
          entries: c.work.map(([time, asked, did], i) => ({ id: `${c.chat}-${i}`, at: new Date(`${day}T${time}:00`).toISOString(), asked, did })),
          links: c.links ?? [],
          en: { did: c.did, open: c.open ?? '' },
        };
      }),
    };
  });
}

type TaskSpec = [title: string, status: string, stage: Stage, dueInDays?: number, who?: string];
const NOTION = 'https://www.notion.so/';

const PROJECTS: (Pick<Project, 'title' | 'status' | 'stage' | 'priority' | 'owners' | 'summary'> & {
  from: number;
  to?: number;
  tasks: TaskSpec[];
  docs: string[];
  /** The chats that work on it: their places in SPECS. */
  chats: number[];
})[] = [
  {
    title: 'Reliable billing',
    status: 'In progress',
    stage: 'active',
    priority: 'High',
    owners: ['Ana Reyes'],
    summary: 'No event is lost and nobody is paged for a timeout that fixes itself.',
    from: -20,
    to: 25,
    tasks: [
      ['Retry queue for failed webhooks', 'In review', 'active', 1],
      ['Decide the retry limit', 'Blocked', 'stuck', -1],
      ['Fix the flaky checkout test', 'Todo', 'todo', 4, 'Tom Berg'],
      ['Alert on a growing queue', 'Todo', 'todo', 9],
      ['Map where events are lost today', 'Done', 'done', -12],
      ['Log every failed delivery', 'Done', 'done', -8],
    ],
    docs: ['Billing reliability: brief', 'How webhooks fail today', 'Alert rules'],
    chats: [1, 2],
  },
  {
    title: 'Shorter onboarding',
    status: 'In progress',
    stage: 'active',
    priority: 'Medium',
    owners: ['Ana Reyes'],
    summary: 'A new team gets to its first result in ten minutes, without a call.',
    from: -9,
    tasks: [
      ['Checklist with the invite at the end', 'In progress', 'active', 3],
      ['New pricing copy', 'In review', 'active', 0],
      ['Measure the drop-off per step', 'Backlog', 'todo'],
      ['Interview five people who quit', 'Done', 'done', -4],
    ],
    docs: ['Onboarding: brief', 'Interview notes'],
    chats: [5, 3],
  },
  {
    title: 'One design system',
    status: 'Paused',
    stage: 'stuck',
    priority: 'Low',
    owners: ['Tom Berg'],
    summary: 'Every product screen is built from the same tokens and parts.',
    from: -40,
    tasks: [
      ['Move the web app to the new tokens', 'Backlog', 'todo'],
      ['Audit the icon set', 'Done', 'done', -6],
      ['Raise contrast in the dark theme', 'Done', 'done', -2],
    ],
    docs: ['Token guide'],
    chats: [4, 7],
  },
];

/** The sample projects, dated from `now`. */
export function demoBook(now: number): Book {
  const day = (ago: number) => new Date(now + ago * 24 * 60 * MIN).toISOString().slice(0, 10);
  const page = (project: number, place: number) => (project * 1000 + place).toString(16).padStart(32, '0');
  const linked: Book['linked'] = {};
  const projects = PROJECTS.map(({ from, to, tasks, docs, chats, ...p }, i): Project => {
    const id = page(i + 1, 0);
    for (const chat of chats) linked[demoId(chat)] = id;
    const link = (title: string, at: number, more: Partial<Linked> = {}): Linked => ({
      id: page(i + 1, at),
      url: NOTION,
      title,
      status: null,
      stage: 'todo',
      due: null,
      people: [],
      ...more,
    });
    return {
      ...p,
      id,
      source: NOTION,
      url: NOTION,
      start: day(from),
      end: to === undefined ? null : day(to),
      tasks: tasks.map(([title, status, stage, due, who], n) =>
        link(title, n + 1, { status, stage, due: due === undefined ? null : day(due), people: who ? [who] : p.owners }),
      ),
      docs: [{ name: 'Docs', items: docs.map((title, n) => link(title, n + 100)) }],
    };
  });
  return { sources: [{ link: NOTION, title: 'Projects', at: new Date(now).toISOString(), error: null }], projects, linked };
}

/** The sample chats, timed from `now` so their ages read naturally. */
export function demoSnapshot(now: number): Snapshot {
  const rows: Row[] = [];
  const details: Record<string, Detail> = {};
  SPECS.forEach((s, i) => {
    const id = demoId(i + 1);
    rows.push({
      id,
      title: s.title,
      ...(s.enTitle ? { enTitle: s.enTitle } : {}),
      label: s.title,
      state: s.state,
      running: s.state === 'working',
      group: s.group,
      at: new Date(now - s.ago).toISOString(),
      pr: s.pr ?? null,
      prState: s.prState ?? null,
      link: null,
      cwd: `/demo/${s.folder}`,
      parent: s.parent ? demoId(s.parent) : null,
    });
    details[id] = detailOf(s);
  });
  return { rows, details, error: null, at: new Date(now).toISOString() };
}
