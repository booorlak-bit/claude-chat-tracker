import { expect, mock, test } from 'claude-code/testing'

import { appOf, nodeIn } from '../hooks/places'
import { mac, ran } from './mac'

test('the Tracker is the folder the mod lies in, wherever it was cloned', () => {
  expect(appOf('/Users/x/code/my tracker/bridge/chat-tracker', '/Users/x')).toBe('/Users/x/code/my tracker')
  expect(appOf('/Volumes/Work/chat-tracker/bridge/chat-tracker/', '/Users/x')).toBe('/Volumes/Work/chat-tracker')
  expect(appOf('/Users/x/.claude/plugins/cache/chat-tracker', '/Users/x')).toBe('/Users/x/chat-tracker')
})

test('a Node is taken if it is new enough, whatever else the shell prints', () => {
  expect(nodeIn('/opt/homebrew/bin/node 24.1.0\n')).toBe('/opt/homebrew/bin/node')
  expect(nodeIn('Welcome back!\n/Users/x/.nvm/versions/node/v22.3.0/bin/node 22.3.0\nbye')).toBe('/Users/x/.nvm/versions/node/v22.3.0/bin/node')
  expect(nodeIn('/usr/local/bin/node 18.20.4')).toBe(null)
  expect(nodeIn('zsh: command not found: node')).toBe(null)
})

test('/tracker says what is missing, and works once it is there', async ($, on) => {
  on('command.register', () => ({ value: { command: 'tracker' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  mac(on)
  mock.clock(on)
  mock.store(on)
  on('ui.log', () => ({ value: undefined }))
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: '[]' }], isError: false } }))
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', () => {
    throw new Error('no such file')
  })
  on('fs.write', () => ({ value: undefined }))
  on('fs.rename', () => ({ value: undefined }))
  let link = ''
  on('fs.read', (_, e) => {
    if (link && e.path.endsWith('/.data/cloud.json')) return { value: JSON.stringify({ slug: 's', url: link }) }
    throw new Error('no such file')
  })

  let built = false
  on('fs.exists', (_, e) => ({ value: built || !e.path.endsWith('/dist/index.html') }))
  // Node comes from the person's shell, as with nvm: it is in neither usual place.
  let node = ''
  const asked: string[] = []
  on('process.run', (_, e) => {
    if (!e.argv.join(' ').includes('process.execPath')) return ran('{}')
    asked.push(e.argv[0] ?? '')
    return ran(e.argv[0] === '/bin/zsh' ? node : '')
  })
  const started: string[] = []
  on('process.spawn', async function* (_, e) {
    started.push(e.argv.join(' '))
    return { value: { code: 0, signal: null } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const say = async () => (await $.command.run({ command: 'tracker', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })).text ?? ''

  expect(await say()).toContain('needs Node 22 or newer')
  expect(started).toEqual([])
  expect(asked.slice(0, 3)).toEqual(['/opt/homebrew/bin/node', '/usr/local/bin/node', '/bin/zsh'])

  node = '/Users/x/.nvm/versions/node/v22.3.0/bin/node 22.3.0'
  expect(await say()).toContain('npm install && npm run build')

  built = true
  expect(await say()).toContain('Make my phone link')
  expect(started.some(s => s.startsWith('/Users/x/.nvm/versions/node/v22.3.0/bin/node ') && s.endsWith('/server.mjs'))).toBe(true)

  link = 'https://claude.ai/artifact/MadeUp'
  expect(await say()).toContain(link)
})
