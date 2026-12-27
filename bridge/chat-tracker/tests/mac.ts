import { mock } from 'claude-code/testing'
import type { On } from 'claude-code'

// A made-up Mac for the tests: a home folder and a Node.

export const NODE = '/usr/local/bin/node'

export const ran = (stdout: string, exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/** Answers the mod's search for Node; null for any other program. */
export const nodeAsked = (argv: readonly string[]) => (argv.includes('-p') ? ran(argv[0] === NODE ? `${NODE} 22.18.0\n` : '') : null)

export const mac = (on: On) => mock.env(on, { HOME: '/Users/x', SHELL: '/bin/zsh' })
