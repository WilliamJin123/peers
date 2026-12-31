#!/usr/bin/env node
// peers: git scoped to the files this agent session touched.
// Ledger: ~/.claude/peers/<encodeURIComponent(repo root)>/<session>.json, written by the peers mod (Claude Code)
// or by `peers hook <agent>` (Codex, Cursor), both through lib/core.mjs.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { actions } from '../lib/actions.mjs'
import { CLAIMS, compact, downName, downSelfText, holding, isLive, joinEntry, LIVE_MS, nameOf, overlay } from '../lib/core.mjs'
import { boardOf, statusesOf } from '../lib/board.mjs'
import { awayLines, claimsOf, fromLedgers, heldLines, holderName, holdersOf, plan, whoOf } from '../lib/claims.mjs'
import { claimsSync, configSync, downSync, namesSync, runningSync, statusSync } from '../lib/io.mjs'
import { LANE, deliveryId, heldBefore, labelsOf, pick, place, queueLines, quiet, same as sameTask } from '../lib/queue.mjs'
import { store } from '../lib/queue-files.mjs'
import { findTarget, fromText, mailText, refuse } from '../lib/mail.mjs'
import { mailbox, targetsSync } from '../lib/mail-files.mjs'
import { slash, winOf } from '../lib/path.mjs'
import { platform } from '../lib/platform.mjs'
import { coordSync } from '../lib/coord-sync.mjs'
import { BUSY, fastCheck, inSlot, queueOf, slotCount, slotHolder, slotsOf, stepsOf } from '../lib/checks.mjs'
import { becomeRunner, runnerArgs, runnerOf, slotArgs, statusArgs, viaRunner } from '../lib/runner.mjs'
import { fileURLToPath } from 'node:url'
import { applyHunks, change, keys, nearOf, owner, parseDiff, placeHunks, statusPaths } from '../lib/lines.mjs'

const argv = process.argv.slice(2)
// peers' own git calls, and the hooks it runs, skip the git shim
process.env.PEERS_SHIM_OFF = '1'
const cmd = argv[0]
const usage = `peers status | diff [--who [file...]] | commit -m "msg" [--whole] [-- paths] | take <file...> | drop <file...> | check [full] | slot [--all] [--fast] [--mem 2G] -- <cmd> | ls | ready | held | notes [--json] | notice ["text" | rm <id>] | send [<session> "text" | <session> -] | inbox [--json] | sweep | claim <task> | unclaim [task] | close [task] [-r reason] [--force] | reopen [task] [-r reason] | queue [add <id...> [--lane L] [--pin name] [--top|--after id] | rm <id...>] | serve [lane...] [--off] | next | waiting [--json] [--write] | coord [flush] | log [n] | files | view [--office] [match...] | tui [match...] | recall <words...> [--around uuid]
Scope: the files this session edited (ledger kept by the peers mod). In a file a peer also edits, only your hunks
(--whole takes the file as it is). held: who holds each task (from the ledgers). A session may hold several tasks: claim adds one and makes it current, close moves to the next (it needs the task when more than one is held), unclaim lets one go.
reopen undoes a close: the task is held again, with the status it came from and the summary it had before (no task: the last one this session closed).
Work queue: queue add puts tasks in order, by lane or pinned to a session (/rename name); a session that ran serve gets the next one
by itself when idle and holding none (the peers mod submits it); next takes one now.
send: a message to one session, Claude Code or pi, by its name or id (- reads the text from stdin). A busy one reads it after its current
tool call, an idle one starts a turn. Alone it lists the sessions. inbox: the messages this session got. notice goes to every session.
waiting: the board's tasks that wait on a person (config statuses.waiting); --write keeps them and the testing column (statuses.testing) for the view.
sweep: the board's In Progress, held to the
ledgers (ready runs it too). Tasks: Backlog.md by default (\`backlog\` on PATH), or Jira, GitHub Issues or your own module: README, Task boards.
view: a live page (127.0.0.1:6421) of every session's uncommitted edits, each in its author's color; /peers-view shows it in a pane.
tui: the same view full screen in any terminal (no agent session needed).
  match: only the repos it names. A path (., ../lander, ~/x) is that folder; a name is a repo name, part of one,
  or a folder in the path (Documents = every repo in it). Same words in /peers-view <match...>.
  view --install [--host <public host>] keeps it up (launchd, systemd or the Windows Startup folder); view --uninstall stops that.
  shim --install puts the git shim first on PATH: an agent's git add, commit, stash, reset, checkout, restore, clean, switch, rm, merge, rebase and pull are checked as they run.
  doctor checks node, git, the shim, PATH, the server's version, the supervisor and the board.
Other agents: peers install codex|cursor [--project] [--uninstall] adds the hooks; the agent runs peers hook <agent>.
  pi: add <peers>/pi/index.ts to "extensions" in ~/.pi/agent/settings.json (in process, no hook config).
Output: one summary line; -v lists each file, --json (status, take) prints one object. A file list may be - (read from stdin).
Env: PEERS_SESSION overrides the session id.`

if (!cmd || cmd === '-h' || cmd === '--help') die(usage, 0)
// `peers <cmd> --help` prints the usage and never acts (a close --help closed a task twice). Flag values (-m, -r, ...),
// text after `--` and free-text commands are not flags.
const VALUED = new Set(['-m', '-r', '--lane', '--pin', '--after', '--around'])
const flagsOf = a => {
  const out = []
  for (let i = 1; i < a.length; i++) {
    if (a[i] === '--') break
    if (VALUED.has(a[i])) i++
    else out.push(a[i])
  }
  return out
}
if (!['hook', 'notice', 'recall', 'send'].includes(cmd) && flagsOf(argv).some(x => x === '-h' || x === '--help')) die(usage, 0)
if (cmd === 'hook') {
  const { handle } = await import('../lib/hook.mjs')
  let input = ''
  for await (const chunk of process.stdin) input += chunk
  // A hook must never stop the agent: any failure answers "go on".
  let out = {}
  try {
    out = (await handle(argv[1], JSON.parse(input), { home: homedir() })).out
  } catch (err) {
    process.stderr.write(`peers hook: ${err?.message ?? err}\n`)
  }
  process.stdout.write(JSON.stringify(out) + '\n')
  process.exit(0)
}
if (cmd === 'install') {
  const { AGENTS, install } = await import('../lib/hook.mjs')
  if (argv[1] === 'pi') die(`peers install: pi takes no hook config; add ${new URL('../pi/index.ts', import.meta.url).pathname} to "extensions" in ~/.pi/agent/settings.json`)
  if (!AGENTS[argv[1]]?.install) die(`peers install: one of ${Object.keys(AGENTS).filter(a => AGENTS[a].install).join(', ')}`)
  let root
  if (argv.includes('--project')) root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const path = install(argv[1], { home: homedir(), root, remove: argv.includes('--uninstall') })
  console.log(`${argv.includes('--uninstall') ? 'removed from' : 'hooks in'} ${path}`)
  process.exit(0)
}
if (cmd === 'shim') {
  const { shim, shimState } = await import('../lib/git-shim.mjs')
  if (!argv.includes('--install') && !argv.includes('--uninstall')) die(`peers shim --install | --uninstall: git first on PATH checks agent git commands as they run. Now: ${shimState(homedir())?.on ? 'on' : 'off'}`, 0)
  const r = shim(homedir(), argv.includes('--uninstall'))
  die(r.text, r.ok ? 0 : 1)
}
if (cmd === 'doctor') process.exit(await (await import('../lib/doctor.mjs')).doctor())
const session = process.env.PEERS_SESSION || process.env.CLAUDE_CODE_SESSION_ID || (await import('../lib/hook.mjs')).findSession(homedir())
if (cmd === 'tui') await (await import('../lib/tui.mjs')).tui()
if (cmd === 'view') {
  await (await import('../lib/view.mjs')).view()
  if (!argv.includes('--serve')) process.exit(0)
  await new Promise(() => {}) // the server runs until stopped
}
if (!session) die('peers: no session id. Run it from an agent session (Claude Code, or one with peers install), or set PEERS_SESSION.')
if (cmd === 'recall') {
  // moved to self-compact (its Recall tool, hooks/recall.mjs): run that copy, same argv and JSON
  const dirs = (process.env.CLAUDE_CODE_PLUGIN_DIRS ?? '').split(':').map(d => d.replace(/^~(?=\/|$)/, homedir()))
  const script = [...dirs, join(homedir(), 'Documents', 'self-compact')]
    .map(d => join(d, 'hooks', 'recall.mjs')).find(f => existsSync(f))
  if (!script) die('peers recall moved to self-compact: use its Recall tool (hooks/recall.mjs not found)')
  const args = argv.slice(1)
  if (session && !args.includes('--session')) args.push('--session', session)
  const r = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}

// The work queue needs no repo: the mod runs `peers next` from any folder.
const NO_REPO = new Set(['queue', 'serve', 'next', 'waiting', 'notes', 'notice', 'send', 'inbox', 'coord', 'slot'])
const root = (() => {
  try {
    return slash(git(['rev-parse', '--show-toplevel']).trim(), winOf(homedir()))
  } catch {
    if (NO_REPO.has(cmd)) return null
    die(`peers: ${process.cwd()} is not in a git repo. cd into the repo you work in.`)
  }
})()
// Ledger paths are relative to the root: run every git call from there. `slot` runs where it was called.
const called = process.cwd()
if (root) process.chdir(root)
const dir = join(homedir(), '.claude', 'peers', encodeURIComponent(root ?? '-'))
const own = join(dir, `${session}.json`)
// Sessions whose peers mod is down (WA-1584): their edits reach no ledger. This one's own: say so on every command.
const hhmm = t => new Date(t).toTimeString().slice(0, 5)
const downAll = downSync(homedir())
const downSelf = downAll.find(d => d.session === session)
if (downSelf) process.stderr.write(`${downSelfText(downSelf)}\n`)
// Others down in this repo: a ledger here, or their cwd in it or above it.
const inRoot = d => {
  const cwd = d.cwd ? slash(d.cwd, winOf(homedir())) : ''
  return (cwd && (`${cwd}/`.startsWith(`${root}/`) || root.startsWith(`${cwd}/`))) || existsSync(join(dir, `${d.session}.json`))
}
const downHere = root ? downAll.filter(d => d.session !== session && inRoot(d)) : []
// The action log and the board's outbox: lib/actions.mjs. The queue's board writes: one outbox per session in the claims folder.
const act = actions(NO_REPO.has(cmd) ? join(CLAIMS(homedir()), 'outbox', `${session}.jsonl`) : join(dir, `${session}.actions.jsonl`))

// Output like git's oneline: a summary line by default, each file under -v, a JSON object under --json.
const FLAGS = new Set(['-v', '--verbose', '--json'])
const verbose = argv.includes('-v') || argv.includes('--verbose')
const asJson = argv.includes('--json')
// A path arg names what is there from the folder the command ran in, as in git; else it is from the root, as peers prints it.
function fromCalled(p) {
  const win = winOf(root)
  if (slash(called, win) === root) return p
  const rel = slash(relative(root, resolve(called, p)), win)
  if (!rel || rel === '..' || rel.startsWith('../')) return p
  return existsSync(join(root, rel)) || [...dirtySet()].some(f => f === rel || f.startsWith(`${rel}/`)) ? rel : p
}
// Paths from args; `-` reads more from stdin, one per line: `git diff --name-only | peers take -`.
function pathsOf(list) {
  const out = []
  for (const a of list) {
    if (FLAGS.has(a)) continue
    if (a === '-') out.push(...readFileSync(0, 'utf8').split('\n').map(s => s.trim()).filter(Boolean))
    else out.push(fromCalled(a))
  }
  return out.map(p => slash(p, winOf(p)).replace(/^\.\//, ''))
}
// An own edit this old stays out of a commit that does not name it.
const STALE_MS = 24 * 3600_000
const few = (xs, n = 3) => xs.slice(0, n).join(', ') + (xs.length > n ? ` and ${xs.length - n} more` : '')

function die(msg, code = 1) {
  process.stderr.write(msg + '\n')
  process.exit(code)
}
// No optional locks: a read never takes index.lock from a peer's commit or a release script.
function git(args, opts = {}) {
  return execFileSync('git', ['--no-optional-locks', ...args], { encoding: 'utf8', stdio: [opts.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28, ...opts })
}
// The ledger as on disk; null when there is none. A torn read (the mod mid-write) is read again, never taken as empty.
function readOwn() {
  for (let i = 0; ; i++) {
    let t
    try {
      t = readFileSync(own, 'utf8')
    } catch (e) {
      if (e.code === 'ENOENT') return null
      die(`peers: ${own} unreadable (${e.code}); nothing written.`)
    }
    try {
      return JSON.parse(t)
    } catch {
      if (i >= 4) die(`peers: ${own} does not parse; nothing written. Run the command again.`)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15)
    }
  }
}
function load() {
  const now = Date.now()
  return readOwn() ?? { v: 1, session, root, started: now, updated: now, files: {}, commits: [] }
}
// The mod records this session's edits while a command runs (a parallel tool call): its newer entries and commits stay.
// gone: the entries `drop` took out: only lines recorded since come back.
function save(l, gone = {}) {
  // Before the read: git status takes long, and an edit the mod records while it runs must be in the read.
  const at = Date.now()
  const open = dirtySet()
  const disk = readOwn()
  for (const [f, e] of Object.entries(disk?.files ?? {})) {
    if (e.last >= at) open.add(f)
    if (gone[f]) {
      if (e.last > gone[f].last) l.files[f] = since(gone[f], e)
      continue
    }
    if (!l.files[f] || e.last > l.files[f].last) l.files[f] = l.files[f] ? joinEntry(l.files[f], e) : e
  }
  for (const c of disk?.commits ?? []) if (!l.commits.some(x => x.sha === c.sha)) l.commits.push(c)
  l.commits.sort((a, b) => a.at - b.at)
  compact(l, open)
  l.updated = Date.now()
  mkdirSync(dir, { recursive: true })
  const tmp = `${own}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(l))
  renameSync(tmp, own)
}
// What e, a later state of the entry `was`, records on top of it.
function since(was, e) {
  const more = k => (e[k] ?? []).filter(x => !was[k]?.includes(x))
  return { ...e, first: e.last, added: more('added'), removed: more('removed'), near: more('near'), edits: (e.edits ?? []).filter(x => x.at > was.last) }
}
// A peer's ledger caught mid-write (the mod has no rename) parses on a retry; dropped, the peer's lines go unseen.
function readParsed(path) {
  for (let i = 0; i < 6; i++) {
    try {
      return JSON.parse(readFileSync(path, 'utf8'))
    } catch (e) {
      if (e.code === 'ENOENT') return null
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
  if (cmd === 'commit' && Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0) < LIVE_MS)
    die(`peers commit: the ledger of another session does not parse, so its lines cannot be told from yours; nothing committed. Run it again. Still so, and that session has ended: remove ${path}`)
  return null
}
// A commit stops at a peer's ledger it cannot read: without it that peer's lines have no owner, and would go in.
function peers() {
  if (!existsSync(dir)) return []
  const now = Date.now()
  const running = runningSync(homedir(), true)
  return overlay(
    readdirSync(dir)
      .filter(f => f.endsWith('.json') && f !== `${session}.json`)
      .map(f => readParsed(join(dir, f))),
    claimsSync(homedir()),
  ).filter(l => l && isLive(l, now, running))
}
function dirtySet() {
  return new Set(statusPaths(git(['status', '--porcelain', '-z', '--untracked-files=all'])))
}
// A file stays mine while I hold it as a peer would (holding): an entry with no lines, older than a commit
// of the file by any route, is not (WA-1067.10: a 10-28 entry put a peer's new hunk in a commit).
function mineDirty(l) {
  const d = dirtySet()
  return Object.keys(l.files).filter(f => d.has(f) && holding(l, f, liveOf(f)))
}
// Task board: lib/board.mjs, picked by `board` in ~/.claude/peers/config.json (Backlog.md by default).
const config = configSync(homedir())
// This machine on the board: holders are `<who>/<session name>`; the board writes touch only this machine's.
const who = whoOf(config, userInfo().username, hostname())
// A board that will not load fails its own calls, never `peers status` or `diff`.
const board = await boardOf(config, join(homedir(), '.claude', 'peers'), who).catch(e => {
  const no = () => {
    throw new Error(`board "${config.board}" did not load: ${e.message}`)
  }
  return { name: String(config.board), on: () => true, ready: no, claim: no, note: no, open: no, openHint: () => '', close: no }
})
// A board that fails is not "no board": true, and the call itself says why.
const boardOn = () => {
  try {
    return board.on()
  } catch {
    return true
  }
}
// A board call that fails warns and never undoes the git work around it.
const tryBoard = async (what, f) => {
  renew()
  try {
    return await f()
  } catch (e) {
    process.stderr.write(`peers ${what}: ${e.message}\n`)
    return null
  }
}
// The outbox: board writes that failed go again, oldest first, before the next board call.
const send = (call, args) => board[call](...args)
const drain = async () => {
  for (const r of await act.drain(send))
    if (!r.ok) process.stderr.write(`peers: ${r.s.call} to ${r.s.args[0]} not sent${r.last ? ', gave up' : ', tries again on the next peers command'}: ${r.err}\n`)
}
// Every ledger in every repo, mine too: the one truth for who holds which task.
const allLedgers = () => {
  const base = join(homedir(), '.claude', 'peers')
  if (!existsSync(base)) return []
  return readdirSync(base, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .flatMap(d =>
      readdirSync(join(base, d.name))
        .filter(f => f.endsWith('.json'))
        .map(f => {
          try {
            return JSON.parse(readFileSync(join(base, d.name, f), 'utf8'))
          } catch {
            return null
          }
        }),
    )
    .filter(Boolean)
}
// Claims (lib/claims.mjs): one file per session, written only here and only under the board lock.
const claimDir = CLAIMS(homedir())
const claimPath = id => join(claimDir, `${id}.json`)
const readClaim = id => {
  try {
    const c = JSON.parse(readFileSync(claimPath(id), 'utf8'))
    return c?.ticket ? c : null
  } catch {
    return null
  }
}
const writeClaim = c => {
  still()
  mkdirSync(claimDir, { recursive: true })
  const tmp = `${claimPath(c.session)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(c))
  renameSync(tmp, claimPath(c.session))
}
const dropClaim = id => (still(), rmSync(claimPath(id), { force: true }))
// The session is done with its current task: the next one it holds becomes current, else the claim file goes.
const nextClaim = me => {
  const [n, ...rest] = me.also ?? []
  if (!n) return dropClaim(me.session), null
  writeClaim({ ...me, ticket: n.ticket, title: n.title ?? null, claimed: n.claimed ?? me.claimed, queued: n.queued, updated: Date.now(), also: rest.length ? rest : undefined })
  return n.ticket
}
// me with t, a task it holds, as its current one (the old one is next); null when it does not hold t.
const currentOf = (me, t) => {
  if (!me || sameTask(me.ticket, t)) return me
  const hit = (me.also ?? []).find(a => sameTask(a.ticket, t))
  if (!hit) return null
  const was = { ticket: me.ticket, title: me.title ?? null, claimed: me.claimed, queued: me.queued }
  return { ...me, ticket: hit.ticket, title: hit.title ?? null, claimed: hit.claimed ?? me.claimed, queued: hit.queued, updated: Date.now(), also: [was, ...me.also.filter(a => a !== hit)] }
}
// A close while others hold the task: the session's part is done, the last holder out closes it.
// `closing/<ticket>.json` = [{ session, name, reason, at }], written under the lock.
const NOTICE_DAYS = 2
const noticesPath = join(claimDir, 'notices.json')
const readNotices = () => {
  try {
    return JSON.parse(readFileSync(noticesPath, 'utf8'))
  } catch {
    return []
  }
}
const writeNotices = v => {
  mkdirSync(claimDir, { recursive: true })
  writeFileSync(`${noticesPath}.${process.pid}.tmp`, JSON.stringify(v))
  renameSync(`${noticesPath}.${process.pid}.tmp`, noticesPath)
}
const closingDir = join(claimDir, 'closing')
const closingPath = t => join(closingDir, `${encodeURIComponent(t)}.json`)
const readClosing = t => {
  try {
    return JSON.parse(readFileSync(closingPath(t), 'utf8'))
  } catch {
    return []
  }
}
const allClosing = () => {
  try {
    return readdirSync(closingDir).filter(f => f.endsWith('.json')).map(f => decodeURIComponent(f.slice(0, -5)))
  } catch {
    return []
  }
}
const addClosing = (t, d) => {
  still()
  mkdirSync(closingDir, { recursive: true })
  const tmp = `${closingPath(t)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify([...readClosing(t).filter(x => x.session !== d.session), d]))
  renameSync(tmp, closingPath(t))
}
const dropClosing = t => (still(), rmSync(closingPath(t), { force: true }))
// A session back on a task it was done with: off the done list.
const unClosing = (t, s) => {
  const rest = readClosing(t).filter(d => d.session !== s)
  if (!rest.length) return dropClosing(t)
  still()
  const tmp = `${closingPath(t)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(rest))
  renameSync(tmp, closingPath(t))
}
// The status a task had before its first claim moved it In Progress: `from/<ticket>.json` = { status, at }, one per task
// (a second holder finds In Progress; the claim entry is gone by the time the sweep lets go). Release puts it back; close drops it.
const ST = statusesOf(config)
const fromDir = join(claimDir, 'from')
const fromPath = t => join(fromDir, `${encodeURIComponent(t)}.json`)
const readFrom = t => {
  try {
    return JSON.parse(readFileSync(fromPath(t), 'utf8')).status ?? null
  } catch {
    return null
  }
}
const allFrom = () => {
  try {
    return readdirSync(fromDir).filter(f => f.endsWith('.json')).map(f => decodeURIComponent(f.slice(0, -5)))
  } catch {
    return []
  }
}
const keepFrom = (t, status) => {
  if (!status || readFrom(t) !== null) return
  still()
  mkdirSync(fromDir, { recursive: true })
  const tmp = `${fromPath(t)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ status, at: Date.now() }))
  renameSync(tmp, fromPath(t))
}
const dropFrom = t => (still(), rmSync(fromPath(t), { force: true }))
// `peers reopen` puts it back: null drops it (release then goes to ready)
const setFrom = (t, status) => {
  if (!status) return dropFrom(t)
  mkdirSync(fromDir, { recursive: true })
  const tmp = `${fromPath(t)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ status, at: Date.now() }))
  renameSync(tmp, fromPath(t))
}
// What a close undid, for `peers reopen`: `closed/<ticket>.json` = { ticket, session, name, from, summary, partial, at }.
// partial: other holders stayed, so the board kept its status and summary. Kept 30 days.
const closedDir = join(claimDir, 'closed')
const closedPath = t => join(closedDir, `${encodeURIComponent(t)}.json`)
const readClosed = t => {
  try {
    return JSON.parse(readFileSync(closedPath(t), 'utf8'))
  } catch {
    return null
  }
}
const allClosed = () => {
  try {
    return readdirSync(closedDir).filter(f => f.endsWith('.json')).map(f => readClosed(decodeURIComponent(f.slice(0, -5)))).filter(Boolean)
  } catch {
    return []
  }
}
const dropClosed = t => rmSync(closedPath(t), { force: true })
const keepClosed = (t, d) => {
  still()
  mkdirSync(closedDir, { recursive: true })
  for (const old of allClosed()) if (Date.now() - (old.at ?? 0) > 30 * 864e5) dropClosed(old.ticket)
  const tmp = `${closedPath(t)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ ticket: t, ...d, at: Date.now() }))
  renameSync(tmp, closedPath(t))
}
// A task that goes back to a status other than ready never goes back to the work queue.
const toQueue = t => [null, ST.ready].includes(readFrom(t))
// The work queue (lib/queue.mjs). Every write under the board lock; board labels after it, through the outbox.
const Q = store(claimDir, () => still())
// The queue items a claim file carries: its current task's and each `also` task's.
const queuedOf = c => [c?.queued, ...(c?.also ?? []).map(a => a.queued)].filter(q => q?.item)
// Back to the head of the queue, in order: a dead holder's or an unclaimed task.
const requeue = items => {
  let q = Q.read()
  for (const i of [...items].reverse()) q = place(q, i, { top: true })
  Q.write(q)
}
// A task let go while a live session holds it does not go back to the queue: its item goes to that session's claim,
// so the last one out queues it. False: nobody holds it.
const handOver = (q, except) => {
  const [other] = holders(q.item.task, except)
  if (!other) return false
  const give = x => (sameTask(x.ticket, q.item.task) && !x.queued ? { ...x, queued: { ...q, told: true, handed: true } } : x)
  const c = readClaim(other.session)
  writeClaim({ ...give(c), ...(c.also ? { also: c.also.map(give) } : {}) })
  return true
}
// A closed task leaves the queue.
const unqueue = async task => {
  const items = Q.read()
  const out = items.filter(i => sameTask(i.task, task))
  if (!out.length) return
  Q.write(items.filter(i => !out.includes(i)))
  await coordOp({ op: 'queueRemove', ids: out.map(i => i.task) })
  label(task, [])
}
const label = (id, labels) => (still(), board.queue && boardOn() && act.send('queue', [id, labels], send))
// The coord store (lib/coord-sync.mjs), off without config `coord`. Each holder or queue change: through mode calls the
// store now (under the board lock); else, or store down, an op file and a detached flush. The store's answer, or undefined.
const coord = coordSync({ home: homedir(), config, who })
const coordOp = async op => {
  if (!coord) return undefined
  still()
  const r = await coord.send(op)
  if (r !== undefined) return r
  coord.put(op)
  coord.kick(fileURLToPath(import.meta.url))
  const w = coord.warn()
  if (w) process.stderr.write(`${w}\n`)
  return undefined
}
const queueOp = (i, at) => ({ op: 'queueAdd', ids: [i.task], o: { lane: i.lane ?? LANE, ...(i.pin ? { pin: i.pin } : {}), at } })
// The store queues a released task again by itself, but not one whose item was handed over: that lease was a plain claim.
const coordHanded = async qs => {
  for (const q of qs.filter(q => q.handed).reverse()) await coordOp(queueOp(q.item, 'top'))
}
const holderOf = c => `${who}/${holderName(c, namesSync(homedir()))}`
// The files' side of the flush and the listener.
const coordFiles = {
  locked: f => withLock(5_000, null, f),
  truth: () => {
    const [now, running, names] = now3()
    return { live: claimsOf(claimsSync(homedir()), allLedgers(), now, running, names, who).live, queue: Q.read() }
  },
  // the store's rows, in its order; an item the file had keeps its title, by and at (its delivery id)
  writeQueue: rows => {
    const was = Q.read()
    Q.write(
      rows.map(r => {
        const f = was.find(i => sameTask(i.task, r.id))
        return { by: null, at: Date.now(), ...f, task: f?.task ?? r.id, title: f?.title ?? r.title ?? null, lane: r.lane ?? LANE, pin: r.pin ?? null }
      }),
    )
  },
  // the store let this holder go (through mode): its claim on id goes too
  drop: (id, holder) => {
    const c = claimsSync(homedir()).find(c => holderOf(c) === holder)
    const me = c && readClaim(c.session)
    if (!me) return
    if (sameTask(me.ticket, id)) nextClaim(me)
    else if ((me.also ?? []).some(a => sameTask(a.ticket, id))) writeClaim({ ...me, updated: Date.now(), also: me.also.filter(a => !sameTask(a.ticket, id)) })
  },
}
// The board lock: a claim (claim file, then board), a close (board, then claim file) and each sweep run one at a time
// on this machine. Without it a sweep that read the claims before a claim landed sends the claimed task back to To Do.
// mkdir is atomic. A holder that died (pid gone) loses it; a live one only after 10 min (a reused pid). A sweep may make
// many slow board calls: tryBoard renews the lock before each, so a live holder never nears that.
const LOCK = join(claimDir, '.lock')
const sleepMs = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const stale = () => {
  const old = ms => Date.now() - statSync(LOCK).mtimeMs > ms
  try {
    const pid = Number(readFileSync(join(LOCK, 'pid'), 'utf8'))
    if (pid) process.kill(pid, 0)
    return old(600_000)
  } catch (e) {
    // EPERM: the pid is now another user's process
    return e.code === 'ESRCH' || (e.code === 'EPERM' && old(600_000)) || (e.code === 'ENOENT' && existsSync(LOCK) && old(5000))
  }
}
// Moves a stale lock away; true: it is gone. The new name is its inode, and a rename onto a folder with a file in it
// fails: of two waiters that judged one lock, the second cannot take away the lock the first one made since.
const breakStale = () => {
  try {
    const ino = () => statSync(LOCK, { bigint: true }).ino
    const was = ino()
    if (!stale() || ino() !== was) return false
    for (const f of readdirSync(claimDir).filter(f => f.startsWith('.lock-old-'))) if (Date.now() - statSync(join(claimDir, f)).ctimeMs > 60_000) rmSync(join(claimDir, f), { recursive: true, force: true })
    if (!existsSync(join(LOCK, 'pid'))) writeFileSync(join(LOCK, 'none'), '')
    renameSync(LOCK, `${LOCK}-old-${was}`)
    return true
  } catch {
    return false // another waiter was first, or its holder let go
  }
}
let locked = false
// Before each write under the lock: a holder that slept over 10 min (a closed lid) lost it to another command, and a
// write now would land beside that one's. Not under the lock: nothing to ask.
const still = () => {
  if (!locked) return
  let by = null
  try {
    by = Number(readFileSync(join(LOCK, 'pid'), 'utf8'))
  } catch {}
  if (by !== process.pid) die(`peers ${cmd}: this command lost the board lock to another one (it stood still for over 10 min, as in a sleep). It stopped before its next write; what it wrote before stays. Look (peers held), then run it again.`)
}
const renew = () => {
  still()
  try {
    if (locked) utimesSync(LOCK, new Date(), new Date())
  } catch {}
}
const lock = waitMs => {
  if (locked) return true
  mkdirSync(claimDir, { recursive: true })
  for (const end = Date.now() + waitMs; ; ) {
    try {
      mkdirSync(LOCK)
      writeFileSync(join(LOCK, 'pid'), String(process.pid))
      locked = true
      if (!process.listeners('exit').includes(unlock)) process.on('exit', unlock)
      return true
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      if (breakStale()) continue
      if (Date.now() > end) return false
      sleepMs(100)
    }
  }
}
// Only a lock still ours: one taken from us as stale is the new holder's.
const unlock = () => {
  if (!locked) return
  locked = false
  try {
    if (Number(readFileSync(join(LOCK, 'pid'), 'utf8')) !== process.pid) return
  } catch {
    return
  }
  rmSync(LOCK, { recursive: true, force: true })
}
// HEAD plus this session's hunks of `mine`, into the private index `env` names. Notes: what stays out, and why.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const buildTree = (mine, head, env, live, notes, all = false) => {
  git(['read-tree', head], { env })
  const whole = []
  const files = []
  for (const f of mine) {
    const s = all ? { whole: true } : split(f, live)
    if (s.whole && s.none && s.who) {
      notes.push(`${f}: skipped, no lines of yours (${s.who.join(', ')} edited it); --whole takes it`)
      continue
    }
    if (s.whole) {
      whole.push(f)
      files.push(f)
      if (s.who) notes.push(`${f}: whole file, it also carries uncommitted lines of ${s.who.join(', ')}${s.uncut ? ' (cannot split this file)' : s.blind ? ' (no line data for a peer)' : ''}`)
      continue
    }
    const take = [...s.mine, ...s.mixed]
    if (s.theirs.length) notes.push(`${f}: left ${s.theirs.length} hunk(s) of ${s.who.join(', ')} uncommitted`)
    if (s.none.length) notes.push(`${f}: left ${s.none.length} hunk(s) with no clear owner, at line ${s.none.map(h => h.c).join(', ')}: yours? See peers diff --who ${f}; peers take ${f} or --whole adds them, with the lines of ${s.who.join(', ')}`)
    if (s.mixed.length) notes.push(`${f}: ${s.mixed.length} hunk(s) mix your lines with ${s.who.join(', ')}'s; committed whole`)
    if (!take.length) continue
    const blob = git(['hash-object', '-w', '--stdin'], { input: applyHunks(git(['show', `${head}:${f}`]), take) }).trim()
    const mode = git(['ls-tree', head, '--', f]).split(/\s/)[0] || '100644'
    git(['update-index', '--add', '--cacheinfo', `${mode},${blob},${f}`], { env })
    files.push(f)
  }
  if (whole.length) git(['add', '-A', '--', ...whole], { env })
  return { whole, files }
}
const withLock = async (waitMs, what, f) => {
  if (!lock(waitMs)) {
    if (what) die(`peers ${what}: another peers command holds the board lock (${LOCK}). Run it again.`)
    return null
  }
  try {
    return await f()
  } finally {
    unlock()
  }
}
// 0.20 kept claims in the ledgers: moved once, under the lock, on the first command that needs claims.
const MOVED = join(claimDir, '.from-ledgers')
const migrate = () => {
  if (existsSync(MOVED)) return
  for (const c of fromLedgers(allLedgers())) if (!readClaim(c.session)) writeClaim(c)
  still()
  writeFileSync(MOVED, '')
}
const now3 = () => [Date.now(), runningSync(homedir(), true), namesSync(homedir())]
// Other sessions whose claim on ticket holds now.
const holders = (ticket, except = session) => {
  const [now, running] = now3()
  return holdersOf(claimsSync(homedir()), allLedgers(), ticket, now, running, except)
}
// The board's In Progress, held to the claims: holder marks follow them; a task only a dead claim names goes back to
// To Do, once: the dead claim goes with the write. Skipped, not waited on, while another command holds the lock.
// Many machines: this one changes only its own holders; a task another machine holds stays, and its dead claim stays
// until the last machine out sends the task back (release says whether it did).
let boardHeld = null
let queueBack = []
const sweep = async () => {
  if (!board.held || !boardOn()) return []
  queueBack = []
  const notes = (
    (await withLock(15_000, null, async () => {
      const held = (boardHeld = await tryBoard('sweep', () => board.held()))
      if (!held) return []
      const [now, running, names] = now3()
      const mineNow = claimsOf(claimsSync(homedir()), allLedgers(), now, running, names, who)
      // A from record whose task is neither In Progress nor held here (closed on the board, moved by hand): it goes.
      const busy = new Set([...held.map(t => t.id), ...mineNow.live.keys()].map(t => String(t).toLowerCase()))
      for (const t of allFrom()) if (!busy.has(t.toLowerCase())) dropFrom(t)
      const { writes, notes, dead, settled } = plan(held, mineNow, board.covers, who, new Set(allClosing()), {
        now,
        ttl: (Number(config.remoteTtlDays) || 7) * 86400e3,
      })
      for (const t of settled) dropClosing(t)
      const failed = new Set()
      const closed = []
      for (const w of writes) {
        if (w.call === 'close') {
          // Every holder is done: Done, with their reasons. Unchecked items keep it open for a person.
          const open = (await tryBoard('sweep', () => board.open(w.ticket))) ?? []
          if (open.length) {
            notes.push(`${w.ticket}: every holder is done, ${open.length} item(s) unchecked: claim it, tick them, close it`)
            continue
          }
          const done = readClosing(w.ticket)
          const why = done.map(d => `${d.name}: ${d.reason}`).join('; ') || 'every holder done'
          if ((await tryBoard('sweep', () => board.close(w.ticket, why))) === null) continue
          dropClosing(w.ticket)
          dropFrom(w.ticket)
          closed.push(w.ticket)
          await unqueue(w.ticket)
          act.log('sweep', { ...w, reason: why })
          process.stderr.write(`peers sweep: ${w.ticket} Done (the last holder is gone; every holder was done)\n`)
          continue
        }
        const back = w.call === 'release' ? (readFrom(w.ticket) ?? ST.ready) : null
        const r = await tryBoard('sweep', () => (w.call === 'hold' ? board.hold(w.ticket, w.holders) : board.release(w.ticket, w.queue, w.expire, back)))
        // false: another machine holds it (seen now or at the sweep's read): the task and its dead claim stay.
        if (r === null || (w.call === 'release' && r === false)) failed.add(w.ticket)
        if (r === null) continue
        if (w.call === 'release' && r !== false) dropFrom(w.ticket)
        act.log('sweep', w.call === 'release' ? { ...w, queued: r !== false, ...(back !== ST.ready ? { back } : {}) } : w)
        const what =
          w.call === 'hold'
            ? `held by ${w.holders.join(', ')}`
            : r === false
              ? 'this machine lets go; another still holds it'
              : w.expire
                ? `back to ${back} (freed ${w.expire.join(', ')}: another machine, quiet past ${Number(config.remoteTtlDays) || 7} d)`
                : `back to ${back} (no session holds it)`
        process.stderr.write(`peers sweep: ${w.ticket} ${what}\n`)
      }
      // Read again: a session that came back (/resume) moved its claim to a new id, and the old file has no ticket.
      const back = []
      for (const c of dead) {
        const file = readClaim(c.session)
        if (failed.has(c.ticket) || file?.claimed !== c.claimed) continue
        for (const q of queuedOf(file).map(q => ({ ...q, item: markBefore(q.item, c, names) }))) if (toQueue(q.item.task) && !closed.some(t => sameTask(t, q.item.task)) && !handOver(q, null)) back.push(q)
        dropClaim(c.session)
        await coordOp({ op: 'release', id: c.ticket, holder: holderOf(c), o: { queue: true } })
      }
      if (back.length) {
        requeue(back.map(q => q.item))
        await coordHanded(back)
        notes.push(`back in the work queue (the holder is gone): ${back.map(q => q.item.task).join(', ')}`)
      }
      // A serve file of a session no longer running goes; a pin by name still finds it if it comes back.
      if (running) for (const s of Q.serving().keys()) if (!running.has(s)) Q.unserve(s)
      queueBack = back.map(q => q.item)
      return notes
    })) ?? []
  )
  // Labels after the lock: a slow board never holds it.
  for (const i of queueBack) await label(i.task, labelsOf(i))
  return notes
}
// This machine's claims, then other machines' holds from the board (the sweep's read, else one now).
const heldNow = async () => {
  const [now, running, names] = now3()
  const away = board.held && boardOn() ? (boardHeld ?? (await tryBoard('held', () => board.held())) ?? []) : []
  const done = allClosing().map(t => `${t}  done: ${readClosing(t).map(d => d.name).join(', ')}; Done when the last holder closes`)
  return [...heldLines(claimsSync(homedir()), allLedgers(), now, running, names), ...done, ...awayLines(away, who)]
}
// Line sets of a file: mine, and every live peer's that has not committed it yet.
// f's lines that differ from HEAD: a peer whose lines are all in HEAD (committed by any route) holds nothing.
// A dirty path's text as git sees it: a symlink is its target (git stores that, `git show HEAD:f` prints it);
// a directory or a missing path is ''. readFileSync follows a link to a dir and throws EISDIR.
function textOf(f) {
  let st
  try {
    st = lstatSync(f)
  } catch {
    return ''
  }
  if (st.isSymbolicLink()) return readlinkSync(f)
  return st.isFile() ? readFileSync(f, 'utf8') : ''
}
const headOf = f => spawnSync('git', ['show', `HEAD:${f}`], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout ?? ''
const liveOf = f => {
  const [head, now] = [headOf(f), textOf(f)]
  return {
    ...change(head, now),
    near: nearOf(head, now),
    at: Number(spawnSync('git', ['log', '-1', '--format=%ct', 'HEAD', '--', f], { encoding: 'utf8' }).stdout?.trim()) * 1000 || 0,
  }
}
function lineSets(f, peers) {
  const mine = { added: new Set(l.files[f]?.added ?? []), removed: new Set(l.files[f]?.removed ?? []), near: new Set(l.files[f]?.near ?? []) }
  const theirs = { added: new Set(), removed: new Set(), near: new Set(), who: [], blind: false }
  let live
  for (const p of peers) {
    const e = p.files[f]
    if (!e || !holding(p, f, (live ??= liveOf(f)), l.files[f])) continue
    theirs.who.push(nameOf(p))
    // A peer on an old mod, or whose edits held no distinctive line: nothing to split by.
    if (!e.added?.length && !e.removed?.length) theirs.blind = true
    for (const k of e.added ?? []) theirs.added.add(k)
    for (const k of e.removed ?? []) theirs.removed.add(k)
    for (const k of e.near ?? []) theirs.near.add(k)
  }
  // A session with its mod down may have edited any file here: a hunk with no recorded line of ours stays out.
  if (downHere.length) {
    theirs.blind = true
    for (const d of downHere) theirs.who.push(downName(d))
  }
  return { mine, theirs }
}
// Split a dirty file into my hunks and a peer's. `whole` when no peer has uncommitted edits in it,
// or when hunks cannot be split (binary, new, deleted, no final newline).
function split(f, live) {
  const { mine, theirs } = lineSets(f, live)
  if (!theirs.who.length) return { whole: true }
  // No line of ours at all: the file is the peers' (a command only brushed it), unless --whole.
  const none = !mine.added.size && !mine.removed.size && !mine.near.size
  const d = parseDiff(git(['diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', 'HEAD', '--', f]))
  const cut = !d.binary && d.hunks.length && !d.hunks.some(h => h.noEol) && d.head.every(x => !/^(new|deleted) file/.test(x))
  if (!cut) return { whole: true, who: theirs.who, uncut: true, none }
  // A peer with no line data: hunks holding our lines are ours, the rest theirs.
  const by = { mine: [], theirs: [], mixed: [], none: [] }
  placeHunks(d.hunks, headOf(f), textOf(f))
  for (const h of d.hunks) by[owner(h, mine, theirs, theirs.blind)].push(h)
  return { whole: false, who: theirs.who, head: d.head, ...by }
}
// The files the merge in progress brings in; none when there is no merge.
function mergeFiles() {
  const p = git(['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD']).trim()
  const out = new Set()
  for (const sha of existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean) : [])
    // With no common ancestor the merge can touch each file that differs.
    for (const f of [`HEAD...${sha}`, `HEAD..${sha}`].map(x => spawnSync('git', ['diff', '--name-only', '--no-renames', '-z', x], { encoding: 'utf8', maxBuffer: 1 << 28 })).find(x => x.status === 0)?.stdout.split('\0').filter(Boolean) ?? []) out.add(f)
  return out
}
// The commits with ticket's trailer in each repo session id has a ledger in: [{ name, shas }], from HEAD, and with
// `ledger` from the last commits its ledger names too: a reset or another branch takes a commit out of HEAD.
function trailed(ticket, id, ledger = false) {
  const peersDir = join(homedir(), '.claude', 'peers')
  const roots = existsSync(peersDir) ? readdirSync(peersDir).filter(d => existsSync(join(peersDir, d, `${id}.json`))).map(decodeURIComponent) : [root]
  const esc = ticket.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const found = []
  for (const r of roots) {
    const from = ledger ? (readParsed(join(peersDir, encodeURIComponent(r), `${id}.json`))?.commits ?? []).slice(-100).map(c => c.sha).filter(Boolean) : []
    const out = spawnSync('git', ['--no-optional-locks', '-C', r, 'log', '--ignore-missing', '-E', `--grep=^Ticket: ${esc}$`, '--format=%h', '-n', '8', 'HEAD', ...from], { encoding: 'utf8' })
    const shas = out.status === 0 ? out.stdout.split('\n').filter(Boolean).reverse() : []
    if (shas.length) found.push({ name: basename(r), shas })
  }
  return found
}
// A dead holder's queue item, marked for the next session (heldBefore in lib/queue.mjs): who held it, and the task's
// commits. A mark from an earlier dead holder keeps its commits.
function markBefore(item, c, names) {
  const commits = [...new Set([...(item.before?.commits ?? []), ...trailed(item.task, c.session, true).flatMap(f => f.shas.map(s => `${f.name} ${s}`))])].slice(-8)
  return { ...item, before: { name: holderName(c, names), commits } }
}
// The ticket's commits as they stand at close: by trailer, reachable from HEAD, in each repo this session has a ledger in.
// A sha kept at commit dies in a squash or a rebase (WA-970, WA-975); the trailer survives them.
function ticketShas(ticket) {
  const found = trailed(ticket, session)
  // No trailer (a commit made without a bound ticket): the ledger's last sha, while HEAD still has it.
  // Only a commit made after the claim: a claim then close with no work names no sha.
  if (!found.length) {
    const c = l.commits.at(-1), last = c && c.at >= (mine?.claimed ?? 0) ? c.sha : null
    return last && spawnSync('git', ['--no-optional-locks', 'merge-base', '--is-ancestor', last, 'HEAD']).status === 0 ? ` (${last.slice(0, 7)})` : ''
  }
  return ` (${found.map(f => (found.length > 1 ? `${f.name} ` : '') + f.shas.join(', ')).join('; ')})`
}
function withIndexRetry(fn) {
  for (let i = 0; ; i++) {
    try {
      return fn()
    } catch (e) {
      const msg = String(e.stderr || e.message || '')
      if (i < 8 && /index\.lock/.test(msg)) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
        continue
      }
      throw e
    }
  }
}

const l = load()
if (['ready', 'held', 'sweep', 'claim', 'unclaim', 'commit', 'close', 'reopen'].includes(cmd) && !existsSync(MOVED)) await withLock(30_000, 'claims', migrate)
// One task per session, in every repo: its claim file.
const mine = readClaim(session)
const bound = mine?.ticket
if (['ready', 'claim', 'commit', 'close', 'reopen', 'queue', 'next'].includes(cmd)) await drain()

// `peers claim`, and the first half of `peers reopen` (quiet: reopen says its own line).
const claimTask = async (id, quiet = false) => {
  // Claim file first, then the board, under the lock: a sweep never sees the board's mark without the claim behind it.
  await withLock(60_000, 'claim', async () => {
    const was = readClaim(session)
    const [now, running, names] = now3()
    // A task held before stays held: it moves to `also`. Claiming one of those again makes it current.
    const same = t => t.toLowerCase() === id.toLowerCase()
    const also = [...(was && !same(was.ticket) ? [{ ticket: was.ticket, title: was.title ?? null, claimed: was.claimed, queued: was.queued }] : []), ...(was?.also ?? [])].filter((a, i, all) => !same(a.ticket) && all.findIndex(b => sameTask(b.ticket, a.ticket)) === i)
    // A queued task claimed by hand leaves the queue: never queued and held at once. It keeps its item for unclaim.
    const items = Q.read()
    const item = items.find(i => same(i.task))
    const had = was && same(was.ticket) ? was.queued : was?.also?.find(a => same(a.ticket))?.queued
    const c = { v: 1, session, agent: l.agent, ticket: id, title: null, claimed: now, updated: now, ...(also.length ? { also } : {}), ...(item ? { queued: { item, id: deliveryId(item), told: true } } : had ? { queued: had } : {}) }
    if (item) Q.write(items.filter(i => !same(i.task)))
    c.name = holderName(c, names)
    writeClaim(c)
    const { live } = claimsOf(claimsSync(homedir()), allLedgers(), now, running, names, who)
    const all = live.get(id) ?? [`${who}/${c.name}`]
    // the store before the board: a flush never sees this claim in the files without its op
    await coordOp({ op: 'claim', id, holder: `${who}/${c.name}` })
    still()
    let got
    try {
      got = await board.claim(id, all)
    } catch (e) {
      // The board said no: the claim before it stands.
      if (was) writeClaim(was)
      else dropClaim(session)
      if (!same(was?.ticket ?? '') && !(was?.also ?? []).some(a => same(a.ticket))) await coordOp({ op: 'release', id, holder: `${who}/${c.name}`, o: { queue: !!item } })
      // Back at its old place. The store put it at the head; sent once, never kept: its neighbor may be gone there by then.
      if (item) {
        Q.write(items)
        const k = items.indexOf(item)
        if (k) await coord?.send(queueOp(item, { after: items[k - 1].task }))
      }
      die(`peers claim: ${id} not claimed: ${e.message}`)
    }
    // The title travels in the claim: the views show it without asking the board.
    // got.id: the board's spelling of the id, where the board gives it
    writeClaim({ ...c, ticket: got?.id ?? id, title: got?.title ?? null, updated: Date.now() })
    keepFrom(got?.id ?? id, got?.from)
    if (item) label(id, [])
    unClosing(id, session)
    act.log('claim', { ticket: id, title: got?.title ?? null })
    const others = [...all.filter(n => n !== `${who}/${c.name}`).map(n => n.slice(who.length + 1)), ...(got?.others ?? [])]
    if (!quiet) console.log(`claimed ${id}${others.length ? ` (also held by ${others.join(', ')})` : ''}${also.length ? `; this session also holds ${also.map(a => a.ticket).join(', ')}` : ''}`)
    if (!quiet && item?.before) console.log(heldBefore(item).trim())
    // A claim to tag one commit on a closed task holds it until a close or an unclaim: say so.
    if (!quiet && got?.from && got.from !== ST.ready) console.log(`${id} was ${got.from}; it is In Progress now. peers close ends it; peers unclaim puts it back to ${got.from}.`)
  })
}

switch (cmd) {
  case 'take': {
    // The file's uncommitted lines become yours too: for a file a command of a peer took by mistake
    // (it ran while you wrote it). Their ledger keeps it; a line you both hold counts as yours in commit.
    const named = pathsOf(argv.slice(1))
    if (!named.length) die('peers take <file...|->: name the files, or - to read them from stdin')
    const dirty = dirtySet()
    const now = Date.now()
    const took = []
    const skipped = named.filter(f => !dirty.has(f))
    for (const f of named.filter(f => dirty.has(f))) {
      const untracked = git(['ls-files', '--others', '--exclude-standard', '--', f]).trim()
      const d = untracked ? null : parseDiff(git(['diff', '-U0', '--no-color', '--no-ext-diff', 'HEAD', '--', f]))
      const added = [...(d ? keys(d.hunks.flatMap(h => h.plus).join('\n')) : keys(textOf(f)))]
      const removed = [...(d ? keys(d.hunks.flatMap(h => h.minus).join('\n')) : [])]
      const was = l.files[f], had = new Set([...(was?.added ?? []), ...(was?.removed ?? [])])
      const e = (l.files[f] ??= { first: now })
      Object.assign(e, { from: now, last: now, took: now, named: true, added, removed, near: liveOf(f).near })
      took.push({ file: f, added: added.length, removed: removed.length, fixed: !was || [...added, ...removed].some(k => !had.has(k)) })
    }
    if (took.length) {
      save(l)
      // fixed: files with a line this session did not hold yet, so how often the owner was wrong
      act.log('take', { files: took.map(t => t.file), fixed: took.filter(t => t.fixed).length })
    }
    if (asJson) console.log(JSON.stringify({ took, skipped }))
    else {
      if (verbose) for (const t of took) console.log(`${t.file}: +${t.added} -${t.removed} lines, now yours`)
      const sum = (k) => took.reduce((n, t) => n + t[k], 0)
      if (took.length) console.log(`took ${took.length} file${took.length === 1 ? '' : 's'} (+${sum('added')} -${sum('removed')} lines)`)
      if (skipped.length) process.stderr.write(`skipped ${skipped.length}, no uncommitted change (paths are from this folder or the repo root): ${few(skipped)}\n`)
    }
    if (!took.length) process.exitCode = 1
    break
  }
  case 'drop': {
    // Take's reverse: a file a command of yours took from a peer leaves your ledger; the peer's record stands.
    const named = pathsOf(argv.slice(1))
    if (!named.length) die('peers drop <file...|->: name the files, or - to read them from stdin')
    const dropped = named.filter(f => l.files[f])
    const gone = Object.fromEntries(dropped.map(f => [f, l.files[f]]))
    for (const f of dropped) delete l.files[f]
    if (dropped.length) {
      save(l, gone)
      act.log('drop', { files: dropped })
    }
    if (asJson) console.log(JSON.stringify({ dropped }))
    else console.log(`dropped ${dropped.length} file${dropped.length === 1 ? '' : 's'}${dropped.length < named.length ? `; not yours: ${few(named.filter(f => !l.files[f] && !dropped.includes(f)))}` : ''}`)
    if (!dropped.length) process.exitCode = 1
    break
  }
  case 'files': {
    // Uncommitted only: the list to hand a formatter, `biome check --write $(peers files)`.
    for (const f of mineDirty(l)) console.log(f)
    break
  }
  case 'status': {
    const all = dirtySet()
    const live = peers()
    const peerFiles = new Set(live.flatMap(p => Object.keys(p.files)))
    const mine = mineDirty(l)
    const shared = mine.filter(f => peerFiles.has(f))
    const others = [...all].filter(f => !mine.includes(f))
    const orphans = others.filter(f => !peerFiles.has(f))
    const sh = shared.map(f => ({ f, s: split(f, live) })).filter(x => x.s.who)
    const down = downHere.map(d => ({ session: d.session, name: downName(d), since: d.since }))
    if (asJson) {
      console.log(JSON.stringify({
        down,
        mine,
        shared: sh.map(({ f, s }) => ({ file: f, with: s.who, whole: !!s.whole, none: s.none === true, mine: s.mine?.length ?? 0, theirs: s.theirs?.length ?? 0, mixed: s.mixed?.length ?? 0, unrecorded: s.none?.length ?? 0 })),
        hidden: others.length - orphans.length,
        orphans,
      }))
      break
    }
    const CAP = 20
    if (mine.length) {
      const rows = git(['status', '--short', '--', ...mine]).trimEnd().split('\n')
      console.log((verbose ? rows : rows.slice(0, CAP)).join('\n'))
      if (!verbose && rows.length > CAP) console.log(`... ${rows.length - CAP} more (-v)`)
    } else console.log('nothing of yours is uncommitted')
    const note = []
    if (others.length - orphans.length) note.push(`${others.length - orphans.length} peer file(s) hidden`)
    if (orphans.length) note.push(`${orphans.length} file(s) nobody claims`)
    if (down.length)
      note.push(`${down.map(d => `${d.name} has had no peers mod since ${hhmm(d.since)}`).join(', ')}: its edits are unrecorded, so commit takes only hunks with your recorded lines${orphans.length ? ', and files nobody claims may be its' : ''}`)
    const whole = sh.filter(x => x.s.whole)
    const none = whole.filter(x => x.s.none)
    if (verbose)
      for (const { f, s } of sh)
        note.push(s.whole ? `${f} shared with ${s.who.join(', ')} (whole file${s.none ? ', no lines of yours: commit skips it' : ''})` : `${f}: ${s.mine.length} hunk(s) yours, ${s.theirs.length} ${s.who.join(', ')}'s${s.mixed.length ? `, ${s.mixed.length} mixed` : ''}${s.none.length ? `, ${s.none.length} no one's` : ''}`)
    else if (sh.length) {
      const who = [...new Set(sh.flatMap(x => x.s.who))].join(', ')
      note.push(`${sh.length} shared with ${who}: ${sh.length - whole.length} by hunk, ${whole.length} whole` + (none.length ? `, ${none.length} with no lines of yours (commit skips them: ${few(none.map(x => x.f))})` : '') + ' (-v for each)')
    }
    if (note.length) console.log(`(${note.join('; ')})`)
    break
  }
  case 'diff': {
    if (argv.includes('--who')) {
      // Every hunk of the named files (default: all of yours), headed by whose it is.
      const named = pathsOf(argv.slice(1).filter(a => a !== '--who'))
      const live = peers()
      for (const f of named.length ? named : mineDirty(l)) {
        const s = split(f, live)
        if (s.whole) {
          console.log(`# ${f}: whole file, ${s.who ? `yours and ${s.who.join(', ')}'s${s.none ? ' (no lines of yours)' : ''}` : 'yours'}`)
          continue
        }
        const tagged = [...s.mine.map(h => [h, 'yours']), ...s.theirs.map(h => [h, `${s.who.join(', ')}'s`]), ...s.mixed.map(h => [h, 'mixed']), ...s.none.map(h => [h, "no one's"])]
        console.log(`# ${f}`)
        for (const [h, who] of tagged.sort((x, y) => x[0].a - y[0].a)) console.log([`## ${who}`, ...h.text].join('\n'))
      }
      break
    }
    const mine = mineDirty(l)
    if (!mine.length) break
    const live = peers()
    const parts = mine.map(f => ({ f, s: split(f, live) }))
    const whole = parts.filter(p => p.s.whole).map(p => p.f)
    if (whole.length) process.stdout.write(git(['diff', 'HEAD', '--', ...whole]))
    for (const { f, s } of parts.filter(p => !p.s.whole)) {
      if (!s.mine.length && !s.mixed.length) continue
      console.log([...s.head, ...[...s.mine, ...s.mixed].sort((x, y) => x.a - y.a).flatMap(h => h.text)].join('\n'))
      console.log(`(${f}: ${s.theirs.length} hunk(s) of ${s.who.join(', ')}${s.none.length ? `, ${s.none.length} of no one's` : ''} not shown)`)
    }
    break
  }
  case 'commit': {
    const i = argv.indexOf('-m')
    const msg = i > 0 ? argv[i + 1] : null
    if (!msg?.trim()) die('peers commit -m "message" [--whole]: the message is empty')
    // A message file a blocked command never rewrote still holds the last one: never reuse it.
    const subject = msg.split('\n')[0].trim()
    const last = l.commits.at(-1)?.sha
    // Our last commit counts only while HEAD holds it: after a reset it is gone, and its subject is free again.
    const held = last && spawnSync('git', ['merge-base', '--is-ancestor', last, 'HEAD']).status === 0
    const used = [spawnSync('git', ['log', '-1', '--format=%s', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() ?? '', held ? spawnSync('git', ['log', '-1', '--format=%s', last], { encoding: 'utf8' }).stdout?.trim() : '']
    if (used.includes(subject)) die(`peers commit: "${subject}" is the subject of the last commit. Write a new message.`)
    // `-- <paths>`: only these of your files (with --whole, a regenerated file stays out).
    // --whole with paths: every dirty file under them, in the ledger or not (an untracked file it missed).
    const dash = argv.indexOf('--')
    const only = dash > 0 ? pathsOf(argv.slice(dash + 1)).map(p => p.replace(/\/$/, '')) : null
    const under = f => only.some(p => f === p || f.startsWith(`${p}/`))
    const all = only && argv.includes('--whole') ? [...dirtySet()].filter(under) : mineDirty(l).filter(f => !only || under(f))
    // An own edit older than STALE_MS that the command does not name stays out: a long session forgets it across
    // compactions, and it rode into an unrelated commit (autobrowse cdc15bc, an edit 17 days old).
    const stale = only ? [] : all.filter(f => l.files[f]?.last < Date.now() - STALE_MS)
    const mine = all.filter(f => !stale.includes(f))
    if (stale.length) process.stderr.write(`left out, your edit is over a day old (name it: peers commit -m "..." -- <file>): ${few(stale.map(f => `${f} (${new Date(l.files[f].last).toISOString().slice(0, 10)})`), 5)}\n`)
    // A named path also takes its dirty files that no live session holds: one written earlier in this same
    // command is in no ledger yet (it lands after the command ends). A peer's file stays out, and is named.
    const left = []
    if (only && !argv.includes('--whole')) {
      const others = peers()
      for (const f of [...dirtySet()].filter(under)) {
        if (mine.includes(f)) continue
        const who = others.filter(p => p.files[f] && holding(p, f, liveOf(f), l.files[f])).map(nameOf)
        if (who.length) left.push(`${f} (${who.join(', ')})`)
        else mine.push(f)
      }
      if (left.length) process.stderr.write(`left out, a peer holds them (peers take <file>, or --whole): ${few(left, 5)}\n`)
    }
    if (!mine.length) die(only ? `none of ${only.join(', ')} is an uncommitted file of yours (peers status)` : 'nothing of yours to commit (edited in this same command? the ledger lands after it ends: run peers commit on its own)')
    // A merge stops with its result uncommitted: a commit of those files on HEAD alone would lose the other parent.
    const merging = mergeFiles()
    const merged = mine.filter(f => merging.has(f))
    if (merged.length) die(`peers commit: a merge is in progress and these files are part of it: ${few(merged, 5)}. Nothing committed: peers makes no merge commit. Finish it with git: git add -- <the files you resolved>, look for a peer's staged files (git diff --cached --name-only), git commit. Your files outside the merge: peers commit -m "..." -- <file>.`)
    // The subject names another task of the bound one's kind (`(WA-1010)` while WA-1012 is bound): the trailer follows the subject.
    // Only `KEY-12` ids: a GitHub `(#12)` in a subject is a PR number.
    const pre = bound?.match(/^([A-Za-z]+-)\d+$/)?.[1]
    // Only ids in parentheses: prose like "regression from WA-932" names no target.
    const said = pre ? [...new Set((subject.match(/\([^)]*\)/g) ?? []).flatMap(x => x.match(new RegExp(`\\b${pre}\\d+\\b`, 'gi')) ?? []).map(t => t.toUpperCase()))] : []
    const tickets = said.length && !said.includes(bound?.toUpperCase()) ? said : bound ? [bound] : []
    if (tickets[0] !== bound && bound) process.stderr.write(`peers commit: the subject names ${tickets.join(', ')}, not the bound ${bound}: the trailer says ${tickets.join(', ')}\n`)
    let body = [msg, '', ...tickets.map(t => `Ticket: ${t}`)].join('\n')
    // --no-verify before `--` only: after it, the word is a path.
    const verify = !argv.slice(0, dash > 0 ? dash : undefined).includes('--no-verify')
    // A private index built from HEAD: a peer's staged files never ride along, and the
    // update-ref below lands only if HEAD did not move under us.
    const index = git(['rev-parse', '--path-format=absolute', '--git-path', `peers-${session}.index`]).trim()
    const env = { ...process.env, GIT_INDEX_FILE: index }
    process.on('exit', () => rmSync(index, { force: true }))
    let worded = false // commit-msg ran
    let checked = '' // the tree pre-commit last passed: a retry on a moved HEAD runs it again only for a new tree
    const headNow = () => spawnSync('git', ['rev-parse', '-q', '--verify', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() ?? ''
    let sha
    let notes
    let at
    for (let attempt = 0; ; attempt++) {
      notes = []
      // Before the files are read: an edit after this is not in the commit, so its file stays uncommitted.
      at = Date.now()
      const live = peers()
      // no commit yet: build on the empty tree, and the commit is the root
      const head = headNow()
      const base = head || EMPTY_TREE
      const { files } = buildTree(mine, base, env, live, notes, argv.includes('--whole'))
      let tree = git(['write-tree'], { env }).trim()
      if (tree === git(['rev-parse', `${base}^{tree}`]).trim()) die(`nothing of yours to commit${notes.length ? `\n${notes.join('\n')}` : ''}`)
      // pre-commit as `git commit` runs it: on the private index (GIT_INDEX_FILE); a hook that stages a fix changes the tree.
      if (verify && tree !== checked) {
        const h = spawnSync('git', ['hook', 'run', '--ignore-missing', 'pre-commit'], { stdio: 'inherit', env })
        // HEAD moved while it ran: `git diff --cached` showed it the peer's commit too. Build and ask again.
        if (h.status !== 0 && attempt < 5 && head !== headNow()) continue
        if (h.status !== 0) die(`peers commit: the pre-commit hook failed (exit ${h.status ?? h.signal}); nothing committed. Fix it, or --no-verify to skip it.`)
        tree = checked = git(['write-tree'], { env }).trim()
      }
      // commit-msg as `git commit` runs it: after pre-commit, on the same index and a file it may rewrite; a fail commits nothing.
      if (verify && !worded) {
        const mf = git(['rev-parse', '--path-format=absolute', '--git-path', `peers-${session}.msg`]).trim()
        writeFileSync(mf, `${body}\n`)
        const h = spawnSync('git', ['hook', 'run', '--ignore-missing', 'commit-msg', '--', mf], { stdio: 'inherit', env })
        const text = readFileSync(mf, 'utf8').replace(/\n$/, '')
        rmSync(mf, { force: true })
        if (h.status !== 0 && attempt < 5 && head !== headNow()) continue
        if (h.status !== 0) die(`peers commit: the commit-msg hook failed (exit ${h.status ?? h.signal}); nothing committed. Fix it, or --no-verify to skip it.`)
        body = text
        worded = true
      }
      const commit = git(['commit-tree', tree, ...(head ? ['-p', head] : []), '-F', '-'], { input: body }).trim()
      try {
        git(['update-ref', '-m', `commit: ${msg}`, 'HEAD', commit, head || '0'.repeat(40)])
      } catch (e) {
        if (attempt < 5) continue // a peer committed meanwhile: build again on the new HEAD
        throw e
      }
      sha = commit
      // The shared index catches up for these paths only; a peer's hunks stay in the worktree.
      withIndexRetry(() => git(['reset', '-q', '--', ...files]))
      l.commits.push({ sha, at, files })
      break
    }
    // Keep only lines that are still uncommitted: committed ones are no longer anyone's.
    for (const f of mine) {
      const e = l.files[f]
      if (!e?.added && !e?.removed) continue
      // An untracked file has no diff against HEAD: all its lines are still uncommitted.
      const untracked = git(['ls-files', '--others', '--exclude-standard', '--', f]).trim()
      const d = untracked ? null : parseDiff(git(['diff', '-U0', '--no-color', '--no-ext-diff', 'HEAD', '--', f]))
      const plus = d ? keys(d.hunks.flatMap(h => h.plus).join('\n')) : keys(textOf(f))
      const minus = d ? keys(d.hunks.flatMap(h => h.minus).join('\n')) : new Set()
      e.added = (e.added ?? []).filter(k => plus.has(k))
      e.removed = (e.removed ?? []).filter(k => minus.has(k))
      if (e.near) {
        const near = new Set(liveOf(f).near)
        e.near = e.near.filter(k => near.has(k))
      }
    }
    // An edit's line keys find its hunk's title while the hunk is uncommitted. Once committed they only fill
    // the ledger (whole lines, rewritten on each edit): keep the time and title, drop the keys.
    for (const [f, e] of Object.entries(l.files)) {
      if (!e.edits?.some(x => x.k?.length)) continue
      const left = l.commits.some(c => c.at >= e.last && c.files.includes(f)) ? new Set() : new Set([...(e.added ?? []), ...(e.removed ?? [])])
      for (const x of e.edits) x.k = (x.k ?? []).filter(k => left.has(k))
    }
    save(l)
    spawnSync('git', ['hook', 'run', '--ignore-missing', 'post-commit'], { stdio: 'inherit' })
    // Co-author and session trailers add nothing to the board or the log.
    const told = msg.replace(/^(Co-Authored-By|Claude-Session):.*\n?/gim, '').trimEnd()
    const n = l.commits.at(-1).files.length
    console.log(`${sha.slice(0, 7)} ${told} (${n} file${n === 1 ? '' : 's'})`)
    for (const x of verbose ? notes : notes.slice(0, 3)) console.log(`note: ${x}`)
    if (!verbose && notes.length > 3) console.log(`note: ${notes.length - 3} more (-v)`)
    act.log('commit', { sha, files: l.commits.at(-1).files, ticket: tickets.join(', ') || undefined, t: told.split('\n')[0] })
    for (const t of tickets) {
      const r = await act.send('note', [t, `${sha.slice(0, 7)} ${told}`], send)
      if (!r.ok) process.stderr.write(`peers commit: note to ${t} not sent, tries again on the next peers command: ${r.err}\n`)
    }
    break
  }
  case 'slot': {
    // A shell line run in a checks slot: one free slot, or `--all` (a full gate) every slot. Exit: the line's.
    // With `slotRunner` in the config, that program decides when it runs (lib/runner.mjs); not found: the slots here.
    const asked = config.slotRunner == null ? null : slotArgs(argv.slice(1))
    const inside = process.env.PEERS_SLOT || process.env.CHECKS_LOCKED
    const status = argv[1] === '--status'
    const runner = inside && !status ? null : runnerOf(config, t => console.error(`peers slot: ${t}`))
    const all = asked?.all ?? argv.includes('--all')
    const at = argv.indexOf('--')
    if (status && runner) process.exit((await becomeRunner(runner, statusArgs(runner, asJson), called)) ?? 1)
    if (status) {
      // the pool on this machine: its size and where that came from, each slot free or held and by what
      const p = platform(process.platform)
      const files = slotsOf(config)
      const { from } = slotCount(config)
      const held = f => new Promise(done => {
        const [cmd, ...rest] = p.lock(f, ['true'], false)
        spawn(cmd, rest, { stdio: 'ignore' }).on('close', c => done(c === BUSY)).on('error', () => done(false))
      })
      const slots = []
      for (const f of files) slots.push({ file: f, held: await held(f), by: slotHolder(f) })
      if (argv.includes('--json')) console.log(JSON.stringify({ slots: files.length, from, held: slots.filter(x => x.held).length, each: slots, waiting: queueOf(files) }))
      else {
        console.log(`${files.length} checks slot(s), ${from}`)
        for (const [i, x] of slots.entries()) console.log(`  ${i + 1}  ${x.held ? `held${x.by ? `: ${x.by}` : ''}` : 'free'}  ${x.file}`)
        for (const x of queueOf(files)) console.log(`  waits ${Math.round((Date.now() - x.at) / 60_000)} min${x.all ? ', wants every slot' : ''}: ${x.who}`)
      }
      process.exit(0)
    }
    const args = asked?.words ?? (at < 0 ? argv.slice(1).filter(a => a !== '--all') : argv.slice(at + 1))
    // one argument is a shell line; more are words, each kept whole
    const line = args.length === 1 ? args[0] : args.map(a => `'${a.replace(/'/g, `'\\''`)}'`).join(' ')
    if (!line) die('peers slot [--all] -- <command>: runs it in a checks slot; peers slot --status [--json]: the pool', 2)
    // already in a slot, or under the old one-lock gate (CHECKS_LOCKED): no second one, so no deadlock
    if (inside) process.exit(await new Promise(done => spawn('sh', ['-c', line], { stdio: 'inherit', cwd: called }).on('close', c => done(c ?? 1))))
    if (runner) {
      const code = await becomeRunner(runner, runnerArgs(runner, args, { ...asked, label: `${basename(called)}: ${args.join(' ').slice(0, 200)}` }), called)
      if (code !== null) process.exit(code)
    }
    const opts = { stdio: 'inherit', cwd: called }
    process.exit(await inSlot(platform(process.platform), slotsOf(config), line, { all, opts, who: `${basename(called)}: ${line.slice(0, 70)}`, say: t => console.error(`peers slot: ${t}`) }))
  }
  case 'check': {
    // In place, on this session's files alone: the gate gets them in PEERS_FILES and checks only them and their
    // packages. A failure names whose file it is; failures only in peers' files do not fail your check. CI judges the commit.
    const mine = mineDirty(l)
    const extra = argv.slice(1).filter(a => a !== '-v')
    const script = join(root, 'scripts', 'gates.sh')
    // no gates.sh: a fast check (Biome on your files, the typecheck, the tests that import them) in one checks
    // slot; `full` runs the package's `gates` script, whole repo. Owner tags still pass a peer-only failure.
    let pkgGates = false
    try { pkgGates = !!JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts?.gates } catch {}
    const full = extra[0] === 'full'
    const fast = !config.check && !existsSync(script) && pkgGates && !full
    const tracked = () => execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(Boolean)
    const cmd = config.check ? [config.check, ...extra].join(' ')
      : existsSync(script) ? `bash scripts/gates.sh ${extra.length ? extra.join(' ') : 'changed'}`
      : fast ? fastCheck(root, mine, tracked())
      : pkgGates ? ['pnpm -s gates', ...extra.slice(full ? 1 : 0)].join(' ') : null
    if (fast && !cmd) { console.log('peers check: nothing of yours to lint, typecheck or test'); process.exit(0) }
    if (!cmd) die('peers check: no gate here (set `check` in ~/.claude/peers/config.json, add scripts/gates.sh or a `gates` script in package.json)')
    console.log(`peers check: ${mine.length} file${mine.length === 1 ? '' : 's'} of yours, peers' files left out${fast ? '; fast: CI runs the full suite (`peers check full` runs it here)' : ''}`)
    // Output streams through and is kept: its file:line marks say whose a failure is.
    const got = { stdout: '', stderr: '' }
    const tap = kid => {
      kid.stdout.on('data', d => (process.stdout.write(d), (got.stdout += d)))
      kid.stderr.on('data', d => (process.stderr.write(d), (got.stderr += d)))
    }
    const opts = { cwd: root, env: { ...process.env, PEERS_FILES: mine.join('\n') }, stdio: ['inherit', 'pipe', 'pipe'] }
    // already in a slot (`peers slot -- peers check`): no second one, as in `slot`
    const inside = process.env.PEERS_SLOT || process.env.CHECKS_LOCKED
    // `slotRunner`: each check goes through it. The files in the command change on each run, so the key names the steps instead.
    const runner = inside ? null : runnerOf(config, t => console.error(`peers check: ${t}`))
    const label = `${basename(root)}: peers check`
    const steps = fast ? [...cmd.matchAll(/echo '==> ([a-z]+)/g)].map(m => m[1]) : [] // a lint alone must not teach the size of a typecheck
    const ran = runner && await viaRunner(runner, runnerArgs(runner, [cmd], { key: ['peers check', ...extra, ...steps].join(' '), label }), { opts, tap })
    const r = ran != null ? { status: ran, ...got }
      : fast && !inside ? { status: await inSlot(platform(process.platform), slotsOf(config), cmd, { opts, tap, who: label, say: t => console.log(`peers check: ${t}`) }), ...got }
      : await new Promise(done => {
          const kid = fast ? spawn('sh', ['-c', cmd], opts) : spawn(cmd, { ...opts, shell: true })
          tap(kid)
          kid.on('close', status => done({ ...got, status }))
          kid.on('error', e => done({ ...got, stderr: got.stderr + e.message, status: 1 }))
        })
    let status = r.status ?? 1
    if (status !== 0) {
      const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '')
      // biome `path:12:3`, tsc `path(12,3)`; tsc under turbo prints the path from its package's folder.
      const hits = text => [...new Set([...text.matchAll(/([\w@./-]+\.[a-z]{1,5})(?::\d+:\d+|\(\d+,\d+\))/gi)].map(m => m[1].replace(/^(?:\.\.?\/)+/, '')))]
      const dirty = [...dirtySet()]
      const live = peers()
      const ownerOf = f => {
        const at = dirty.filter(d => d === f || d.endsWith(`/${f}`))
        if (!at.length) return { f, who: null }
        const d = at[0]
        if (mine.includes(d)) return { f: d, who: 'you' }
        const who = live.filter(p => p.files[d]).map(nameOf)
        return { f: d, who: who.length ? who.join(', ') : null }
      }
      const theirsOf = owners => owners.filter(o => o.who && o.who !== 'you')
      // A fast check is judged step by step: a peer's type error must not excuse tests that failed with no file named.
      const failed = fast ? stepsOf(cmd, out).filter(s => s.code !== 0) : [{ text: out }]
      const owned = failed.map(s => hits(s.text).map(ownerOf))
      const theirs = [...new Map(owned.flatMap(theirsOf).map(o => [o.f, o])).values()]
      if (fast && failed.length) console.log(`peers check: did not pass: ${failed.map(s => `${s.name} (${s.code === null ? 'did not finish' : `exit ${s.code}`})`).join(', ')}`)
      if (owned.length && owned.every(o => o.length && theirsOf(o).length === o.length)) {
        console.log(`peers check: every failure is in a peer's uncommitted file, not yours: ${theirs.map(o => `${o.f} (${o.who})`).join(', ')}. Not counted against you.`)
        status = 0
      } else if (theirs.length) console.log(`peers check: some failures are in peers' files: ${theirs.map(o => `${o.f} (${o.who})`).join(', ')}. The rest are yours or committed code.`)
    }
    act.log('check', { files: mine.length, status })
    process.exit(status)
  }
  case 'ls': {
    const rows = [{ ...l, me: true }, ...peers()]
    const now = Date.now()
    const dirty = dirtySet()
    for (const p of rows) {
      // Open files, as the band and the guard count them: dirty, not taken by their own commit, lines not in HEAD.
      const files = Object.keys(p.files).filter(f => dirty.has(f) && holding(p, f, liveOf(f)))
      const last = Object.keys(p.files).reduce((m, f) => Math.max(m, p.files[f].last), p.updated)
      console.log(
        `${p.me ? '*' : ' '} ${nameOf(p).padEnd(12)} ${String(files.length).padStart(3)} open  ${Math.round((now - last) / 60000)}m ago  ${p.commits.length} commits`,
      )
    }
    break
  }
  case 'ready': {
    const out = await tryBoard('ready', () => board.ready())
    if (out === null) process.exit(1)
    console.log(String(out).trimEnd())
    const queued = Q.read()
    if (queued.length) console.log(`\nIn the work queue (peers next takes them; do not claim these by hand unless told):\n${queueLines(queued, Q.serving(), namesSync(homedir()), runningSync(homedir(), true)).map(x => `  ${x}`).join('\n')}`)
    const notes = await sweep()
    const held = await heldNow()
    if (held.length) console.log(`\nHeld:\n${held.map(x => `  ${x}`).join('\n')}`)
    for (const n of notes) process.stderr.write(`peers: ${n}\n`)
    break
  }
  case 'waiting': {
    // No waiting name, or a board without waiting(): an empty list, never an error.
    const items = board.waiting ? await tryBoard('waiting', () => board.waiting()) : []
    if (items === null) process.exit(1)
    if (argv.includes('--write')) {
      Q.setWaiting({ at: Date.now(), status: statusesOf(config).waiting, items })
      const testing = board.testing ? await tryBoard('testing', () => board.testing()) : []
      if (testing !== null) Q.setTesting({ at: Date.now(), status: statusesOf(config).testing, items: testing })
    }
    if (argv.includes('--json')) console.log(JSON.stringify(items))
    else if (!argv.includes('--write')) console.log(items.length ? items.map(t => `${t.id} - ${t.title ?? ''}`).join('\n') : 'nothing waits on a person')
    break
  }
  case 'held': {
    const held = await heldNow()
    console.log(held.length ? held.join('\n') : 'no session holds a task')
    break
  }
  // A co-holder closed its part of a task this session holds (WA-1358): one note per closing entry, keyed for the mod's told set.
  case 'notes': {
    const me = readClaim(session)
    const mine = [me?.ticket, ...(me?.also ?? []).map(a => a.ticket)].filter(Boolean)
    const names = namesSync(homedir())
    const out = []
    for (const t of mine)
      for (const x of readClosing(t).filter(x => x.session !== session)) {
        const rest = holders(t).filter(c => !readClosing(t).some(y => y.session === c.session)).map(c => holderName(c, names))
        out.push({
          key: `${t}:${x.session}:${x.at}`,
          text: `peers: ${x.name ?? x.session.slice(0, 8)} closed its part of ${t} (${x.reason}). ${rest.length ? `${rest.join(', ')} and you still hold it; it goes Done when the last holder closes.` : `You are the last holder: \`peers close ${t}\` when your part is done, and it goes Done.`}`,
        })
      }
    // broadcast notices (`peers notice`): every session, once each, for NOTICE_DAYS
    for (const n of readNotices()) if (n.at > Date.now() - NOTICE_DAYS * 864e5) out.push({ key: `notice:${n.id}`, text: `peers notice from ${n.by}: ${n.text}` })
    console.log(asJson ? JSON.stringify(out) : out.map(x => x.text).join('\n') || 'no notes')
    break
  }
  // One message to one session (lib/mail.mjs). Its own mod or extension delivers it.
  case 'send': {
    const box = mailbox(homedir())
    const all = targetsSync(homedir())
    const others = all.filter(t => t.session !== session)
    const self = all.find(t => t.session === session)
    const row = t => `  ${t.name ? `${t.name}  (${t.id})` : t.id}  ${[t.agent === 'pi' ? 'pi' : 'Claude Code', t.status, t.dir, t.ready ? null : 'older peers: gets it after a reload'].filter(Boolean).join(', ')}`
    const list = ts => ts.map(row).join('\n') || '  no other live session'
    const [who, ...words] = argv.slice(1).filter(a => a !== '--json')
    if (!who || who === '--help' || who === '-h') {
      console.log(asJson ? JSON.stringify(others) : `peers send <name or id> "text" (or - for stdin).${self ? ` You are ${fromText({ name: self.name, by: self.id })}.` : ''} Sessions:\n${list(others)}`)
      break
    }
    const { hit, many } = findTarget(others, who)
    if (many) die(`peers send: "${who}" fits more than one session. Use the id:\n${list(many)}`)
    if (!hit) die(`peers send: no live session "${who}". Sessions:\n${list(others)}`)
    const text = (words.length === 1 && words[0] === '-' ? readFileSync(0, 'utf8') : words.join(' ')).trim()
    const now = Date.now()
    const no = refuse(text, [...box.unread(hit.session), ...box.told(hit.session)].filter(m => m.from === session).map(m => m.at), now)
    if (no) die(`peers send: not sent: ${no}`)
    const m = { id: `m${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, from: session, by: self?.id ?? holderName({ session }, new Map()), name: self?.name ?? null, to: hit.session, text, at: now }
    box.send(m)
    // A short wait: most messages arrive within one look at the box, and the sender then knows.
    let there = false
    for (let i = 0; hit.ready && i < 20 && !(there = box.isTold(m)); i++) await new Promise(r => setTimeout(r, 250))
    const to = hit.name ?? hit.id
    const say = there ? `${to} has it` : !hit.ready ? `it waits: ${to} runs an older peers and gets it after a reload` : hit.status === 'idle' ? `not read yet: ${to} is idle and starts on it next, or waits if its user stopped it` : `it waits: ${to} ${hit.status === 'waits on the user' ? hit.status : 'is busy'} and reads it after its current step`
    console.log(asJson ? JSON.stringify({ ...m, told: there, ready: hit.ready }) : `sent ${m.id}: ${say}`)
    break
  }
  // --json: the unread ones as the receiver's model gets them; --told <id...>: it has them.
  case 'inbox': {
    const box = mailbox(homedir())
    if (argv[1] === '--told') {
      box.tell(session, argv.slice(2))
      break
    }
    const unread = box.unread(session)
    if (asJson) console.log(JSON.stringify(unread.map(m => ({ id: m.id, text: mailText(m) }))))
    else
      console.log([...box.told(session).map(m => ['   ', m]), ...unread.map(m => ['new', m])].slice(-20)
        .map(([k, m]) => `${k} ${m.id}  ${new Date(m.at).toISOString().slice(0, 16)}  ${fromText(m)}: ${m.text}`).join('\n') || 'no messages')
    break
  }
  // A message every session sees once, after its next tool result: a board switch, a new rule. For one session: send.
  case 'notice': {
    const text = argv.slice(1).filter(a => !FLAGS.has(a)).join(' ').trim()
    if (argv.length === 2 && ['--help', '-h'].includes(argv[1])) die('peers notice lists them; peers notice "text" tells every session once; peers notice rm <id> takes one back', 0)
    const all = readNotices()
    if (!text) {
      console.log(asJson ? JSON.stringify(all) : all.map(n => `${n.id}  ${new Date(n.at).toISOString().slice(0, 16)}  ${n.by}: ${n.text}`).join('\n') || 'no notices')
      break
    }
    if (argv[1] === 'rm') {
      const left = all.filter(n => !argv.slice(2).includes(n.id))
      writeNotices(left)
      console.log(`removed ${all.length - left.length}`)
      break
    }
    const n = { id: `n${Date.now().toString(36)}`, text, at: Date.now(), by: holderName({ session }, namesSync(homedir())) }
    writeNotices([...all, n].slice(-50))
    console.log(`notice ${n.id}: each live session sees it once after its next tool call (${NOTICE_DAYS} days)`)
    break
  }
  case 'sweep': {
    const notes = await sweep()
    for (const n of notes) console.log(n)
    // Column rules, where the board has a lint and the config names rules: [{ "status": "Parked", "needs": "Reopen when:" }]
    const rules = (Array.isArray(config.lint) ? config.lint : []).filter(r => r?.status && r.needs)
    if (rules.length && board.lint) for (const n of (await tryBoard('sweep', () => board.lint(rules))) ?? []) console.log(n)
    break
  }
  case 'claim': {
    if (!argv[1]) die('peers claim <task>')
    // Jira keys are upper case: a trailer with `proj-1` links to nothing.
    await claimTask(board.key ? board.key(argv[1]) : argv[1])
    break
  }
  // Undo a close (WA-1555): the claim path, then the status the task came from and the summary it had before.
  case 'reopen': {
    const ri = argv.indexOf('-r')
    if (ri > 0 && (argv[ri + 1] === undefined || argv[ri + 1].startsWith('-'))) die('peers reopen: -r needs a reason. Nothing reopened.')
    const bad = flagsOf(argv).filter(x => x.startsWith('-'))
    if (bad.length) die(`peers reopen: unknown flag ${bad.join(' ')}; usage: peers reopen [task] [-r reason]. Nothing reopened.`)
    const named = argv[1] && !argv[1].startsWith('-') ? (board.key ? board.key(argv[1]) : argv[1]) : null
    const rec = named ? (allClosed().find(r => sameTask(r.ticket, named)) ?? null) : allClosed().filter(r => r.session === session).sort((a, b) => b.at - a.at)[0]
    const id = named ?? rec?.ticket
    if (!id) die('peers reopen <task>: this session has closed nothing peers kept (a record lasts 30 days)')
    // No record (a close before 0.54.0, or by hand): only a Done task, so a typo never claims a live one.
    if (!rec && board.look) {
      const at = await tryBoard('reopen', () => board.look(id))
      if (at && at.status !== ST.done) die(`peers reopen: ${id} is ${at.status}, not ${ST.done}; peers claim ${id} to work on it. Nothing reopened.`)
    }
    await claimTask(id, true)
    // the claim kept what it found (Done): the status before the first claim comes back; none known = ready
    setFrom(id, rec?.from ?? null)
    if (!rec?.partial && board.reopen) await tryBoard('reopen', () => board.reopen(id, rec?.summary ?? null))
    dropClosed(id)
    const me = readClaim(session)
    const why = ri > 0 ? argv[ri + 1] : 'closed by mistake'
    await tryBoard('reopen', () => board.note(id, `${me?.name ?? session.slice(0, 8)} reopened it: ${why}`))
    act.log('reopen', { ticket: id, reason: why })
    const by = rec && rec.session !== session ? ` (${rec.name ?? rec.session.slice(0, 8)} closed it; you hold it now)` : ''
    const also = (me?.also ?? []).map(a => a.ticket)
    console.log(`reopened ${id}${by}: ${rec?.partial ? 'back on it; the other holders kept it open' : `${ST.doing}, summary ${rec?.summary ? 'as before' : 'cleared'}`}; peers unclaim puts it back to ${rec?.from ?? ST.ready}${also.length ? `; this session also holds ${also.join(', ')}` : ''}`)
    break
  }
  // Let go without closing: the task goes back to the queue unless another session holds it.
  case 'unclaim': {
    const id = argv[1] ? (board.key ? board.key(argv[1]) : argv[1]) : bound
    if (!id) die('peers unclaim [task]: this session holds no task')
    await withLock(60_000, 'claim', async () => {
      const me = readClaim(session)
      const same = t => t.toLowerCase() === id.toLowerCase()
      if (!me || !(same(me.ticket) || (me.also ?? []).some(a => same(a.ticket)))) die(`peers unclaim: this session does not hold ${id}`)
      const had = same(me.ticket) ? me.queued : me.also.find(a => same(a.ticket))?.queued
      const q = had?.item && toQueue(id) ? had : null
      const kept = !!q && handOver(q)
      const again = q && !kept ? q.item : null
      if (again) requeue([again])
      const then = same(me.ticket) ? nextClaim(me) : (writeClaim({ ...me, updated: Date.now(), also: me.also.filter(a => !same(a.ticket)) }), me.ticket)
      act.log('unclaim', { ticket: id })
      await coordOp({ op: 'release', id, holder: holderOf(me), o: { queue: !!again } })
      if (again) {
        await coordHanded([q])
        label(again.task, labelsOf(again))
      }
      const back = readFrom(id)
      console.log(`let go of ${id}${again ? ' (back at the head of the work queue)' : kept ? ' (another session holds it; back in the work queue when that one lets go)' : back && back !== ST.ready ? ` (back to ${back} once no session holds it)` : ''}${then ? `; now on ${then}` : ''}`)
    })
    for (const n of await sweep()) process.stderr.write(`peers: ${n}\n`)
    break
  }
  case 'close': {
    // Only [task] [-r reason] [--force]: any other flag stops before the close.
    const bad = flagsOf(argv).filter(x => x.startsWith('-') && x !== '--force')
    if (bad.length) die(`peers close: unknown flag ${bad.join(' ')}; usage: peers close [task] [-r reason] [--force]. Nothing closed.`)
    const ri = argv.indexOf('-r')
    if (ri > 0 && (argv[ri + 1] === undefined || argv[ri + 1].startsWith('-'))) die('peers close: -r needs a reason. Nothing closed.')
    if (!bound) die('no ticket bound: peers claim <ticket> first')
    // No id while several are held: the current one is a guess (WA-1551 closed for WA-1550).
    if (!(argv[1] && !argv[1].startsWith('-')) && mine?.also?.length)
      die(`peers close: this session holds ${[bound, ...mine.also.map(a => a.ticket)].join(', ')}; name the one to close: peers close <task> -r "...". Nothing closed.`)
    // `close <id>` may name a held task that is not current. Nothing is written before the board took the close.
    const named = argv[1] && !argv[1].startsWith('-') ? (board.key ? board.key(argv[1]) : argv[1]) : null
    const target = currentOf(mine, named ?? bound)?.ticket
    if (!target) die(`peers close: this session does not hold ${named} (it holds ${[bound, ...(mine.also ?? []).map(a => a.ticket)].join(', ')}); nothing closed`)
    try {
      board.on()
    } catch (e) {
      die(`peers close: ${target} stays open: ${e.message}`)
    }
    const i = argv.indexOf('-r')
    const reason = (i > 0 ? argv[i + 1] : 'done') + ticketShas(target)
    const force = argv.includes('--force')
    const nameOf_ = p => holderName(p, namesSync(homedir()))
    // Board reads before the lock: a slow board never holds it. Only this machine's live sessions keep a task open:
    // their liveness is known. Other machines and people (marks, comments, assignees) get a line, never a wait.
    let away = [], checked = force
    // Items that cannot be read may be unchecked: no close.
    const unchecked = async () => {
      let open
      try {
        open = (await board.open(target)) ?? []
      } catch (e) {
        die(`peers close: ${target} stays open: ${e.message}`)
      }
      if (open.length) die(`peers close: ${target} has ${open.length} unchecked item(s):\n${open.join('\n')}\n${board.openHint(target)} --force closes anyway.`)
    }
    const before = board.summary ? ((await tryBoard('close', () => board.summary(target))) ?? null) : null
    if (!force && !holders(target).length) {
      checked = true
      away = (board.others && (await tryBoard('close', () => board.others(target)))) || []
      await unchecked()
    }
    await withLock(60_000, 'close', async () => {
      // Read again under the lock: a parallel command of this session may have moved the claim.
      const me = currentOf(readClaim(session), target)
      if (!me) die(`peers close: the claim moved off ${target} while this ran. Run it again.`)
      const still = force ? [] : holders(target)
      if (still.length) {
        // My part is done; the last holder out closes it (its close, or the sweep once it is gone). Never a refusal:
        // two holders that each wait on the other would both be stuck.
        const who_ = still.map(nameOf_).join(', ')
        addClosing(target, { session, name: me.name ?? nameOf_(me), reason, at: Date.now() })
        keepClosed(target, { session, name: me.name ?? nameOf_(me), from: readFrom(target), summary: null, partial: true })
        const then = nextClaim(me)
        const [now, running, names] = now3()
        const { live } = claimsOf(claimsSync(homedir()), allLedgers(), now, running, names, who)
        if (board.hold) await tryBoard('close', () => board.hold(target, live.get(target) ?? []))
        await tryBoard('close', () => board.note(target, `${me.name ?? nameOf_(me)} done: ${reason}`))
        act.log('close', { ticket: target, reason, waits: who_ })
        await coordOp({ op: 'release', id: target, holder: holderOf(me), o: { done: { reason } }, expect: 'doing' })
        console.log(`done with ${target}: ${reason}\n${who_} still on it; it goes Done when the last one closes.${then ? `\nnow on ${then}` : ''}`)
        return
      }
      // The other holders let go between the read and the lock: the item check ran only when none held it. Rare: here.
      if (!checked) await unchecked()
      if ((await tryBoard('close', () => board.close(target, reason))) === null && board.on()) die(`peers close: ${target} stays open; fix the board error, then run it again.`)
      const then = nextClaim(me)
      dropClosing(target)
      keepClosed(target, { session, name: me.name ?? nameOf_(me), from: readFrom(target), summary: before, partial: false })
      dropFrom(target)
      act.log('close', { ticket: target, reason })
      // board.close drops every mark, other machines' too: the store frees them the same way
      await coordOp({ op: 'release', id: target, holder: holderOf(me), o: { done: { reason }, ...(away.length ? { expire: away } : {}) }, ...(force ? {} : { expect: 'done' }) })
      await unqueue(target)
      console.log(`closed ${target}: ${reason}${then ? `\nnow on ${then}` : ''}\nWrong one? peers reopen ${target}`)
      if (away.length) process.stderr.write(`peers close: ${away.join(', ')} also had it (another machine or person); closed anyway.\n`)
    })
    break
  }
  // The work queue: designs/2026-11-11-work-queue.md.
  case 'queue': {
    const sub = argv[1]?.startsWith('-') ? null : argv[1]
    const opt = k => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null)
    const valued = new Set(['--lane', '--pin', '--after'])
    const ids = argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !valued.has(all[i - 1]) && !FLAGS.has(a)).map(a => (board.key ? board.key(a) : a))
    const names = namesSync(homedir())
    const running = runningSync(homedir(), true)
    if (!sub || sub === 'ls') {
      const items = Q.read()
      if (asJson) console.log(JSON.stringify(items))
      else console.log(items.length ? queueLines(items, Q.serving(), names, running).join('\n') : 'the work queue is empty')
      break
    }
    if (sub === 'add') {
      if (!ids.length) die('peers queue add <id...> [--lane L] [--pin <session name>] [--top | --after <id>]')
      const lane = opt('--lane') ?? LANE
      const pin = opt('--pin')
      if (pin) {
        const live = [...(running ?? [])].filter(s => names.get(s) === pin)
        if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(pin)) die(`peers queue add: --pin takes a session's /rename name, not an id (ids change on /resume)`)
        if (live.length > 1) die(`peers queue add: ${live.length} running sessions are named "${pin}"; /rename one first`)
        if (!live.length) process.stderr.write(`peers queue add: no running session is named "${pin}"; the item waits for it\n`)
      }
      // Board reads before the lock: each task exists and is ready (To Do by default).
      const READY = statusesOf(config).ready
      const looked = []
      for (const id of ids) {
        const t = board.look ? await tryBoard('queue', () => board.look(id)) : { id, title: null, status: null }
        if (board.look && !t) die(`peers queue add: ${id} not found on the board; nothing queued`)
        if (t.status && t.status.toLowerCase() !== READY.toLowerCase()) die(`peers queue add: ${t.id} is ${t.status}, not ${READY}; nothing queued`)
        looked.push(t)
      }
      const added = await withLock(30_000, 'queue', async () => {
        const held = new Set(claimsSync(homedir()).map(c => c.ticket.toLowerCase()))
        for (const t of looked) if (held.has(t.id.toLowerCase())) die(`peers queue add: a session holds ${t.id}; nothing queued`)
        let items = Q.read()
        let after = opt('--after')
        const out = []
        for (const t of looked) {
          // a move keeps the word on a dead session that held it
          const before = items.find(i => sameTask(i.task, t.id))?.before
          const item = { task: t.id, title: t.title, lane, pin: pin ?? null, by: names.get(session) ?? session.slice(0, 8), at: Date.now(), ...(before ? { before } : {}) }
          items = place(items, item, argv.includes('--top') && !out.length ? { top: true } : after ? { after } : {})
          // Several ids keep their order: each goes after the one before.
          if (argv.includes('--top') || after) after = t.id
          out.push(item)
        }
        Q.write(items)
        const top = argv.includes('--top'), after0 = opt('--after')
        await coordOp({ op: 'queueAdd', ids: out.map(i => i.task), o: { lane, ...(pin ? { pin } : {}), at: top ? 'top' : after0 ? { after: after0 } : 'end' } })
        return out
      })
      for (const i of added) await label(i.task, labelsOf(i))
      console.log(`queued ${added.map(i => i.task).join(', ')} [${lane}]${pin ? ` for ${pin}` : ''}\n${queueLines(Q.read(), Q.serving(), names, running).join('\n')}`)
      break
    }
    if (sub === 'rm') {
      if (!ids.length) die('peers queue rm <id...>')
      const gone = await withLock(30_000, 'queue', async () => {
        const items = Q.read()
        const out = items.filter(i => ids.some(id => sameTask(i.task, id)))
        Q.write(items.filter(i => !out.includes(i)))
        if (out.length) await coordOp({ op: 'queueRemove', ids: out.map(i => i.task) })
        return out
      })
      for (const i of gone) await label(i.task, [])
      console.log(gone.length ? `out of the work queue: ${gone.map(i => i.task).join(', ')}` : 'none of those is queued')
      break
    }
    die('peers queue [ls] | add <id...> [--lane L] [--pin <session name>] [--top | --after <id>] | rm <id...>')
  }
  case 'serve': {
    const lanes = argv.slice(1).filter(a => !a.startsWith('-'))
    await withLock(30_000, 'serve', async () => (argv.includes('--off') ? Q.unserve(session) : Q.serve(session, lanes.length && !lanes.includes('*') ? lanes : '*')))
    console.log(argv.includes('--off') ? 'this session takes no queued work now (pins still reach it)' : `this session takes queued work: ${lanes.length && !lanes.includes('*') ? lanes.join(', ') : 'every lane'}. The peers mod hands it the next task when it is idle and holds none.`)
    break
  }
  // Take the head item this session may take. --auto: the mod's call (quiet sessions only, never a second task).
  // --told <id>: the mod's prompt for that delivery entered.
  case 'next': {
    const told = argv.includes('--told') ? argv[argv.indexOf('--told') + 1] : null
    if (told) {
      await withLock(5_000, 'next', async () => {
        const me = readClaim(session)
        if (me?.queued?.id === told && !me.queued.told) writeClaim({ ...me, queued: { ...me.queued, told: true }, updated: Date.now() })
      })
      break
    }
    const auto = argv.includes('--auto')
    const say = v => console.log(asJson ? JSON.stringify(v) : v ? `now on ${v.item.task}${v.item.title ? `: ${v.item.title}` : ''} (lane ${v.item.lane}). Read it: ${v.view}${heldBefore(v.item)}` : 'nothing in the work queue for this session')
    if (auto && !quiet(statusSync(homedir()).get(session), Date.now(), (Number.isFinite(Number(config.queueQuietSec)) && config.queueQuietSec !== null ? Number(config.queueQuietSec) : 60) * 1000)) {
      say(null)
      break
    }
    let holders = null
    const take = () => withLock(auto ? 2_000 : 30_000, auto ? null : 'next', async () => {
      const me = readClaim(session)
      // A delivery the mod has not told yet comes first, again.
      // A take that died between its claim and the queue left the task in both: whoever holds it, it leaves the queue.
      const names = namesSync(homedir())
      const held = claimsOf(claimsSync(homedir()), allLedgers(), Date.now(), runningSync(homedir(), true), names, who).live
      const all = Q.read(), items = all.filter(i => ![...held.keys()].some(t => sameTask(t, i.task)))
      if (items.length < all.length) Q.write(items)
      if (me?.queued && !me.queued.told && sameTask(me.ticket, me.queued.item.task)) return { ...me.queued, again: true }
      if (me && auto) return null
      let item = pick(items, names.get(session) ?? null, Q.lanes(session))
      const holder = `${who}/${holderName({ session, agent: l.agent }, names)}`
      const op = { op: 'take', id: item?.task ?? null, holder, lanes: Q.lanes(session) ?? [], pin: names.get(session) ?? null }
      if (coord?.through) {
        // the store picks (one winner across machines); the files follow its answer. undefined: down, the files pick.
        op.key = coord.key()
        const r = await coord.send(op)
        if (r === null) return null
        if (r) {
          const row = r.row ?? { id: r.id, lane: null, pin: null, title: null }
          item = items.find(i => sameTask(i.task, r.id)) ?? { task: r.id, title: row.title ?? null, lane: row.lane ?? LANE, pin: row.pin ?? null, by: null, at: Date.now() }
          op.done = true
        }
      }
      if (!item) return null
      const now = Date.now()
      const queued = { item, id: deliveryId(item), told: !auto }
      const also = me ? [{ ticket: me.ticket, title: me.title ?? null, claimed: me.claimed, queued: me.queued }, ...(me.also ?? [])] : []
      const c = { v: 1, session, agent: l.agent, ticket: item.task, title: item.title ?? null, claimed: now, updated: now, queued, ...(also.length ? { also } : {}) }
      c.name = holderName(c, names)
      writeClaim(c)
      Q.write(items.filter(i => i !== item))
      if (!op.done) await coordOp({ ...op, id: item.task, holder: `${who}/${c.name}` })
      const { live } = claimsOf(claimsSync(homedir()), allLedgers(), now, runningSync(homedir(), true), names, who)
      holders = live.get(item.task) ?? [`${who}/${c.name}`]
      return queued
    })
    let got = await take()
    // A task closed on the board meanwhile (by hand, by another machine) is let go again, and the next one taken. After the
    // lock and the claim: a board that does not answer holds up no one, and the task is handed out.
    while (got && !got.again && board.look) {
      const task = got.item.task
      const at = await tryBoard('next', () => board.look(task))
      if (at?.status?.toLowerCase() !== ST.done.toLowerCase()) break
      await withLock(30_000, 'next', async () => {
        const me = currentOf(readClaim(session), task)
        if (!me) return
        nextClaim(me)
        await coordOp({ op: 'release', id: task, holder: holderOf(me), o: { done: { reason: 'closed on the board' } } })
      })
      await label(task, [])
      process.stderr.write(`peers next: ${task} is ${at.status} on the board: out of the work queue\n`)
      got = await take()
    }
    // The board after the lock, through the outbox: In Progress with its holder, the queue labels off.
    if (got && !got.again) {
      await act.send('claim', [got.item.task, holders], send)
      await label(got.item.task, [])
      act.log('claim', { ticket: got.item.task, title: got.item.title ?? null, queued: got.id })
    }
    // the board says how to read the task: the mod's prompt (promptOf) and this line print it
    say(got && { ...got, view: board.viewHint(got.item.task) })
    break
  }
  // The coord store (WA-1370, WA-1367.1): `peers coord` its mode, health and last diffs; flush and listen run detached
  // (kick, from commands and the mod).
  case 'coord': {
    if (!coord) {
      console.log('no coord store: set "coord" in ~/.claude/peers/config.json ("files", or a store module path)')
      break
    }
    if (argv[1] === 'flush') {
      console.log(await coord.flush(coordFiles))
      break
    }
    if (argv[1] === 'listen') {
      const vf = join(fileURLToPath(new URL('..', import.meta.url)), '.claude-plugin', 'plugin.json')
      const ver = () => {
        try {
          return JSON.parse(readFileSync(vf, 'utf8')).version
        } catch {
          return null
        }
      }
      const at = ver()
      console.log(await coord.listen({ files: coordFiles, changed: () => ver() !== at, running: () => (runningSync(homedir(), true)?.size ?? 0) > 0 }))
      break
    }
    if (argv[1] === 'kick') {
      coord.kick(fileURLToPath(import.meta.url))
      break
    }
    const st = coord.status()
    const last = (() => {
      try {
        return readFileSync(st.diffs, 'utf8').trim().split('\n').slice(-10)
      } catch {
        return []
      }
    })()
    if (asJson) console.log(JSON.stringify({ ...st, last: last.map(l => JSON.parse(l)) }))
    else console.log(`store ${st.store} (${st.mode}${st.listener === null ? '' : st.listener ? ', listening' : ', no listener'}): ${st.health ? (st.health.ok ? `ok, ${st.health.diffs} diffs, ${st.health.ms} ms` : `failing: ${st.health.error}`) + `, ${Math.round((Date.now() - st.health.at) / 1000)} s ago` : 'no flush yet'}; ${st.pending} op(s) waiting\n${last.length ? `last diffs (${st.diffs}):\n${last.join('\n')}` : 'no diffs'}`)
    break
  }
  case 'log': {
    // The trace: this session's last actions, oldest first.
    const n = Number(argv[1]) || 20
    const sends = new Map()
    for (const a of act.read().slice(-n * 3)) {
      const t = new Date(a.at).toLocaleString('sv-SE').slice(5, 16)
      if (a.op === 'send') sends.set(a.id, a)
      const s = a.op === 'sent' ? sends.get(a.id) : null
      const what =
        a.op === 'send' ? null
        : a.op === 'sent' ? `${s?.call ?? 'send'} ${s?.args?.[0] ?? ''} ${a.ok ? 'sent' : `failed: ${a.err}`}`
        : a.op === 'commit' ? `commit ${a.sha?.slice(0, 7) ?? '?'} ${a.t ?? ''}${a.ticket ? ` (${a.ticket})` : ''}`
        : a.op === 'check' ? `check ${a.sha?.slice(0, 7) ?? '(no commit)'} ${a.status === 0 ? 'passed' : `failed (${a.status})`}`
        : a.op === 'claim' ? `claim ${a.ticket}${a.title ? ` ${a.title}` : ''}`
        : a.op === 'close' ? `close ${a.ticket}: ${a.reason}${a.waits ? ` (done; waits on ${a.waits})` : ''}`
        : a.op === 'take' || a.op === 'drop' ? `${a.op} ${a.files.join(', ')}`
        : a.op === 'sweep' ? `sweep ${a.ticket} ${a.call === 'hold' ? `held by ${a.holders.join(', ')}` : a.call === 'close' ? 'Done (every holder done)' : a.queued === false ? 'let go, another machine holds it' : `back to ${a.back ?? 'To Do'}`}`
        : a.op
      if (what) console.log(`${t}  ${what}`)
    }
    const p = act.pending()
    if (p.length) console.log(`${p.length} board write(s) wait to send: ${p.map(s => `${s.call} ${s.args[0]}`).join(', ')}`)
    break
  }
  default:
    die(usage)
}
