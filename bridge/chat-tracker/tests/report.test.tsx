import { expect, mock, test } from 'claude-code/testing'

import { parseSummary } from '../hooks/report'
import { mac, nodeAsked } from './mac'

const NOW = new Date(2026, 11, 22, 18, 0).getTime()
const work = (id: string, did: string) => ({ id, at: '2026-12-22T09:00:00.000Z', asked: 'Почини фильтры', did })
const chat = (entries: object[]) => ({ id: 'local_aaaaaaaa', title: 'Фильтры', group: 'Projects', archived: true, entries, links: [] })
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

type Day = { day: string; chats: { enTitle?: string; en?: { did: string[]; open: string }; entries: { did: string; enDid?: string }[] }[] }

test('each chat’s day is summed up once, and again when it gained work', async ($, on) => {
  on('command.register', () => ({ value: { command: 'tracker' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  mac(on)
  on('ui.log', () => ({ value: undefined }))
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
  const listed: unknown[] = []
  on('mcp.call', (_, e) => {
    if (e.tool === 'list_sessions') listed.push(e.args)
    const row = { sessionId: 'local_aaaaaaaa', title: 'Фильтры', cwd: '/Users/x/proj', isArchived: true, lastActivityAt: '2026-12-22T09:00:00.000Z' }
    return { value: { content: [{ type: 'text', text: e.tool === 'list_sessions' ? JSON.stringify([row]) : '{}' }], isError: false } }
  })

  // The script that reads the transcripts, played: yesterday has one piece of work, today what `today` holds.
  let today = [work('w1', 'Фильтры починены.')]
  let given = ''
  on('process.run', (_, e) => {
    const node = nodeAsked(e.argv)
    if (node) return node
    given = String(e.init?.stdin ?? '')
    const days = [
      { day: '2026-12-22', chats: [chat(today)] },
      { day: '2026-12-21', chats: [chat([work('w0', 'Found the bug.')])] },
    ]
    const text = JSON.stringify({ days })
    if (files.get('history.json')?.text !== text) put('history.json', text)
    return { value: { exitCode: 0, stdout: '{}', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const summed: string[][] = []
  on('model.complete', (_, e) => {
    if (e.model !== 'sonnet') {
      const batch = JSON.parse(e.prompt) as { id: number; text: string }[]
      return { value: { isAnswered: true as const, text: JSON.stringify({ items: batch.map(b => ({ id: b.id, en: `EN ${b.text.length}` })) }), usage } }
    }
    const ids = (JSON.parse(e.prompt) as { work: { result: string }[] }).work.map(w => w.result)
    summed.push(ids)
    const said = { did: [`${ids.length} done`], open: '' }
    return { value: { isAnswered: true as const, text: JSON.stringify({ en: said, ru: said }), usage } }
  })

  const pass = async (ms: number) => {
    for (let at = 0; at < ms; at += 5000) {
      await clock.advance(5000)
      await clock.settle()
    }
  }
  const report = () => (JSON.parse(files.get('report.json')?.text ?? '{"days":[]}') as { days: Day[] }).days

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  await pass(60_000)
  // Archived chats are part of the report, and both days are summed up, with the English beside the work.
  expect(listed).toContainEqual({ limit: 200, include_archived: true })
  expect(JSON.parse(given)).toMatchObject({ chats: [{ id: 'local_aaaaaaaa', archived: true }] })
  expect(report().map(d => d.day)).toEqual(['2026-12-22', '2026-12-21'])
  expect(report()[0]?.chats[0]).toMatchObject({ enTitle: 'EN 7', en: { did: ['1 done'], open: '' } })
  expect(report()[0]?.chats[0]?.entries[0]).toMatchObject({ did: 'Фильтры починены.', enDid: 'EN 17' })
  expect(summed.length).toBe(2)

  // New work today: it is there at once, and the day is summed up again a quarter of an hour later.
  today = [...today, work('w2', 'Tests pass.')]
  await pass(120_000)
  expect(report()[0]?.chats[0]?.entries.length).toBe(2)
  expect(summed.length).toBe(2)
  await pass(15 * 60_000)
  expect(summed.length).toBe(3)
  expect(summed[2]).toEqual(['Фильтры починены.', 'Tests pass.'])
  expect(report()[0]?.chats[0]?.en?.did).toEqual(['2 done'])
})

test('an answer that is no summary is not used', () => {
  const said = { did: [' Fixed the filters. ', ''], open: ' ' }
  expect(parseSummary(JSON.stringify({ en: said, ru: said }))?.en).toEqual({ did: ['Fixed the filters.'], open: '' })
  expect(parseSummary(JSON.stringify({ en: said }))).toBe(null)
  expect(parseSummary(JSON.stringify({ en: { did: [], open: '' }, ru: said }))).toBe(null)
  expect(parseSummary('Sorry, no.')).toBe(null)
})
