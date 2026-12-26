// node lib/doctor.test.mjs — lib/doctor.mjs: each line of `peers doctor` and its exit code, on a throwaway HOME.
// doctor() runs in a child node: its own HOME, a PATH of fake tools only, its own view port.
import { spawn } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { homeOf, slash } from './path.mjs'
import { platform } from './platform.mjs'

const WIN = process.platform === 'win32'
const VERSION = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version
const DOCTOR = new URL('./doctor.mjs', import.meta.url).href
const root = realpathSync(mkdtempSync(join(tmpdir(), 'peers-doctor-')))

const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])

const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, typeof text === 'string' ? text : JSON.stringify(text))
  return path
}

// A port with a server on it that answers /api/ping with `body`; with no body, a port nothing listens on.
const serve = async body => {
  const s = createServer((_, res) => res.end(typeof body === 'string' ? body : JSON.stringify(body)))
  await new Promise(ok => s.listen(0, '127.0.0.1', ok))
  const { port } = s.address()
  if (body === undefined) await new Promise(ok => s.close(ok))
  return { port: String(port), close: () => s.listening && s.close() }
}

// A new machine: HOME, a bin/ that is all of PATH (and ~/.local/bin when `onPath`).
let n = 0
const machine = () => {
  const home = join(root, `home${++n}`)
  const tools = join(root, `tools${n}`)
  const local = join(home, '.local', 'bin')
  mkdirSync(home, { recursive: true })
  mkdirSync(tools, { recursive: true })
  const m = {
    home,
    local,
    // A fake command: `sh` on POSIX, `cmd` on Windows (read by cmd.exe only: backlog, which doctor runs in a shell).
    tool: (name, sh, cmd) => {
      const p = put(join(tools, WIN ? `${name}.cmd` : name), WIN ? `@echo off\r\n${cmd}\r\n` : `#!/bin/sh\n${sh}\n`)
      chmodSync(p, 0o755)
      return p
    },
    config: c => put(join(home, '.claude', 'peers', 'config.json'), c),
    // The shim as the mod writes it, running version `v`.
    shim: v => {
      const bin = put(join(root, `plugin${n}`, v, 'bin', 'peers.mjs'), '')
      const s = platform(process.platform).shims(homeOf(home), slash(bin, WIN))
      mkdirSync(local, { recursive: true })
      for (const [p, t] of s.files) put(p, t)
      for (const [to, p] of s.links) symlinkSync(to, p)
    },
    installed: v => mkdirSync(join(home, '.claude', 'plugins', 'cache', 'wrenautomation', 'peers', v), { recursive: true }),
    // git is a copy (Windows) or a link to node, so `git --version` prints node's version.
    git: () => (WIN ? copyFileSync(process.execPath, join(tools, 'git.exe')) : symlinkSync(process.execPath, join(tools, 'git'))),
    // → { code, lines: { name: 'ok   text' }, err }
    run: async ({ port, onPath = true, env = {} } = {}) => {
      const free = port ?? (await serve()).port
      const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|shell|backlog_cwd|peers_.*|jira_.*|gh_.*|node_options)$/i.test(k)))
      const child = spawn(
        process.execPath,
        ['--input-type=module', '-e', `${env.FAKE_NODE ? "Object.defineProperty(process.versions, 'node', { value: process.env.FAKE_NODE });" : ''} const { doctor } = await import(${JSON.stringify(DOCTOR)}); process.exitCode = await doctor()`],
        {
          cwd: home,
          env: { ...clean, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), PATH: (onPath ? [tools, local] : [tools]).join(delimiter), PEERS_VIEW_PORT: free, ...env },
          timeout: 60_000,
          windowsHide: true,
        },
      )
      let out = ''
      let err = ''
      child.stdout.on('data', d => (out += d))
      child.stderr.on('data', d => (err += d))
      const code = await new Promise(ok => child.on('close', ok))
      const lines = {}
      for (const l of out.split(/\r?\n/)) {
        const x = /^(ok  |warn|FAIL) ([^:]+): (.*)$/.exec(l)
        // `statuses` may print twice (old keys, then the names): both kept, one per row.
        if (x) lines[x[2]] = [lines[x[2]], `${x[1].trim().padEnd(4)} ${x[3]}`].filter(Boolean).join('\n')
      }
      return { code, lines, err }
    },
  }
  return m
}

// A machine where every check passes, on a custom board (a module: the same on every OS).
const METHODS = ['ready', 'claim', 'note', 'close', 'held', 'hold', 'release']
const board = (methods = METHODS, extra = "names: () => ['to do', 'IN PROGRESS', 'Done'],") =>
  `export default () => ({ ${methods.map(k => `${k}: () => {},`).join(' ')} ${extra} })\n`
const healthy = (module = board()) => {
  const m = machine()
  m.git()
  m.shim(VERSION)
  m.config({ board: 'mine.mjs' })
  put(join(m.home, '.claude', 'peers', 'mine.mjs'), module)
  return m
}
const tree = dir =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap(e => {
      const p = join(dir, e.name)
      if (e.isDirectory()) return [`${p}/`, ...tree(p)]
      return [`${p} ${e.isFile() ? `${statSync(p).size} ${statSync(p).mtimeMs}` : 'link'}`]
    })
    .sort()

{
  const m = healthy()
  const before = tree(m.home)
  const r = await m.run()
  check('healthy: exit 0', [r.code, r.err], [0, ''])
  check('healthy: the lines in order, no sessions or mods line', Object.keys(r.lines), ['node', 'git', 'peers', 'shim', 'PATH', 'git shim', 'server', 'supervisor', 'board', 'statuses'])
  check('healthy: node', r.lines.node, `ok   ${process.versions.node}`)
  check('healthy: git', r.lines.git, `ok   v${process.versions.node}`)
  check('healthy: peers', r.lines.peers, `ok   ${VERSION}`)
  check('healthy: shim', r.lines.shim, `ok   ${m.local} runs ${VERSION}`)
  check('healthy: PATH', r.lines.PATH, `ok   has ${m.local}`)
  check('healthy: git shim off warns', r.lines['git shim'], 'warn off: the Bash guard reads git commands as text (peers shim --install)')
  check('healthy: server not running', r.lines.server, 'ok   not running (the pane, the TUI and peers view start it)')
  check('healthy: supervisor not installed', r.lines.supervisor, `ok   ${platform(process.platform).supervisor.name}: not installed (peers view --install)`)
  check('healthy: board', r.lines.board, 'ok   mine.mjs; defaults for on, open, openHint, viewHint, others')
  check('healthy: statuses, any case', r.lines.statuses, 'ok   To Do, In Progress, Done: on the board; no waiting column set')
  check('healthy: HOME is left as it was', tree(m.home), before)
}
{
  const m = machine()
  const r = await m.run({ onPath: false })
  check('bare: exit 1', r.code, 1)
  check('bare: no git', r.lines.git, 'FAIL not on PATH')
  check('bare: no shim', r.lines.shim, `FAIL none in ${m.local}: start a Claude Code session to write it`)
  check('bare: PATH lacks the bin', r.lines.PATH, `warn lacks ${m.local}: add it`)
  check('bare: Backlog.md is the board, not installed', r.lines.board, 'warn backlog not on PATH (npm i -g backlog.md)')
  check('bare: statuses without a board', r.lines.statuses, 'warn To Do, In Progress, Done (unchecked: the board cannot list its names)')
}
{
  const r = await healthy().run({ env: { FAKE_NODE: '18.20.0' } })
  check('node: older than 20 fails', [r.code, r.lines.node], [1, 'FAIL 18.20.0 (needs 20 or newer)'])
}
{
  const m = healthy()
  m.installed('0.0.1')
  m.installed('999.9.0')
  m.installed('999.10.0')
  m.installed('not-a-version')
  const r = await m.run()
  check('peers: a newer one installed fails, by number not text', [r.code, r.lines.peers], [1, `FAIL this is ${VERSION}, 999.10.0 is installed: restart Claude Code`])
}
{
  const m = healthy()
  m.installed('0.0.1')
  check('peers: only an older one installed', (await m.run()).lines.peers, `ok   ${VERSION}`)
}
{
  const m = machine()
  m.shim('0.0.1')
  const r = await m.run()
  check('shim: runs another version', r.lines.shim, `FAIL ${m.local} runs 0.0.1, not ${VERSION}: start a Claude Code session to rewrite it`)
}

// The git shim is on: what a login shell finds (a fake SHELL, so POSIX only).
{
  const m = healthy()
  const path = join(m.local, 'git')
  put(join(m.home, '.claude', 'peers', 'shim.json'), { on: true, path })
  if (!WIN) {
    const sh = m.tool('fakeshell', `echo '${path}'`)
    check('git shim: on and first', (await m.run({ env: { SHELL: sh } })).lines['git shim'], `ok   on (${path})`)
    const other = m.tool('othershell', 'echo /usr/bin/git')
    const r = await m.run({ env: { SHELL: other } })
    check('git shim: on, not first, warns only', [r.code, r.lines['git shim']], [0, 'warn on, but a login shell runs /usr/bin/git: peers shim --install'])
  }
  const r = await m.run({ env: { SHELL: join(root, 'no-shell') } })
  check('git shim: on, the shell finds no git', r.lines['git shim'], 'warn on, but a login shell runs no git: peers shim --install')
}

// Sessions and their mods. The pids are this test and its parent: both alive.
{
  const m = healthy()
  const session = (pid, x) => put(join(m.home, '.claude', 'sessions', `${pid}.json`), { pid, sessionId: `abcd1234-${pid}`, startedAt: 1000, ...x })
  const mod = (pid, x) => put(join(m.home, '.claude', 'peers-mods', `${pid}.json`), { pid, at: Date.now(), ...x })
  session(process.pid)
  mod(process.pid, { version: VERSION, beat: Date.now() })
  session(process.ppid, { name: 'ui dev', nameSource: 'user' })
  mod(process.ppid, { version: VERSION, beat: Date.now() })
  put(join(m.home, '.claude', 'sessions', 'notes.json'), 'not json')
  let r = await m.run()
  check('sessions: all current', [r.code, r.lines.sessions, r.lines.mods], [0, `ok   2 open, all on ${VERSION}`, undefined])

  m.installed(VERSION)
  mod(process.pid, { version: '0.0.1' })
  mod(process.ppid, { version: VERSION, at: 999 }) // older than the process: a reused pid
  r = await m.run()
  const stale = /^warn 2 of 2 run an old mod: (.*)\. Restart each: exit, then claude --resume$/.exec(r.lines.sessions)?.[1]
  check('sessions: old mods warn, by name or id', [r.code, stale?.split(', ').sort()], [0, ['abcd1234 (0.0.1)', 'ui dev (before 0.18.3)']])

  const at = Date.now() - 600_000
  mod(process.pid, { version: VERSION, beat: Date.now() })
  mod(process.ppid, { version: VERSION, at, beat: at })
  r = await m.run()
  const since = new Date(at).toTimeString().slice(0, 5)
  check('mods: a stopped beat fails', [r.code, r.lines.mods], [1, `FAIL ui dev (pid ${process.ppid}) since ${since}: mod down, edits unrecorded. In that session: /reload-plugins, or exit and claude --resume`])
}

{
  const m = healthy()
  for (const pid of [process.pid, 999999999]) {
    put(join(m.home, '.claude', 'sessions', `${pid}.json`), { pid, sessionId: `abcd1234-${pid}`, startedAt: 1000 })
    put(join(m.home, '.claude', 'peers-mods', `${pid}.json`), { pid, at: Date.now(), version: VERSION, beat: Date.now() })
  }
  check('sessions: one whose process ended is not open', (await m.run()).lines.sessions, `ok   1 open, all on ${VERSION}`)
}

// The server on the port.
{
  const m = healthy()
  const on = async body => {
    const s = await serve(body)
    const r = await m.run({ port: s.port })
    s.close()
    return [r.code, r.lines.server]
  }
  check('server: this version, supervised', await on({ version: VERSION, pid: 7, keep: true }), [0, `ok   ${VERSION}, pid 7, supervised`])
  check('server: newer', await on({ version: '999.0.0', pid: 7 }), [0, 'ok   999.0.0, pid 7'])
  check('server: older fails', await on({ version: '0.0.1', pid: 7 }), [1, `FAIL 0.0.1, pid 7: older than ${VERSION}; the next pane, TUI or peers view replaces it`])
  check('server: before 0.16.7', await on('pong'), [1, 'FAIL from before 0.16.7: stop it once by hand (README, After an update)'])
}

// The supervisor's file is there. No launchctl, systemctl or powershell on PATH: not loaded.
{
  const m = healthy()
  const { name, path, log } = platform(process.platform).supervisor
  const c = { home: homeOf(m.home), appData: slash(join(m.home, 'AppData', 'Roaming'), WIN) }
  put(path(c), '')
  let r = await m.run()
  check('supervisor: installed, not running', [r.code, r.lines.supervisor], [0, `warn ${name}: installed, not running: peers view --install; log ${log(c)}`])
  if (!WIN) {
    m.tool(process.platform === 'darwin' ? 'launchctl' : 'systemctl', 'exit 0')
    r = await m.run()
    check('supervisor: runs the server', r.lines.supervisor, `ok   ${name}: runs the server; log ${log(c)}`)
  }
}

// Boards.
{
  const custom = async module => {
    const r = await healthy(module).run()
    return [r.code, r.lines.board, r.lines.statuses]
  }
  let [code, b, s] = await custom(board(['ready', 'claim', 'note', 'held']))
  check('board: missing and half-built methods fail', [code, b], [1, 'FAIL mine.mjs lacks close, hold, release (a sweep needs held, hold, release): see Board in peers types/index.d.ts'])
  check('board: statuses unchecked when it does not fit', s.startsWith('warn unchecked: board mine.mjs: lacks close'), true)
  ;[code, b] = await custom(board(['ready', 'claim', 'note', 'close']))
  check('board: no sweep warns', [code, b.startsWith("warn mine.mjs: no sweep (held, hold, release), so a dead session's task stays In Progress; defaults for ")], [0, true])
  ;[code, b] = await custom("throw new Error('boom')\n")
  check('board: a module that does not load', [code, b], [1, 'FAIL mine.mjs does not load: boom'])
  ;[code, , s] = await custom(board(METHODS, "names: () => ['To Do', 'Done'],"))
  check('statuses: one not on the board fails', [code, s], [1, 'FAIL not on the board: In Progress (it has To Do, Done)'])
  ;[code, , s] = await custom(board(METHODS, ''))
  check('statuses: a board with no names', [code, s], [0, 'warn To Do, In Progress, Done (unchecked: the board cannot list its names)'])
}
{
  const m = healthy(board(METHODS, "names: () => ['To Do', 'In Progress', 'Done', 'Waiting'],"))
  m.config({ board: 'mine.mjs', statuses: { waiting: 'Waiting' }, jira: { claim: 'x' }, github: { label: 'y' } })
  const r = await m.run()
  check('statuses: old config keys fail, the names still checked', [r.code, r.lines.statuses.split('\n')], [
    1,
    ['FAIL jira.claim, github.label: gone since 0.38.0; set "statuses": { ready, doing, done, waiting, testing } instead', 'ok   To Do, In Progress, Done, Waiting: on the board'],
  ])
}
{
  const m = healthy()
  m.tool('backlog', 'case "$1" in --version) echo 1.2.3;; *) echo "To Do, In Progress, Done";; esac', 'if "%~1"=="--version" (echo 1.2.3) else (echo To Do, In Progress, Done)')
  m.config({})
  const r = await m.run()
  check('backlog: version and names', [r.code, r.lines.board, r.lines.statuses], [0, 'ok   backlog 1.2.3', 'ok   To Do, In Progress, Done: on the board; no waiting column set'])
}
{
  const m = healthy()
  m.config({ board: 'jira', jira: { via: 'rest' } })
  let r = await m.run()
  check('jira REST: no token needed for the board line', [r.code, r.lines.board], [0, 'ok   jira via REST'])
  check('jira REST: names unchecked without one', r.lines.statuses.startsWith('warn unchecked: jira: set jira.url'), true)
  m.config({ board: 'jira' })
  r = await m.run()
  check('jira acli: not on PATH', [r.code, r.lines.board], [1, 'FAIL jira via acli, but acli is not on PATH'])
  m.config({ board: 'github' })
  r = await m.run()
  check('github: gh not on PATH', [r.code, r.lines.board], [1, 'FAIL github, but gh is not on PATH'])
  if (!WIN) {
    m.config({ board: 'jira' })
    m.tool('acli', 'echo 9.9.9')
    check('jira acli: there', (await m.run()).lines.board, 'ok   jira via acli 9.9.9')

    m.config({ board: 'github', github: { repo: 'o/r' }, statuses: { testing: 'testing' } })
    m.tool('gh', `case "$1" in auth) exit 0;; *) echo '[{"name":"Testing"}]';; esac`)
    r = await m.run()
    check('github: signed in', [r.code, r.lines.board], [0, 'ok   github via gh, issues of o/r'])
    check('github: only waiting and testing need labels', r.lines.statuses, 'ok   testing: on the board; no waiting column set')

    m.tool('gh', 'exit 1')
    r = await m.run()
    check('github: not signed in', [r.code, r.lines.board], [1, 'FAIL github via gh, not signed in: gh auth login'])
  }
}

rmSync(root, { recursive: true, force: true })

let bad = 0
for (const [name, ok, got, want] of results) {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
process.exit(bad ? 1 : 0)
