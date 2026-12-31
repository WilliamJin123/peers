// node lib/peers-cli.test.mjs — the real CLI on a throwaway HOME with a board in one JSON file: a queued task with two
// holders, a board that fails, and an edit recorded while the ledger is saved.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { slash } from './path.mjs'

const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])
const win = process.platform === 'win32'
const T = realpathSync.native(mkdtempSync(join(tmpdir(), 'peers-cli-')))
const [home, repo, bin] = ['home', 'repo', 'bin'].map(d => join(T, d))
const claims = join(home, '.claude', 'peers-claims')
const config = join(home, '.claude', 'peers')
for (const d of [join(home, '.claude', 'sessions'), config, repo, bin]) mkdirSync(d, { recursive: true })
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' })
git('init', '-q')
writeFileSync(join(repo, 'a.txt'), 'the first line of a\n')
git('add', '.')
git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init')

// The board: { tasks: id -> { status, holders, open? }, fail }. fail names the calls that throw, `on` too.
const db = join(T, 'board.json')
const read = p => JSON.parse(readFileSync(p, 'utf8'))
const edit = f => {
  const b = read(db)
  f(b)
  writeFileSync(db, JSON.stringify(b))
}
writeFileSync(
  join(config, 'board.mjs'),
  `import { existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
const db = ${JSON.stringify(db)}
const call = (name, f) => (...a) => {
  const b = JSON.parse(readFileSync(db, 'utf8'))
  // steal: at this call the holder slept over 10 min, and another live command took the lock
  if (b.steal?.call === name) {
    rmSync(b.steal.lock, { recursive: true, force: true })
    mkdirSync(b.steal.lock)
    writeFileSync(b.steal.lock + '/pid', String(b.steal.pid))
    utimesSync(b.steal.lock, 1e9, Date.now() / 1000 - 60)
  }
  // slow: each call under the lock lasts 250 s; ages: how old the lock was when each began
  if (b.slow && existsSync(b.slow)) {
    const at = statSync(b.slow).mtimeMs
    ;(b.ages ??= []).push((Date.now() - at) / 1000)
    utimesSync(b.slow, new Date(), new Date(at - 250_000))
  }
  if (b.fail.includes(name)) throw new Error('no answer in 30 s')
  const out = f(b.tasks, ...a)
  writeFileSync(db, JSON.stringify(b))
  return out
}
const at = (t, id) => t[id] ?? (() => { throw new Error(id + ' not found') })()
const fns = {
  on: () => true,
  ready: () => '',
  claim: (t, id, holders) => { const from = at(t, id).status; Object.assign(t[id], { status: 'In Progress', holders }); return { id, title: null, others: [], ...(from === 'In Progress' ? {} : { from }) } },
  note: () => {},
  open: (t, id) => at(t, id).open ?? [],
  close: (t, id) => void Object.assign(at(t, id), { status: 'Done', holders: [] }),
  held: t => Object.entries(t).filter(([, x]) => x.status === 'In Progress').map(([id, x]) => ({ id, title: null, holders: x.holders, updated: null })),
  hold: (t, id, holders) => void (at(t, id).holders = holders),
  release: (t, id, queue, expire, back) => (Object.assign(at(t, id), { holders: [], ...(queue ? { status: back ?? 'To Do' } : {}) }), queue),
  look: (t, id) => ({ id, title: null, status: at(t, id).status }),
  queue: () => {},
}
export default () => ({ name: 'file', ...Object.fromEntries(Object.entries(fns).map(([k, f]) => [k, call(k, f)])) })
`,
)
writeFileSync(join(config, 'config.json'), JSON.stringify({ who: 'm1', board: 'board.mjs' }))

const peers = fileURLToPath(new URL('../bin/peers.mjs', import.meta.url))
const [A, B, C] = ['aaaa1111-0', 'bbbb2222-0', 'cccc3333-0']
const vars = { ...process.env, HOME: home, USERPROFILE: home }
delete vars.CLAUDE_CODE_SESSION_ID
const as = (s, ...args) => {
  const r = spawnSync(process.execPath, [peers, ...args], { cwd: repo, encoding: 'utf8', env: { ...vars, PEERS_SESSION: s } })
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
}
const queue = () => (existsSync(join(claims, 'queue.json')) ? read(join(claims, 'queue.json')).items.map(i => i.task).join(' ') : '')
const held = s => (existsSync(join(claims, `${s}.json`)) ? read(join(claims, `${s}.json`)).ticket ?? null : null)
const next = s => JSON.parse(as(s, 'next', '--json').out)?.item.task ?? null
const status = id => read(db).tasks[id].status
// A clean start: three open tasks, all queued, and three running sessions.
const fresh = (ids = ['T-1', 'T-2', 'T-3']) => {
  rmSync(claims, { recursive: true, force: true })
  rmSync(join(home, '.claude', 'peers-run'), { recursive: true, force: true, maxRetries: 5 }) // the coord store, with PEERS_COORD set
  writeFileSync(db, JSON.stringify({ tasks: Object.fromEntries(['T-1', 'T-2', 'T-3', 'T-4'].map(id => [id, { status: 'To Do', holders: [] }])), fail: [] }))
  for (const s of [A, B, C]) {
    writeFileSync(join(home, '.claude', 'sessions', `${s}.json`), JSON.stringify({ pid: process.pid, sessionId: s }))
    as(s, 'serve')
  }
  if (ids.length) as(A, 'queue', 'add', ...ids)
}
const die = s => {
  rmSync(join(home, '.claude', 'sessions', `${s}.json`))
  const p = join(claims, `${s}.json`)
  const old = Date.now() - 3 * 3600e3
  writeFileSync(p, JSON.stringify({ ...read(p), claimed: old, updated: old }))
}

// 1. A queued task with two holders.
for (const [how, leave] of [['unclaims', () => as(A, 'unclaim', 't-1')], ['dies', () => (die(A), as(C, 'sweep'))]]) {
  fresh()
  next(A)
  as(B, 'claim', 'T-1')
  leave()
  check(`two holders, one ${how}: not queued while the other holds it`, [held(A), held(B), queue()], [null, 'T-1', 'T-2 T-3'])
  as(B, 'unclaim')
  check(`two holders, one ${how}: the last one out queues it again`, [queue(), status('T-1')], ['T-1 T-2 T-3', 'To Do'])
}
{
  // The other holder has it behind its current task.
  fresh()
  next(A)
  as(B, 'claim', 'T-1')
  as(B, 'claim', 'T-4')
  as(A, 'unclaim')
  as(B, 'unclaim', 'T-1')
  check('two holders: held behind another task, it is queued again too', [held(B), queue()], ['T-4', 'T-1 T-2 T-3'])
}
{
  // The sweeper itself is the other holder.
  fresh()
  next(A)
  as(B, 'claim', 'T-1')
  die(A)
  as(B, 'sweep')
  check('a dead holder: the sweeper holds it too', [held(B), queue()], ['T-1', 'T-2 T-3'])
}
{
  // An item an older version queued while a session held the task.
  fresh()
  const q = join(claims, 'queue.json')
  const was = readFileSync(q, 'utf8')
  as(B, 'claim', 'T-1')
  writeFileSync(q, was)
  as(B, 'close', '-r', 'done')
  check('a close takes the task out of the queue', [status('T-1'), queue()], ['Done', 'T-2 T-3'])
}
{
  // Both holders let go, one with a close: the sweep closes it.
  fresh()
  next(A)
  as(B, 'claim', 'T-1')
  as(B, 'close', '-r', 'my part')
  die(A)
  as(C, 'sweep')
  check('the sweep closes it: not in the queue', [status('T-1'), queue()], ['Done', 'T-2 T-3'])
}
{
  fresh()
  edit(b => (b.tasks['T-1'].status = 'Done'))
  const r = as(C, 'next', '--json')
  check('next: a task closed on the board is skipped', [JSON.parse(r.out).item.task, held(C), queue()], ['T-2', 'T-2', 'T-3'])
  check('next: says so', r.err.includes('T-1 is Done on the board'), true)
  check('next: the closed task stays closed', status('T-1'), 'Done')
}
{
  // The session's own task comes back when the queue held only closed ones.
  fresh(['T-1'])
  as(C, 'claim', 'T-4')
  edit(b => (b.tasks['T-1'].status = 'Done'))
  check('next: only closed ones left', [next(C), held(C), queue()], [null, 'T-4', ''])
}
{
  fresh()
  edit(b => (b.fail = ['look']))
  check('next: a board that does not answer stops nothing', next(C), 'T-1')
}

// 2. A claim the board refuses leaves the queue as it was.
{
  fresh()
  const before = readFileSync(join(claims, 'queue.json'), 'utf8')
  edit(b => (b.fail = ['claim']))
  const r = as(B, 'claim', 'T-2')
  check('failed claim: the queue as it was', [r.code, held(B), readFileSync(join(claims, 'queue.json'), 'utf8') === before], [1, null, true])
}

// 5. A board that fails is not "no board".
for (const fail of [['on'], ['close'], ['open']]) {
  fresh([])
  as(B, 'claim', 'T-1')
  as(B, 'claim', 'T-2')
  const was = readFileSync(join(claims, `${B}.json`), 'utf8')
  edit(b => (b.fail = fail))
  const r = as(B, 'close', 'T-1', '-r', 'x')
  check(`close, the board fails (${fail}): says so, changes nothing`, [r.code, r.err.includes('T-1 stays open'), r.err.includes('no answer in 30 s'), r.out, readFileSync(join(claims, `${B}.json`), 'utf8') === was], [1, true, true, '', true])
}
{
  fresh()
  next(A)
  edit(b => (b.fail = ['on']))
  const r = as(A, 'unclaim')
  check('unclaim, the board fails: let go here, no crash', [r.code, held(A), queue()], [0, null, 'T-1 T-2 T-3'])
}
{
  // `backlog` itself: not installed (PATH holds only git), with and without a board in the repo.
  fresh([])
  writeFileSync(join(config, 'config.json'), JSON.stringify({ who: 'm1' }))
  const path = vars.PATH ?? vars.Path
  const gitDir = (path ?? '').split(delimiter).find(d => existsSync(join(d, win ? 'git.exe' : 'git')))
  for (const k of Object.keys(vars)) if (/^path$/i.test(k)) delete vars[k]
  vars.PATH = win ? `${gitDir}${delimiter}${process.env.SystemRoot}\\System32` : bin
  if (!win) writeFileSync(join(bin, 'git'), `#!/bin/sh\nPATH='${path}' exec '${join(gitDir, 'git')}' "$@"\n`, { mode: 0o755 })
  delete vars.BACKLOG_CWD
  check('no backlog, no board set: a local claim', as(B, 'claim', 'T-1').out, 'claimed T-1')
  mkdirSync(join(repo, 'backlog'))
  writeFileSync(join(repo, 'backlog', 'config.yml'), 'project_name: x\n')
  const [c, x] = [as(B, 'claim', 'T-2'), as(B, 'close', '-r', 'x')]
  check('no backlog, a board in the repo: claim says so', [c.code, c.err.includes('backlog not on PATH'), held(B)], [1, true, 'T-1'])
  check('no backlog, a board in the repo: close says so', [x.code, x.err.includes('backlog not on PATH'), x.out, held(B)], [1, true, '', 'T-1'])
  rmSync(join(repo, 'backlog'), { recursive: true })
  Object.assign(vars, { PATH: path })
}

// 3. The board lock (how-it-works/mkdir-lock.md).
{
  writeFileSync(join(config, 'config.json'), JSON.stringify({ who: 'm1', board: 'board.mjs' }))
  const lock = join(claims, '.lock')
  const pre = join(T, 'pre.mjs')
  const log = join(T, 'order')
  const gone = spawnSync(process.execPath, ['-e', '']).pid
  const plant = (pid, ageSec) => {
    rmSync(lock, { recursive: true, force: true })
    mkdirSync(lock)
    if (pid) writeFileSync(join(lock, 'pid'), String(pid))
    utimesSync(lock, new Date(), new Date(Date.now() - ageSec * 1000))
  }
  // Loaded before the CLI. ROLE second: when it goes to break the lock, a first waiter breaks and takes it before that.
  // Each notes when it enters and leaves the write it does under the lock. DENIED: a pid of another user.
  writeFileSync(
    pre,
    `import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
const { ROLE, LOG, LOCK, DENIED } = process.env
const nap = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const { writeFileSync, appendFileSync, readFileSync, existsSync } = fs
let met = ROLE !== 'second'
const meet = p => {
  if (met || !String(p).startsWith(LOCK) || !existsSync(LOCK)) return
  met = true
  spawn(process.execPath, process.execArgv.concat(process.argv.slice(1)), { stdio: 'ignore', env: { ...process.env, ROLE: 'first', PEERS_SESSION: 'aaaa1111-0' } }).unref()
  for (let i = 0; i < 200 && !(existsSync(LOG) && readFileSync(LOG, 'utf8')); i++) nap(25)
}
fs.writeFileSync = (p, ...a) => {
  meet(p)
  if (!ROLE || !/[\\\\/]serve[\\\\/]/.test(String(p))) return writeFileSync(p, ...a)
  appendFileSync(LOG, ROLE + ' in,')
  if (ROLE === 'first') nap(700)
  writeFileSync(p, ...a)
  appendFileSync(LOG, ROLE + ' out,')
}
for (const k of ['rmSync', 'renameSync']) {
  const real = fs[k]
  fs[k] = (p, ...a) => (meet(p), real(p, ...a))
}
const kill = process.kill
process.kill = (pid, s) => {
  if (String(pid) === DENIED) throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
  return kill.call(process, pid, s)
}
syncBuiltinESMExports()
`,
  )
  const serve = (more, timeout = 20_000) =>
    spawnSync(process.execPath, ['--import', pathToFileURL(pre).href, peers, 'serve'], { cwd: repo, encoding: 'utf8', timeout, env: { ...vars, PEERS_SESSION: B, LOG: log, LOCK: lock, ...more } }).status
  for (const [name, pid, age] of [['a dead pid', gone, 1], ['no pid', null, 60]]) {
    fresh([])
    rmSync(log, { force: true })
    plant(pid, age)
    const code = serve({ ROLE: 'second' })
    check(`lock: two waiters break one stale lock (${name}): one at a time`, [code, readFileSync(log, 'utf8')], [0, 'first in,first out,second in,second out,'])
  }
  fresh([])
  plant(process.pid, 660)
  check("lock: another user's process has its pid: free after 10 min", serve({ DENIED: String(process.pid) }, 5000), 0)
  plant(process.pid, 60)
  check('lock: and not before', [serve({ DENIED: String(process.pid) }, 1500), existsSync(lock)], [null, true])
  rmSync(lock, { recursive: true })

  fresh([])
  for (const id of ['T-1', 'T-2', 'T-3', 'T-4']) as(A, 'claim', id)
  die(A)
  edit(b => (b.slow = lock))
  as(C, 'sweep')
  const { ages, tasks } = read(db)
  check('lock: a sweep of many slow calls keeps it fresh', [ages.length > 4, Math.max(...ages) < 600, Object.values(tasks).map(t => t.status)], [true, true, Array(4).fill('To Do')])
}

// 3b. A holder that slept lost the lock: it stops before its next write, and leaves the new holder's lock alone.
{
  const lock = join(claims, '.lock')
  const steal = call => edit(b => (b.steal = { call, lock, pid: process.pid }))
  const theirs = () => [readFileSync(join(lock, 'pid'), 'utf8') === String(process.pid), Date.now() - statSync(lock).mtimeMs > 30_000]
  fresh([])
  as(B, 'claim', 'T-1')
  steal('close')
  const r = as(B, 'close', '-r', 'x')
  check('lock lost in a close: it stops, the claim file stays', [r.code, r.err.includes('lost the board lock'), held(B), ...theirs()], [1, true, 'T-1', true, true])
  fresh()
  next(A)
  as(A, 'claim', 'T-4')
  die(A)
  steal('release')
  const s = as(C, 'sweep')
  check('lock lost in a sweep: no board write, claim or queue write after it', [s.code, s.err.includes('lost the board lock'), status('T-1'), status('T-4'), held(A), queue(), ...theirs()], [1, true, 'To Do', 'In Progress', 'T-4', 'T-2 T-3', true, true])
  rmSync(lock, { recursive: true })
}

// 3c. A dead session's queued task names that session and its commits to the next one.
{
  const ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  Object.assign(vars, ENV)
  const root = slash(realpathSync.native(repo), win)
  const dir = join(config, encodeURIComponent(root))
  const work = (s, f) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(repo, f), `a line in ${f}\n`)
    writeFileSync(join(dir, `${s}.json`), JSON.stringify({ v: 1, session: s, root, started: 1, updated: Date.now(), files: { [f]: { first: 1, last: Date.now(), added: [`a line in ${f}`], removed: [] } }, commits: [] }))
    return as(s, 'commit', '-m', `Add ${f}`).out.slice(0, 7)
  }
  const age = s => {
    die(s)
    const p = join(dir, `${s}.json`)
    if (existsSync(p)) writeFileSync(p, JSON.stringify({ ...read(p), updated: Date.now() - 3 * 3600e3 }))
  }
  fresh()
  next(A)
  const sha = work(A, 'one.txt')
  age(A)
  as(C, 'sweep')
  const got = JSON.parse(as(B, 'next', '--json').out)
  check('a dead session committed: the next one gets its name and shas', [got.item.task, got.item.before], ['T-1', { name: 'cc-aaaa', commits: [`repo ${sha}`] }])
  // B did nothing and died too: A's commit stays named. An add that moves the item keeps it, and a take by hand says it.
  age(B)
  as(C, 'sweep')
  as(C, 'queue', 'add', 'T-1', '--top')
  const by = as(C, 'next').out
  check('it stays through a second dead session, a move, and `peers next` by hand', [by.includes('cc-bbbb held this task before'), by.includes(sha)], [true, true])
  // The commit is no longer in HEAD (a reset, another branch): the ledger still knows it.
  fresh()
  next(A)
  const off = work(A, 'two.txt')
  git('reset', '-q', '--hard', 'HEAD~1')
  age(A)
  as(C, 'sweep')
  check('a commit HEAD does not hold: the sha from the ledger', JSON.parse(as(B, 'next', '--json').out).item.before?.commits.includes(`repo ${off}`), true)
  // No commit: said too. And a holder that let go itself is no dead one.
  fresh()
  next(A)
  age(A)
  as(C, 'sweep')
  check('a dead session with no commit', as(B, 'claim', 'T-1').out.includes('cc-aaaa held this task before'), true)
  fresh()
  next(A)
  as(A, 'unclaim')
  check('let go by hand: no such word', JSON.parse(as(B, 'next', '--json').out).item.before, undefined)
  git('reset', '-q', '--hard', 'HEAD~1')
  rmSync(dir, { recursive: true })
}

// 3d. A session quiet for 13 h, its process alive: a peer's commit leaves its line. Dead: nobody holds it.
{
  const root = slash(realpathSync.native(repo), win)
  const dir = join(config, encodeURIComponent(root))
  const old = Date.now() - 13 * 3600e3
  const put = (s, line, at) => writeFileSync(join(dir, `${s}.json`), JSON.stringify({ v: 1, session: s, root, started: 1, updated: at, files: { 'a.txt': { first: at, last: at, added: [line], removed: [] } }, commits: [] }))
  const shared = () => JSON.parse(as(A, 'status', '--json').out).shared.map(x => x.with)
  fresh([])
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(repo, 'a.txt'), 'my own new line here\nthe first line of a\nthe quiet line of the peer\n')
  put(A, 'my own new line here', Date.now())
  put(B, 'the quiet line of the peer', old)
  check('a running session quiet for 13 h still holds its line', shared(), [['cc-bbbb']])
  as(A, 'commit', '-m', 'Mine only')
  check('and a commit leaves it out', git('show', 'HEAD:a.txt').includes('the quiet line'), false)
  put(A, 'my own new line here', Date.now())
  writeFileSync(join(repo, 'a.txt'), 'my own new line here, again\nthe first line of a\nthe quiet line of the peer\n')
  writeFileSync(join(home, '.claude', 'sessions', `${B}.json`), JSON.stringify({ pid: spawnSync(process.execPath, ['-e', '']).pid, sessionId: B }))
  check('its process dead: it holds nothing', shared(), [])
  fresh([])
  git('reset', '-q', '--hard', 'HEAD~1')
  rmSync(dir, { recursive: true })
}

// 4. An edit the mod records while a save runs `git status`. A git first on PATH records one at the end of each status.
if (!win) {
  const dir = join(config, encodeURIComponent(slash(repo, win)))
  const own = join(dir, `${A}.json`)
  mkdirSync(dir, { recursive: true })
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const log = join(T, 'edits')
  writeFileSync(
    join(T, 'record.mjs'),
    `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
const [own, log, same] = process.argv.slice(2)
const l = JSON.parse(readFileSync(own, 'utf8')), now = Date.now() + 1, n = readFileSync(log, 'utf8').length
const f = same || 'gap' + n + '.txt', e = l.files[f] ?? { first: now, added: [], removed: [] }
l.files[f] = { ...e, last: now, from: now, added: [...e.added, 'gap line ' + n] }
writeFileSync(own, JSON.stringify(l))
appendFileSync(log, '.')`,
  )
  writeFileSync(join(bin, 'git'), `#!/bin/sh\n'${real}' "$@"; s=$?\ncase " $* " in *" status "*) '${process.execPath}' '${join(T, 'record.mjs')}' '${own}' '${log}' "$SAME";; esac\nexit $s\n`, { mode: 0o755 })
  vars.PATH = `${bin}${delimiter}${vars.PATH}`
  writeFileSync(join(config, 'config.json'), JSON.stringify({ who: 'm1', board: 'board.mjs' }))
  writeFileSync(join(repo, 'a.txt'), 'the first line of a, changed\n')
  Object.assign(vars, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' })
  const entry = added => ({ first: 1, last: Date.now(), added, removed: [] })
  const start = files => {
    writeFileSync(log, '')
    writeFileSync(own, JSON.stringify({ v: 1, session: A, root: slash(repo, win), started: 1, updated: Date.now(), files, commits: [] }))
  }
  const gaps = () => [readFileSync(log, 'utf8').length > 0, [...readFileSync(log, 'utf8')].every((_, i) => read(own).files[`gap${i}.txt`])]
  start({})
  check('an edit during take is kept', [as(A, 'take', 'a.txt').code, ...gaps(), read(own).files['a.txt'].added], [0, true, true, ['the first line of a, changed']])
  as(A, 'take', 'a.txt')
  const takes = readFileSync(join(dir, `${A}.actions.jsonl`), 'utf8').trim().split('\n').map(JSON.parse).filter(a => a.op === 'take')
  check('the log says how many files a take gave a new owner', takes.map(a => a.fixed), [1, 0])
  start({ 'a.txt': entry(['x line one']) })
  check('an edit during drop is kept', [as(A, 'drop', 'a.txt').code, ...gaps(), 'a.txt' in read(own).files], [0, true, true, false])
  start({ 'a.txt': entry(['x line one']) })
  vars.SAME = 'a.txt'
  as(A, 'drop', 'a.txt')
  check('an edit of the dropped file itself: only its lines are kept', read(own).files['a.txt']?.added.every(x => x.startsWith('gap line')), true)
  delete vars.SAME
  // A file two sessions hold: `none` only where no line is this session's.
  const beside = join(dir, `${B}.json`)
  const both = mine => {
    start({ 'a.txt': entry(mine) })
    writeFileSync(beside, JSON.stringify({ v: 1, session: B, root: slash(repo, win), started: 1, updated: Date.now(), files: { 'a.txt': entry(['a line of the other session']) }, commits: [] }))
    return JSON.parse(as(A, 'status', '--json').out).shared.map(x => [x.whole, x.none, x.mine])
  }
  writeFileSync(join(repo, 'a.txt'), 'the first line of a, changed\na line of the other session\n')
  check('status --json: a file split by hunk is not none', both(['the first line of a, changed']), [[false, false, 0]])
  rmSync(beside)
  writeFileSync(join(repo, 'a.txt'), 'the first line of a, changed\n')
  // A peer's ledger that does not parse: its lines would go in as nobody's.
  const torn = join(dir, `${B}.json`)
  start({ 'a.txt': entry(['the first line of a, changed']) })
  writeFileSync(torn, '{"v":1,"files":{"a.t')
  const head = () => spawnSync(real, ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim()
  const was = head()
  const no = as(A, 'commit', '-m', 'Change a, blind')
  check('a peer ledger that does not parse stops a commit', [no.code !== 0, no.err.includes('does not parse'), head() === was], [true, true, true])
  utimesSync(torn, 1, 1)
  check('one older than a live session does not', as(A, 'commit', '-m', 'Change a, old ledger beside').code, 0)
  rmSync(torn)
  writeFileSync(join(repo, 'a.txt'), 'the first line of a, changed twice\n')
  // Past the prune size, clean files leave the ledger: git status did not see this edit's file yet.
  start({ 'a.txt': entry(['the first line of a, changed twice']), 'clean.txt': entry(['y'.repeat(1.1 * 2 ** 20)]) })
  check('an edit during commit is kept, in a big ledger too', [as(A, 'commit', '-m', 'Change a').code, gaps()[0], `gap${readFileSync(log, 'utf8').length - 1}.txt` in read(own).files, 'clean.txt' in read(own).files, read(own).commits.length], [0, true, true, false, 1])
}

check('no lock and no temp file left', readdirSync(claims).filter(f => f === '.lock' || f.endsWith('.tmp')), [])
rmSync(T, { recursive: true, force: true })
let bad = 0
for (const [name, ok, got, want] of results) {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
process.exit(bad ? 1 : 0)
