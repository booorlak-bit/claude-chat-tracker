import { expect, mock, test } from 'claude-code/testing'
import { mac, nodeAsked, ran } from './mac'

const ROWS = [
  {
    sessionId: 'local_aaaaaaaa',
    title: 'Search filters',
    label: '"Search filters"',
    cwd: '/Users/x/proj',
    state: 'working',
    isRunning: true,
    group: { id: 'g1', name: 'Projects' },
    lastActivityAt: '2026-12-22T19:00:00.000Z',
  },
  {
    sessionId: 'local_bbbbbbbb',
    title: 'Button sizes',
    label: '"Button sizes"',
    cwd: '/Users/x/ds',
    state: 'needs_input',
    isRunning: false,
    group: { id: 'g2', name: 'Design System' },
    lastActivityAt: '2026-12-21T19:00:00.000Z',
    prNumber: 128,
  },
]

const line = (o: unknown) => JSON.stringify(o)
const TRANSCRIPT = [
  line({ type: 'user', message: { content: 'Make the filters panel' } }),
  line({
    type: 'assistant',
    message: {
      content: [
        {
          type: 'tool_use',
          name: 'mcp__ccd_turn__update_plan',
          input: {
            items: [
              { content: 'Read code', status: 'in_progress' },
              { content: 'Build panel', status: 'pending' },
              { content: 'Check', status: 'pending' },
            ],
          },
        },
      ],
    },
  }),
  line({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', name: 'mcp__ccd_turn__update_plan', input: { advance: true } }] },
  }),
  line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Building the panel now.' }] } }),
].join('\n')

const ACTION = { id: '11111111-2222-3333-4444-555555555555', kind: 'open', session: 'local_aaaaaaaa' }

test('the mod writes the snapshot and runs what the page queues', async ($, on) => {
  on('command.register', () => ({ value: { command: 'tracker' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  mac(on)
  on('process.run', (_, e) => nodeAsked(e.argv) ?? ran('{}'))
  const clock = mock.clock(on)
  mock.store(on)

  // The page's server: started once, then quiet.
  let spawned = 0
  on('process.spawn', async function* () {
    spawned++
    return { value: { code: 0, signal: null } }
  })
  on('ui.log', () => ({ value: undefined }))

  // Files: the queued action, the transcript, and what the mod writes.
  let queued = true
  const writes: { path: string; text: string }[] = []
  on('fs.list', (_, e) => {
    if (e.path.endsWith('/.data/actions') && queued) {
      return { value: [{ name: `${ACTION.id}.json`, kind: 'file', size: 10, mtimeMs: 1, isLink: false }] }
    }
    return { value: [] }
  })
  on('fs.stat', () => ({ value: { kind: 'file', size: TRANSCRIPT.length, mtimeMs: 1, isLink: false } }))
  on('fs.read', (_, e) =>
    e.path.includes('/.data/done/')
      ? { value: JSON.stringify({ ...ACTION, at: new Date().toISOString() }) }
      : { value: TRANSCRIPT },
  )
  on('fs.rename', (_, e) => {
    if (e.from.includes('/.data/actions/')) queued = false
    return { value: undefined }
  })
  on('fs.write', (_, e) => {
    writes.push({ path: e.path, text: e.text })
    return { value: undefined }
  })

  const calls: { server: string; tool: string; args: unknown }[] = []
  on('mcp.call', (_, e) => {
    calls.push({ server: e.server, tool: e.tool, args: e.args })
    if (e.tool === 'list_sessions') {
      return { value: { content: [{ type: 'text', text: JSON.stringify(ROWS) }], isError: false } }
    }
    if (e.tool === 'get_session') {
      const own = { ...ROWS[0], sessionId: 'local_cccccccc', title: 'The chat with the mod' }
      return { value: { content: [{ type: 'text', text: JSON.stringify(own) }], isError: false } }
    }
    return { value: { content: [{ type: 'text', text: 'Opened.' }], isError: false } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  await clock.advance(1500)
  await clock.settle()

  expect(spawned).toBe(1)

  // The snapshot carries both chats, the one the mod runs in, and the step the first one is on.
  const snap = writes.find(w => w.path.endsWith('/.data/snapshot.next.json'))
  expect(snap).toBeDefined()
  const parsed = JSON.parse(snap!.text) as { rows: { id: string }[]; details: Record<string, { steps: { content: string; status: string }[] }> }
  expect(parsed.rows.map(r => r.id)).toEqual(['local_cccccccc', 'local_aaaaaaaa', 'local_bbbbbbbb'])
  expect(parsed.details.local_aaaaaaaa?.steps.map(s => s.status)).toEqual(['completed', 'in_progress', 'pending'])

  // The queued "open" went to the app, and its answer came back for the page.
  expect(calls.some(c => c.tool === 'open_session_in')).toBe(true)
  const result = writes.find(w => w.path.endsWith(`/.data/results/${ACTION.id}.json`))
  expect(result).toBeDefined()
  expect(JSON.parse(result!.text)).toMatchObject({ id: ACTION.id, ok: true, state: 'done', text: 'Opened.' })
})
