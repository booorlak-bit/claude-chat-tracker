import type { Dollar } from './shared'

// Where things are on this Mac: the Tracker's folder, the person's home folder and their Node.
// Nothing here is set by hand.

/** The mod's own folder inside the Tracker's. */
const MOD = '/bridge/chat-tracker'
/** The oldest Node the Tracker is built and tested with. */
const OLDEST = 22
/** With no Node found, look again this much later: the person may have installed one. */
const AGAIN = 60_000

/** The person's home folder. */
export async function homeOf($: Dollar): Promise<string> {
  const home = await $.env.get('HOME')
  return home ? home.replace(/\/+$/, '') : '/Users/' + ($.plugin.root.split('/')[2] ?? '')
}

/** The Tracker's folder: the one this mod lies in. A copy of the mod alone looks in ~/chat-tracker. */
export function appOf(root: string, home: string): string {
  const own = root.replace(/\/+$/, '')
  return own.endsWith(MOD) ? own.slice(0, -MOD.length) : `${home}/chat-tracker`
}

/** The path in what `node -p` printed, if that Node is new enough. A shell may print lines of its own around it. */
export function nodeIn(text: string): string | null {
  for (const line of text.split('\n')) {
    const found = /^(\/.+) (\d+)\.\d+\.\d+$/.exec(line.trim())
    if (found?.[1] && Number(found[2]) >= OLDEST) return found[1]
  }
  return null
}

const SAY = `process.execPath+" "+process.versions.node`

/** Runs one candidate and returns the Node it leads to, or null. */
async function tryNode($: Dollar, argv: string[], timeoutMs: number): Promise<string | null> {
  try {
    return nodeIn((await $.process.run(argv, { timeoutMs })).stdout)
  } catch {
    return null
  }
}

let found: string | null = null
let looking: Promise<string | null> | null = null
let triedAt = -Infinity

async function look($: Dollar): Promise<string | null> {
  for (const path of ['/opt/homebrew/bin/node', '/usr/local/bin/node']) {
    const node = await tryNode($, [path, '-p', SAY], 10_000)
    if (node) return node
  }
  // nvm, fnm, Volta and others set Node up in the shell's own files, so the shell is asked as a terminal would.
  const shell = (await $.env.get('SHELL')) || '/bin/zsh'
  return tryNode($, [shell, '-lic', `node -p '${SAY}'`], 20_000)
}

/** The Node to run the Tracker's scripts with, or null if this Mac has none that is new enough. */
export async function nodeOf($: Dollar, now = false): Promise<string | null> {
  if (found) return found
  if (looking) return looking
  const at = await $.clock.now()
  if (!now && at - triedAt < AGAIN) return null
  triedAt = at
  looking = look($)
  try {
    found = await looking
    return found
  } finally {
    looking = null
  }
}
