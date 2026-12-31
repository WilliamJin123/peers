// lib/core.mjs's io on node: what `peers hook` uses where the mod uses `$`.
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { CLAIMS, downOf, MODS, namesOf, runningOf, SESSIONS, spread } from './core.mjs'

const kindOf = x => (x.isFile() ? 'file' : x.isDirectory() ? 'dir' : 'other')

export const nodeIo = {
  read: p => readFile(p, 'utf8'),
  write: async (p, t) => {
    await mkdir(dirname(p), { recursive: true })
    // Temp file, then rename: a reader never sees a half-written ledger.
    const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
    await writeFile(tmp, t)
    await rename(tmp, p)
  },
  list: async d => (await readdir(d, { withFileTypes: true })).map(e => ({ name: e.name, kind: kindOf(e) })),
  stat: async p => {
    const s = await stat(p)
    return { mtimeMs: s.mtimeMs, size: s.size, kind: kindOf(s) }
  },
  run: (argv, { timeoutMs }) =>
    new Promise(res =>
      execFile(argv[0], argv.slice(1), { timeout: timeoutMs, maxBuffer: 1 << 28, encoding: 'utf8', windowsHide: true }, (err, stdout) =>
        res({ exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout ?? '' }),
      ),
    ),
  now: async () => Date.now(),
  sleep: ms => new Promise(r => setTimeout(r, ms)),
  gone: pid => gone(JSON.stringify({ pid })),
}

// core.mjs's runningOf, read at once: for the CLI and the view server, which read ledgers in sync.
// alive: drop a file whose pid is gone (a crash leaves it): a claim or an open file must not hold forever on it.
export const gone = t => {
  try {
    const pid = JSON.parse(t)?.pid
    if (typeof pid !== 'number') return false
    process.kill(pid, 0)
    return false
  } catch (e) {
    return e?.code === 'ESRCH'
  }
}
export const runningSync = (home, alive = false) => {
  try {
    const dir = SESSIONS(home)
    const texts = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => {
      try {
        return readFileSync(`${dir}/${f}`, 'utf8')
      } catch {
        return ''
      }
    })
    const ids = runningOf(texts, alive ? nodeIo.gone : undefined)
    // pi's sessions too, for the claims and the queue. null (no Claude Code list to go by) stays null.
    if (ids) for (const d of agentsSync(home)) if (d.up) ids.add(d.session)
    return ids
  } catch {
    return null
  }
}
// Live sessions whose peers mod is down (WA-1584, core downOf), read at once: for the CLI and the git shim.
export const downSync = (home, now = Date.now()) => {
  const json = p => {
    try {
      const t = readFileSync(p, 'utf8')
      return gone(t) ? null : JSON.parse(t)
    } catch {
      return null
    }
  }
  try {
    const sessions = readdirSync(SESSIONS(home)).filter(f => f.endsWith('.json')).map(f => json(`${SESSIONS(home)}/${f}`)).filter(Boolean)
    const mods = sessions.map(s => typeof s.pid === 'number' && json(`${MODS(home)}/${s.pid}.json`)).filter(Boolean)
    return downOf(mods, sessions, now)
  } catch {
    return []
  }
}
// Every claim file (lib/claims.mjs). A torn one (a write mid-rename never shows; a hand edit might) is skipped.
export const claimsSync = home => {
  try {
    const dir = CLAIMS(home)
    return readdirSync(dir)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        try {
          return JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))
        } catch {
          return null
        }
      })
      .flatMap(spread)
  } catch {
    return []
  }
}

// Each running Claude session's state from its session file: busy or idle, and what it waits on (a question, a permission).
//   Map session id -> { status, waitingFor, at }. A parked terminal is left out, as in runningOf.
// ~/.claude/peers/config.json, over the defaults. boxScrollback: the events a session's box keeps, as a terminal's scrollback.
export const CONFIG = { boxScrollback: 50 }
export const configSync = home => {
  try {
    const d = JSON.parse(readFileSync(`${home}/.claude/peers/config.json`, 'utf8'))
    return { ...CONFIG, ...(d && typeof d === 'object' ? d : {}) }
  } catch {
    return { ...CONFIG }
  }
}

// The /rename names, read at once: the CLI's holder marks.
export const namesSync = home => {
  const agents = agentsSync(home).filter(d => d.name).map(d => [d.session, d.name])
  try {
    const dir = SESSIONS(home)
    return new Map([...agents, ...namesOf(readdirSync(dir).filter(f => f.endsWith('.json')).map(f => {
      try {
        return readFileSync(`${dir}/${f}`, 'utf8')
      } catch {
        return ''
      }
    }))])
  } catch {
    return new Map(agents)
  }
}

// The agents that run peers in process (pi): agents/<pid>.json, written by lib/hook.mjs `mark` and `setState`.
//   [{ pid, session, agent, name?, status?, waitingFor?, statusAt?, up }]   up: its process runs
export const agentsSync = home => {
  const dir = `${home}/.claude/peers-run/agents`
  try {
    return readdirSync(dir).filter(f => /^\d+\.json$/.test(f)).flatMap(f => {
      try {
        const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))
        const pid = Number(f.slice(0, -5))
        return d?.session ? [{ ...d, pid, up: !gone(JSON.stringify({ pid })) }] : []
      } catch {
        return []
      }
    })
  } catch {
    return []
  }
}

export const statusSync = home => {
  const out = new Map()
  for (const d of agentsSync(home)) if (d.up && d.status) out.set(d.session, { status: d.status, waitingFor: d.waitingFor ?? null, statusAt: d.statusAt ?? null })
  try {
    const dir = SESSIONS(home)
    for (const f of readdirSync(dir).filter(f => f.endsWith('.json')))
      try {
        const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))
        if (typeof d?.sessionId === 'string' && !d.parkedJobId)
          out.set(d.sessionId, { status: d.status ?? null, waitingFor: d.waitingFor ?? null, statusAt: d.statusUpdatedAt ?? null })
      } catch {}
  } catch {}
  return out
}
