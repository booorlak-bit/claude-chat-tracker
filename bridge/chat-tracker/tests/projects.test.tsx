import { expect, mock, test } from 'claude-code/testing'

import { fitBook } from '../hooks/cloud'
import { idOf, shapeOf, stageOf } from '../hooks/notion'
import { byPages, parseSorted } from '../hooks/projects'
import type { Book, Project } from '../types'
import { mac, nodeAsked, ran } from './mac'

const NOW = new Date(2026, 11, 22, 18, 0).getTime()
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

const id = (n: number) => n.toString(16).padStart(32, '0')
const url = (n: number) => `https://app.notion.com/p/${id(n)}`
const DB = 'https://app.notion.com/p/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const PROJECTS = 'collection://aaaaaaaa-0000-0000-0000-000000000001'
const TASKS = 'collection://aaaaaaaa-0000-0000-0000-000000000002'
const DOCS = 'collection://aaaaaaaa-0000-0000-0000-000000000003'

const status = {
  type: 'status',
  groups: {
    to_do: [{ name: 'Backlog' }, { name: 'Todo' }],
    in_progress: [{ name: 'In progress' }, { name: 'Paused' }],
    complete: [{ name: 'Done' }, { name: 'Canceled' }],
  },
}
const TABLES: Record<string, { name: string; url: string; schema: Record<string, object> }> = {
  [PROJECTS]: {
    name: 'Projects',
    url: PROJECTS,
    schema: {
      'Project name': { type: 'title' },
      Status: status,
      Owner: { type: 'person' },
      Dates: { type: 'date' },
      Summary: { type: 'text' },
      Tasks: { type: 'relation', dataSourceUrl: TASKS },
      Docs: { type: 'relation', dataSourceUrl: DOCS },
      Parent: { type: 'relation', dataSourceUrl: PROJECTS },
    },
  },
  [TASKS]: { name: 'Tasks', url: TASKS, schema: { Task: { type: 'title' }, Status: status, 'Last synced': { type: 'date' }, Due: { type: 'date' }, Assignee: { type: 'person' } } },
  [DOCS]: { name: 'Docs', url: DOCS, schema: { Name: { type: 'title' } } },
}
const ROWS: Record<string, Record<string, unknown>[]> = {
  [PROJECTS]: [
    { url: url(1), 'Project name': 'Reliable billing', Status: 'In progress', Owner: '["user://u1"]', 'date:Dates:start': '2026-12-01', Summary: 'No event is lost.', Tasks: JSON.stringify([url(11), url(12), url(13)]), Docs: JSON.stringify([url(21)]) },
    { url: url(2), 'Project name': 'New site', Status: 'Paused', Owner: null, Tasks: null, Docs: null },
  ],
  [TASKS]: [
    { url: url(11), Task: 'Queue', Status: 'Done', 'date:Due:start': '2026-12-02', Assignee: '["user://u1"]' },
    { url: url(12), Task: 'Alerts', Status: 'Backlog' },
    { url: url(13), Task: 'Limit', Status: 'In progress', 'date:Due:start': '2026-12-01', 'date:Due:end': '2026-12-05' },
  ],
  [DOCS]: [{ url: url(21), Name: 'Brief' }],
}

test('projects come from Notion with their tasks, and each chat finds its project', async ($, on) => {
  on('command.register', () => ({ value: { command: 'tracker' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  mac(on)
  on('ui.log', () => ({ value: undefined }))
  on('process.run', (_, e) => nodeAsked(e.argv) ?? ran('{}'))
  on('process.spawn', async function* () {
    return { value: { code: 0, signal: null } }
  })
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)

  const files = new Map<string, { text: string; at: number }>()
  let writes = 1
  const put = (name: string, text: string) => files.set(name, { text, at: ++writes })
  const nameOf = (path: string) => path.split('/').pop() ?? ''
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', (_, e) => {
    const f = files.get(nameOf(e.path))
    if (!f) throw new Error('no such file')
    return { value: { kind: 'file', size: f.text.length, mtimeMs: f.at, isLink: false } }
  })
  on('fs.rename', (_, e) => {
    put(nameOf(e.to), files.get(nameOf(e.from))?.text ?? '')
    return { value: undefined }
  })
  on('fs.write', (_, e) => {
    put(nameOf(e.path), String(e.text))
    return { value: undefined }
  })
  on('fs.read', (_, e) => {
    const f = files.get(nameOf(e.path))
    if (!f) throw new Error('no such file')
    return { value: f.text }
  })

  on('tool.list', () => ({ value: [{ name: 'mcp__my_notion__notion-query-data-sources', description: '', mcp: true }] }))
  const called: string[] = []
  let down = false
  on('mcp.call', (_, e) => {
    const say = (value: unknown, isError = false) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError } })
    const args = (e.args ?? {}) as Record<string, unknown>
    if (e.tool === 'list_sessions') {
      const row = (sessionId: string, title: string) => ({ sessionId, title, cwd: '/Users/x/proj', group: { name: 'Ops' }, lastActivityAt: '2026-12-22T09:00:00.000Z' })
      return say([row('local_aaaaaaaa', 'Webhooks'), row('local_bbbbbbbb', 'Landing page'), row('local_cccccccc', 'Lunch')])
    }
    if (!e.tool.startsWith('notion-')) return say({})
    expect(e.server).toBe('my_notion')
    called.push(e.tool)
    if (down) return say('Too many requests', true)
    if (e.tool === 'notion-get-users') return say({ results: [{ name: 'Ana Reyes', email: 'ana@example.com' }] })
    if (e.tool === 'notion-fetch') {
      const table = TABLES[args.id === DB ? PROJECTS : String(args.id)]
      return say({ text: `<data-source-state>\n${JSON.stringify(table)}\n</data-source-state>` })
    }
    const data = args.data as { data_source_urls: string[]; params: string[]; query: string }
    expect(data.query.startsWith('SELECT ')).toBe(true)
    const rows = ROWS[data.data_source_urls[0] ?? ''] ?? []
    return say({ results: data.params.length ? rows.filter(r => data.params.includes(String(r.url))) : rows })
  })
  let asked: { chats: { number: number; title: string }[] }[] = []
  on('model.complete', (_, e) => {
    const input = JSON.parse(e.prompt) as (typeof asked)[number]
    asked.push(input)
    // The person already sees the projects while the model thinks.
    expect(book()?.projects.length).toBe(2)
    const items = input.chats.map(c => ({ chat: c.number, project: c.title === 'Landing page' ? 2 : 0 }))
    return { value: { isAnswered: true as const, text: JSON.stringify({ items }), usage } }
  })

  const pass = async (ms: number) => {
    for (let at = 0; at < ms; at += 5000) {
      await clock.advance(5000)
      await clock.settle()
    }
  }
  const book = () => JSON.parse(files.get('projects.json')?.text ?? 'null') as Book | null

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  await pass(20_000)
  // Nothing is connected: Notion is left alone.
  expect(called).toEqual([])
  expect(book()).toBe(null)

  // The chat on webhooks changed a page of the first project three times: no model has to say so.
  put('pages.json', JSON.stringify({ local_aaaaaaaa: { [id(12)]: 3 } }))
  put('sources.json', JSON.stringify({ links: [DB, 'not a link'] }))
  await pass(10_000)
  const got = book()
  expect(got?.sources).toMatchObject([{ link: DB, title: 'Projects', error: null }])
  expect(got?.projects.map(p => [p.title, p.stage, p.owners])).toEqual([
    ['Reliable billing', 'active', ['Ana Reyes']],
    ['New site', 'stuck', []],
  ])
  // What is going on comes first and what is over last; a period is due when it ends.
  expect(got?.projects[0]?.tasks.map(t => [t.title, t.stage, t.due])).toEqual([
    ['Limit', 'active', '2026-12-05'],
    ['Alerts', 'todo', null],
    ['Queue', 'done', '2026-12-02'],
  ])
  expect(got?.projects[0]?.docs).toMatchObject([{ name: 'Docs', items: [{ title: 'Brief' }] }])
  expect(got?.linked).toEqual({ local_aaaaaaaa: id(1), local_bbbbbbbb: id(2) })
  expect(asked.map(a => a.chats.map(c => c.title))).toEqual([['Landing page', 'Lunch']])
  expect(JSON.stringify(got).includes('example.com')).toBe(false)

  // Notion is read again after five minutes, or at once when the page asks; the model is not asked twice.
  const before = called.length
  await pass(60_000)
  expect(called.length).toBe(before)
  put('sync.json', '{}')
  await pass(5000)
  expect(called.length > before).toBe(true)
  expect(asked.length).toBe(1)

  // A failed read keeps the projects and says what happened.
  down = true
  put('sync.json', '{}')
  await pass(5000)
  expect(book()?.sources[0]?.error).toContain('Too many requests')
  expect(book()?.projects.length).toBe(2)

  // Disconnected, its projects go.
  put('sources.json', JSON.stringify({ links: [] }))
  await pass(5000)
  expect(book()).toEqual({ sources: [], projects: [], linked: {} })
})

test('columns are told by their type and name', () => {
  const shape = shapeOf(TABLES[PROJECTS] as Parameters<typeof shapeOf>[0])
  expect(shape).toMatchObject({ title: 'Project name', status: 'Status', people: 'Owner', date: 'Dates', summary: 'Summary', priority: null })
  // A project's parent is another project, not a document.
  expect(shape.relations.map(r => [r.name, r.isTasks])).toEqual([['Tasks', true], ['Docs', false]])
  expect(shapeOf(TABLES[TASKS] as Parameters<typeof shapeOf>[0]).date).toBe('Due')
  expect(shape.order).toEqual(['In progress', 'Paused', 'Todo', 'Backlog', 'Done', 'Canceled'])
})

test('a status without a group is read by its words', () => {
  const words = { Shipped: 'done', Cancelled: 'dropped', 'On hold': 'stuck', 'In review': 'active', 'Under review': 'active', 'Not started': 'todo', Backlog: 'todo', Deliverable: 'todo' }
  for (const [status, stage] of Object.entries(words)) expect(stageOf(status)).toBe(stage)
  expect(stageOf('Planning', 'in_progress')).toBe('active')
})

test('a page is known by any of its links', () => {
  const page = '0123456789abcdef0123456789abcdef'
  expect(idOf(`https://www.notion.so/team/Plan-${page}?v=fedcba9876543210fedcba9876543210`)).toBe(page)
  expect(idOf('https://app.notion.com/p/01234567-89ab-cdef-0123-456789abcdef#top')).toBe(page)
  expect(idOf('https://example.com')).toBe('')
})

const project = (n: number, tasks: number[] = []) =>
  ({ id: id(n), title: `P${n}`, tasks: tasks.map(t => ({ id: id(t), stage: 'done' })), docs: [] }) as unknown as Project

test('a chat goes to a project only if it plainly worked on its pages', () => {
  const projects = [project(1, [11, 12]), project(2, [21])]
  expect(byPages(projects, { [id(11)]: 2, [id(12)]: 1 })).toBe(id(1))
  expect(byPages(projects, { [id(11)]: 2 })).toBe(null)
  expect(byPages(projects, { [id(11)]: 3, [id(21)]: 2 })).toBe(null)
  expect(byPages(projects, { [id(99)]: 9 })).toBe(null)
})

test('an unreadable answer is an error, not "no project"', () => {
  expect([...parseSorted('{"items":[{"chat":1,"project":2},{"chat":"x"}]}')]).toEqual([[1, 2]])
  expect(() => parseSorted('Sorry')).toThrow()
})

test('projects too long for one document lose what is finished first', () => {
  const book: Book = { sources: [], projects: [project(1, [11, 12])], linked: {} }
  expect(fitBook(book)).toEqual(book)
  expect(fitBook(book, 200).projects[0]?.tasks).toEqual([])
})
