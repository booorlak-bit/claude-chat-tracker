import { expect, mock, test } from 'claude-code/testing'

import { parse } from '../hooks/english'
import { mac, nodeAsked, ran } from './mac'

const line = (o: unknown) => JSON.stringify(o)
/** A chat held in Russian: a prompt, a plan of two steps, one of them in English already, and a reply. */
const chat = (reply: string) =>
  [
    line({ type: 'user', message: { content: 'Сделай панель фильтров' } }),
    line({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            name: 'mcp__ccd_turn__update_plan',
            input: {
              items: [
                { content: 'Прочитать код', status: 'completed' },
                { content: 'Build the panel', status: 'in_progress' },
              ],
            },
          },
        ],
      },
    }),
    line({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } }),
  ].join('\n')

type Shot = { rows: { title: string; enTitle?: string }[]; details: Record<string, { lastText: string; en?: Record<string, unknown> }> }

for (const running of [false, true]) {
  test(`a chat in Russian gets its English${running ? ', its latest reply once that stands' : ''}`, async ($, on) => {
    on('command.register', () => ({ value: { command: 'tracker' } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    mac(on)
    on('process.run', (_, e) => nodeAsked(e.argv) ?? ran('{}'))
    on('ui.log', () => ({ value: undefined }))
    on('process.spawn', async function* () {
      return { value: { code: 0, signal: null } }
    })
    const clock = mock.clock(on)
    mock.store(on)

    let reply = 'Панель готова.'
    const files = new Map<string, string>()
    on('fs.list', () => ({ value: [] }))
    on('fs.stat', (_, e) => {
      if (e.path.endsWith('.jsonl')) return { value: { kind: 'file', size: chat(reply).length, mtimeMs: 1, isLink: false } }
      throw new Error('no such file')
    })
    on('fs.rename', (_, e) => {
      files.set(e.to.split('/').pop() ?? '', files.get(e.from.split('/').pop() ?? '') ?? '')
      return { value: undefined }
    })
    on('fs.write', (_, e) => {
      files.set(e.path.split('/').pop() ?? '', String(e.text))
      return { value: undefined }
    })
    on('fs.read', (_, e) => ({ value: e.path.endsWith('.jsonl') ? chat(reply) : (files.get(e.path.split('/').pop() ?? '') ?? '') }))
    on('mcp.call', (_, e) => {
      const row = {
        sessionId: 'local_aaaaaaaa',
        title: 'Фильтры',
        cwd: '/Users/x/proj',
        state: running ? 'working' : 'idle',
        isRunning: running,
        lastActivityAt: '2026-12-22T19:00:00.000Z',
      }
      return { value: { content: [{ type: 'text', text: e.tool === 'list_sessions' ? JSON.stringify([row]) : '{}' }], isError: false } }
    })

    // The model: down for the first call, then it answers every text with "EN <text length>".
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    const asked: string[] = []
    let calls = 0
    on('model.complete', (_, e) => {
      if (calls++ === 0) return { value: { isAnswered: false, reason: 'api-error' as const, status: 529, error: 'overloaded' as const, usage } }
      const batch = JSON.parse(e.prompt) as { id: number; text: string }[]
      asked.push(...batch.map(b => b.text))
      return {
        value: { isAnswered: true as const, text: JSON.stringify({ items: batch.map(b => ({ id: b.id, en: `EN ${b.text.length}` })) }), usage },
      }
    })

    const pass = async (ms: number) => {
      for (let at = 0; at < ms; at += 5000) {
        await clock.advance(5000)
        await clock.settle()
      }
    }
    const shot = () => JSON.parse(files.get('snapshot.json') ?? '{}') as Shot
    const detail = () => shot().details.local_aaaaaaaa

    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await clock.settle()
    await pass(10_000)
    // The model failed: the board is there all the same, in the chat's own words.
    expect(shot().rows[0]?.title).toBe('Фильтры')
    expect(shot().rows[0]?.enTitle).toBeUndefined()

    await pass(90_000)
    // The chat's own words stay, with the English beside them, and English is not sent.
    expect(shot().rows[0]).toMatchObject({ title: 'Фильтры', enTitle: 'EN 7' })
    expect(detail()?.lastText).toBe('Панель готова.')
    expect(detail()?.en).toEqual({ steps: ['EN 13', null], lastText: 'EN 14', lastPrompt: 'EN 22' })
    expect(asked).not.toContain('Build the panel')

    // Each text is asked for once, and a new reply is the only thing sent next.
    expect(new Set(asked).size).toBe(asked.length)
    const before = asked.length
    reply = 'Панель готова, и тесты проходят.'
    await pass(10_000)
    expect(asked.slice(before)).toEqual(running ? [] : [reply])
    await pass(30_000)
    expect(asked.slice(before)).toEqual([reply])
    expect(files.get('translations.json')).not.toContain('Панель')
  })
}

test('an answer that cannot be read gives no translations', () => {
  expect(parse('{"items":[{"id":0,"en":" Done "},{"id":"1","en":"x"}]}')).toEqual(new Map([[0, 'Done']]))
  expect(parse('{"items":[{"id":0,"en":"Do').size).toBe(0)
  expect(parse('Sorry, no.').size).toBe(0)
})
