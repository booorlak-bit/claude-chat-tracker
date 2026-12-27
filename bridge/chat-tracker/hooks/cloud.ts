import type { Book, Prefs, Report, ReportDay, Snapshot } from '../types'
import { readJson, takeLease, type Dollar } from './shared'

// Copies the board to the private page: a claude.ai artifact that only its owner can open, so
// the chats can be read from any browser (docs/LINK.md). It runs only if .data/cloud.json names
// that artifact: { "slug": "…" }. It sends what changed and nothing else, one call at a time,
// with keys, tokens and sign-in links cut out first.

type Op = { op: 'set' | 'delete'; path: string; data?: unknown; ifVersion?: number }

export const SERVER = 'claude-artifacts'
const BOARD = 'board/main'
const PROJECTS = 'board/projects'
/** The least time between two sends. */
const EVERY = 15_000
/** With nothing new to say, the board is still sent this often: the page calls older data not live. */
const HEARTBEAT = 60_000
/** A call that never answers holds the next one back this long. */
const STUCK = 120_000
const MAX_OPS = 40
/** A day of the report is a long document: this many go with one send. */
const MAX_DAYS = 3
/** Pictures are heavy: this many go with one send. */
const MAX_SHOTS = 3
/** The report's days on the page, the newest ones. The Mac's own page has the rest. */
const DAYS = 31
/** A document may hold 256 KiB: a day stays below that. */
const MAX_BYTES = 230_000

/** What the page's database holds, as far as this mod knows: each document's version, and its text before masking. */
const held = new Map<string, { version: number; body: string }>()
/** The report as last read from .data/report.json. */
let report: Report = { days: [] }
let reportAt = -1
let slug: string | null = null
let learned = false
let busySince = 0
let nextAt = 0
let boardAt = 0
let failures = 0

const SECRETS: [RegExp, string][] = [
  [/([?&#](?:sk|t|key|api_?key|token|\w+_token|auth|code|otp|secret|password|pwd|sig|signature|login)=)[^\s&"'\\)<>\]]+/gi, '$1…'],
  [/(:\/\/)[^\s/:@"\\]+:[^\s/@"\\]+@/g, '$1…@'],
  [/\b(?:gh[oprsu]_|github_pat_|glpat-|sk-|xox[a-z]-|ntn_|secret_|npm_|vcp_|AKIA)[A-Za-z0-9_-]{12,}/g, '…'],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g, '…'],
  [/(\bbearer\s+)[\w.~+/=-]{16,}/gi, '$1…'],
  [/((?:password|passcode|пароль|api[ _-]?key|secret|token)`?\s*[:=]\s*`?)(?!…)[^\s"\\,;&`]{6,}/gi, '$1…'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[^"\\]|\\.)*/g, '…'],
]

/** Ids, states and links, which the page needs as they are and which those rules could take for keys. */
const AS_IS = new Set(['id', 'parent', 'at', 'link', 'url', 'cwd', 'state', 'prState', 'status', 'shot', 'tracked', 'untracked', 'linked', 'placed'])

/** What the engine's own rules made of a text, so an unchanged one is not asked about again. */
const masked = new Map<string, string>()

/** Every text in `value` by the engine's own rules for keys, tokens and passwords. */
async function mask($: Dollar, value: unknown): Promise<unknown> {
  if (typeof value === 'string') {
    if (value.length < 12) return value
    let out = masked.get(value)
    if (out === undefined) {
      out = await $.session.redact(value)
      if (masked.size > 5000) masked.clear()
      masked.set(value, out)
    }
    return out
  }
  if (Array.isArray(value)) return Promise.all(value.map(v => mask($, v)))
  if (value !== null && typeof value === 'object') {
    const fields = Object.entries(value).map(async ([k, v]) => [k, AS_IS.has(k) ? v : await mask($, v)] as const)
    return Object.fromEntries(await Promise.all(fields))
  }
  return value
}

/** Sign-in links and what else those rules may miss. Works on JSON text and keeps it whole. */
export function redact(json: string): string {
  return SECRETS.reduce((s, [what, by]) => s.replace(what, by), json)
}

/** Calls the artifact server and returns every JSON line of its answer; the first is the summary. */
export async function ask($: Dollar, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>[]> {
  const res = await $.mcp.call(SERVER, tool, args)
  const text = res.content.map(b => (b as { text?: string }).text ?? '').join('\n')
  if (res.isError) throw new Error(`${tool}: ${text.slice(0, 300)}`)
  const out: Record<string, unknown>[] = []
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue
    try {
      out.push(JSON.parse(line) as Record<string, unknown>)
    } catch {
      // Not a line of JSON.
    }
  }
  return out
}

/** Reads which documents exist and their versions: a write over a document must name its version. */
async function learn($: Dollar, id: string): Promise<void> {
  held.clear()
  for (const path of [BOARD, PROJECTS]) {
    const [doc] = await ask($, 'db_get', { slug: id, path })
    if (doc?.exists === true) held.set(path, { version: Number(doc.version), body: '' })
  }
  for (const collection of ['chats', 'days', 'shots']) {
    let cursor = ''
    for (let page = 0; page < 20; page++) {
      const [summary, ...docs] = await ask($, 'db_list', { slug: id, collection, ...(collection === 'shots' ? { limit: 25 } : {}), ...(cursor ? { cursor } : {}) })
      for (const d of docs) {
        if (typeof d.id === 'string' && typeof d.version === 'number') {
          held.set(`${collection}/${d.id}`, { version: d.version, body: '' })
        }
      }
      cursor = typeof summary?.nextCursor === 'string' ? summary.nextCursor : ''
      if (cursor === '') break
    }
  }
}

const bytesOf = (text: string): number => {
  let n = text.length
  for (let i = 0; i < text.length; i++) n += text.charCodeAt(i) > 0x7ff ? 2 : text.charCodeAt(i) > 0x7f ? 1 : 0
  return n
}

/** The day as it is, or without its least needed texts if it is too long for one document. */
export function fit(d: ReportDay, max = MAX_BYTES): ReportDay {
  const cuts: ((c: ReportDay['chats'][number]) => ReportDay['chats'][number])[] = [
    c => c,
    c => ({ ...c, entries: c.entries.map(({ asked, enAsked, ...e }) => ({ ...e, asked: null })) }),
    c => ({ ...c, entries: c.entries.filter(e => !e.said).map(({ asked, enAsked, ...e }) => ({ ...e, asked: null })) }),
    c => ({ ...c, entries: [] }),
  ]
  const tries = cuts.map(cut => () => ({ ...d, chats: d.chats.map(cut) }))
  for (const make of tries) {
    const day = make()
    if (bytesOf(JSON.stringify(day)) <= max) return day
  }
  return { day: d.day, chats: [] }
}

/** The projects as they are, or without what is finished if they are too long for one document. */
export function fitBook(b: Book, max = MAX_BYTES): Book {
  if (bytesOf(JSON.stringify(b)) <= max) return b
  const open = b.projects.map(p => ({ ...p, tasks: p.tasks.filter(t => t.stage !== 'done' && t.stage !== 'dropped'), docs: [] }))
  const less = { ...b, projects: open }
  return bytesOf(JSON.stringify(less)) <= max ? less : { ...b, projects: open.map(p => ({ ...p, tasks: [] })) }
}

/** The pictures the board shows, the newest chats' first. */
const shotsOn = (snap: Snapshot): string[] => {
  const all = snap.rows.flatMap(r => {
    const d = snap.details[r.id]
    return d ? [...d.previews.map(p => p.shot), ...d.artifacts.map(a => a.shot)] : []
  })
  return [...new Set(all.filter((id): id is string => id !== undefined))]
}

async function readReport($: Dollar, path: string): Promise<void> {
  try {
    const at = (await $.fs.stat(path)).mtimeMs
    if (at === reportAt) return
    report = (await readJson<Report>($, path)) ?? report
    reportAt = at
  } catch {
    // No report yet.
  }
}

export async function pushCloud($: Dollar, dir: string, snap: Snapshot): Promise<void> {
  const now = await $.clock.now()
  if (!snap.at || now < nextAt || (busySince > 0 && now - busySince < STUCK)) return
  busySince = now
  nextAt = now + EVERY
  try {
    const id = (await readJson<{ slug?: string }>($, `${dir}/cloud.json`))?.slug
    if (typeof id !== 'string' || id === '') return
    if (!(await takeLease($, `${dir}/cloud.lease.json`))) {
      learned = false
      return
    }
    if (id !== slug || !learned) {
      await learn($, id)
      slug = id
      learned = true
    }

    const ops: Op[] = []
    const bodies = new Map<string, string>()
    const safe = async (value: unknown) => JSON.parse(redact(JSON.stringify(await mask($, value)))) as object
    const paths = new Set<string>([BOARD])
    for (const r of snap.rows) {
      const d = snap.details[r.id]
      if (!d) continue
      const path = `chats/${r.id}`
      paths.add(path)
      const body = JSON.stringify(d)
      const old = held.get(path)
      if (old?.body === body || ops.length >= MAX_OPS) continue
      bodies.set(path, body)
      ops.push({ op: 'set', path, data: await safe(d), ...(old ? { ifVersion: old.version } : {}) })
    }
    await readReport($, `${dir}/report.json`)
    let sent = 0
    for (const d of report.days.slice(0, DAYS)) {
      const path = `days/${d.day}`
      paths.add(path)
      const body = JSON.stringify(d)
      const old = held.get(path)
      if (old?.body === body || sent >= MAX_DAYS || ops.length >= MAX_OPS) continue
      sent++
      bodies.set(path, body)
      ops.push({ op: 'set', path, data: await safe(fit(d)), ...(old ? { ifVersion: old.version } : {}) })
    }
    let pictures = 0
    for (const shot of shotsOn(snap)) {
      const path = `shots/${shot}`
      paths.add(path)
      if (held.has(path) || pictures >= MAX_SHOTS || ops.length >= MAX_OPS) continue
      try {
        const { base64 } = await $.fs.read(`${dir}/shots/${shot}.jpg`, { as: 'bytes' })
        ops.push({ op: 'set', path, data: { src: `data:image/jpeg;base64,${base64}` } })
        pictures++
      } catch {
        // Replaced a moment ago: the next read of the chats names the new one.
      }
    }
    const book = await readJson<Book>($, `${dir}/projects.json`)
    if (book) {
      paths.add(PROJECTS)
      const body = JSON.stringify(book)
      const old = held.get(PROJECTS)
      if (old?.body !== body && ops.length < MAX_OPS) {
        bodies.set(PROJECTS, body)
        ops.push({ op: 'set', path: PROJECTS, data: await safe(fitBook(book)), ...(old ? { ifVersion: old.version } : {}) })
      }
    }
    for (const [path, old] of held) {
      if (!paths.has(path)) ops.push({ op: 'delete', path, ifVersion: old.version })
    }
    // What does not fit goes with the next send.
    ops.splice(MAX_OPS)

    const prefs = (await readJson<Prefs>($, `${dir}/prefs.json`)) ?? { tracked: [], untracked: [] }
    const all = { rows: snap.rows, prefs, error: snap.error }
    const body = JSON.stringify(all)
    const board = held.get(BOARD)
    if (ops.length > 0 || board?.body !== body || now - boardAt >= HEARTBEAT) {
      bodies.set(BOARD, body)
      ops.push({
        op: 'set',
        path: BOARD,
        data: { ...(await safe(all)), at: snap.at },
        ...(board ? { ifVersion: board.version } : {}),
      })
    }
    if (ops.length === 0) return

    const [answer] = await ask($, 'db_write', { slug: id, ops })
    const results = (answer?.results ?? []) as { version?: number }[]
    ops.forEach((op, i) => {
      if (op.op === 'delete') held.delete(op.path)
      else held.set(op.path, { version: Number(results[i]?.version), body: bodies.get(op.path) ?? '' })
    })
    boardAt = now
    failures = 0
  } catch (err) {
    // Someone else wrote, or the server said to slow down: read the versions again, later each time.
    learned = false
    failures++
    nextAt = now + Math.min(600_000, 15_000 * 2 ** failures)
    $.ui.log(`private page: ${err instanceof Error ? err.message : String(err)}`, { to: 'debug' })
  } finally {
    busySince = 0
  }
}
