import type { Linked, Project, Stage } from '../types'
import type { Dollar } from './shared'

// Reads a projects database from Notion, through the person's own Notion connector and only for
// reading. The database can be anyone's: which column is the status, the owner or the tasks is
// told by its type and its name, not by a fixed list.

type Column = {
  type: string
  name?: string
  dataSourceUrl?: string
  /** A status column's options, by how far along they are. */
  groups?: Partial<Record<'to_do' | 'in_progress' | 'complete', { name: string }[]>>
  options?: { name: string }[]
}
type Schema = { name: string; url: string; schema: Record<string, Column> }
type Line = Record<string, unknown>

/** What a table's columns are for. Each is a column's own key, which is also its name in SQL. */
export type Shape = {
  title: string
  status: string | null
  stages: Map<string, Stage>
  /** The statuses in the order they are read: what is going on first, what is over last. */
  order: string[]
  priority: string | null
  people: string | null
  date: string | null
  summary: string | null
  relations: { key: string; name: string; to: string; isTasks: boolean }[]
}

const TOOL = 'notion-query-data-sources'
/** One query names at most this many pages. */
const AT_ONCE = 90
const MAX_PROJECTS = 100
/** A table's columns seldom change: they are read again after this long. */
const SCHEMA_FOR = 60 * 60_000
/** So are the titles of a project's documents, unless another document was linked. */
const DOCS_FOR = 30 * 60_000

const schemas = new Map<string, { at: number; got: Schema }>()
const docs = new Map<string, { at: number; of: string; got: Map<string, Linked> }>()
const names = new Map<string, string>()

/** The connector's name in this session: another account's Notion connector has another one. */
async function server($: Dollar): Promise<string> {
  const tool = (await $.tool.list()).find(t => t.mcp && t.name.endsWith(`__${TOOL}`))
  if (!tool) throw new Error('no-notion')
  return tool.name.slice('mcp__'.length, -`__${TOOL}`.length)
}

async function ask($: Dollar, tool: string, args: Line): Promise<Line> {
  const res = await $.mcp.call(await server($), tool, args)
  const text = res.content.map(b => (b as { text?: string }).text ?? '').join('\n')
  if (res.isError) throw new Error(text.slice(0, 300) || `${tool} failed`)
  return JSON.parse(text) as Line
}

/** The page id in a Notion link, without its dashes. */
export const idOf = (url: string): string =>
  (url.split(/[?#]/)[0] ?? '').replace(/-/g, '').match(/[0-9a-f]{32}$/i)?.[0].toLowerCase() ?? ''

/** The columns of a table, from a link to its database, or to a page that holds one. */
async function schemaOf($: Dollar, link: string, now: number): Promise<Schema> {
  const known = schemas.get(link)
  if (known && now - known.at < SCHEMA_FOR) return known.got
  const read = async (id: string) => {
    const text = String((await ask($, 'notion-fetch', { id })).text ?? '')
    const state = text.match(/<data-source-state>\s*([\s\S]*?)\s*<\/data-source-state>/)?.[1]
    return { text, state: state ? (JSON.parse(state) as Schema) : null }
  }
  let { text, state } = await read(link)
  if (!state) {
    const inside = text.match(/collection:\/\/[0-9a-f-]{36}/)?.[0]
    // A page's own parent is a table too, but not one the person meant.
    if (inside && !text.includes(`<parent-data-source url="${inside}"`)) state = (await read(inside)).state
  }
  if (!state?.schema || !state.url) throw new Error('not-a-database')
  schemas.set(link, { at: now, got: state })
  return state
}

const STAGES: [RegExp, Stage][] = [
  [/cancel|drop|reject|won.?t|abandon|not planned|отмен/i, 'dropped'],
  [/^not |^un(start|sched|plan|assign)|backlog|to.?do|idea|не начат|бэклог/i, 'todo'],
  [/pause|hold|block|stuck|пауз|блок/i, 'stuck'],
  [/done|complete|ship|closed|finish|released|merged|\blive\b|готов|заверш/i, 'done'],
  [/progress|doing|active|review|design|build|started|qa|test|в работе|ревью/i, 'active'],
]

/** Notion's own group settles it, and the words tell apart what a group mixes: done from cancelled, going from paused. */
export function stageOf(status: string, group?: string): Stage {
  const word = STAGES.find(([what]) => what.test(status))?.[1] ?? 'todo'
  if (group === 'complete') return word === 'dropped' ? 'dropped' : 'done'
  if (group === 'in_progress') return word === 'stuck' ? 'stuck' : 'active'
  if (group === 'to_do') return 'todo'
  return word
}

export function shapeOf(table: Schema): Shape {
  const columns = Object.entries(table.schema)
  const nameOf = ([key, c]: [string, Column]) => c.name ?? key
  /** The first column of these types whose name says so, or, if any will do, the first of these types. */
  const find = (types: string[], word: RegExp, any = false): string | null => {
    const of = columns.filter(([, c]) => types.includes(c.type))
    return (of.find(c => word.test(nameOf(c))) ?? (any ? of[0] : undefined))?.[0] ?? null
  }
  const status = find(['status'], /status|state|статус/i, true) ?? find(['select'], /status|state|stage|статус/i)
  const stages = new Map<string, Stage>()
  const order: string[] = []
  const column = status === null ? undefined : table.schema[status]
  // Within "to do", the option nearest to being started comes last in Notion and first here.
  for (const group of ['in_progress', 'to_do', 'complete'] as const) {
    const options = (column?.groups?.[group] ?? []).map(o => o.name)
    for (const name of group === 'to_do' ? options.reverse() : options) {
      stages.set(name, stageOf(name, group))
      order.push(name)
    }
  }
  for (const { name } of column?.options ?? []) {
    stages.set(name, stageOf(name))
    order.push(name)
  }
  return {
    title: find(['title'], /./, true) ?? 'Name',
    status,
    stages,
    order,
    priority: find(['select', 'status'], /priority|приоритет/i),
    people: find(['person'], /^(owner|lead|assignee|driver|dri|ответственн|исполнитель)/i, true),
    date: find(['date'], /due|deadline|dates?$|timeline|period|срок|дат/i),
    summary: find(['text'], /summary|description|about|goal|описание|кратко/i),
    relations: columns
      .filter(([, c]) => c.type === 'relation' && c.dataSourceUrl && c.dataSourceUrl !== table.url)
      .map(c => ({
        key: c[0],
        name: nameOf(c),
        to: c[1].dataSourceUrl ?? '',
        isTasks: /task|issue|ticket|to-?dos?\b|задач/i.test(nameOf(c)),
      })),
  }
}

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`

const columnsOf = (s: Shape, more: (string | null)[]): string =>
  [
    'url',
    ...[s.title, s.status, s.people, ...more].filter((c): c is string => c !== null).map(quoted),
    ...(s.date ? [quoted(`date:${s.date}:start`), quoted(`date:${s.date}:end`)] : []),
  ].join(', ')

async function query($: Dollar, table: string, sql: string, params: string[] = []): Promise<Line[]> {
  const got = await ask($, TOOL, { data: { mode: 'sql', data_source_urls: [table], query: sql, params } })
  return Array.isArray(got.results) ? (got.results as Line[]) : []
}

const text = (x: unknown): string | null => (typeof x === 'string' && x.trim() !== '' ? x.trim() : null)

/** A relation or a person column holds a list of links as JSON. */
export function listOf(x: unknown): string[] {
  try {
    const list = JSON.parse(String(x ?? '[]')) as unknown
    return Array.isArray(list) ? list.filter((u): u is string => typeof u === 'string') : []
  } catch {
    return []
  }
}

/** Finds out who the people behind these links are, each of them once. */
async function meet($: Dollar, links: string[]): Promise<void> {
  for (const link of new Set(links)) {
    if (names.has(link)) continue
    try {
      const got = await ask($, 'notion-get-users', { user_id: link.replace('user://', '') })
      names.set(link, text((got.results as Line[] | undefined)?.[0]?.name) ?? '')
    } catch {
      // Someone this account can't look up: the page does without the name.
      names.set(link, '')
    }
  }
}

const who = (x: unknown): string[] => listOf(x).map(u => names.get(u) ?? '').filter(n => n !== '')
const day = (x: unknown): string | null => text(x)?.slice(0, 10) ?? null

/** The pages behind `urls`, by id. */
async function pages($: Dollar, to: string, urls: string[], now: number): Promise<Map<string, Linked>> {
  const table = await schemaOf($, to, now)
  const s = shapeOf(table)
  const lines: Line[] = []
  for (let i = 0; i < urls.length; i += AT_ONCE) {
    const some = urls.slice(i, i + AT_ONCE)
    const holes = some.map(() => '?').join(', ')
    lines.push(...(await query($, table.url, `SELECT ${columnsOf(s, [])} FROM ${quoted(table.url)} WHERE url IN (${holes})`, some)))
  }
  if (s.people) await meet($, lines.flatMap(l => listOf(l[s.people ?? ''])))
  const place = (l: Linked) => {
    const at = s.order.indexOf(l.status ?? '')
    return at < 0 ? s.order.length : at
  }
  const all = lines.map((l): Linked => {
    const url = String(l.url ?? '')
    const status = s.status ? text(l[s.status]) : null
    return {
      id: idOf(url),
      url,
      title: text(l[s.title]) ?? '',
      status,
      stage: status ? (s.stages.get(status) ?? stageOf(status)) : 'todo',
      due: s.date ? (day(l[`date:${s.date}:end`]) ?? day(l[`date:${s.date}:start`])) : null,
      people: s.people ? who(l[s.people]) : [],
    }
  })
  all.sort((a, b) => place(a) - place(b) || (a.due ?? '9').localeCompare(b.due ?? '9'))
  return new Map(all.map(l => [l.id, l]))
}

/** Every project of the database behind `link`, with its tasks and documents. */
export async function readProjects($: Dollar, link: string, now: number): Promise<{ title: string; projects: Project[] }> {
  const table = await schemaOf($, link, now)
  const s = shapeOf(table)
  const lines = await query(
    $,
    table.url,
    `SELECT ${columnsOf(s, [s.priority, s.summary, ...s.relations.map(r => r.key)])} FROM ${quoted(table.url)} ORDER BY createdTime DESC LIMIT ${MAX_PROJECTS}`,
  )
  if (s.people) await meet($, lines.flatMap(l => listOf(l[s.people ?? ''])))

  const behind = new Map<string, Map<string, Linked>>()
  for (const r of s.relations) {
    const urls = [...new Set(lines.flatMap(l => listOf(l[r.key])))]
    if (urls.length === 0) continue
    const of = urls.join()
    const known = docs.get(`${link} ${r.key}`)
    if (!r.isTasks && known?.of === of && now - known.at < DOCS_FOR) {
      behind.set(r.key, known.got)
      continue
    }
    try {
      const got = await pages($, r.to, urls, now)
      behind.set(r.key, got)
      docs.set(`${link} ${r.key}`, { at: now, of, got })
    } catch (err) {
      // Without its tasks a project would look finished or empty: keep the last good read instead.
      if (r.isTasks) throw err
      if (known) behind.set(r.key, known.got)
    }
  }

  const projects = lines.map((l): Project => {
    const url = String(l.url ?? '')
    const status = s.status ? text(l[s.status]) : null
    /** In the order the table's own statuses give. */
    const linkedBy = (key: string) => {
      const mine = new Set(listOf(l[key]).map(idOf))
      return [...(behind.get(key)?.values() ?? [])].filter(x => mine.has(x.id))
    }
    return {
      id: idOf(url),
      source: link,
      url,
      title: text(l[s.title]) ?? '',
      status,
      stage: status ? (s.stages.get(status) ?? stageOf(status)) : 'active',
      priority: s.priority ? text(l[s.priority]) : null,
      owners: s.people ? who(l[s.people]) : [],
      start: s.date ? day(l[`date:${s.date}:start`]) : null,
      end: s.date ? day(l[`date:${s.date}:end`]) : null,
      summary: s.summary ? text(l[s.summary]) : null,
      tasks: s.relations.filter(r => r.isTasks).flatMap(r => linkedBy(r.key)),
      docs: s.relations
        .filter(r => !r.isTasks)
        .map(r => ({ name: r.name, items: linkedBy(r.key) }))
        .filter(d => d.items.length > 0),
    }
  })
  return { title: table.name, projects }
}
