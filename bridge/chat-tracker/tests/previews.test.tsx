import { expect, mock, test } from 'claude-code/testing'

import { mayOpen, packs, pageFiles, refsOf } from '../hooks/previews'
import type { Snapshot } from '../types'
import { mac, nodeAsked, ran } from './mac'

const NOW = new Date(2026, 11, 22, 18, 0).getTime()
const targets = (text: string, sent: string[] = []) => refsOf(text, sent, '/Users/x/proj', '/Users/x').map(r => r.target)

test('a reply points at its artifacts, sites and images', () => {
  expect(
    targets(
      [
        'Updated:\n- Vercel: https://shop.example.com/#/cart/e.',
        '- main: https://claude.ai/artifact/2MadeUpBoard7xKq9LtVwRz?sk=secret',
        'The [map](https://claude.ai/artifact/3MadeUpMapPq8sYtNcHvBd#costs), again https://claude.ai/artifact/3MadeUpMapPq8sYtNcHvBd#costs.',
        'See `out/before.png`, [after](./out/after%20it.jpg:3) and /tmp/shot.webp, not `src/app.css` or `../up.png`.',
      ].join('\n'),
    ),
  ).toEqual([
    'https://shop.example.com/#/cart/e',
    'https://claude.ai/artifact/2MadeUpBoard7xKq9LtVwRz',
    'https://claude.ai/artifact/3MadeUpMapPq8sYtNcHvBd#costs',
    '/Users/x/proj/out/before.png',
    '/Users/x/proj/out/after it.jpg',
    '/tmp/shot.webp',
  ])
  // The files it sent come after the text, and a report is no picture.
  expect(targets('Done.', ['/tmp/a.png', 'notes.md', '~/b.jpg'])).toEqual(['/tmp/a.png', '/Users/x/b.jpg'])
  expect(targets('```\nhttps://example.com/in-code\n```')).toEqual([])
})

test('only plain public pages and local servers are opened', () => {
  for (const link of ['https://example.com', 'https://www.example.com/a?page=2', 'http://localhost:6010/?path=/docs/button--docs']) {
    expect([link, mayOpen(link)]).toEqual([link, true])
  }
  for (const link of [
    'https://example.com/a?token=abcdef123',
    'https://example.com/auto-login/77',
    'https://example.com/unsubscribe?u=1',
    'https://ana:pw@example.com/',
    'https://github.com/acme/app/pull/7',
    'https://app.notion.com/p/1',
    'http://192.168.0.1/',
    'http://169.254.169.254/latest',
    'http://printer.local/',
    'file:///etc/hosts',
  ]) {
    expect([link, mayOpen(link)]).toEqual([link, false])
  }
})

test('a deck and a canvas come without the page that works only on claude.ai', () => {
  const file = (path: string, of_type = false) => ({ path, size: 10, content_type: '', of_type })
  const paths = (...files: ReturnType<typeof file>[]) => pageFiles(files).map(f => f.path)
  expect(paths(file('a.js'), file('SKILL.md'), file('index.html'))).toEqual(['index.html', 'a.js'])
  expect(paths(file('index.html', true), file('project/deck.json'), file('project/slides/one.html'))).toEqual(['project/slides/one.html', 'project/deck.json'])
  expect(paths(file('index.html', true), file('project/canvas.json'))).toEqual(['artifact-type/dc-runtime.js', 'project/canvas.json'])
  expect(() => paths(file('index.html', true), file('data.json'))).toThrow('only on claude.ai')
  expect(() => paths(file('notes.md'))).toThrow('no page')
})

test('files are asked for in packs one call can bring', () => {
  const file = (path: string, size: number) => ({ path, size, content_type: '' })
  expect(packs([file('a', 3_000_000), file('b', 400_000), file('c', 200_000), file('d', 9_000_000), file('e', 1)])).toEqual([['a', 'b'], ['c'], ['d'], ['e']])
  expect(packs(Array.from({ length: 33 }, (_, i) => file(String(i), 1))).map(p => p.length)).toEqual([32, 1])
})

test('what a reply points at gets a picture, once, and the page and the private page get it', async ($, on) => {
  on('command.register', () => ({ value: { command: 'tracker' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  mac(on)
  on('ui.log', () => ({ value: undefined }))
  on('session.redact', (_, e) => ({ value: e.text }))
  on('process.spawn', async function* () {
    return { value: { code: 0, signal: null } }
  })
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)

  const MAP = 'https://claude.ai/artifact/3MadeUpMapPq8sYtNcHvBd'
  let reply = `Done: ${MAP} and https://shop.example.com/ and \`gone.png\`.`
  const transcript = () => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } })
  const files = new Map<string, { text: string; at: number }>([['cloud.json', { text: '{"slug":"page"}', at: 1 }]])
  let writes = 1
  const put = (name: string, text: string) => files.set(name, { text, at: ++writes })
  const saved: string[] = []
  const nameOf = (path: string) => path.split('/').pop() ?? ''
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', (_, e) => {
    if (e.path.endsWith('.jsonl')) return { value: { kind: 'file', size: transcript().length, mtimeMs: 1, isLink: false } }
    const f = files.get(nameOf(e.path))
    if (!f) throw new Error('no such file')
    return { value: { kind: 'file', size: f.text.length, mtimeMs: f.at, isLink: false } }
  })
  on('fs.rename', (_, e) => {
    put(nameOf(e.to), files.get(nameOf(e.from))?.text ?? '')
    return { value: undefined }
  })
  on('fs.write', (_, e) => {
    if (e.path.includes('/shots/tmp/')) saved.push(e.path.replace(/^.*\/shots\/tmp\/[^/]+\//, ''))
    else put(nameOf(e.path), String(e.text))
    return { value: undefined }
  })
  on('fs.read', (_, e) => {
    if (e.path.endsWith('.jsonl')) return { value: transcript() }
    if (e.path.endsWith('.jpg')) return { value: { base64: 'cGlj' } }
    const f = files.get(nameOf(e.path))
    if (!f) throw new Error('no such file')
    return { value: f.text }
  })

  const copied: string[] = []
  on('fs.copy', (_, e) => {
    copied.push(`${e.from} > ${e.to.replace(/^.*\/shots\/tmp\/[^/]+\//, '')}`)
    return { value: undefined }
  })

  let version = 'v1'
  const sent: string[] = []
  on('mcp.call', (_, e) => {
    const say = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    const args = (e.args ?? {}) as { ops?: { path: string }[] }
    if (e.tool === 'list_sessions') return say([{ sessionId: 'local_aaaaaaaa', title: 'Shop', cwd: '/Users/x/proj', lastActivityAt: '2026-12-22T09:00:00.000Z' }])
    if (e.tool === 'get_artifact') return say({ slug: 'map-slug', version, title: 'Map' })
    if (e.tool === 'list_files') return say({ files: [{ path: 'index.html', size: 9 }, { path: 'a/logo.png', size: 9 }, { path: 'film.mp4', size: 9 }] })
    if (e.tool === 'read_file') {
      if (version === 'v1') {
        const file = (path: string, more: object) => ({ type: 'resource', resource: { uri: `artifact://map-slug/${path}`, ...more } })
        return { value: { content: [file('index.html', { text: '<p>Map' }), file('a/logo.png', { blob: 'cGlj' })], isError: false } }
      }
      // The other way they come: saved by the engine, with lines that say where.
      const line = (text: string) => ({ type: 'text', text })
      const content = [
        line('{"files":[]}'),
        line('[Resource from claude-artifacts at artifact://map-slug/index.html] Binary content (text/html, 9 bytes) saved to /tmp/x y/map-slug/index.html'),
        line('[Resource from claude-artifacts at artifact://map-slug/a/logo.png] '),
        { type: 'image', source: {} },
        line('[Image: source: /tmp/x y/map-slug/a/logo.png]'),
        line('[Resource from claude-artifacts at artifact://map-slug/b.css] Binary content (text/css, 9 bytes) saved to /etc/hosts'),
      ]
      return { value: { content, isError: false } }
    }
    if (e.tool === 'db_write') {
      sent.push(...(args.ops ?? []).map(o => o.path))
      return say({ results: (args.ops ?? []).map(() => ({ version: 1 })) })
    }
    return say({})
  })
  const runs: { id: string; site?: string; page?: object }[][] = []
  on('process.run', (_, e) => {
    if (!e.argv.join(' ').includes('shots.mjs')) return nodeAsked(e.argv) ?? ran('{}')
    const { jobs } = JSON.parse(String(e.init?.stdin)) as { jobs: (typeof runs)[number] }
    runs.push(jobs)
    const stdout = JSON.stringify(jobs.map(j => ({ id: j.id, ok: true, title: j.site ? 'Shop site' : '' })))
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  const pass = async (ms: number) => {
    for (let at = 0; at < ms; at += 5000) {
      await clock.advance(5000)
      await clock.settle()
    }
  }
  const previews = () => (JSON.parse(files.get('snapshot.json')?.text ?? 'null') as Snapshot | null)?.details.local_aaaaaaaa?.previews

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  expect(previews()).toEqual([])
  await pass(20_000)
  expect(saved).toEqual(['index.html', 'a/logo.png'])
  expect(runs.length).toBe(1)
  const first = previews()
  expect(first).toMatchObject([
    { kind: 'artifact', url: MAP, title: 'Map' },
    { kind: 'site', url: 'https://shop.example.com/', title: 'Shop site' },
  ])
  // The private page has both pictures before long.
  await pass(30_000)
  for (const p of first ?? []) expect(sent).toContain(`shots/${p.shot}`)

  // Nothing new: nothing is taken again, and the missing image is not looked for again.
  await pass(120_000)
  expect(runs.length).toBe(1)

  // A new reply about the same map, which did not change: the picture stays.
  reply = `Still there: ${MAP}`
  await pass(20_000)
  expect(runs.length).toBe(1)
  expect(previews()).toEqual([first?.[0]])

  // It changed, and the chat says so: a new picture.
  version = 'v2'
  reply = `Changed it: ${MAP}`
  await pass(80_000)
  expect(runs.length).toBe(2)
  expect(copied).toEqual(['/tmp/x y/map-slug/index.html > index.html', '/tmp/x y/map-slug/a/logo.png > a/logo.png'])
  expect(previews()?.[0]?.shot).not.toBe(first?.[0]?.shot)
})
