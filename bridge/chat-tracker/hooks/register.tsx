import type { Register } from 'claude-code'

import type { Action, ActionResult, Detail, Row, Snapshot, Step } from '../types'
import { pushCloud } from './cloud'
import { addEnglish, translate } from './english'
import { artifactRef, closeShots, openShots, previewsOf, refsOf, takeShots, type Ref } from './previews'
import { appOf, homeOf, nodeOf } from './places'
import { keepProjects } from './projects'
import { keepReport } from './report'
import { readJson, type Dollar } from './shared'

// The chat-tracker mod is the Tracker page's bridge to the app. The page itself is a
// React app built from Collider parts (this repository), served by its own small
// server, which this mod starts. The mod:
//   - reads every chat: list_sessions, each chat's desktop record and transcript tail;
//   - writes what it read to .data/snapshot.json for the page;
//   - runs what the page asks (open, split, archive, unarchive, delete) through the app,
//     whose own approval cards still guard archive and delete;
//   - adds an English version of what a chat wrote in another language (english.ts);
//   - keeps the report of what every chat did, day by day (report.ts);
//   - reads the projects from Notion and finds out which one each chat works on (projects.ts);
//   - has a picture taken of what each reply points at (previews.ts);
//   - copies the board to the private page, if one is set up (cloud.ts);
//   - keeps the page's server running while this session lives.

const PORT = 3484
const URL = `http://localhost:${PORT}`
const KINDS = ['open', 'split', 'archive', 'unarchive', 'delete'] as const
/** An action the page queued while this mod was not running is dropped, not run late. */
const ACTION_TTL = 90_000
/** The page counts the data as live while it is fresher than 45 s: write at least this often. */
const HEARTBEAT = 10_000

// Module state: a reload starts it over, which costs one re-read.
type DeskInfo = {
  cli: string | null
  cwd: string | null
  statusCategory: string | null
  statusDetail: string | null
  needsAction: string | null
  asksUser: boolean
  report: string | null
  artifacts: { url: string; title: string; ref: Ref | null }[]
}
type TranscriptInfo = Pick<Detail, 'steps' | 'intro' | 'wrapped' | 'recap' | 'ask' | 'lastText' | 'lastPrompt'> & {
  /** What the latest reply points at. */
  refs: Ref[]
}

const deskPath = new Map<string, string>()
const deskCache = new Map<string, { mtime: number; info: DeskInfo }>()
const trCache = new Map<string, { path: string; size: number; info: TranscriptInfo | null }>()
let lastScan = 0
let refreshing = false
let claiming = false
let serverUp = false
let serverStartedAt = 0
let last: Snapshot = { rows: [], details: {}, error: null, at: null }
let lastBody = ''
let lastWrite = 0

const MAX_READ = 4 * 1024 * 1024 - 1024
const TAIL_FIRST = 1_500_000
const TAIL_MORE = 6_000_000

// ---------------------------------------------------------------------------
// Small helpers

const clip = (s: string | null | undefined, n: number): string | null => {
  if (!s) return null
  const t = s.trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

/** The person's home folder and the Tracker's, found as the session starts (places.ts). */
let home = ''
let app = ''
const dataDir = () => `${app}/.data`

function mcpText(res: { content: readonly unknown[] }): string {
  return res.content
    .map(b => ((b as { type?: string; text?: string }).type === 'text' ? (b as { text: string }).text : ''))
    .join('\n')
}

// ---------------------------------------------------------------------------
// Reading what each chat left on disk

async function readAll($: Dollar, path: string, size: number): Promise<string> {
  if (size <= MAX_READ) return (await $.fs.read(path)) as string
  let out = ''
  for (let off = 0; off < size; off += MAX_READ) {
    out += (await $.fs.read(path, { offset: off, length: Math.min(MAX_READ, size - off) })) as string
  }
  return out
}

async function readRange($: Dollar, path: string, offset: number, length: number): Promise<string> {
  let out = ''
  for (let off = offset; off < offset + length; off += MAX_READ) {
    out += (await $.fs.read(path, { offset: off, length: Math.min(MAX_READ, offset + length - off) })) as string
  }
  return out
}

async function scanDesk($: Dollar, home: string): Promise<void> {
  lastScan = Date.now()
  const root = `${home}/Library/Application Support/Claude/claude-code-sessions`
  try {
    for (const a of await $.fs.list(root)) {
      if (a.kind !== 'dir') continue
      for (const b of await $.fs.list(`${root}/${a.name}`)) {
        if (b.kind !== 'dir') continue
        for (const f of await $.fs.list(`${root}/${a.name}/${b.name}`)) {
          if (f.kind === 'file' && f.name.startsWith('local_') && f.name.endsWith('.json')) {
            deskPath.set(f.name.slice(0, -5), `${root}/${a.name}/${b.name}/${f.name}`)
          }
        }
      }
    }
  } catch {
    // No desktop records here: the tracker still works from list_sessions.
  }
}

function parseDesk(text: string): DeskInfo | null {
  let d: Record<string, unknown>
  try {
    d = JSON.parse(text) as Record<string, unknown>
  } catch {
    return null
  }
  const pts = (d.postTurnSummary ?? {}) as Record<string, unknown>
  const arts = Array.isArray(d.publishedArtifacts) ? (d.publishedArtifacts as Record<string, unknown>[]) : []
  return {
    cli: (d.lastAssistantCliSessionId as string) || (d.cliSessionId as string) || null,
    cwd: (d.cwd as string) || null,
    statusCategory: (pts.status_category as string) || null,
    statusDetail: clip(pts.status_detail as string, 400),
    needsAction: clip(pts.needs_action as string, 600),
    asksUser: pts.asks_user === true,
    report: clip(d.lastTurnReport as string, 2400),
    artifacts: arts
      .slice()
      .sort((x, y) => Number(y.updatedAt ?? 0) - Number(x.updatedAt ?? 0))
      .slice(0, 5)
      .map(x => {
        const url = String(x.url ?? '')
        const title = String(x.title ?? x.url ?? '')
        return { url, title, ref: artifactRef(url, title, String(x.updatedAt ?? '')) }
      })
      .filter(x => x.url !== ''),
  }
}

function cleanPrompt(raw: string): string | null {
  if (raw.includes('<cross-session-message') || raw.includes('<side-sessions-event')) return null
  const t = raw
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<\/?pasted_content[^>]*>/g, '')
    .trim()
  if (t === '' || t.startsWith('<') || t.startsWith('Caveat:')) return null
  // The summary the app starts a long chat's next part with, not the person's words.
  if (t.startsWith('This session is being continued from a previous conversation')) return null
  // A comment left on an artifact comes with a long note around it: keep what the person wrote.
  if (t.startsWith('[Artifact comment sent to Claude]')) {
    const said = t.match(/=== BEGIN ARTIFACT COMMENT \w+ ===\n([\s\S]*?)\n=== END/)?.[1]
    return said ? said.replace(/^> ?/gm, '').trim() : null
  }
  return t
}

type PlanOp = { seq: number; input: Record<string, unknown> }

function applyPlan(ops: PlanOp[], wrapSeq: number): { steps: Step[]; intro: string | null; wrapped: boolean } {
  let base: PlanOp | undefined
  let baseAt = -1
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i]
    if (op && Array.isArray(op.input.items)) {
      base = op
      baseAt = i
      break
    }
  }
  if (!base) return { steps: [], intro: null, wrapped: false }
  const first = base.input
  let steps: Step[] = (first.items as Record<string, unknown>[]).map(x => ({
    content: String(x.content ?? ''),
    status: (['pending', 'in_progress', 'completed'].includes(String(x.status)) ? x.status : 'pending') as Step['status'],
  }))
  const intro = typeof first.intro === 'string' ? first.intro : null
  const mark = (i: number, status: Step['status']) => {
    steps = steps.map((s, j) => (j === i ? { ...s, status } : s))
  }
  for (const op of ops.slice(baseAt + 1)) {
    const inp = op.input
    if (Array.isArray(inp.items)) continue
    if (inp.advance === true) {
      const cur = steps.findIndex(s => s.status === 'in_progress')
      if (cur >= 0) mark(cur, 'completed')
      const nxt = steps.findIndex(s => s.status === 'pending')
      if (nxt >= 0) mark(nxt, 'in_progress')
    }
    if (Array.isArray(inp.done)) {
      for (const n of inp.done as number[]) mark(n - 1, 'completed')
    }
    if (typeof inp.start === 'number') {
      const at = inp.start - 1
      steps = steps.map((s, i) =>
        i === at ? { ...s, status: 'in_progress' } : s.status === 'in_progress' ? { ...s, status: 'pending' } : s,
      )
    }
  }
  const wrapped = wrapSeq > base.seq
  if (wrapped) steps = steps.map(s => ({ ...s, status: 'completed' }))
  return { steps, intro, wrapped }
}

function parseTranscript(
  text: string,
  fromStart: boolean,
  { cwd, home }: { cwd: string; home: string },
): { info: TranscriptInfo; hasPlan: boolean } {
  const lines = text.split('\n')
  if (!fromStart) lines.shift()
  const ops: PlanOp[] = []
  let wrapSeq = -1
  let recap: string | null = null
  let ask: string | null = null
  let lastText: string | null = null
  let lastPrompt: string | null = null
  // The files a turn sends belong to its reply, which can come before or after them.
  let turn: string[] = []
  let sent: string[] = []
  let seq = 0
  for (const line of lines) {
    if (!/"type":"(user|assistant)"/.test(line)) continue
    let o: Record<string, unknown>
    try {
      o = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (o.isSidechain === true || o.isMeta === true) continue
    const msg = (o.message ?? {}) as Record<string, unknown>
    const content = msg.content
    if (o.type === 'assistant' && Array.isArray(content)) {
      for (const b of content as Record<string, unknown>[]) {
        seq++
        if (b.type === 'tool_use') {
          const name = String(b.name ?? '')
          const input = (b.input ?? {}) as Record<string, unknown>
          if (name.endsWith('ccd_turn__update_plan')) ops.push({ seq, input })
          else if (name.endsWith('ccd_turn__wrap_up')) {
            wrapSeq = seq
            recap = typeof input.recap === 'string' ? input.recap : recap
            ask = typeof input.ask === 'string' ? input.ask : null
          } else if (name === 'SendUserFile' && Array.isArray(input.files)) {
            turn.push(...input.files.map(String))
          }
        } else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '') {
          lastText = b.text
          sent = turn
        }
      }
    } else if (o.type === 'user') {
      let raw: string | null = null
      if (typeof content === 'string') raw = content
      else if (Array.isArray(content)) {
        const blocks = content as Record<string, unknown>[]
        if (!blocks.some(b => b.type === 'tool_result')) {
          raw = blocks.map(b => (b.type === 'text' ? String(b.text ?? '') : '')).join('\n')
        }
      }
      const p = raw === null ? null : cleanPrompt(raw)
      if (p !== null) {
        seq++
        lastPrompt = p
        turn = []
      }
    }
  }
  const plan = applyPlan(ops, wrapSeq)
  return {
    hasPlan: plan.steps.length > 0,
    info: {
      steps: plan.steps,
      intro: plan.intro,
      wrapped: plan.wrapped,
      recap: clip(recap, 900),
      ask: clip(ask, 300),
      lastText: clip(lastText, 2400),
      lastPrompt: clip(lastPrompt, 700),
      refs: refsOf(lastText ?? '', sent, cwd, home),
    },
  }
}

async function loadDetail($: Dollar, home: string, r: Row): Promise<Detail> {
  // The desktop record: status summary, last report, artifacts, transcript id.
  if (!deskPath.has(r.id) && Date.now() - lastScan > 30000) await scanDesk($, home)
  const dp = deskPath.get(r.id)
  let desk = deskCache.get(r.id)
  if (dp) {
    try {
      const st = await $.fs.stat(dp)
      if (!desk || desk.mtime !== st.mtimeMs) {
        const info = parseDesk(await readAll($, dp, st.size))
        if (info) {
          desk = { mtime: st.mtimeMs, info }
          deskCache.set(r.id, desk)
        }
      }
    } catch {
      deskPath.delete(r.id)
    }
  }
  const di = desk?.info

  // The transcript: task list, wrap-up, last prompt and reply.
  const cli = di?.cli ?? r.id.replace(/^local_/, '')
  const cwd = di?.cwd ?? r.cwd
  const tp = `${home}/.claude/projects/${cwd.replace(/[^A-Za-z0-9]/g, '-')}/${cli}.jsonl`
  const from = { cwd, home }
  let tr = trCache.get(r.id)
  try {
    const st = await $.fs.stat(tp)
    if (!tr || tr.path !== tp || tr.size !== st.size) {
      let off = Math.max(0, st.size - TAIL_FIRST)
      let parsed = parseTranscript(
        (await $.fs.read(tp, { offset: off, length: Math.min(MAX_READ, st.size - off) })) as string,
        off === 0,
        from,
      )
      if (!parsed.hasPlan && off > 0) {
        off = Math.max(0, st.size - TAIL_MORE)
        parsed = parseTranscript(await readRange($, tp, off, st.size - off), off === 0, from)
      }
      tr = { path: tp, size: st.size, info: parsed.info }
      trCache.set(r.id, tr)
    }
  } catch {
    tr = { path: tp, size: -1, info: null }
  }
  const ti = tr.info

  return {
    steps: ti?.steps ?? [],
    intro: ti?.intro ?? null,
    wrapped: ti?.wrapped ?? false,
    recap: ti?.recap ?? null,
    ask: ti?.ask ?? null,
    lastText: ti?.lastText ?? null,
    lastPrompt: ti?.lastPrompt ?? null,
    statusCategory: di?.statusCategory ?? null,
    statusDetail: di?.statusDetail ?? null,
    needsAction: di?.needsAction ?? null,
    asksUser: di?.asksUser ?? false,
    report: di?.report ?? null,
    artifacts: (di?.artifacts ?? []).map(({ ref, ...a }) => {
      const shot = ref ? previewsOf([ref])[0]?.shot : undefined
      return shot ? { ...a, shot } : a
    }),
    previews: previewsOf(ti?.refs ?? []),
    transcriptFound: ti !== null,
  }
}

function toRow(x: Record<string, unknown>): Row {
  const g = x.group as { name?: string } | null | undefined
  return {
    id: String(x.sessionId),
    title: String(x.title ?? x.sessionId),
    label: String(x.label ?? ''),
    state: String(x.state ?? (x.isRunning ? 'working' : 'idle')),
    running: x.isRunning === true,
    group: g?.name ?? '',
    at: String(x.lastActivityAt ?? ''),
    pr: typeof x.prNumber === 'number' ? x.prNumber : null,
    prState: typeof x.prState === 'string' ? x.prState : null,
    link: typeof x.link === 'string' ? x.link : null,
    cwd: String(x.cwd ?? ''),
    // The sidebar's nesting first; a session moved to the top level is no longer anyone's child.
    parent:
      typeof x.nestedUnder === 'string'
        ? x.nestedUnder
        : typeof x.parentSessionId === 'string' && x.detached !== true
          ? x.parentSessionId
          : null,
  }
}

/** list_sessions leaves out the chat that asks, which is the one this mod runs in. */
async function ownRow($: Dollar): Promise<Row | null> {
  try {
    const res = await $.mcp.call('ccd_session_mgmt', 'get_session', { session_id: 'self' })
    const x = JSON.parse(mcpText(res)) as Record<string, unknown>
    return !res.isError && typeof x.sessionId === 'string' ? toRow(x) : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// The snapshot the page reads

async function publish($: Dollar, s: Snapshot, force = false): Promise<void> {
  const body = JSON.stringify({ ...s, at: null })
  if (!force && body === lastBody && Date.now() - lastWrite < HEARTBEAT) return
  lastBody = body
  lastWrite = Date.now()
  const dir = dataDir()
  await $.fs.write(`${dir}/snapshot.next.json`, JSON.stringify(s))
  await $.fs.rename(`${dir}/snapshot.next.json`, `${dir}/snapshot.json`)
}

async function refresh($: Dollar, force = false): Promise<void> {
  if (refreshing) return
  refreshing = true
  try {
    const res = await $.mcp.call('ccd_session_mgmt', 'list_sessions', { limit: 100 })
    const body = mcpText(res)
    if (res.isError) throw new Error(body || 'list_sessions failed')
    const rows = (JSON.parse(body) as Record<string, unknown>[]).map(toRow)
    const own = await ownRow($)
    if (own && !rows.some(r => r.id === own.id)) rows.unshift(own)
    const details: Record<string, Detail> = {}
    await openShots($, dataDir())
    for (const r of rows) details[r.id] = await loadDetail($, home, r)
    closeShots()
    try {
      await addEnglish($, dataDir(), rows, details)
    } catch {
      // The board does without: every text stays as the chat wrote it.
    }
    last = { rows, details, error: null, at: new Date().toISOString() }
    await publish($, last, force)
  } catch (err) {
    // Keep the last good chats: the page shows the error and how old they are.
    const msg = err instanceof Error ? err.message : String(err)
    try {
      await publish($, { ...last, error: msg }, true)
    } catch {
      // The data folder is gone: nothing to tell the page through.
    }
  } finally {
    refreshing = false
  }
}

// ---------------------------------------------------------------------------
// What the page asks for

async function perform($: Dollar, a: Action): Promise<Omit<ActionResult, 'id' | 'kind' | 'session' | 'at'>> {
  const row = last.rows.find(r => r.id === a.session)
  const label = row?.label ? { session: row.label } : {}
  try {
    let res: Awaited<ReturnType<Dollar['mcp']['call']>>
    switch (a.kind) {
      case 'open':
        res = await $.mcp.call('ccd_window', 'open_session_in', { session_id: a.session, target: 'focus' })
        if (res.isError) res = await $.mcp.call('ccd_window', 'open_session_in', { session_id: a.session, target: 'split' })
        break
      case 'split':
        res = await $.mcp.call('ccd_window', 'open_session_in', { session_id: a.session, target: 'split' })
        break
      case 'archive':
        res = await $.mcp.call('ccd_session_mgmt', 'archive_session', {
          session_id: a.session,
          ...label,
          reason: 'Archived from the Tracker page',
        })
        break
      case 'unarchive':
        res = await $.mcp.call('ccd_session_mgmt', 'unarchive_session', { session_id: a.session, ...label })
        break
      case 'delete':
        res = await $.mcp.call('ccd_session_mgmt', 'delete_session', {
          session_ids: [a.session],
          reason: 'Deleted from the Tracker page',
        })
        break
    }
    return { state: res.isError ? 'failed' : 'done', ok: !res.isError, text: clip(mcpText(res), 600) ?? '' }
  } catch (err) {
    return { state: 'failed', ok: false, text: err instanceof Error ? err.message : String(err) }
  }
}

async function handle($: Dollar, a: Action): Promise<void> {
  const age = Date.now() - new Date(a.at).getTime()
  const result =
    Number.isNaN(age) || age > ACTION_TTL
      ? { state: 'expired' as const, ok: false, text: 'The tracker mod was not running when this was asked.' }
      : await perform($, a)
  await $.fs.write(
    `${dataDir()}/results/${a.id}.json`,
    JSON.stringify({ id: a.id, kind: a.kind, session: a.session, ...result, at: new Date().toISOString() }),
  )
  if (result.ok && a.kind !== 'open' && a.kind !== 'split') void refresh($, true)
}

/** Claims each queued action by moving it, so it runs once even if two sessions run this mod. */
async function claimActions($: Dollar): Promise<void> {
  if (claiming) return
  claiming = true
  try {
    const dir = dataDir()
    let entries: Awaited<ReturnType<Dollar['fs']['list']>>
    try {
      entries = await $.fs.list(`${dir}/actions`)
    } catch {
      return
    }
    for (const f of entries) {
      if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
      const claimed = `${dir}/done/${f.name}`
      try {
        await $.fs.rename(`${dir}/actions/${f.name}`, claimed)
      } catch {
        continue
      }
      let a: Action
      try {
        a = JSON.parse((await $.fs.read(claimed)) as string) as Action
      } catch {
        continue
      }
      if (
        typeof a.id !== 'string' ||
        !(KINDS as readonly string[]).includes(a.kind) ||
        typeof a.session !== 'string' ||
        !/^local_[A-Za-z0-9-]{8,64}$/.test(a.session)
      ) {
        continue
      }
      void handle($, a)
    }
  } finally {
    claiming = false
  }
}

// ---------------------------------------------------------------------------
// The page's server

/** Starts the page's server, and again if it stopped, at most every 30 s. */
function startServer($: Dollar): void {
  if (serverUp || Date.now() - serverStartedAt < 30_000) return
  serverUp = true
  serverStartedAt = Date.now()
  void (async () => {
    try {
      const node = await nodeOf($)
      if (!node) throw new Error('no Node 22 or newer on this Mac')
      const child = $.process.spawn({
        argv: [node, `${app}/server.mjs`],
        cwd: app,
        env: { TRACKER_PORT: String(PORT) },
      })
      for await (const piece of child) $.ui.log(`tracker server: ${piece.text.trim()}`, { to: 'debug' })
    } catch (err) {
      $.ui.log(`tracker server did not start: ${err instanceof Error ? err.message : String(err)}`, { to: 'debug' })
    } finally {
      serverUp = false
    }
  })()
}

/** What stands between the person and a working page, in words they can act on; null if nothing does. */
async function missing($: Dollar): Promise<string | null> {
  if (!(await $.fs.exists(`${app}/server.mjs`))) {
    return `The Tracker's folder is not at ${app}. Clone it there, or install the mod from the folder it is in: docs/SETUP.md, step 2.`
  }
  if (!(await nodeOf($, true))) {
    return 'The Tracker needs Node 22 or newer, and none was found on this Mac. Install it from https://nodejs.org, then type /tracker again.'
  }
  if (!(await $.fs.exists(`${app}/dist/index.html`))) {
    return `The page is not built yet. Run this in Terminal, then type /tracker again:\n\ncd "${app}" && npm install && npm run build`
  }
  return null
}

/** The jobs that run a script of the Tracker's with Node. */
async function runScripts($: Dollar): Promise<void> {
  const node = await nodeOf($)
  if (!node) return
  void keepReport($, dataDir(), app, node)
  void takeShots($, dataDir(), app, node)
}

// ---------------------------------------------------------------------------
// Hooks

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    home = await homeOf($)
    app = appOf($.plugin.root, home)
    await $.command.register({ name: 'tracker', description: `Where the Tracker page is (${URL})` })
    startServer($)
    void refresh($, true)
    $.clock.every(5000, () => {
      startServer($)
      void refresh($).then(() => {
        void translate($, dataDir())
        void runScripts($)
        void keepProjects($, dataDir(), last)
        return pushCloud($, dataDir(), last)
      })
    })
    $.clock.every(1000, () => {
      void claimActions($)
    })
    return next(e)
  })

  on('command.run', { command: 'tracker' }, async $ => {
    const text = await missing($)
    if (text) return { text }
    // Whatever kept the server down before may be put right by now.
    serverStartedAt = 0
    startServer($)
    void refresh($, true)
    const phone = (await readJson<{ url?: string }>($, `${dataDir()}/cloud.json`))?.url
    const link = phone
      ? `On your phone, signed in to the same Claude account: ${phone}`
      : 'To see it live on your phone, ask in this chat: "Make my phone link, as docs/LINK.md says."'
    return { text: `The Tracker is at ${URL}. Open it in the Browser pane beside the chat.\n\n${link}` }
  })
}
