// The shapes the chat-tracker mod writes for the Tracker page (src/types.ts in this repository
// reads the same ones). The mod keeps nothing in $.state.

export type StepStatus = 'pending' | 'in_progress' | 'completed'

export type Step = { content: string; status: StepStatus }

/** `shot` is the id of its picture in .data/shots, once there is one. */
export type Artifact = { url: string; title: string; shot?: string }

/** Something the latest reply points at, with its picture. No `url` for an image on the Mac. */
export type Preview = { kind: 'artifact' | 'site' | 'image'; url: string | null; title: string; shot: string }

/** A chat's texts in English: only those it wrote in another language and the mod translated. */
export type DetailEnglish = {
  intro?: string
  recap?: string
  ask?: string
  lastText?: string
  lastPrompt?: string
  statusDetail?: string
  needsAction?: string
  report?: string
  /** One entry per step or artifact; null where its own words are English already. */
  steps?: (string | null)[]
  artifacts?: (string | null)[]
}

/** What the tracker read about one chat from its files. */
export type Detail = {
  steps: Step[]
  intro: string | null
  wrapped: boolean
  recap: string | null
  ask: string | null
  lastText: string | null
  lastPrompt: string | null
  statusCategory: string | null
  statusDetail: string | null
  needsAction: string | null
  asksUser: boolean
  report: string | null
  artifacts: Artifact[]
  /** What the latest reply points at: only what has a picture. */
  previews: Preview[]
  transcriptFound: boolean
  en?: DetailEnglish
}

/** One chat as list_sessions reports it. */
export type Row = {
  id: string
  title: string
  /** The title in English, if it is in another language. */
  enTitle?: string
  label: string
  state: string
  running: boolean
  group: string
  at: string
  pr: number | null
  prState: string | null
  link: string | null
  cwd: string
  /** The chat this one was started from, as the sidebar nests it. */
  parent: string | null
}

export type Snapshot = {
  rows: Row[]
  details: Record<string, Detail>
  error: string | null
  at: string | null
}

/** One piece of work a chat finished: what it was asked, and its own words on what came of it. */
export type Work = {
  id: string
  at: string
  asked: string | null
  did: string
  /** Its closing message, for a turn that ended without a wrap-up. */
  said?: boolean
  enAsked?: string
  enDid?: string
}

/** A chat's day in a few lines, written by a model from its work. */
export type DaySummary = { did: string[]; open: string }

export type DayChat = {
  id: string
  title: string
  enTitle?: string
  group: string
  archived: boolean
  entries: Work[]
  /** Pages it put online and pull requests it opened that day. */
  links: { url: string; title: string | null }[]
  en?: DaySummary
  ru?: DaySummary
}

/** `day` is a date on the Mac that runs the mod: 2026-12-23. */
export type ReportDay = { day: string; chats: DayChat[] }

/** What every chat did, the newest day first. history.mjs collects it, the mod sums it up. */
export type Report = { days: ReportDay[] }

/**
 * How far something in Notion is, whatever its database calls it: not started, going, held up
 * (paused, blocked), finished, or called off.
 */
export type Stage = 'todo' | 'active' | 'stuck' | 'done' | 'dropped'

/** A page a project links to: a task, a document, a meeting. */
export type Linked = {
  id: string
  url: string
  title: string
  /** Its status in Notion's own words, if its database has one. */
  status: string | null
  stage: Stage
  /** A date such as 2026-12-22, for a task that has one. */
  due: string | null
  people: string[]
}

/** One row of a projects database in Notion. */
export type Project = {
  /** The Notion page's id: 32 hex digits. */
  id: string
  /** The link of the database it came from, as it was connected. */
  source: string
  url: string
  title: string
  status: string | null
  stage: Stage
  priority: string | null
  owners: string[]
  start: string | null
  end: string | null
  summary: string | null
  tasks: Linked[]
  /** Its other linked pages, by the name of the property that links them: Docs, Meetings. */
  docs: { name: string; items: Linked[] }[]
}

/** A database the person connected, and how reading it went. */
export type Source = {
  link: string
  title: string
  /** When it was last read whole. */
  at: string | null
  /** Why the last try failed: `no-notion`, `not-a-database`, or Notion's own words. */
  error: string | null
}

/** What the mod writes to .data/projects.json. */
export type Book = {
  sources: Source[]
  projects: Project[]
  /** Which project each chat works on, as the mod found it: chat id to project id. */
  linked: Record<string, string>
}

/** What the page keeps in .data/prefs.json: the tracked list, and which project a chat was put under by hand. */
export type Prefs = {
  tracked: string[]
  untracked: string[]
  /** Chat id to project id; "" is none. It goes before what the mod found. */
  placed?: Record<string, string>
}

export type ActionKind = 'open' | 'split' | 'archive' | 'unarchive' | 'delete'

/** One thing the page asked for, as the page's server queued it. */
export type Action = { id: string; kind: ActionKind; session: string; at: string }

export type ActionResult = {
  id: string
  kind: ActionKind
  session: string
  state: 'done' | 'failed' | 'expired'
  ok: boolean
  text: string
  at: string
}
