// The message boxes' files (lib/mail.mjs has the rules), and who can get a message now.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { atLeast, downOf, idOf, MODS, SESSIONS } from './core.mjs'
import { agentsSync } from './io.mjs'
import { KEEP_MS, MAIL } from './mail.mjs'

const MAIL_SINCE = '0.62.0'
const readJson = path => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}
const names = dir => {
  try {
    return readdirSync(dir).filter(f => f.endsWith('.json'))
  } catch {
    return []
  }
}
const runs = pid => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e?.code === 'EPERM'
  }
}

// Every live session a message can reach: [{ session, id, name, agent, status, dir, ready }].
// ready false: its peers is older than messages, so the message waits for a reload.
// Claude Code: a running session with a live mod. pi's own Claude Code child has no mod, so it is never listed.
export const targetsSync = (home, now = Date.now()) => {
  const out = []
  for (const d of agentsSync(home))
    if (d.up && d.agent === 'pi') out.push({ session: d.session, id: idOf(d), name: d.name || null, agent: 'pi', status: d.waitingFor ? 'waits on the user' : (d.status ?? null), dir: d.cwd ? basename(d.cwd) : null, ready: !!d.mail })
  for (const f of names(SESSIONS(home))) {
    const s = readJson(join(SESSIONS(home), f))
    if (typeof s?.sessionId !== 'string' || typeof s.pid !== 'number' || s.parkedJobId || !runs(s.pid)) continue
    const m = readJson(join(MODS(home), `${s.pid}.json`))
    // no mod file, or one an older process with this pid left
    if (!m || (m.at ?? 0) < (s.startedAt ?? 0) || downOf([m], [s], now).length) continue
    out.push({ session: s.sessionId, id: idOf({ session: s.sessionId }), name: s.nameSource === 'user' && s.name ? s.name : null, agent: 'claude', status: s.waitingFor ? 'waits on the user' : (s.status ?? null), dir: s.cwd ? basename(s.cwd) : null, ready: atLeast(m.version, MAIL_SINCE) })
  }
  return out
}

export const mailbox = home => {
  const dir = (session, kind) => join(MAIL(home), session, kind)
  const list = (session, kind) =>
    names(dir(session, kind)).map(f => readJson(join(dir(session, kind), f))).filter(m => m?.id && typeof m.text === 'string').sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
  return {
    unread: session => list(session, 'new'),
    told: session => list(session, 'told'),
    isTold: m => names(dir(m.to, 'told')).includes(`${m.id}.json`),
    // Written whole, then renamed: the receiver never reads half a message.
    send: m => {
      mkdirSync(dir(m.to, 'new'), { recursive: true })
      const path = join(dir(m.to, 'new'), `${m.id}.json`)
      writeFileSync(`${path}.tmp`, JSON.stringify(m))
      renameSync(`${path}.tmp`, path)
    },
    // The receiver's model has them. A second mark of one id does nothing.
    tell: (session, ids) => {
      mkdirSync(dir(session, 'told'), { recursive: true })
      for (const id of ids)
        if (/^\w+$/.test(id))
          try {
            renameSync(join(dir(session, 'new'), `${id}.json`), join(dir(session, 'told'), `${id}.json`))
          } catch {}
      for (const f of names(dir(session, 'told')))
        try {
          const path = join(dir(session, 'told'), f)
          if (Date.now() - statSync(path).mtimeMs > KEEP_MS) rmSync(path, { force: true })
        } catch {}
    },
  }
}
