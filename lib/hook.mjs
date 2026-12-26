// `peers hook <agent>`: one hook event of a terminal agent (Codex, Cursor) → lib/core.mjs → the agent's answer.
// pi calls `handle` in process from its extension (pi/index.ts); the same path, no `peers hook` process.
// Claude Code needs none of this: the mod (hooks/register.tsx) calls core in process.
// Each event is its own process, so the snapshot a pre-tool event takes waits on disk for the post-tool event:
//   ~/.claude/peers-run/snap/<session>-<tool use id>.json
// A `peers` command in the agent's shell has no session env: agents/<pid>.json maps the agent's process to it.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import * as codex from './agents/codex.mjs'
import * as cursor from './agents/cursor.mjs'
import * as pi from './agents/pi.mjs'
import { core, downText, holds, lostText, peerLinesLost, titleOf } from './core.mjs'
import { agentsSync, nodeIo } from './io.mjs'
import { delta } from './lines.mjs'
import { isAbs, slash, winOf } from './path.mjs'
import { platform } from './platform.mjs'

export const AGENTS = { codex, cursor, pi }
const STALE_MS = 60 * 60 * 1000
const run = home => `${home}/.claude/peers-run`

// pid -> { ppid, comm } for every process.
const procs = () => {
  const m = new Map()
  const [exe, ...args] = platform(process.platform).processList
  let out = ''
  try {
    out = execFileSync(exe, args, { encoding: 'utf8', windowsHide: true })
  } catch {}
  for (const line of out.split('\n')) {
    const x = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (x) m.set(+x[1], { ppid: +x[2], comm: x[3].trim() })
  }
  return m
}
const ancestors = (pid, table = procs()) => {
  const out = []
  for (let p = pid; p > 1 && out.length < 64; p = table.get(p)?.ppid ?? 0) out.push({ pid: p, comm: table.get(p)?.comm ?? '' })
  return out
}

// The agent process above this hook: later `peers` calls under it find the session. a.self: pid is the agent.
const mark = (home, a, session, pid, name) => {
  const agent = a.self ? { pid } : ancestors(pid).find(x => x.comm.split('/').pop().startsWith(a.exe))
  if (!agent) return
  const was = agentsSync(home).find(x => x.pid === agent.pid)
  put(home, agent.pid, { ...(was?.session === session ? was : {}), session, agent: a.name, at: Date.now(), ...(name ? { name } : {}) })
}
const put = (home, pid, { up, pid: _, ...d }) => {
  const path = `${run(home)}/agents/${pid}.json`
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.tmp`, JSON.stringify(d))
  renameSync(`${path}.tmp`, path)
}
// What an in-process agent does now, for the views and the queue: status busy or idle, waitingFor what it asks the person.
// The same words as Claude Code's session file (lib/io.mjs statusSync).
export const setState = (home, pid, state) => {
  const was = agentsSync(home).find(x => x.pid === pid)
  if (was && Object.entries(state).some(([k, v]) => (was[k] ?? null) !== v)) put(home, pid, { ...was, ...state, statusAt: Date.now() })
}

// An in-process agent that crashed wrote no end: end its ledgers, so it leaves the views and the guards. Any process
// may do it, as the owner is gone (a session that runs again under another pid keeps them).
export const reap = async (home, io = nodeIo) => {
  const all = agentsSync(home).filter(x => AGENTS[x.agent]?.self)
  const up = new Set(all.filter(x => x.up).map(x => x.session))
  for (const x of all.filter(x => !x.up)) {
    if (!up.has(x.session)) {
      const k = core({ home, session: x.session, agent: x.agent })(io)
      const roots = []
      for (const r of ownRoots(home, x.session)) if ((await k.loadMine(r).catch(() => null))?.ended === undefined) roots.push(r)
      await k.end(roots)
    }
    rmSync(`${run(home)}/agents/${x.pid}.json`, { force: true })
  }
}

// The session of the agent that runs this `peers` process, or null.
export const findSession = home => {
  try {
    for (const x of ancestors(process.ppid)) {
      const path = `${run(home)}/agents/${x.pid}.json`
      if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')).session
    }
  } catch {}
  return null
}

const sweep = home => {
  const now = Date.now()
  const up = new Set(agentsSync(home).filter(x => x.up).map(x => `${x.pid}.json`))
  for (const d of ['snap', 'agents', 'told']) {
    let names = []
    try {
      names = readdirSync(`${run(home)}/${d}`)
    } catch {}
    for (const n of names) {
      const p = `${run(home)}/${d}/${n}`
      try {
        // A mark goes only with its process: a session may stay open for days.
        const old = !(d === 'agents' && up.has(n)) && now - statSync(p).mtimeMs > { snap: 1, agents: 48, told: 24 * 14 }[d] * STALE_MS
        if (old) rmSync(p, { force: true })
      } catch {}
    }
  }
}

// The repos where this session has a ledger.
const ownRoots = (home, session) => {
  const dir = `${home}/.claude/peers`
  try {
    return readdirSync(dir)
      .filter(enc => existsSync(`${dir}/${enc}/${session}.json`))
      .map(decodeURIComponent)
  } catch {
    return []
  }
}

// One event: { out } (JSON to print), never a throw. pid: the hook's parent, for `mark`.
// mem: { seen, told, notes }, Maps an in-process agent keeps for its session: then a read or an edit of a file a peer
// touched since says so. A hook process has no memory between calls, so it says nothing.
export const handle = async (agent, e, { home, io = nodeIo, pid = process.ppid, mem } = {}) => {
  const a = AGENTS[agent]
  const ev = a?.parse(e)
  if (!ev?.session) return { out: {} }
  const session = `${a.name}_${ev.session}`
  // pi stays up: one core per session keeps what it read, so a command does not read every ledger and HEAD again.
  if (mem && mem.core?.session !== session) mem.core = { session, make: core({ home, session, agent: a.name }) }
  const k = (mem?.core.make ?? core({ home, session, agent: a.name }))(io)
  const snapPath = `${run(home)}/snap/${encodeURIComponent(session)}-${encodeURIComponent(ev.id || 'x')}.json`
  const win = winOf(home)
  // Ledgers key a file by its plain path: `./` and `../` go. A UNC path keeps its two slashes.
  const plain = p => (p.startsWith('//') ? '/' : '') + posix.normalize(p)
  const abs = p => ((p = slash(p, win)), plain(isAbs(p) ? p : `${slash(ev.cwd, win)}/${p}`))

  if (ev.event === 'start') {
    if (pid) mark(home, a, session, pid, ev.name)
    await reap(home, io).catch(() => {})
    sweep(home)
    // A resumed session's ledgers are live again.
    for (const r of ownRoots(home, session)) {
      const l = await k.loadMine(r).catch(() => null)
      if (l?.ended && holds(l)) await k.saveMine(l)
    }
    return { out: {} }
  }
  if (ev.event === 'end') {
    await k.end(ownRoots(home, session))
    return { out: {} }
  }
  // The read note: worked out before the tool, told with its result, errors too (a stale edit's refusal is the usual case).
  const touched = mem && ev.files[0] && (ev.reads || ev.tool === 'edit') ? abs(ev.files[0]) : null
  const noted = async said => {
    const note = mem?.notes.get(ev.id)
    mem?.notes.delete(ev.id)
    if (touched && !ev.failed) mem.seen.set(touched, await io.now())
    if (note && touched) mem.told.set(touched, note.at)
    const all = [...said, ...(note ? [note.text] : [])]
    return all.length ? a.context(all.join('\n')) : { out: {} }
  }
  if (touched && ev.event === 'pre') {
    const text = await k.peerLine(touched, Math.max(mem.seen.get(touched) ?? 0, mem.told.get(touched) ?? 0), !ev.reads).catch(() => null)
    if (text) mem.notes.set(ev.id, { text, at: await io.now() })
  }
  if (ev.tool === 'read') return ev.event === 'post' ? noted([]) : { out: {} }

  if (ev.event === 'pre') {
    if (pid && ev.tool === 'shell' && /\b(peers|mine)\b/.test(ev.command)) mark(home, a, session, pid, ev.name)
    const files = ev.files.map(abs)
    const shell = ev.tool === 'shell' ? await k.scope(ev.command, ev.cwd, ownRoots(home, session)) : null
    // An edit tool writes the files it names. No name: any repo of the session.
    const roots = shell?.roots ?? (files.length ? [] : [...new Set([...(await k.commandRoots(ev.command, ev.cwd)), ...ownRoots(home, session)])])
    for (const f of files) {
      const at = await k.locate(f)
      if (at && !roots.includes(at.root)) roots.push(at.root)
    }
    if (!roots.length) return { out: {} }
    const snap = await k.before(roots, files)
    if (ev.tool === 'shell') {
      const d = await k.guard(ev.command, ev.cwd, snap)
      if (d) return a.deny(d)
    }
    // A whole-file write must keep a peer's lines, as Claude Code's Write.
    if (ev.content !== undefined && files[0]) {
      const at = await k.locate(files[0])
      const d = at && (await k.writeDeny(at.root, at.rel, delta((await k.readText(files[0])) ?? '', ev.content)))
      if (d) return a.deny(d)
    }
    // An edit that takes out a peer's lines goes through; its result says so.
    if (ev.edits && files[0]) {
      const at = await k.locate(files[0])
      const body = at && (await k.readText(files[0]))
      if (body) {
        const next = ev.edits.reduce((t, x) => (x?.oldText && t.includes(x.oldText) ? t.replace(x.oldText, () => x.newText ?? '') : t), body)
        const mine = (await k.loadMine(at.root).catch(() => null))?.files[at.rel]
        snap.lost = lostText(peerLinesLost(await k.peersOf(at.root), at.rel, delta(body, next).removed, await k.liveKeys(at.root, at.rel), mine))
      }
    }
    snap.since = snap.at // no later than the oldest text in it
    snap.at = await io.now()
    snap.cmd = ev.command ?? ''
    snap.cwd = ev.cwd
    // What the model said before the call titles its edits (pi passes it; the hook agents send none).
    snap.title = titleOf(ev.title ?? '')
    // A shell command takes writes only where it reaches; a named file's repo counts too.
    if (ev.tool === 'shell') snap.reach = [...new Set([...shell.reach, ...(await Promise.all(files.map(f => k.locate(f)))).filter(Boolean).map(x => x.root)])]
    if (ev.tool === 'shell') {
      await k.begin(snap)
      // after() records nothing for a reader and skips a repo out of reach: neither goes to disk.
      if (snap.ro) return { out: {} }
      for (const r of Object.keys(snap.roots)) if (!snap.reach.includes(r)) delete snap.roots[r]
    }
    await io.write(snapPath, JSON.stringify(snap))
    return { out: {} }
  }

  // post: no snapshot means no pre event saw it (a read, or a hook that timed out): nothing to record.
  let snap
  try {
    snap = JSON.parse(await io.read(snapPath))
  } catch {
    return noted([])
  }
  rmSync(snapPath, { force: true })
  // In process only (pi): the files a command changed, whole, for /rewind. A tool edit names its own file.
  const whole = mem && ev.tool === 'shell' ? [] : undefined
  const hit = await k.after(snap, snap.title ?? '', whole)
  const res = await noted([
    ...(snap.lost && !ev.failed ? [snap.lost] : []),
    // An edit's lost lines are in snap.lost, and a whole write passed writeDeny: neither needs this.
    ...(hit.length && !ev.edits && ev.content === undefined ? [`peers: this command changed uncommitted peer files: ${hit.join(', ')}. Check them with git diff and put back any of their lines it broke.`] : []),
    ...(snap.unowned ? [downText(snap.unowned.down, snap.unowned.files)] : []),
  ])
  return whole?.length ? { ...res, whole, since: snap.since } : res
}

// Add (or with remove, take out) `peers hook <agent>` in the agent's hook config. root: a repo's own config.
export const install = (agent, { home, root, remove = false }) => {
  const a = AGENTS[agent]
  if (!a.install) throw new Error(`${agent} takes no hook config: load pi/index.ts as a pi extension (README, pi)`)
  const cmd = platform(process.platform).hookCommand(slash(home, winOf(home)), agent)
  const spec = a.install(cmd)
  const path = root ? spec.path(home).replace(home, root) : spec.path(home)
  const cfg = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : (spec.wrap?.({}) ?? {})
  cfg.hooks ??= {}
  for (const [ev, list] of Object.entries(spec.hooks)) {
    const cur = (cfg.hooks[ev] ??= [])
    if (remove) cfg.hooks[ev] = cur.filter(x => !spec.has([x], cmd))
    else if (!spec.has(cur, cmd)) cur.push(...list)
    if (!cfg.hooks[ev].length) delete cfg.hooks[ev]
  }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(cfg, null, 2) + '\n')
  return path
}
