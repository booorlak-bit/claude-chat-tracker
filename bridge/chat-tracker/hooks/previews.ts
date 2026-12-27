import type { Preview } from '../types'
import { ask, redact, SERVER } from './cloud'
import { keyOf } from './english'
import { readJson, takeLease, type Dollar } from './shared'

// Finds what a reply points at (Claude artifacts, sites, images) and has a picture of each taken,
// so the page shows it under the text. shots.mjs takes the pictures, with a browser that has no
// window and is signed in nowhere. An artifact's files come through the Claude connection of this
// chat, so a private one has a picture too. Everything stays in .data/shots.

/** Something a chat points at. `stamp` changes when it is worth another look. */
export type Ref = {
  kind: Preview['kind']
  key: string
  /** A link, or the path of an image on this Mac. */
  target: string
  hash: string
  title: string
  stamp: string
  /** The list of artifacts waits behind the replies. */
  rank: number
}

/** The picture of one thing, as .data/shots/index.json keeps it. No id: it never had one. */
type Shot = {
  id?: string
  title: string
  /** The replies it was looked at for. */
  seen: string[]
  version?: string
  at: number
  tries: number
  /** Why the last look brought no picture. */
  why?: string
}

const MAX_REFS = 6
const BATCH = 6
/** The least time between two looks at the same thing. */
const AGAIN = 60_000
const MAX_TRIES = 3
const TIMEOUT = 180_000
const TIDY = 10 * 60_000
/** A picture nothing on the board points at any more is dropped after this long. */
const KEEP = 24 * 3600_000
/** An artifact's files: as many in one call as the server gives, and no more than this in all. */
const MAX_PATHS = 32
const MAX_CALL = 3_500_000
const MAX_PAGE = 12_000_000
const MAX_FILE = 1_000_000

/** Sites that show a stranger only a sign-in page, so a picture would say nothing. */
const BEHIND_SIGN_IN =
  /(^|\.)(github\.com|notion\.(so|com)|slack\.com|figma\.com|linear\.app|vercel\.com|claude\.(ai|com)|(docs|drive|mail|calendar|accounts)\.google\.com)$/
/** Links that may do something when opened, not only show it. The browser never opens these. */
const DOES_SOMETHING =
  /(^|[/?&=._#-])(api|log-?in|sign-?(in|up|out)|log-?out|o?auth2?|sso|magic|verify|confirm|unsubscribe|subscribe|invit(e|ation)|reset|callback|approve|accept|delete|token)([/?&=._#-]|$)/i
const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif)$/i
const ARTIFACT = /^https:\/\/claude\.ai\/(?:code\/)?artifacts?\/([A-Za-z0-9-]{16,40})(?:\?[^#]*)?(#[A-Za-z0-9-]{1,80})?$/

const shots = new Map<string, Shot>()
/** What the board points at now, and the same list while it is being put together. */
let wanted: Ref[] = []
let listing: Ref[] = []
let fileAt = -1
let busy = false
let nextAt = 0
let tidyAt = 0

// ---------------------------------------------------------------------------
// What a reply points at

/** A link in parts; null for anything else, and for one that carries a name and a password. */
function partsOf(link: string): { host: string; path: string; rest: string } | null {
  const [, host = '', path = '', rest = ''] = link.match(/^https?:\/\/([^/?#@\s]+)(\/[^?#\s]*)?([?#]\S*)?$/i) ?? []
  return host === '' ? null : { host: host.toLowerCase(), path, rest }
}

/** True for a link the browser may open: a page anyone can see, or a local server of the person's. */
export function mayOpen(link: string): boolean {
  const parts = partsOf(link)
  if (!parts || redact(link) !== link || DOES_SOMETHING.test(parts.path + parts.rest)) return false
  const name = parts.host.replace(/:\d+$/, '')
  if (name === 'localhost' || name === '127.0.0.1') return true
  const inside = !name.includes('.') || /^[\d.]+$|[:[\]]/.test(name) || /\.(local|localhost|internal|lan|test|arpa)$/.test(name)
  return !inside && !BEHIND_SIGN_IN.test(name)
}

/** The full path of a file a chat named, seen from the folder it works in. */
function pathOf(name: string, cwd: string, home: string): string | null {
  let path = name.replace(/^file:\/\//, '').replace(/:\d+$/, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    // Not encoded: a name with a plain % in it.
  }
  if (path.startsWith('~/')) path = home + path.slice(1)
  if (!path.startsWith('/')) path = `${cwd}/${path.replace(/^\.\//, '')}`
  return path.split('/').includes('..') ? null : path
}

function refOf(target: string, title: string, stamp: string, cwd: string, home: string): Ref | null {
  const named = { title: title.trim(), stamp, rank: 0, hash: '' }
  if (/^https?:\/\//.test(target)) {
    const [, id, hash = ''] = target.match(ARTIFACT) ?? []
    if (id) return { ...named, kind: 'artifact', key: `artifact:${id}${hash}`, target: `https://claude.ai/artifact/${id}${hash}`, hash }
    if (!mayOpen(target)) return null
    return { ...named, kind: IMAGE.test(partsOf(target)?.path ?? '') ? 'image' : 'site', key: target, target }
  }
  const path = IMAGE.test(target.replace(/:\d+$/, '')) ? pathOf(target, cwd, home) : null
  return path ? { ...named, kind: 'image', key: path, target: path } : null
}

/** Everything a reply points at, in its order, then the images it sent beside the text. */
export function refsOf(text: string, sent: string[], cwd: string, home: string): Ref[] {
  const stamp = keyOf(text)
  const found = new Map<string, Ref>()
  const add = (target: string, title = '') => {
    const ref = refOf(target, title, stamp, cwd, home)
    if (ref && !found.has(ref.key) && found.size < MAX_REFS) found.set(ref.key, ref)
  }
  const plain = text.replace(/```[\s\S]*?```/g, ' ')
  const pattern = /\[([^\]\n]*)\]\(<?([^)\s>]+)>?\)|`([^`\n]+)`|(https?:\/\/[^\s<>"'`|\\^{}\])]+)|((?:~|\.)?\/[^\s"'`<>()[\]]+\.(?:png|jpe?g|gif|webp|svg|avif))\b/gi
  for (const [, label, link, code, bare, file] of plain.matchAll(pattern)) {
    if (link) add(link, label)
    else if (code) add(code.trim())
    else if (bare) add(bare.replace(/[.,;:!?*_»”’…]+$/, ''))
    else if (file) add(file)
  }
  for (const file of sent) add(file)
  return [...found.values()]
}

/** An artifact from the app's list of what a chat put online. */
export function artifactRef(url: string, title: string, updatedAt: string): Ref | null {
  const ref = refOf(url, title, updatedAt, '', '')
  return ref?.kind === 'artifact' ? { ...ref, rank: 1 } : null
}

// ---------------------------------------------------------------------------
// What the page gets

/** Reads the kept pictures, and starts the list of what the board points at over. */
export async function openShots($: Dollar, dir: string): Promise<void> {
  listing = []
  // While pictures are being taken, what is known here is newer than the file.
  if (busy) return
  const path = `${dir}/shots/index.json`
  const at = await $.fs.stat(path).then(st => st.mtimeMs, () => 0)
  if (at === fileAt) return
  const kept = at === 0 ? {} : ((await readJson<Record<string, Shot>>($, path)) ?? {})
  if (busy) return
  fileAt = at
  shots.clear()
  for (const [key, shot] of Object.entries(kept)) {
    if (Array.isArray(shot?.seen)) shots.set(key, shot)
  }
}

/** The list is whole: from now on, what is missing on it can be looked at. */
export function closeShots(): void {
  wanted = listing
}

const hostOf = (link: string) => (partsOf(link)?.host ?? link).replace(/^www\./, '')
const nameOf = (path: string) => path.split('/').pop() ?? path

/** The things with a picture, for the page. The ones without are noted, for takeShots. */
export function previewsOf(refs: Ref[]): Preview[] {
  listing.push(...refs)
  return refs.flatMap(ref => {
    const shot = shots.get(ref.key)
    if (!shot?.id) return []
    const local = !/^https?:/.test(ref.target)
    const title = shot.title || ref.title || (ref.kind === 'image' ? nameOf(ref.target) : hostOf(ref.target))
    // The path of a file says nothing on another machine, where the private page may be open.
    return [{ kind: ref.kind, url: local ? null : ref.target, title, shot: shot.id }]
  })
}

// ---------------------------------------------------------------------------
// Taking the pictures

/** Something that will not come right by itself: no use in trying again. */
class Never extends Error {}

type Job = { id: string; site?: string; image?: string; page?: { dir: string; hash: string } }
type File = { path: string; size: number; content_type: string; ref?: string; of_type?: boolean }

/** The files a page needs to draw itself, the most needed first, as long as they fit. */
function needed(files: File[]): File[] {
  const order = [/^index\.html$/, /\.html$/, /\.css$/, /\.(m?js|jsx)$/, /\.(json|csv|svg)$/, /\.(woff2?|ttf|otf)$/, /\.(png|jpe?g|gif|webp|avif)$/, /\.wasm$/]
  const rank = (f: File) => order.findIndex(o => o.test(f.path))
  let total = 0
  return files
    .filter(f => !f.ref && rank(f) >= 0 && (rank(f) < 5 || (f.size ?? 0) <= MAX_FILE))
    .sort((a, b) => rank(a) - rank(b))
    .filter(f => (total += f.size ?? 0) <= MAX_PAGE)
}

/** Groups of files that one call can bring. */
export function packs(files: File[]): string[][] {
  const out: string[][] = []
  let bytes = Infinity
  for (const f of files) {
    const size = f.size ?? 0
    if (bytes + size > MAX_CALL || (out.at(-1)?.length ?? 0) >= MAX_PATHS) {
      out.push([])
      bytes = 0
    }
    out.at(-1)?.push(f.path)
    bytes += size
  }
  return out
}

/** What draws a board of a canvas. Every canvas has it, but the list of files names it apart. */
const BOARDS: File = { path: 'artifact-type/dc-runtime.js', size: 250_000, content_type: 'text/javascript' }

/**
 * The files to open an artifact with. The page of a deck or a canvas works only on claude.ai, so
 * those come without it: shots.mjs draws their content itself.
 */
export function pageFiles(all: File[]): File[] {
  const has = (path: string) => all.some(f => f.path === path)
  if (!has('index.html')) throw new Never('It has no page of its own')
  if (!all.some(f => f.path === 'index.html' && f.of_type)) return needed(all)
  const own = all.filter(f => !f.of_type)
  if (has('project/canvas.json')) return [BOARDS, ...needed(own)]
  if (has('project/deck.json')) return needed(own)
  throw new Never('Its page works only on claude.ai')
}

/** Saves an artifact's files in `to`, for shots.mjs to open. */
async function savePage($: Dollar, slug: string, to: string): Promise<void> {
  const [list] = await ask($, 'list_files', { slug })
  const files = pageFiles((list?.files ?? []) as File[])
  let saved = 0
  for (const paths of packs(files)) {
    const res = await $.mcp.call(SERVER, 'read_file', { slug, paths })
    if (res.isError) throw new Error(res.content.map(b => b.text ?? '').join(' ').slice(0, 200))
    let last = ''
    for (const block of res.content) {
      const file = { ...block, ...(block.resource as object | undefined) } as { uri?: string; blob?: string; text?: string; data?: string }
      // The engine saves the files itself more often than not, and hands over lines that say where.
      const line = file.uri ? '' : (file.text ?? '')
      last = file.uri ?? line.match(/^\[Resource from [^\]]* at (artifact:\/\/[^\]]+)\]/)?.[1] ?? last
      const name = last.match(/^artifact:\/\/[^/]+\/([^?#]+)$/)?.[1]
      const path = name ? decodeURIComponent(name) : ''
      if (path === '' || path.split('/').includes('..')) continue
      const from = line.match(/(?:saved to |^\[Image: source: )(\/.+?)\]?\s*$/)?.[1]
      const base64 = file.blob ?? (file.uri ? file.data : undefined)
      if (from?.endsWith(`/${path}`)) await $.fs.copy(from, `${to}/${path}`)
      else if (base64 !== undefined) await $.fs.write(`${to}/${path}`, { base64 })
      else if (file.uri && file.text !== undefined) await $.fs.write(`${to}/${path}`, file.text)
      else continue
      saved++
    }
  }
  if (saved === 0) throw new Error('Its files did not come')
}

/** What has to be done for one picture; null if the one there is still says it. */
async function jobOf($: Dollar, ref: Ref, out: string, now: number): Promise<{ job: Job; title: string; version?: string } | null> {
  const old = shots.get(ref.key)
  const id = keyOf(`${ref.key} ${now}`)
  if (ref.kind === 'artifact') {
    const [about] = await ask($, 'get_artifact', { slug: ref.target.replace(/#.*$/, '') })
    const { slug, version, title } = (about ?? {}) as { slug?: string; version?: string; title?: string }
    if (!slug) throw new Error('No such artifact')
    if (old?.id && old.version === version) return null
    const dir = `${out}/tmp/${id}`
    await savePage($, slug, dir)
    return { job: { id, page: { dir, hash: ref.hash } }, title: title ?? '', version }
  }
  if (ref.kind === 'site') return { job: { id, site: ref.target }, title: '' }
  if (/^https?:/.test(ref.target)) return { job: { id, image: ref.target }, title: '' }
  let version: string
  try {
    const st = await $.fs.stat(ref.target)
    version = `${st.mtimeMs}`
    if (st.kind !== 'file') throw new Never('Not a file')
  } catch {
    throw new Never('No such file')
  }
  return old?.id && old.version === version ? null : { job: { id, image: ref.target }, title: '', version }
}

function isDue(ref: Ref, now: number): boolean {
  const shot = shots.get(ref.key)
  if (!shot) return true
  return !shot.seen.includes(ref.stamp) && now - shot.at >= AGAIN * 4 ** shot.tries
}

/** What came of a look: a picture, nothing new, or a reason why there is none. */
function note(ref: Ref, now: number, got: { id?: string; title?: string; version?: string; why?: string; never?: boolean }): void {
  const old = shots.get(ref.key) ?? { title: '', seen: [], at: 0, tries: 0 }
  const tries = got.why === undefined ? 0 : old.tries + 1
  const settled = got.why === undefined || got.never === true || tries >= MAX_TRIES
  const { why: _, ...kept } = old
  shots.set(ref.key, {
    ...kept,
    ...(got.id ? { id: got.id, title: got.title ?? '' } : {}),
    ...(got.version ? { version: got.version } : {}),
    ...(got.why === undefined ? {} : { why: got.why.slice(0, 200) }),
    seen: settled ? [...old.seen.slice(-7), ref.stamp] : old.seen,
    at: now,
    tries: settled ? 0 : tries,
  })
}

async function save($: Dollar, out: string): Promise<void> {
  await $.fs.write(`${out}/index.next.json`, JSON.stringify(Object.fromEntries(shots)))
  await $.fs.rename(`${out}/index.next.json`, `${out}/index.json`)
  fileAt = (await $.fs.stat(`${out}/index.json`)).mtimeMs
}

/** Drops the pictures nothing points at any more. A replaced one stays a while: a page may still show it. */
async function tidy($: Dollar, out: string, now: number): Promise<void> {
  const live = new Set(wanted.map(r => r.key))
  let changed = false
  for (const [key, shot] of shots) {
    if (!live.has(key) && now - shot.at > KEEP) changed = shots.delete(key) || changed
  }
  if (changed) await save($, out)
  const ids = new Set([...shots.values()].map(s => `${s.id}.jpg`))
  for (const f of await $.fs.list(out)) {
    if (f.kind === 'file' && f.name.endsWith('.jpg') && !ids.has(f.name) && now - f.mtimeMs > TIDY) await $.fs.remove(`${out}/${f.name}`)
  }
}

/** Looks at what has no picture yet, or a new reply about it: a few at a time, the newest chats first. */
export async function takeShots($: Dollar, dir: string, app: string, node: string): Promise<void> {
  const now = await $.clock.now()
  if (busy || now < nextAt) return
  busy = true
  const out = `${dir}/shots`
  try {
    const due = new Map<string, Ref>()
    for (const ref of [...wanted].sort((a, b) => a.rank - b.rank)) {
      if (due.size < BATCH && !due.has(ref.key) && isDue(ref, now)) due.set(ref.key, ref)
    }
    if (due.size === 0) {
      if (now - tidyAt > TIDY && shots.size > 0) {
        tidyAt = now
        await tidy($, out, now)
      }
      return
    }
    if (!(await takeLease($, `${dir}/shots.lease.json`))) {
      nextAt = now + 30_000
      return
    }
    const jobs: { ref: Ref; job: Job; title: string; version?: string }[] = []
    for (const ref of due.values()) {
      try {
        const work = await jobOf($, ref, out, now)
        if (work) jobs.push({ ref, ...work })
        else note(ref, now, {})
      } catch (err) {
        note(ref, now, { why: err instanceof Error ? err.message : String(err), never: err instanceof Never })
      }
    }
    if (jobs.length > 0) {
      const stdin = JSON.stringify({ out, jobs: jobs.map(j => j.job) })
      const ran = await $.process.run([node, `${app}/shots.mjs`], { cwd: app, stdin, timeoutMs: TIMEOUT })
      if (ran.exitCode !== 0) throw new Error(ran.stderr.slice(0, 300))
      const results = JSON.parse(ran.stdout) as { id: string; ok: boolean; title: string; why?: string }[]
      if (results.some(r => r.why === 'no-browser')) {
        nextAt = now + TIDY
        throw new Error('No Chromium on this Mac: see docs/HOW-IT-WORKS.md')
      }
      for (const { ref, job, title, version } of jobs) {
        const r = results.find(x => x.id === job.id)
        note(ref, now, r?.ok ? { id: job.id, title: title || r.title, version } : { why: r?.why ?? 'No answer' })
      }
    }
    await save($, out)
  } catch (err) {
    nextAt = Math.max(nextAt, now + AGAIN)
    $.ui.log(`pictures: ${err instanceof Error ? err.message : String(err)}`, { to: 'debug' })
  } finally {
    busy = false
  }
}
