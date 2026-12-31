// The work queue's files (lib/queue.mjs has the rules): the CLI's, under the board lock.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const readJson = path => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}
const writeJson = (path, v) => {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(v))
  renameSync(tmp, path)
}

// still: runs before each write of the queue or a serve file (the CLI: the lock is still ours).
export const store = (claimDir, still = () => {}) => {
  const qPath = join(claimDir, 'queue.json')
  const sDir = join(claimDir, 'serve')
  const sPath = s => join(sDir, `${s}.json`)
  return {
    read: () => {
      const q = readJson(qPath)
      return Array.isArray(q?.items) ? q.items : []
    },
    write: items => (still(), mkdirSync(claimDir, { recursive: true }), writeJson(qPath, { items })),
    lanes: s => readJson(sPath(s))?.lanes ?? null,
    serve: (s, lanes) => (still(), mkdirSync(sDir, { recursive: true }), writeJson(sPath(s), { session: s, lanes })),
    unserve: s => (still(), rmSync(sPath(s), { force: true })),
    // The board's waiting column ({ at, items }): `peers waiting --write` puts it here for the view.
    waiting: () => readJson(join(claimDir, 'waiting.json')),
    setWaiting: v => (mkdirSync(claimDir, { recursive: true }), writeJson(join(claimDir, 'waiting.json'), v)),
    // The board's testing column, the same shape: testing.json.
    testing: () => readJson(join(claimDir, 'testing.json')),
    setTesting: v => (mkdirSync(claimDir, { recursive: true }), writeJson(join(claimDir, 'testing.json'), v)),
    // session -> lanes, every serve file
    serving: () => {
      const out = new Map()
      try {
        for (const f of readdirSync(sDir).filter(f => f.endsWith('.json'))) {
          const v = readJson(join(sDir, f))
          if (v?.session) out.set(v.session, v.lanes)
        }
      } catch {}
      return out
    },
  }
}

