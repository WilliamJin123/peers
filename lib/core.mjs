// The ledger and the edit capture, shared by every agent: the Claude Code mod (hooks/register.tsx)
// and `peers hook <agent>` (lib/hook.mjs) for Codex, Cursor and the rest.
// It does no I/O of its own. `io` gives it the files, git and the clock:
//   read(path) → text (throws), write(path, text) (makes the folder), list(dir) → [{ name, kind }],
//   stat(path) → { mtimeMs, kind, size } (throws), run(argv, { timeoutMs }) → { exitCode, stdout },
//   now() → ms, gone(pid) → its process is dead (optional: without it, run asks node).
// Ledger: <home>/.claude/peers/<encodeURIComponent(repo root)>/<session>.json.
import { ago } from './ago.mjs'
import { gitHit, HINT, readOnly, scan } from './guard.mjs'
import { change, delta, merge, statusPaths, unclaimed, yields } from './lines.mjs'
import { isAbs, slash, winOf } from './path.mjs'

export const LIVE_MS = 12 * 60 * 60 * 1000
// A ledger counts as a peer once it holds work: a file, a commit or a task. An empty one is a run that
// started and stopped (a headless `claude -p`, a subagent host) and names no work: it shows nowhere.
export const holds = l => Object.keys(l?.files ?? {}).length > 0 || (l?.commits ?? []).length > 0 || !!l?.ticket
// Claude Code's list of running sessions: ~/.claude/sessions/<pid>.json, each with its sessionId. A session
// can write its ledger after its end (a late hook), so `ended` alone lets a closed session come back.
// null when the list is missing or names no session (an engine without it): then the end mark decides.
export const SESSIONS = home => `${home}/.claude/sessions`
// Claims: one file per session, the CLI's alone (lib/claims.mjs). The mod reads them, and moves one on /resume.
export const CLAIMS = home => `${home}/.claude/peers-claims`
// The views read ledgers: each gets its session's claim, and a ticket left in a ledger before 0.21.0 goes.
// A session may hold several tasks: `ticket` is the one its commits name, `also` the rest, newest first.
// One record per task, so every reader counts each as held. next: not the current one.
export const spread = c =>
  !c?.session || !c.ticket
    ? []
    : [c, ...(c.also ?? []).filter(a => a?.ticket && a.ticket !== c.ticket).map(a => ({ ...c, also: undefined, ticket: a.ticket, title: a.title ?? null, claimed: a.claimed ?? c.claimed, queued: a.queued, next: true }))]
export const overlay = (ledgers, claims) => {
  const by = new Map(claims.filter(c => c?.ticket && !c.next).map(c => [c.session, c]))
  return ledgers.map(l => {
    if (!l) return l
    const c = by.get(l.session)
    if (c) return { ...l, ticket: c.ticket, title: c.title ?? undefined, claimed: c.claimed }
    return l.ticket || l.title || l.claimed ? { ...l, ticket: undefined, title: undefined, claimed: undefined } : l
  })
}
// Each process's loaded mod version by pid, for `peers doctor`: an open session keeps its mod until restart.
export const MODS = home => `${home}/.claude/peers-mods`
// Mod heartbeat (WA-1584): Claude Code unloads a mod that crashes its hooks worker, and the session runs on with no
// ledger writes. From BEAT_SINCE the mod writes `beat` into its MODS file every BEAT_MS; a running session whose
// beat is older than DOWN_MS is down. Older mods write no beat: never counted down.
export const BEAT_MS = 30_000
export const DOWN_MS = 120_000
export const BEAT_SINCE = '0.55.0'
export const atLeast = (v, min) => {
  const a = String(v ?? '0').split('.').map(Number)
  const b = min.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0)
  return true
}
// mods, sessions: parsed MODS and SESSIONS files of live processes. Down ones: { pid, session, cwd, name, since }.
export const downOf = (mods, sessions, now) => {
  const byPid = new Map(sessions.filter(s => typeof s?.pid === 'number' && typeof s.sessionId === 'string').map(s => [s.pid, s]))
  const out = []
  for (const m of mods) {
    const s = byPid.get(m?.pid)
    // A file older than the process: a reused pid, its writer gone.
    if (!s || s.parkedJobId || !atLeast(m.version, BEAT_SINCE) || (m.at ?? 0) < (s.startedAt ?? 0)) continue
    const beat = Math.max(m.beat ?? 0, m.at ?? 0)
    if (now - beat > DOWN_MS) out.push({ pid: m.pid, session: s.sessionId, cwd: s.cwd ?? '', name: s.nameSource === 'user' && s.name ? s.name : null, since: beat })
  }
  return out
}
export const downName = d => d.name ?? `cc-${d.session.slice(0, 4)}`
const hhmm = t => new Date(t).toTimeString().slice(0, 5)
export const downSelfText = d =>
  `peers: this session's peers mod has been down since ${hhmm(d.since)} (Claude Code unloaded it). Your edits since then are in no ledger. Run /reload-plugins, or restart (exit, then claude --resume). Then run peers take <file> for each file you changed.`
export const downText = (list, files) =>
  `peers: ${list.map(d => `${downName(d)} has had no peers mod since ${hhmm(d.since)}`).join('; ')} (Claude Code unloaded it), so its edits go unrecorded. This command left ${files.join(', ')} unowned: they may be its edits. Any of them yours: peers take <file>.`
// Shell commands still running, one file per session: { id: { from, reach } }. Peers yield to them (0.18.7).
export const ACTS = home => `${home}/.claude/peers-run/acts`
// Past this a command record is stale: Bash runs at most 10 min in the foreground.
const ACT_MS = 15 * 60 * 1000
// A terminal that moved its work to a background job (parkedJobId) counts as gone: the job runs on under its own id.
// dead: says a pid's process is gone (a crash leaves its file). Every file dead is an empty list, not a missing one.
export const runningOf = (texts, dead = () => false) => {
  const ids = new Set()
  let any = false
  for (const t of texts)
    try {
      const d = JSON.parse(t)
      if (typeof d?.sessionId !== 'string') continue
      any = true
      if (!d.parkedJobId && !dead(d.pid)) ids.add(d.sessionId)
    } catch {}
  return any ? ids : null
}
// The names the person gave running sessions (/rename): the running list has them, no transcript read.
export const namesOf = texts => {
  const names = new Map()
  for (const t of texts)
    try {
      const d = JSON.parse(t)
      if (typeof d?.sessionId === 'string' && d.nameSource === 'user' && d.name) names.set(d.sessionId, d.name)
    } catch {}
  return names
}
// The list holds Claude sessions only: a Codex or Cursor ledger (agent set, id prefixed) keeps the end mark.
const listed = l => !l.agent || l.agent === 'claude'
// On the list it is live however long it wrote nothing (its open files stay guarded), so the caller's list must leave out
// dead processes. Not on it: the last write in LIVE_MS, and no end mark.
export const isLive = (l, now, running) =>
  holds(l) && (running && listed(l) ? running.has(l.session) : now - l.updated < LIVE_MS && !(l.ended && l.updated - l.ended < 5000))
export const SNAPSHOT_MAX = 512 * 1024
// A NUL near the start, as git tells a binary: it has no lines to diff, so no body is kept (films/ held 45 MB of them).
export const isBinary = t => t.slice(0, 8000).includes('\0')
// No file over this is read for its lines (the mod's own read cap): a peer's 100 MB video ran a pi session out of memory.
export const LINES_MAX = 4 * 1024 * 1024
// Untracked files no ledger names: bodies for the newest only, this many bytes per repo (WA-1584: tasks/ holds 30 MB).
export const LOOSE_BODIES = 2 * 1024 * 1024
// mtime and clock skew a command's window allows.
export const SLACK_MS = 2000
// readJson's answer for a file that exists but does not parse.
export const TORN = Symbol('torn')
const EDITS_MAX = 20
// A command that changed more files than this (a codegen, a render) hands none of them whole.
const WHOLE_MAX = 300
// The mod's $.fs.read rejects a file over 4 MiB: a ledger stays under LEDGER_CAP (WA-1099 lost one at 4 MiB).
export const LEDGER_PRUNE = 1 << 20
export const LEDGER_CAP = 3 << 20
// A ledger past LEDGER_PRUNE drops the entries of clean files (committed or reverted: old keys only mislead).
// Still past LEDGER_CAP: the biggest entries lose their keys and hold the whole file until a commit (holding).
export const compact = (l, open) => {
  let size = JSON.stringify(l).length
  if (size <= LEDGER_PRUNE) return false
  for (const rel of Object.keys(l.files)) if (!open.has(rel)) delete l.files[rel]
  size = JSON.stringify(l).length
  const big = Object.values(l.files).map(e => [JSON.stringify(e).length, e]).sort((a, b) => b[0] - a[0])
  for (const [n, e] of big) {
    if (size <= LEDGER_CAP) break
    e.added = []
    e.removed = []
    delete e.near
    for (const x of e.edits ?? []) x.k = []
    size -= n - JSON.stringify(e).length
  }
  return true
}
const ABS_PATH = /(?:^|[\s='"])((?:[A-Za-z]:[\\/]|\/)[^\s'"`;|&>]+)/g

// An edit's title: the first sentence of what the model said before it, as plain text.
export const titleOf = raw => {
  const line = raw.split('\n').map(x => x.trim()).filter(Boolean).pop() ?? ''
  const plain = line.replace(/[*_`#>]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim()
  const first = /^(.+?[.!?])(\s|$)/.exec(plain)?.[1] ?? plain
  return first.replace(/[:.]\s*$/, '').slice(0, 120).trim()
}

// The rules every agent's model reads (Claude Code's prompt.compose, the pi extension).
export const RULES =
  'Peers: other agent sessions edit this same checkout. Changes in files you did not touch are theirs: never mention, revert, stage or commit them. ' +
  'Your files: `peers status`, `peers diff`, `peers commit -m "..."`. Check your work with `peers check` (the repo gate on your files only), never the gate on the shared tree. Next task: `peers ready`. Bind one with `peers claim <id>`; `peers close -r "..."` closes it. A session may hold several. Accept a hand-off: claim it at once. Do not edit task status by hand. ' +
  'Before a group of edits, say in one line what they do, like a commit subject: peers shows it as their title.'

// The session's short id, `cc-2724` (`codex-…`, `cursor-…`): the one name that never changes.
// A time-ordered id (UUIDv7, pi's) starts with the clock: sessions of one day share it, so its end names it.
const shortId = id => (/^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(id) ? id.slice(-4) : id.slice(0, 4))
export const idOf = l => `${l.agent && l.agent !== 'claude' ? l.agent : 'cc'}-${shortId(l.session.replace(/^[a-z]+_/, ''))}`
export const nameOf = l => l.ticket ?? idOf(l)
// The views show `#12` for `owner/repo#12`: the repo is in the ledger, the band has no room for it.
export const shortTicket = t => t?.replace(/^[^\s#/]+\/[^\s#/]+(?=#\d+$)/, '') ?? null

export const dirOf = p => p.slice(0, p.lastIndexOf('/')) || '/'

// A command's text names rel: its repo path, or its file name as a whole word (`wren.c4`, not `c4`).
export const names = (cmd, rel) => {
  if (!cmd) return false
  if (cmd.includes(rel)) return true
  const base = rel.slice(rel.lastIndexOf('/') + 1)
  if (base.length < 4) return false
  const at = cmd.split(/[\s'"`=;|&>()]+/).map(w => w.slice(w.lastIndexOf('/') + 1))
  return at.includes(base)
}

const norm = p => {
  const out = []
  for (const s of p.split('/')) s === '..' ? out.length > 1 && out.pop() : s && s !== '.' && out.push(s)
  return (/^[A-Za-z]:/.test(out[0] ?? '') ? '' : '/') + out.join('/')
}
// Where a command works: its cwd, each `cd` target, each path word in it (a word after a `cd` resolves from there).
// Absolute, `/` spelled. A tool writes mostly under these.
export const placesOf = (cmd, cwd, home = '', win = false) => {
  let at = cwd ? slash(cwd, win) : ''
  const out = new Set(at ? [norm(at)] : [])
  const abs = p => (p.startsWith('~') ? `${slash(home, win)}${p.slice(1)}` : isAbs(p) ? p : at ? `${at}/${p}` : null)
  const words = (cmd ?? '').split(/[\s;&|()<>]+/)
  for (let i = 0; i < words.length && out.size < 40; i++) {
    let w = words[i].replace(/^['"]|['"]$/g, '')
    if (w === 'cd' && words[i + 1]) {
      const p = abs(slash(words[++i].replace(/^['"]|['"]$/g, ''), win))
      if (p) out.add((at = norm(p)))
      continue
    }
    w = w.slice(w.indexOf('=') + 1)
    if (!w.includes('/') || w.startsWith('-') || w.includes('://') || /[$*{`]/.test(w)) continue
    const p = abs(slash(w, win))
    if (p) out.add(norm(p).replace(/\/$/, ''))
  }
  return [...out]
}
// The deepest of places that holds abs: its length; 0 for none.
export const nearest = (places, abs) => Math.max(0, ...(places ?? []).filter(p => abs === p || abs.startsWith(`${p}/`)).map(p => p.length))


// A peer's edits to rel that no commit of theirs has taken yet.
export const uncommitted = (p, rel) => {
  const e = p.files[rel]
  return !!e && !p.commits.some(c => c.at >= e.last && c.files.includes(rel))
}

// A peer still holds rel: uncommitted, and its lines are in rel's diff from HEAD (live: delta(HEAD, now)).
// A commit by any route (git commit, push.sh) puts the lines in HEAD: then it holds nothing. No line data: holds while dirty.
// mine: my own entry for rel. A line both claim counts for neither, as in `owner` (peers diff --who), unless the diff
// has two copies of it (live.twice): then one is the peer's. After my `peers take` of their last edit, all are mine.
// near: the CLI's live has the marks of short and repeated lines (lines.mjs); a peer whose own are still there holds.
export const holding = (p, rel, live, mine) => {
  if (!uncommitted(p, rel)) return false
  if (!live) return true
  if (!live.whole && !live.added.length && !live.removed.length && !live.near?.length) return false
  const e = p.files[rel]
  const near = (e.near ?? []).some(k => live.near?.includes(k) && !mine?.near?.includes(k))
  // No line data (an old mod, plain lines): held until a commit after its last edit touches rel.
  if (live.whole || (!e.added?.length && !e.removed?.length)) return near || !(live.at > e.last)
  const a = new Set(live.added)
  const r = new Set(live.removed)
  const ma = new Set(mine?.added)
  const mr = new Set(mine?.removed)
  const two = new Set(mine?.took >= e.last ? [] : live.twice)
  return near || (e.added ?? []).some(k => a.has(k) && (!ma.has(k) || two.has(k))) || (e.removed ?? []).some(k => r.has(k) && (!mr.has(k) || two.has(k)))
}

// Peer lines (uncommitted, not in HEAD) among the lines an edit takes out of rel.
export const peerLinesLost = (peers, rel, removed, live, mine) => {
  const gone = new Set(removed)
  if (live) for (const k of [...gone]) if (!live.added.includes(k)) gone.delete(k)
  for (const k of mine?.added ?? []) gone.delete(k)
  const out = []
  for (const p of peers) {
    if (!holding(p, rel, live, mine)) continue
    const lines = (p.files[rel]?.added ?? []).filter(k => gone.has(k))
    if (lines.length) out.push({ peer: p, lines })
  }
  return out
}

// The warning an edit's result carries when it took out a peer's lines (peerLinesLost), or null.
export const lostText = lost =>
  lost.length ? `peers: this edit removed uncommitted lines of ${lost.map(x => `${nameOf(x.peer)} (${quote(x.lines)})`).join(', ')}. Put them back unless you agreed this with them.` : null

export const quote = lines =>
  lines
    .slice(0, 3)
    .map(x => `\`${x.trim().slice(0, 80)}\``)
    .join(', ') + (lines.length > 3 ? ` and ${lines.length - 3} more` : '')

// me: { home, session, agent, backlog }; backlog is the Backlog.md folder (BACKLOG_CWD), for task titles. The caches last for the session; each call binds them to its own io
// (a mod's `$` lasts one dispatch): `const c = core(me)`, then `c(io).record(...)`.
// Two ledger entries for one file (rename): span of both, lines of both, the newer action's from and named.
export const joinEntry = (a, b) => {
  if (!a) return b
  const [old, cur] = a.last >= b.last ? [b, a] : [a, b]
  return {
    ...old,
    ...cur,
    first: Math.min(a.first, b.first),
    added: merge(old.added, cur.added),
    removed: merge(old.removed, cur.removed),
    ...((old.near || cur.near) && { near: merge(old.near, cur.near) }),
    edits: [...(old.edits ?? []), ...(cur.edits ?? [])].slice(-EDITS_MAX),
  }
}

export const core = me => {
  const win = winOf(me.home)
  me = { ...me, win, home: slash(me.home, win), backlog: slash(me.backlog, win) }
  const rootByDir = new Map()
  const roots = new Set() // every repo this session touched
  const text = new Map() // abs path -> content at mtime, so a command's edit splits into lines
  const said = { tasks: { at: 0, map: new Map() }, found: new Map(), titles: new Map() }
  const parsed = new Map() // ledger path -> { mtime, size, l }: a peer's ledger is parsed again only after it changes
  const status = new Map() // root -> { key, at, set }: git status again only after the index, HEAD or a ledger moved
  const lives = new Map() // root\0rel -> { file, key, sha, v }: liveKeys again only after the file or its blob in HEAD moved
  const heads = new Map() // root\0rel -> { key, sha, head, at }: HEAD's side of liveKeys; a write to rel never forks git
  const trees = new Map() // root -> { key, p }: HEAD's files and their blobs, one fork per repo state
  const acts = {} // this session's running shell commands, id -> { from, reach }: parallel calls write one file
  const chains = new Map() // file key -> the last queued read-modify-write: one at a time, across dispatches
  return io => api(io, me, { rootByDir, roots, text, said, parsed, status, lives, heads, trees, acts, chains })
}

// The transcript's own titles: the name the person gave the session, else the one Claude Code made.
// perl, not grep: macOS grep takes 0.8 s on a 60 MB transcript, perl 0.04 s. It prints the last of each kind.
// argv: path, start byte. Transcripts reach 2 GB and every session scans every other one: never the whole file twice.
const TITLE_PL = 'open F, "<", $ARGV[0] or exit 1; seek F, $ARGV[1], 0; while (<F>) { while (/"(custom|ai)Title":"(?:[^"\\\\]|\\\\.)*"/g) { $t{$1} = $& } } print "$t{custom}\\n$t{ai}\\n"'
const TITLE_TAIL = 64 * 2 ** 20 // first scan: Claude Code writes the titles again near the end (within 1 MB on 1-2 GB files)
const TITLE_BACK = 2 ** 20 // later scans: start this far before the last end, for a line cut in two
export const titlesOfScan = out => {
  const got = { customTitle: null, aiTitle: null }
  for (const line of out.split('\n').filter(Boolean))
    try {
      Object.assign(got, JSON.parse(`{${line}}`))
    } catch {}
  return { custom: got.customTitle || null, ai: got.aiTitle || null }
}
export const titleOfScan = out => {
  const t = titlesOfScan(out)
  return t.custom || t.ai
}
const TITLE_MS = 20_000
// argv: pids. Prints the dead ones; another user's process (EPERM) lives.
const DEAD_JS = 'for (const p of process.argv.slice(1)) try { process.kill(+p, 0) } catch (e) { if (e.code === "ESRCH") console.log(p) }'
const STATUS_MS = 30_000

const api = (io, me, { rootByDir, roots, text, said, parsed, status, lives, heads, trees, acts, chains }) => {

  const ledgerDir = root => `${me.home}/.claude/peers/${encodeURIComponent(root)}`
  const ownPath = root => `${ledgerDir(root)}/${me.session}.json`
  const readText = async p => {
    try {
      return await io.read(p)
    } catch {
      return null
    }
  }
  // A file mid-write (the mod's write is not atomic) parses on a later try. Still bad: TORN, never "no file".
  // Unreadable but there (over the mod's 4 MiB read cap): TORN, never "no file", or a fresh ledger replaces it.
  const readJson = async p => {
    for (let i = 0; ; i++) {
      const t = await readText(p)
      if (t === null) return (await io.stat(p).then(() => true, () => false)) ? TORN : null
      try {
        return JSON.parse(t)
      } catch {
        if (i >= 4) return TORN
        await io.sleep(15)
      }
    }
  }
  const readOk = async p => {
    const v = await readJson(p)
    return v === TORN ? null : v
  }
  const git = async (root, args, timeoutMs = 5000) => {
    try {
      // No optional locks: a read never takes index.lock from a peer's commit or a release script.
      return await io.run(['git', '--no-optional-locks', '-C', root, ...args], { timeoutMs })
    } catch {
      return { exitCode: 1, stdout: '' }
    }
  }

  const rootOf = async dir => {
    dir = slash(dir, me.win)
    const hit = rootByDir.get(dir)
    if (hit !== undefined) return hit
    const r = await git(dir, ['rev-parse', '--show-toplevel'])
    if (r.exitCode === 0) {
      const root = slash(r.stdout.trim(), me.win)
      rootByDir.set(dir, root)
      roots.add(root)
      return root
    }
    // A folder a Write is about to make does not exist yet: its parent says the repo. Never keep that miss,
    // or every later edit in the new folder goes unrecorded (WA-933).
    if (await io.stat(dir).then(() => false, () => true)) {
      const up = dirOf(dir)
      return up !== dir && up.includes('/') ? rootOf(up) : null
    }
    rootByDir.set(dir, null)
    return null
  }
  // The repo and repo-relative path of an absolute path, or null outside a repo.
  const locate = async abs => {
    abs = slash(abs, me.win)
    const root = abs ? await rootOf(dirOf(abs)) : null
    return root && abs.startsWith(root + '/') ? { root, rel: abs.slice(root.length + 1) } : null
  }

  // Torn: throw, never start a fresh ledger over the real one.
  const loadMine = async root => {
    const now = await io.now()
    const l = await readJson(ownPath(root))
    if (l === TORN) throw new Error(`peers: ledger unreadable, not written: ${ownPath(root)}`)
    // updated 0: no write yet. The band's git status cache keys on it, so it must not move on each read.
    return l ?? { v: 1, session: me.session, agent: me.agent, root, started: now, updated: 0, files: {}, commits: [] }
  }
  const saveMine = async l => {
    delete l.ended
    l.updated = await io.now()
    await io.write(ownPath(l.root), JSON.stringify(l))
  }

  // rels changed by one action that began at `from`; deltas: rel -> { added, removed }.
  // named: the rels the action named (a tool edit names its file; a command, the paths in its text).
  // One read-modify-write of a file at a time in this process: parallel tool calls lost each other's writes.
  const serial = (root, fn) => {
    const run = (chains.get(root) ?? Promise.resolve()).then(fn, fn)
    chains.set(root, run.catch(() => {}))
    return run
  }
  // Never throws: a hook that throws after its tool ran could run the tool again. A torn ledger skips this record.
  const record = (root, rels, deltas, title, from, named) => serial(root, () => record1(root, rels, deltas, title, from, named)).catch(() => {})
  const record1 = async (root, rels, deltas = new Map(), title = '', from, named = new Set(rels)) => {
    if (rels.length === 0) return
    const l = await loadMine(root)
    const now = await io.now()
    for (const rel of rels) {
      const e = (l.files[rel] ??= { first: now, last: now })
      e.from = from ?? now
      e.last = now
      e.named = named.has(rel)
      const d = deltas.get(rel)
      if (d) {
        e.added = merge(e.added, d.added)
        e.removed = merge(e.removed, d.removed)
        if (d.near?.length) e.near = merge(e.near, d.near)
        const k = [...d.added, ...d.removed].slice(0, 4)
        if (title && k.length) e.edits = [...(e.edits ?? []), { at: now, t: title, k }].slice(-EDITS_MAX)
      }
    }
    if (JSON.stringify(l).length > LEDGER_PRUNE) compact(l, await openFiles(root))
    await saveMine(l)
  }

  // The session ended: its ledgers stop counting as live.
  const end = async (list = roots) => {
    for (const root of list) {
      const l = await readOk(ownPath(root))
      if (!l) continue
      l.ended = l.updated = await io.now()
      await io.write(ownPath(root), JSON.stringify(l)) // not saveMine: it clears ended
    }
  }

  // New id, same process (/resume): old id's ledgers merge into the new id's; old ones left empty, ended.
  const rename = async id => {
    const old = me.session
    if (!id || id === old) return
    me.session = id
    // The claim follows the new id, unless the new id claimed already.
    const from = `${CLAIMS(me.home)}/${old}.json`
    const c = await readOk(from)
    if (c?.ticket) {
      const to = `${CLAIMS(me.home)}/${id}.json`
      if (!(await readOk(to))?.ticket) await io.write(to, JSON.stringify({ ...c, session: id, updated: await io.now() }))
      await io.write(from, JSON.stringify({ v: 1, session: old, into: id }))
    }
    // The work queue's serve file (lib/queue.mjs) follows too: a session with no task has one and no claim.
    const serve = await readOk(`${CLAIMS(me.home)}/serve/${old}.json`)
    if (serve?.lanes && !(await readOk(`${CLAIMS(me.home)}/serve/${id}.json`))) {
      await io.write(`${CLAIMS(me.home)}/serve/${id}.json`, JSON.stringify({ ...serve, session: id }))
      await io.write(`${CLAIMS(me.home)}/serve/${old}.json`, JSON.stringify({ session: old, into: id }))
    }
    const top = `${me.home}/.claude/peers`
    for (const d of await io.list(top).catch(() => [])) {
      const path = `${top}/${d.name}/${old}.json`
      const was = await readOk(path)
      if (!holds(was)) continue
      const l = await loadMine(was.root).catch(() => null)
      if (!l) continue
      for (const [rel, e] of Object.entries(was.files)) l.files[rel] = joinEntry(l.files[rel], e)
      l.commits = [...(was.commits ?? []), ...l.commits].sort((a, b) => a.at - b.at)
      for (const [k, v] of Object.entries(was)) if (!(k in l) && k !== 'ended') l[k] = v
      l.started = Math.min(l.started, was.started)
      await saveMine(l)
      const now = await io.now()
      await io.write(path, JSON.stringify({ ...was, files: {}, commits: [], ticket: undefined, into: id, ended: now, updated: now }))
    }
  }

  // The names of terminal agents' sessions (pi's /name): lib/hook.mjs `mark` keeps them by process.
  const agentNames = async () => {
    const dir = `${me.home}/.claude/peers-run/agents`
    const files = (await io.list(dir).catch(() => [])).filter(e => e.name.endsWith('.json'))
    const all = await Promise.all(files.map(e => io.read(`${dir}/${e.name}`).then(JSON.parse, () => null)))
    return all.filter(x => x?.session && x.name).map(x => [x.session, x.name])
  }

  // The dead ones of these pids. null: cannot tell. A mod asks through a process, so an answer holds for 60 s, across
  // dispatches (the band asks every 2 s). A slow machine waits 2 s at most, once.
  const deadPids = async list => {
    if (io.gone) return new Set(list.filter(io.gone))
    const key = list.join()
    const now = await io.now()
    if (said.pids?.key === key && now - said.pids.at < 60_000) return said.pids.dead
    const r = list.length ? await io.run(['node', '-e', DEAD_JS, ...list.map(String)], { timeoutMs: 2000 }).catch(() => null) : { exitCode: 0, stdout: '' }
    said.pids = { at: now, key, dead: r?.exitCode === 0 ? new Set((r.stdout ?? '').split('\n').filter(Boolean).map(Number)) : null }
    return said.pids.dead
  }
  // unsure: no pid could be checked, so a session quiet past LIVE_MS does not count (peersOf).
  const runningNow = async () => {
    try {
      // no folder: a machine with no Claude Code session
      const files = (await io.list(SESSIONS(me.home)).catch(() => [])).filter(e => e.kind === 'file' && e.name.endsWith('.json'))
      const texts = await Promise.all(files.map(e => io.read(`${SESSIONS(me.home)}/${e.name}`).catch(() => '')))
      said.names = { at: await io.now(), map: new Map([...namesOf(texts), ...(await agentNames())]) }
      const list = texts.flatMap(t => {
        try {
          const { pid } = JSON.parse(t)
          return typeof pid === 'number' ? [pid] : []
        } catch {
          return []
        }
      })
      const dead = await deadPids(list)
      said.unsure = !dead
      return runningOf(texts, pid => !!dead?.has(pid))
    } catch {
      return null
    }
  }

  // Other sessions whose mod is down (WA-1584). Rare: read every 5 s at most; a pid's liveness, every 60 s.
  const downs = { at: 0, list: [], alive: new Map() }
  const modsDown = async () => {
    const now = await io.now()
    if (now - downs.at < 5000) return downs.list
    downs.at = now
    const sessions = []
    for (const e of await io.list(SESSIONS(me.home)).catch(() => []))
      if (e.kind === 'file' && e.name.endsWith('.json')) sessions.push(await io.read(`${SESSIONS(me.home)}/${e.name}`).then(JSON.parse, () => null))
    const mods = []
    for (const s of sessions)
      if (typeof s?.pid === 'number' && s.sessionId !== me.session) mods.push(await io.read(`${MODS(me.home)}/${s.pid}.json`).then(JSON.parse, () => null))
    const list = []
    for (const d of downOf(mods.filter(Boolean), sessions.filter(Boolean), now)) {
      // A crashed Claude process can leave its session file: count only a live pid.
      const was = downs.alive.get(d.pid)
      if (!was || now - was.at > 60_000) {
        const r = await io.run(['node', '-e', 'process.kill(Number(process.argv[1]), 0)', String(d.pid)], { timeoutMs: 5000 }).catch(() => ({ exitCode: 1 }))
        downs.alive.set(d.pid, { at: now, up: r.exitCode === 0 })
      }
      if (downs.alive.get(d.pid).up) list.push(d)
    }
    return (downs.list = list)
  }
  // Down sessions that work in root: a ledger there, or their cwd in it or above it (~/Documents holds the repos).
  // Prefix tests: rootOf would add their repo to ours.
  const downIn = async root => {
    const out = []
    for (const d of await modsDown()) {
      const cwd = slash(d.cwd, me.win)
      if ((cwd && (cwd === root || cwd.startsWith(`${root}/`) || root.startsWith(`${cwd}/`))) || (await io.stat(`${ledgerDir(root)}/${d.session}.json`).then(() => true, () => false))) out.push(d)
    }
    return out
  }

  // Read only: callers never change a peer's ledger, so the parsed object is shared.
  const readLedger = async p => {
    const st = await io.stat(p).catch(() => null)
    const hit = parsed.get(p)
    if (st && hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.l
    const l = await readJson(p)
    // Torn: the last good parse, so a peer never drops out of the guard mid-write.
    if (l === TORN) return hit?.l ?? null
    if (st && l) parsed.set(p, { mtime: st.mtimeMs, size: st.size, l })
    return l
  }

  // Every claim file, read again only after the folder moved (a claim or a close renames or deletes a file in it).
  let claimsAt = null
  const claimsNow = async () => {
    const dir = CLAIMS(me.home)
    const st = await io.stat(dir).catch(() => null)
    if (!st) return []
    if (claimsAt?.mtime === st.mtimeMs) return claimsAt.list
    const list = []
    for (const e of await io.list(dir).catch(() => []))
      if (e.kind === 'file' && e.name.endsWith('.json')) {
        const c = await readJson(`${dir}/${e.name}`)
        if (c && c !== TORN) list.push(...spread(c))
      }
    claimsAt = { mtime: st.mtimeMs, list }
    return list
  }

  const peersOf = async root => {
    let entries
    try {
      entries = await io.list(ledgerDir(root))
    } catch {
      return []
    }
    const now = await io.now()
    const running = await runningNow()
    const claims = await claimsNow()
    const out = []
    for (const e of entries) {
      if (e.kind !== 'file' || !e.name.endsWith('.json') || e.name === `${me.session}.json`) continue
      const l = await readLedger(`${ledgerDir(root)}/${e.name}`)
      if (!l) continue
      const [v] = overlay([l], claims)
      if (!isLive(v, now, running) || (said.unsure && now - v.updated >= LIVE_MS)) continue
      out.push(v)
    }
    return out
  }

  const headText = async (root, rel) => {
    const r = await git(root, ['show', `HEAD:${rel}`])
    return r.exitCode === 0 ? r.stdout : ''
  }
  // Repo state: index, HEAD and the reflog cover commit, amend, reset --soft, checkout. null: no plain .git dir (worktree).
  const repoKey = async root => {
    const st = async p => (await io.stat(`${root}/.git/${p}`).catch(() => null)) ?? {}
    const [i, h, g] = await Promise.all([st('index'), st('HEAD'), st('logs/HEAD')])
    return i.mtimeMs ? `${i.mtimeMs}:${i.size}:${h.mtimeMs}:${g.mtimeMs}:${g.size}` : null
  }
  // HEAD's files, rel -> blob. null: no HEAD, or output cut short (a missing name must mean "not in HEAD").
  const treeOf = (root, key) => {
    const hit = trees.get(root)
    if (hit?.key === key) return hit.p
    const t = { key }
    t.p = git(root, ['ls-tree', '-r', '-z', 'HEAD'], 10000).then(r => {
      if (r.exitCode !== 0 || (r.stdout && !r.stdout.endsWith('\0'))) return null
      return new Map(r.stdout.split('\0').filter(Boolean).map(x => [x.slice(x.indexOf('\t') + 1), x.slice(0, x.indexOf('\t')).split(' ')[2]]))
    })
    trees.set(root, t)
    return t.p
  }
  // rel's blob in HEAD, '' when HEAD has no rel. undefined: not known (a worktree, or a non-ASCII name, which macOS spells two ways).
  const blobOf = async (root, key, rel) => {
    const tree = key ? await treeOf(root, key) : null
    return tree?.get(rel) ?? (tree && !/[^\x20-\x7e]/.test(rel) ? '' : undefined)
  }
  // rel in HEAD and when HEAD last changed it, cached on repo state: an appended file costs no fork (load storm, 11-02).
  // A commit elsewhere in the repo costs one ls-tree, not two forks per file: the same blob is the same text.
  const headSide = async (root, rel) => {
    const key = await repoKey(root)
    const hit = heads.get(`${root}\0${rel}`)
    const kept = async () => ({ head: hit.head ?? (await headText(root, rel)), at: hit.at })
    if (key && hit?.key === key) return kept()
    const sha = await blobOf(root, key, rel)
    if (sha && hit?.sha === sha) {
      hit.key = key
      return kept()
    }
    if (sha === '') return { head: '', at: 0 }
    const r = await git(root, ['show', `HEAD:${rel}`])
    // Not in HEAD: no commit has it, so no log walk.
    const v = r.exitCode === 0 ? { head: r.stdout, at: Number((await git(root, ['log', '-1', '--format=%ct', 'HEAD', '--', rel])).stdout?.trim()) * 1000 || 0 } : { head: '', at: 0 }
    if (key) heads.set(`${root}\0${rel}`, { key, sha, at: v.at, head: v.head.length <= SNAPSHOT_MAX ? v.head : null })
    return v
  }
  // rel's lines that differ from HEAD now: what any session can still hold there.
  // `at`: when HEAD last changed rel, ms.
  const liveKeys = async (root, rel) => {
    const abs = `${root}/${rel}`
    const big = ((await io.stat(abs).catch(() => null))?.size ?? 0) > LINES_MAX
    const [h, t] = await Promise.all([headSide(root, rel), big ? null : readText(abs)])
    const now = t ?? ''
    // No lines to compare: `whole` says it differs from HEAD.
    if (big || isBinary(now) || isBinary(h.head)) return { added: [], removed: [], whole: big || now !== h.head, at: h.at }
    return { ...change(h.head, now), at: h.at }
  }
  // liveKeys for the band's 2 s tick: no diff again until the file or the repo moved.
  const liveNow = async (root, rel) => {
    const f = (await io.stat(`${root}/${rel}`).catch(() => null)) ?? {}
    const file = `${f.mtimeMs}:${f.size}`
    const key = await repoKey(root)
    const hit = lives.get(`${root}\0${rel}`)
    if (hit?.file === file && hit.key === key) return hit.v
    const sha = await blobOf(root, key, rel)
    // A commit that left rel alone: the same answer.
    if (hit?.file === file && sha !== undefined && hit.sha === sha) {
      hit.key = key
      return hit.v
    }
    const v = await liveKeys(root, rel)
    lives.set(`${root}\0${rel}`, { file, key, sha, v })
    return v
  }
  // A peer's open files: dirty and still held (lines not in HEAD), as the guard counts them.
  const heldFiles = async (root, p, open) => {
    const out = []
    for (const f of Object.keys(p.files)) if (open.has(f) && uncommitted(p, f) && holding(p, f, await liveNow(root, f))) out.push(f)
    return out
  }

  // Dirty paths in a repo, no stat: what the band and the pane count as open.
  // `sig` names the ledgers' state: a session's edit lands in its ledger, a commit or a revert in the index or HEAD.
  // A change no ledger records (an editor's save) shows within STATUS_MS.
  const openFiles = async (root, sig) => {
    const now = await io.now()
    const at = async p => (await io.stat(`${root}/.git/${p}`).catch(() => null))?.mtimeMs ?? 0
    const keyNow = async () => `${await at('index')}:${await at('HEAD')}:${sig}`
    if (sig !== undefined) {
      const hit = status.get(root)
      if (hit && now - hit.at < STATUS_MS && hit.key === (await keyNow())) return hit.set
    }
    const r = await git(root, ['status', '--porcelain', '-z', '--untracked-files=all'], 10000)
    const set = new Set(r.exitCode === 0 ? statusPaths(r.stdout) : [])
    // After the run: git status itself may rewrite the index.
    if (sig !== undefined && r.exitCode === 0) status.set(root, { key: await keyNow(), at: now, set })
    return set
  }

  // Dirty files in a repo with their mtimes. Their content is cached by mtime.
  // WA-1584: untracked files no ledger names keep bodies newest first, LOOSE_BODIES in all; a clean file leaves the cache.
  const dirty = async root => {
    const m = new Map()
    const r = await git(root, ['status', '--porcelain', '-z', '--untracked-files=all'], 10000)
    if (r.exitCode !== 0) return m
    const untracked = r.stdout.split('\0').filter(x => x.startsWith('?? ')).map(x => x.slice(3))
    const named = untracked.length ? await namedIn(root) : new Set()
    const stats = new Map()
    for (const rel of untracked) if (!named.has(rel)) stats.set(rel, await io.stat(`${root}/${rel}`).catch(() => null))
    const loose = [...stats].sort((a, b) => (b[1]?.mtimeMs ?? 0) - (a[1]?.mtimeMs ?? 0))
    const bare = new Set()
    let sum = 0
    for (const [rel, st] of loose) if ((sum += Math.min(st?.size ?? 0, SNAPSHOT_MAX)) > LOOSE_BODIES) bare.add(rel)
    for (const rel of statusPaths(r.stdout)) m.set(rel, await cache(`${root}/${rel}`, !bare.has(rel), stats.get(rel)))
    for (const abs of text.keys()) if (abs.startsWith(`${root}/`) && !m.has(abs.slice(root.length + 1))) text.delete(abs)
    return m
  }
  // Every file a ledger in root names: this session's and its live peers'.
  const namedIn = async root => {
    const out = new Set(Object.keys((await readOk(ownPath(root)))?.files ?? {}))
    for (const p of await peersOf(root)) for (const rel of Object.keys(p.files ?? {})) out.add(rel)
    return out
  }
  const cache = async (abs, keep = true, known) => {
    try {
      const st = known ?? (await io.stat(abs))
      if (!keep) text.delete(abs)
      else if (st.kind === 'file' && st.size <= SNAPSHOT_MAX && text.get(abs)?.mtime !== st.mtimeMs) {
        const body = await readText(abs)
        if (body !== null) text.set(abs, { mtime: st.mtimeMs, body: isBinary(body) ? null : body })
      }
      return st.mtimeMs
    } catch {
      return 0
    }
  }

  // The repos a command may touch: the session's, the cwd's, and any absolute path in it.
  // The repos a command reaches: its cwd's, a `cd` target's, a named absolute path's. Only these take its writes.
  const reach = async (cmd, cwd) => {
    const out = new Set()
    const r = cwd ? await rootOf(cwd) : null
    if (r) out.add(r)
    const from = slash(cwd ?? '', me.win)
    const cds = [...(cmd ?? '').matchAll(/(?:^|[;&|(]\s*)cd\s+(['"]?)([^\s;&|'"]+)\1/g)].map(m => slash(m[2], me.win))
    const abs = [...(cmd ?? '').matchAll(ABS_PATH)].map(m => slash(m[1] ?? '', me.win))
    // relative path words outside the cwd's repo (`../canon/x`): their repos too
    const rel = placesOf(cmd, cwd, me.home, me.win).filter(p => !(r && (p === r || p.startsWith(`${r}/`))))
    let n = 0
    for (const p0 of [...cds.map(p => (isAbs(p) || p.startsWith('~') ? p.replace(/^~/, me.home) : `${from}/${p}`)), ...abs, ...rel]) {
      if (n++ >= 24) break
      const p = p0.replace(/\/$/, '')
      const pr = (await rootOf(p)) ?? (await rootOf(dirOf(p)))
      if (pr) out.add(pr)
    }
    // cwd above the repos (~/Documents): a bare word naming a child repo (`wren`, a loop list, `cd $r`) reaches it
    if (!r && from) {
      const kids = new Set((await io.list(from).catch(() => [])).filter(e => e.kind === 'dir').map(e => e.name))
      const toks = new Set((cmd ?? '').match(/[A-Za-z0-9][A-Za-z0-9._-]*/g) ?? [])
      for (const t of toks) {
        if (!kids.has(t) || out.size >= 24) continue
        if (!(await io.stat(`${from}/${t}/.git`).then(() => true, () => false))) continue
        const kr = await rootOf(`${from}/${t}`)
        if (kr) out.add(kr)
      }
    }
    return [...out]
  }
  // The repos a command may change: every repo this session touched, for the guard and the warning.
  const commandRoots = async (cmd, cwd) => [...new Set([...roots, ...(await reach(cmd, cwd))])]
  // What a shell command needs a snapshot of. One the guard may stop: every repo (a `$VAR` dir can mean any of them).
  // Else only the repos it reaches, and none for a reader: a snapshot of all of them took 30 s in a busy checkout.
  const scope = async (cmd, cwd, own = []) => {
    const to = await reach(cmd, cwd)
    if (scan(cmd ?? '').length) return { reach: to, roots: [...new Set([...roots, ...to, ...own])] }
    return { reach: to, roots: readOnly(cmd ?? '') ? [] : to }
  }

  // Before an action: each repo's dirty files (and `files`, named absolute paths) with mtime and body.
  // Plain JSON, so a hook process can keep it on disk until the action ends.
  const before = async (list, files = []) => {
    const snap = { at: await io.now(), roots: {} }
    for (const root of list) {
      const entry = {}
      for (const [rel, mtime] of await dirty(root)) entry[rel] = [mtime, text.get(`${root}/${rel}`)?.mtime === mtime ? text.get(`${root}/${rel}`).body : null]
      snap.roots[root] = entry
    }
    for (const abs of files) {
      const at = await locate(abs)
      if (!at) continue
      const entry = (snap.roots[at.root] ??= {})
      // Already dirty: still the tool's own file (after() keeps it ours while a peer's mod is down).
      if (entry[at.rel]) {
        entry[at.rel][2] = 1
        continue
      }
      const mtime = await cache(abs)
      entry[at.rel] = [mtime, mtime ? (text.get(abs)?.mtime === mtime ? text.get(abs).body : null) : '', 1]
    }
    // Peers' uncommitted files that were dirty before it: the guard's targets and the warning's names.
    snap.peer = {}
    for (const [root, was] of Object.entries(snap.roots)) {
      const list = []
      const live = new Map()
      const mine = (await readOk(ownPath(root)))?.files ?? {}
      for (const p of await peersOf(root))
        for (const rel of Object.keys(p.files)) {
          if (!was[rel] || !uncommitted(p, rel)) continue
          if (!live.has(rel)) live.set(rel, await liveNow(root, rel))
          if (holding(p, rel, live.get(rel), mine[rel])) list.push([rel, nameOf(p)])
        }
      snap.peer[root] = list
    }
    return snap
  }

  // Staging, discards, branch switches and formatters that reach a peer's uncommitted files: the deny text, or null.
  // The git shim is on (`peers shim --install`): a git hit the parser cannot read is left to it; it sees git's real cwd and args.
  const shimOn = async () => !!(await readOk(`${me.home}/.claude/peers/shim.json`))?.on
  const guard = async (cmd, cwd, snap) => {
    let hits0 = scan(cmd)
    if (hits0.some(h => h.git) && (await shimOn())) hits0 = hits0.filter(h => !h.git || !(h.blind || /[$`]|__q__/.test(`${h.dir ?? ''}${h.cwd ?? ''}`)))
    return guardHits(hits0, cwd, snap)
  }
  // The shim's check: git's argv as it runs, in its real cwd. null: go on.
  const guardGit = async (argv, cwd, snap) => {
    const h = gitHit(argv)
    return h ? guardHits([h], cwd, snap, `peers: blocked \`git ${argv.join(' ')}\`, it did not run`) : null
  }
  const guardHits = async (hits0, cwd, snap, lead = 'peers: blocked, nothing in this command ran') => {
    if (!hits0.length) return null
    const resolve = (p, from) =>
      norm(((p = slash(p, me.win)), isAbs(p) ? p : p === '~' || p.startsWith('~/') ? me.home + p.slice(1) : `${from}/${p}`)) // `..` too
    for (const hit of hits0) {
      const base = resolve(hit.dir ?? '.', hit.cwd ? resolve(hit.cwd, slash(cwd, me.win)) : slash(cwd, me.win))
      let targets = hit.targets
      // `git checkout X` with no `--`: a branch unless X is a path.
      if (hit.branchy) {
        try {
          await io.stat(resolve(hit.branchy, base))
        } catch {
          targets = null
        }
      }
      // A `$VAR` in the directory hides which repo it is: count every repo, whole.
      const blind = /[$`]|__q__/.test(`${hit.dir ?? ''}${hit.cwd ?? ''}`)
      if (blind) targets = null
      for (const [root, list] of Object.entries(snap.peer)) {
        // Whole-tree ops reach the repo they run in (or every repo below it); named paths say where they land.
        if (!blind && targets === null && !(base === root || base.startsWith(root + '/') || root.startsWith(base + '/'))) continue
        const rels = targets?.map(t => resolve(t, base)).map(a => (a === root ? '' : a.startsWith(root + '/') ? a.slice(root.length + 1) : null))
        const hits = list.filter(([rel]) => !rels || rels.some(t => t !== null && (t === '' || rel === t || rel.startsWith(t + '/'))))
        if (hits.length) {
          const files = [...new Set(hits.map(([rel, name]) => `${rel} (${name})`))]
          return `${lead}. It reaches uncommitted peer files in ${root}: ${files.join(', ')}. ${HINT[hit.rule]} See whose hunks are whose: peers diff --who <file>.`
        }
      }
    }
    return null
  }

  // A shell command starts: peers' commands that end before it yield it the writes in the repos it reaches.
  const actPath = () => `${ACTS(me.home)}/${encodeURIComponent(me.session)}.json`
  // Queued: a begin and a finish at once each wrote the file from one old read; the last write dropped the other's change.
  const setAct = (id, v) =>
    serial('\0acts', async () => {
      const now = await io.now()
      const all = { ...((await readOk(actPath())) ?? {}), ...acts }
      for (const [k, a] of Object.entries(all)) if (now - a.from > ACT_MS) delete all[k]
      if (v) all[id] = acts[id] = v
      else delete all[id], delete acts[id]
      await io.write(actPath(), JSON.stringify(all))
    })
  const begin = async snap => {
    // A reader writes nothing: it takes no write and makes no peer yield.
    if ((snap.ro = readOnly(snap.cmd ?? ''))) return
    snap.id = `${snap.at}-${Math.random().toString(36).slice(2, 8)}`
    // a reached repo with no deeper place in the text: its root is the place
    snap.places = [...new Set([...placesOf(snap.cmd, snap.cwd, me.home, me.win), ...(snap.reach ?? [])])]
    if (snap.reach?.length) await setAct(snap.id, { from: snap.at, reach: snap.reach, places: snap.places, cmd: (snap.cmd ?? '').slice(0, 2000) })
  }
  const finish = async snap => {
    if (snap.id) await setAct(snap.id, null)
  }
  // Peers' shell commands still running: { from, reach }.
  const peerActs = async () => {
    const now = await io.now()
    const out = []
    for (const e of await io.list(ACTS(me.home)).catch(() => [])) {
      if (e.kind !== 'file' || e.name === `${encodeURIComponent(me.session)}.json`) continue
      for (const a of Object.values((await readOk(`${ACTS(me.home)}/${e.name}`)) ?? {})) if (now - a.from <= ACT_MS) out.push(a)
    }
    return out
  }

  // Each file an action changed, whole, for pi's /rewind: { path, before, after, exec }, null = no such file.
  // { path, missed: true } where a side is not known for sure: a wrong `before` would put back the wrong text.
  const wholeFiles = async (root, list) => {
    const tree = list.length <= WHOLE_MAX ? await git(root, ['ls-tree', '-z', 'HEAD', '--', ...list.map(x => x.rel)]) : { exitCode: 1 }
    const modes = new Map(tree.exitCode === 0 ? tree.stdout.split('\0').filter(Boolean).map(x => [x.slice(x.indexOf('\t') + 1), x.slice(0, 6)]) : [])
    const good = t => t === null || (t !== undefined && !isBinary(t) && !t.includes('\ufffd') && !t.startsWith('version https://git-lfs'))
    return list.map(({ rel, was, old, body, gone, shared }) => {
      const path = `${root}/${rel}`
      const mode = modes.get(rel)
      const before = was ? (was[0] ? (was[1] ?? undefined) : null) : tree.exitCode !== 0 ? undefined : !mode ? null : mode.startsWith('100') ? old : undefined
      const now = gone ? null : (body ?? undefined)
      return shared || !good(before) || !good(now) ? { path, missed: true } : { path, before, after: now, ...(mode === '100755' && { exec: true }) }
    })
  }

  // After an action: record the files it changed, as lines added and removed.
  // Returns the peer files it changed, as "rel (name)", for a warning. `whole`: takes wholeFiles of what it changed.
  const after = async (snap, title = '', whole) => {
    const t0 = snap.at
    const hitPeers = []
    // A peer's command still runs there, begun before this write: whose is an unnamed write? The command that names it,
    // else the one working nearest it (cwd, cd, a path word), else the tighter span: a command begun inside ours runs on
    // and takes it at its end (WA-1077), ours inside one begun earlier takes it now. Before 0.19.4 the earlier one took
    // all: a 2-min browser run got a peer's drizzle output and biome rewrite (WA-1067.10).
    if (snap.ro) return hitPeers
    snap.places ??= [...new Set([...placesOf(snap.cmd, snap.cwd, me.home, me.win), ...(snap.reach ?? [])])]
    const leaves = (a, root, rel, mtime) => {
      if (mtime < a.from - SLACK_MS) return false
      // Act of a peer on an older mod (no places, no cmd; it reloads only when its turn ends): its old rule, leave all.
      if (!a.places) return true
      const abs = `${root}/${rel}`
      const theirs = names(a.cmd, rel) ? Infinity : nearest(a.places, abs)
      const ours = nearest(snap.places, abs)
      return theirs !== ours ? theirs > ours : a.from > t0
    }
    const running = snap.reach ? await peerActs() : []
    await finish(snap)
    for (const [root, was] of Object.entries(snap.roots)) {
      // A repo the command does not reach: a change there is a peer's long command, recorded when it ends.
      if (snap.reach && !snap.reach.includes(root)) continue
      const now = await dirty(root)
      const acts = running.filter(a => a.reach?.includes(root))
      // A named file still clean after the action: compare its mtime too.
      for (const [rel, w] of Object.entries(was)) if (w[2] && !now.has(rel)) now.set(rel, await cache(`${root}/${rel}`))
      const t1 = await io.now()
      const peersNow = await peersOf(root)
      let touched = []
      for (const [rel, mtime] of now) {
        const old = was[rel]?.[0]
        if (old !== undefined && old === mtime) continue
        // Newly dirty but not written while it ran: HEAD or the index moved (reset, amend, restore --staged).
        if (old === undefined && mtime > 0 && mtime < t0 - SLACK_MS) continue
        // A peer's action spans the change and named the file, or spans it tighter: theirs, even inside our window.
        if (mtime > 0 && yields(rel, mtime, { from: t0, to: t1, named: names(snap.cmd, rel) }, peersNow)) continue
        if (!names(snap.cmd, rel) && !was[rel]?.[2] && acts.some(a => leaves(a, root, rel, mtime))) continue
        touched.push(rel)
      }
      // A file that left the dirty list was committed or reverted, not edited. A deleted
      // tracked file stays dirty (mtime 0), so the loop above has it.
      if (!touched.length) continue
      // A down session works here (WA-1584): its edits reach no ledger, so a change is no longer ours by default.
      // Only a tool's own file (an Edit, a Write: was[rel][2]) or one the command names stays ours; the rest is left unowned.
      const down = await downIn(root)
      if (down.length) {
        const ours = rel => was[rel]?.[2] || names(snap.cmd, rel)
        const left = touched.filter(rel => !ours(rel))
        touched = touched.filter(ours)
        if (left.length) {
          snap.unowned ??= { files: [], down: [] }
          snap.unowned.files.push(...left)
          for (const d of down) if (!snap.unowned.down.some(x => x.session === d.session)) snap.unowned.down.push(d)
        }
        if (!touched.length) continue
      }
      const deltas = new Map()
      const sides = new Map()
      for (const rel of touched) {
        const abs = `${root}/${rel}`
        const old = was[rel] ? was[rel][1] : await headText(root, rel)
        const body = now.get(rel) ? await readText(abs) : null
        const cur = now.get(rel) ? (body ?? '') : was[rel]?.[2] ? '' : await headText(root, rel)
        if (whole) sides.set(rel, { rel, was: was[rel], old, body, gone: !now.get(rel) })
        if (old !== null && !isBinary(old) && !isBinary(cur)) deltas.set(rel, delta(old, cur))
      }
      // A long command (tests, a push) runs while peers edit: a file a peer recorded since it
      // started keeps only the lines that are not the peer's, and is not ours if none are left.
      // A file the command names stays ours whole.
      const during = peersNow.filter(p => p.updated >= t0)
      touched = touched.filter(rel => {
        if (!during.length || names(snap.cmd, rel)) return true
        const kept = unclaimed(deltas.get(rel), during, rel, t0)
        if (kept && deltas.has(rel)) deltas.set(rel, kept)
        return kept !== null
      })
      if (!touched.length) continue
      // A peer wrote in the file meanwhile: its lines and ours cannot be told apart as whole text.
      const shared = rel => during.some(p => (p.files[rel]?.last ?? 0) >= t0)
      if (whole) whole.push(...(await wholeFiles(root, touched.map(rel => ({ ...sides.get(rel), shared: shared(rel) })))))
      await record(root, touched, deltas, title, t0, new Set(touched.filter(rel => names(snap.cmd, rel))))
      // Warn only of a peer file the command named, or one no peer wrote while it ran: a peer that wrote it
      // meanwhile most likely made the change itself (WA-932 item 6).
      const theirs = new Set(touched)
      const busy = rel => during.some(p => (p.files[rel]?.last ?? 0) >= t0)
      for (const [rel, name] of snap.peer[root] ?? []) if (theirs.has(rel) && (names(snap.cmd, rel) || !busy(rel))) hitPeers.push(`${rel} (${name})`)
    }
    return [...new Set(hitPeers)]
  }

  // A whole-file write must not drop a peer's uncommitted lines: the deny text, or null.
  const writeDeny = async (root, rel, d, peers) => {
    peers ??= await peersOf(root)
    const live = await liveKeys(root, rel)
    const mine = (await readOk(ownPath(root)))?.files?.[rel]
    const lost = peerLinesLost(peers, rel, d.removed, live, mine)
    const blind = peers.filter(p => holding(p, rel, live, mine) && !p.files[rel]?.added)
    if (!lost.length && !blind.length) return null
    const who = [...lost.map(x => `${nameOf(x.peer)} (${quote(x.lines)})`), ...blind.map(nameOf)]
    return `peers: this Write drops uncommitted lines of ${who.join(', ')} in ${rel}. Re-read the file and change only your part with Edit.`
  }

  // One line, only when a peer touched abs after `since` (when this session last read it, or was last told).
  const peerLine = async (abs, since, forEdit) => {
    const root = await rootOf(dirOf(abs))
    if (!root || !abs.startsWith(root + '/')) return null
    const rel = abs.slice(root.length + 1)
    const now = await io.now()
    const lines = []
    for (const p of await peersOf(root)) {
      const e = p.files[rel]
      if (!e || e.last <= since) continue
      const commit = p.commits.find(c => c.at >= e.last && c.files.includes(rel))
      const state = commit ? `committed ${commit.sha.slice(0, 7)}` : 'uncommitted'
      // What they said the edits do: the titles peers records with each edit.
      const said = [...new Set((e.edits ?? []).filter(x => x.at > since && x.t).map(x => x.t))].slice(-3)
      lines.push(`${nameOf(p)} edited it ${ago(now - e.last)} ago (${state})${said.length ? `: ${said.map(t => `"${t}"`).join(', ')}` : ''}`)
    }
    if (!lines.length) return null
    return `peers: ${lines.join('; ')}.${forEdit ? ' Re-read before you edit. Keep their lines.' : ' Their lines are not yours: leave them.'}`
  }

  // What a session is on: its task's title, else its Claude Code transcript's title; null when neither is known.
  // Task names come from the ledger (`peers claim` keeps the board's title), else Backlog.md file names (open and archived), "<id> - <title>.md". Each lookup reruns at most every 20 s.
  const sessionTitle = async l => {
    const now = await io.now()
    if (l.ticket) {
      // The board's title, kept at claim (any board); else a Backlog.md file name.
      if (l.title) return l.title
      if (now - said.tasks.at > TITLE_MS && me.backlog) {
        said.tasks.at = now
        try {
          const names = []
          for (const d of ['tasks', 'archive/tasks']) names.push(...(await io.list(`${me.backlog}/backlog/${d}`).catch(() => [])).map(e => e.name))
          said.tasks.map = new Map(
            names
              .map(n => /^(\S+) - (.+)\.md$/.exec(n))
              .filter(Boolean)
              .map(m => [m[1].toLowerCase(), m[2].replace(/-/g, ' ')]),
          )
        } catch {}
      }
      return said.tasks.map.get(l.ticket.toLowerCase()) ?? null
    }
    const t = await scanned(l)
    return (await sessionLabel(l)) || t.ai
  }
  // The title under the name: the task's title, else Claude Code's own title of the session.
  const sessionAbout = async l => (l.ticket ? sessionTitle(l) : (await scanned(l)).ai)
  // The name the person gave the session (/rename), or null: short, so the views show it as the session's name.
  // The running list first: a transcript can be 200 MB, past what one read or one scan in time can take.
  const sessionLabel = async l => {
    if (!said.names || (await io.now()) - said.names.at > TITLE_MS) await runningNow()
    return said.names?.map.get(l.session) ?? (await scanned(l)).custom
  }

  // perl when there is one (Windows has none on PATH): else the last of each kind found from the end in JS.
  const titleLines = async (path, from = 0) => {
    if (!said.noPerl)
      try {
        const r = await io.run(['perl', '-e', TITLE_PL, path, String(from)], { timeoutMs: 15000 })
        if (r.exitCode === 0) return r.stdout
        return null
      } catch (e) {
        // Only a missing perl turns it off: a slow scan of a cold 200 MB transcript is not that.
        if (!/ENOENT|not found|no such/i.test(String(e?.message ?? e))) return null
      }
    said.noPerl = true
    const t = await io.read(path).catch(() => '')
    return ['custom', 'ai'].map(k => /^"\w+":"(?:[^"\\]|\\.)*"/.exec(t.slice(t.lastIndexOf(`"${k}Title":"`)))?.[0] ?? '').join('\n')
  }
  const scanned = async l => {
    if (/^[a-z]+_/.test(l.session)) return { custom: null, ai: null } // codex_, cursor_: no Claude Code transcript
    const now = await io.now()
    const t = said.titles.get(l.session)
    if (t && now - t.at < TITLE_MS) return t.got
    let path = said.found.get(l.session)
    if (!path) {
      const dir = `${me.home}/.claude/projects`
      for (const d of await io.list(dir).catch(() => []))
        if (d.kind === 'dir' && (await io.stat(`${dir}/${d.name}/${l.session}.jsonl`).catch(() => null))) path = `${dir}/${d.name}/${l.session}.jsonl`
      if (path) said.found.set(l.session, path)
    }
    const size = path ? ((await io.stat(path).catch(() => null))?.size ?? 0) : 0
    const last = t?.got ?? { custom: null, ai: null }
    // `size` is how far the last good scan read; a file that shrank starts over.
    const grown = t?.size && size >= t.size
    if (!path || (grown && size === t.size)) {
      said.titles.set(l.session, { at: now, got: last, size: t?.size })
      return last
    }
    const out = await titleLines(path, Math.max(0, grown ? t.size - TITLE_BACK : size - TITLE_TAIL))
    // A failed scan keeps the last titles it found; a short read keeps the kind it did not see.
    const found = out === null ? last : titlesOfScan(out)
    const got = { custom: found.custom ?? last.custom, ai: found.ai ?? last.ai }
    said.titles.set(l.session, { at: now, got, size: out === null ? t?.size : size })
    return got
  }

  return { sessionTitle, sessionLabel, sessionAbout, roots, ledgerDir, ownPath, readJson: readOk, readText, reach, liveKeys, liveNow, heldFiles, rootOf, locate, loadMine, saveMine, record, end, rename, peersOf, openFiles, headText, commandRoots, scope, before, begin, finish, guard, guardGit, after, peerLine, writeDeny, modsDown, downIn }
}
