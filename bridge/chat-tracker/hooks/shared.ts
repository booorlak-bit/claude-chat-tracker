import type { EngineInterface } from 'claude-code'

// What the parts of the mod have in common.

export type Dollar = EngineInterface

/** A chat whose mod did a job this recently keeps it. */
const LEASE = 60_000
const me = Math.random().toString(36).slice(2)

export async function readJson<T>($: Dollar, path: string): Promise<T | null> {
  try {
    return JSON.parse((await $.fs.read(path)) as string) as T
  } catch {
    return null
  }
}

/** True if this chat's mod does the job `path` stands for; a second chat's mod waits until it stops. */
export async function takeLease($: Dollar, path: string): Promise<boolean> {
  const now = await $.clock.now()
  const lease = await readJson<{ by: string; at: number }>($, path)
  if (lease && lease.by !== me && now - lease.at < LEASE) return false
  await $.fs.write(path, JSON.stringify({ by: me, at: now }))
  return true
}
