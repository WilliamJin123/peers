// node lib/coord-sync.test.mjs — lib/coord-sync.mjs on the file store, a throwaway HOME per case: op files and their
// flush, the holder and queue diff, through mode, a failing store, the listener. Takes a few seconds.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileStore } from './coord-files.mjs'
import { coordSync } from './coord-sync.mjs'

// the smokes' switches would override the config under test
delete process.env.PEERS_COORD
delete process.env.PEERS_COORD_MODE

const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (f, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await f()) return true
  return false
}
const root = mkdtempSync(join(tmpdir(), 'peers-coord-sync-'))
const json = (p, d = null) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return d
  }
}

// A store module over the file store, with switches: fail / hang (method names, 'load' too), a listen.
const ctl = (globalThis.__coordSyncTest = { fail: new Set(), hang: new Set(), ended: 0, listen: null, made: null })
const wrapper = join(root, 'store.mjs')
writeFileSync(
  wrapper,
  `export default (config, who, kit) => {
  const ctl = globalThis.__coordSyncTest
  ctl.made = { who, kit: Object.keys(kit).sort() }
  if (ctl.fail.has('load')) throw new Error('down')
  const s = kit.fileStore({ dir: config.storeDir })
  const out = { end: async () => void ctl.ended++ }
  for (const [k, f] of Object.entries(s))
    out[k] = typeof f !== 'function' ? f : (...a) => (ctl.fail.has(k) ? Promise.reject(new Error('down')) : ctl.hang.has(k) ? new Promise(() => {}) : f(...a))
  if (ctl.listen) out.listen = ctl.listen
  return out
}
`,
)

// One case's world: a HOME, coordSync, a second handle on its store, and the files' side of the flush.
let n = 0
const world = (config = {}) => {
  const home = join(root, `h${++n}`)
  const run = join(home, '.claude', 'peers-run')
  const out = join(run, 'coord-outbox')
  const storeDir = config.coord && config.coord !== 'files' ? join(home, 'store') : join(run, 'coord-files')
  mkdirSync(run, { recursive: true })
  const c = coordSync({ home, config: { coord: 'files', storeDir, ...config }, who: 'm1' })
  const s = fileStore({ dir: storeDir })
  const files = {
    live: new Map(),
    queue: [],
    busy: false,
    wrote: [],
    dropped: [],
    locked: async f => (files.busy ? null : f()),
    truth: () => ({ live: files.live, queue: files.queue }),
    writeQueue: rows => void files.wrote.push(rows.map(r => r.id)),
    drop: (id, holder) => void files.dropped.push([id, holder]),
  }
  const ops = () => (existsSync(out) ? readdirSync(out).sort().map(f => json(join(out, f))) : [])
  const diffs = () => {
    try {
      return readFileSync(c.diffs, 'utf8').trim().split('\n').map(l => (({ at, ...v }) => v)(JSON.parse(l)))
    } catch {
      return []
    }
  }
  const held = async () => (await s.held()).map(t => [t.id, t.holders.map(h => h.holder).sort()]).sort()
  const queued = async () => (await s.queueList()).map(i => i.id)
  // the diffs seen so far become a minute older
  const age = () => {
    const p = join(run, 'coord-last.json')
    writeFileSync(p, JSON.stringify(Object.fromEntries(Object.entries(json(p, {})).map(([k, at]) => [k, at - 61_000]))))
  }
  const health = () => json(join(run, 'coord-health.json'))
  return { home, run, out, c, s, files, ops, diffs, held, queued, age, health }
}
const flushed = r => r.replace(/^ok: /, '')
const item = (task, x = {}) => ({ task, lane: 'main', pin: null, ...x })

// config
{
  const home = join(root, 'none')
  check('no config coord: off', coordSync({ home, config: {}, who: 'm1' }), null)
  const w = world()
  check('shadow by default', [w.c.through, w.c.status().mode, w.c.status().listener], [false, 'shadow', null])
  check('status before any flush', [w.c.status().store, w.c.status().health, w.c.status().pending], ['files', null, 0])
  process.env.PEERS_COORD = 'files'
  process.env.PEERS_COORD_MODE = 'through'
  const e = coordSync({ home, config: {}, who: 'm1' })
  delete process.env.PEERS_COORD
  delete process.env.PEERS_COORD_MODE
  check('PEERS_COORD and PEERS_COORD_MODE set it', [e?.status().store, e?.through], ['files', true])
  check('key: a new one each call', w.c.key() !== w.c.key(), true)
}

// op files and their flush (shadow)
{
  const w = world()
  check('shadow send: no store call', await w.c.send({ op: 'claim', id: 'T-1', holder: 'm1/a' }), undefined)
  w.c.put({ op: 'queueAdd', ids: ['Q-1', 'Q-2'], o: { lane: 'main' } })
  w.c.put({ op: 'queueRemove', ids: ['Q-1'] })
  w.c.put({ op: 'claim', id: 'T-1', holder: 'm1/a' })
  check('put: op files in the order made', w.ops().map(o => o.op), ['queueAdd', 'queueRemove', 'claim'])
  check('put: pending counted', w.c.status().pending, 3)
  w.files.live.set('T-1', ['m1/a'])
  w.files.queue = [item('Q-2')]
  check('flush: applies them, level', flushed(await w.c.flush(w.files)), '3 ops, 0 diffs')
  check('flush: the store has them', [await w.queued(), await w.held()], [['Q-2'], [['T-1', ['m1/a']]]])
  check('flush: no op left, health ok', [w.ops(), w.health().ok, w.health().applied, w.health().diffs], [[], true, 3, 0])
  check('flush: its lock goes', existsSync(join(w.run, 'coord-flush.lock')), false)
  const l = (await w.s.held())[0].holders[0].expires - Date.now()
  check('shadow lease: 300 s', l > 200_000 && l <= 300_000, true)

  w.files.live.clear()
  w.c.put({ op: 'release', id: 'T-1', holder: 'm1/a', expect: 'done' })
  await w.c.flush(w.files)
  check('release: a status that differs is logged', w.diffs(), [{ kind: 'release', id: 'T-1', files: 'done', store: 'ready' }])
}
{
  const w = world()
  await w.s.queueAdd(['Q-9'], { lane: 'main' })
  w.c.put({ op: 'take', id: 'Q-1', holder: 'm1/a', lanes: '*', pin: null })
  w.files.live.set('Q-9', ['m1/a'])
  await w.c.flush(w.files)
  check('shadow take: a different pick is logged', w.diffs(), [{ kind: 'take', files: 'Q-1', store: 'Q-9' }])
}
{
  const w = world()
  w.c.put({ op: 'claim', id: 'T-old', holder: 'm1/a', at: Date.now() - 3_700_000 })
  mkdirSync(w.out, { recursive: true })
  writeFileSync(join(w.out, '0-bad.json'), '{')
  check('flush: an hour-old op and a broken file are not applied', flushed(await w.c.flush(w.files)), '0 ops, 0 diffs')
  check('flush: both gone, the old one logged', [readdirSync(w.out), w.diffs().map(d => [d.kind, d.op.id])], [[], [['dropped', 'T-old']]])
}

// the flush lock
{
  const w = world()
  const lock = join(w.run, 'coord-flush.lock')
  mkdirSync(lock)
  w.c.put({ op: 'claim', id: 'T-1', holder: 'm1/a' })
  check('flush: busy under a fresh lock, the op waits', [await w.c.flush(w.files), w.ops().length, existsSync(lock)], ['busy', 1, true])
  const old = new Date(Date.now() - 120_000)
  utimesSync(lock, old, old)
  w.files.live.set('T-1', ['m1/a'])
  check('flush: a stale lock is taken over', flushed(await w.c.flush(w.files)), '1 ops, 0 diffs')
}

// board lock busy
{
  const w = world()
  w.c.put({ op: 'claim', id: 'T-1', holder: 'm1/a' })
  w.files.busy = true
  check('flush: board busy, ops applied, no diff', await w.c.flush(w.files), 'ok: 1 ops, board busy, no diff')
  check('flush: board busy, health has no count', w.health().diffs, null)
  // a command writes an op between the apply and the lock
  w.files.busy = false
  w.files.locked = async f => {
    w.c.put({ op: 'claim', id: 'T-2', holder: 'm1/a' })
    return f()
  }
  check('flush: an op written meanwhile: no diff, no sweep', [flushed(await w.c.flush(w.files)), await w.held()], ['0 ops, 0 diffs', [['T-1', ['m1/a']]]])
}

// liveness: the files say who lives here
{
  const w = world()
  await w.s.claim('T-1', 'm1/a', 60_000)
  await w.s.claim('T-1', 'm2/z', 60_000)
  await w.s.claim('T-2', 'm1/gone', 60_000)
  await w.s.claim('t-3', 'm1/c', 60_000)
  w.files.live.set('T-1', ['m1/a'])
  w.files.live.set('T-3', ['m1/c'])
  const before = (await w.s.held()).find(t => t.id === 'T-1').holders.find(h => h.holder === 'm1/a').expires
  check('flush: level after the sweep, ids in any case', flushed(await w.c.flush(w.files)), '0 ops, 0 diffs')
  check('flush: the gone holder of this machine is released, another machine’s stays', await w.held(), [['T-1', ['m1/a', 'm2/z']], ['t-3', ['m1/c']]])
  const after = (await w.s.held()).find(t => t.id === 'T-1').holders
  check('flush: renews this machine only', [after.find(h => h.holder === 'm1/a').expires > before + 100_000, after.find(h => h.holder === 'm2/z').expires < Date.now() + 60_001], [true, true])
}
{
  const w = world({ coordLeaseSec: 0.001 })
  await w.s.claim('T-1', 'm1/a', 1)
  await sleep(10)
  w.files.live.set('T-1', ['m1/a'])
  check('a lapsed lease: lost, one diff', flushed(await w.c.flush(w.files)), '0 ops, 1 diffs')
  check('a lapsed lease: logged', w.diffs(), [{ kind: 'lost', id: 'T-1', holder: 'm1/a' }])
}

// the holder diff: seen twice, a minute apart, then fixed
{
  const w = world()
  w.files.live.set('T-1', ['m1/a'])
  check('holders: a first sight is only counted', [flushed(await w.c.flush(w.files)), await w.held()], ['0 ops, 1 diffs', []])
  check('holders: again within the minute: no fix', [flushed(await w.c.flush(w.files)), await w.held()], ['0 ops, 1 diffs', []])
  w.age()
  await w.c.flush(w.files)
  check('holders: a minute on, shadow: the store claims', await w.held(), [['T-1', ['m1/a']]])
  check('holders: the fix is logged', w.diffs(), [{ kind: 'holders', id: 'T-1', files: ['m1/a'], store: [], fixed: true }])
  check('holders: level after', flushed(await w.c.flush(w.files)), '0 ops, 0 diffs')
  check('holders: the files are not touched', w.files.dropped, [])
}

// one task, its id typed in two cases by two sessions: both live
for (const coordMode of ['shadow', 'through']) {
  const w = world({ coordMode })
  await w.s.claim('TASK-1', 'm1/a', 7_000_000)
  await w.s.claim('task-1', 'm1/b', 7_000_000)
  w.files.live.set('TASK-1', ['m1/a'])
  w.files.live.set('task-1', ['m1/b'])
  const first = flushed(await w.c.flush(w.files))
  w.age()
  await w.c.flush(w.files)
  check(`${coordMode}: two cases of one id: both keep their claim`, [first, await w.held(), w.files.dropped], ['0 ops, 0 diffs', [['TASK-1', ['m1/a']], ['task-1', ['m1/b']]], []])
}

// the queue diff
{
  const w = world()
  await w.s.queueAdd(['Q-2', 'Q-old'], { lane: 'main' })
  await w.s.queueAdd(['RUN-1'], { pin: 'run:claude' })
  w.files.queue = [item('q-1'), item('Q-2', { lane: 'ops', pin: 'kai' })]
  await w.c.flush(w.files)
  check('queue, shadow: a first sight changes nothing', await w.queued(), ['Q-2', 'Q-old', 'RUN-1'])
  w.age()
  await w.c.flush(w.files)
  const rows = (await w.s.queueList()).filter(i => i.id !== 'RUN-1').map(i => [i.id, i.lane, i.pin])
  check('queue, shadow: the store follows the files', rows, [['q-1', 'main', null], ['Q-2', 'ops', 'kai']])
  check('queue, shadow: a run: row stays in the store', (await w.queued()).includes('RUN-1'), true)
  check('queue, shadow: level after, the files not written', [flushed(await w.c.flush(w.files)), w.files.wrote], ['0 ops, 0 diffs', []])
}

// through mode
{
  const w = world({ coordMode: 'through' })
  await w.s.queueAdd(['Q-1'], { lane: 'main' })
  await w.s.queueAdd(['RUN-1'], { pin: 'run:claude' })
  check('through: flush pulls the queue at once, no run: row', [flushed(await w.c.flush(w.files)), w.files.wrote], ['0 ops, 0 diffs', [['Q-1']]])
  check('through: the pull is logged, ids folded', w.diffs(), [{ kind: 'queue', files: [], store: ['q-1'], pulled: true }])
  await w.s.queueRemove(['RUN-1'])

  const c1 = await w.c.send({ op: 'claim', id: 'T-1', holder: 'm1/a' })
  check('through send: claim on the store, the answer back, no op file', [c1.others, await w.held(), w.ops()], [[], [['T-1', ['m1/a']]], []])
  const l = (await w.s.held())[0].holders[0].expires - Date.now()
  check('through lease: 2 h', l > 7_000_000 && l <= 7_200_000, true)
  await w.c.send({ op: 'queueAdd', ids: ['Q-2'], o: { lane: 'ops' } })
  const t = await w.c.send({ op: 'take', id: null, holder: 'm1/b', lanes: ['ops'], pin: null, key: w.c.key() })
  check('through send: take answers with the row', [t.id, t.row.id, t.row.lane], ['Q-2', 'Q-2', 'ops'])
  check('through send: nothing to take is null, not undefined', await w.c.send({ op: 'take', id: null, holder: 'm1/b', lanes: ['none'], pin: null, key: w.c.key() }), null)
  check('through send: an op with no answer is null', await w.c.send({ op: 'queueRemove', ids: ['Q-1'] }), null)
  check('through send: release', (await w.c.send({ op: 'release', id: 'T-1', holder: 'm1/a' })).status, 'ready')
  w.c.put({ op: 'claim', id: 'T-2', holder: 'm1/a' })
  check('through send: older ops wait, so this one does too', [await w.c.send({ op: 'claim', id: 'T-3', holder: 'm1/a' }), (await w.held()).map(x => x[0])], [undefined, ['Q-2']])
}
{
  // the store let a holder go: the files follow
  const w = world({ coordMode: 'through' })
  w.files.live.set('T-1', ['m1/a'])
  await w.c.flush(w.files)
  w.age()
  await w.c.flush(w.files)
  check('through holders: the files drop it, the store unchanged', [w.files.dropped, await w.held()], [[['T-1', 'm1/a']], []])
}
{
  // a replayed offline take that the store would give otherwise
  const w = world({ coordMode: 'through' })
  await w.s.queueAdd(['Q-9', 'Q-1'], { lane: 'main' })
  w.c.put({ op: 'take', id: 'Q-1', holder: 'm1/a', lanes: '*', pin: null, key: 'k1' })
  w.files.live.set('Q-1', ['m1/a'])
  check('replayed take: level', flushed(await w.c.flush(w.files)), '1 ops, 0 diffs')
  check('replayed take: the files’ pick holds, the store’s goes back', [await w.held(), await w.queued()], [[['Q-1', ['m1/a']]], ['Q-9']])
  check('replayed take: logged', w.diffs().filter(d => d.kind === 'take'), [{ kind: 'take', files: 'Q-1', store: 'Q-9', fixed: true }])
}
{
  // the first try did reach the store: its replay takes no second row
  const w = world({ coordMode: 'through' })
  await w.s.queueAdd(['Q-1', 'Q-2'], { lane: 'main' })
  await w.s.queueTake({ lanes: '*', key: 'k1' }, 'm1/a', 60_000)
  w.c.put({ op: 'take', id: 'Q-1', holder: 'm1/a', lanes: '*', pin: null, key: 'k1' })
  w.files.live.set('Q-1', ['m1/a'])
  w.files.queue = [item('Q-2')]
  check('replayed take: same key, same lease', [flushed(await w.c.flush(w.files)), await w.held(), await w.queued(), w.diffs()], ['1 ops, 0 diffs', [['Q-1', ['m1/a']]], ['Q-2'], []])
}

// a store module: path in the config, or relative to ~/.claude/peers
{
  const w = world({ coord: wrapper })
  w.c.put({ op: 'claim', id: 'T-1', holder: 'm1/a' })
  w.files.live.set('T-1', ['m1/a'])
  const ended = ctl.ended
  check('module store: flush uses it and ends it', [flushed(await w.c.flush(w.files)), ctl.ended - ended], ['1 ops, 0 diffs', 1])
  check('module store: gets who and the kit', ctl.made, { who: 'm1', kit: ['fileStore', 'statusesOf'] })
  mkdirSync(join(w.home, '.claude', 'peers'), { recursive: true })
  writeFileSync(join(w.home, '.claude', 'peers', 'mine.mjs'), `export default () => ({ name: 'mine' })\n`)
  const rel = coordSync({ home: w.home, config: { coord: 'mine.mjs' }, who: 'm1' })
  check('module store: a relative path is under ~/.claude/peers', (await rel.store()).name, 'mine')
}

// a failing store
{
  const w = world({ coord: wrapper })
  check('warn: nothing before a flush', w.c.warn(), null)
  w.c.put({ op: 'claim', id: 'T-1', holder: 'm1/a' })
  ctl.fail.add('load')
  check('load fails: the op waits', [await w.c.flush(w.files), w.ops().length, w.health().error, w.health().pending], ['load failed', 1, 'load: down', 1])
  const first = w.c.warn()
  check('warn: says the store and the error', first?.includes(wrapper) && first.includes('load: down') && first.includes('as before'), true)
  check('warn: once', w.c.warn(), null)
  await w.c.flush(w.files)
  check('warn: the same error stays told', w.c.warn(), null)
  ctl.fail.clear()
  ctl.fail.add('claim')
  w.c.put({ op: 'claim', id: 'T-2', holder: 'm1/a' })
  check('an op fails: it and those after it wait', [await w.c.flush(w.files), w.ops().map(o => o.id), w.health().error], ['store failed', ['T-1', 'T-2'], 'claim: down'])
  check('warn: a new error warns again', w.c.warn()?.includes('claim: down'), true)
  ctl.fail.clear()
  w.files.live.set('T-1', ['m1/a'])
  w.files.live.set('T-2', ['m1/a'])
  check('store back: replayed, health ok', [flushed(await w.c.flush(w.files)), w.health().ok, w.health().error, w.c.warn()], ['2 ops, 0 diffs', true, null, null])
  ctl.fail.add('renew')
  check('the diff fails: reported, the lock goes', [await w.c.flush(w.files), w.health().ok, existsSync(join(w.run, 'coord-flush.lock'))], ['failed: down', false, false])
  ctl.fail.clear()
}
{
  const w = world({ coord: wrapper, coordMode: 'through', coordTimeoutMs: 50 })
  ctl.fail.add('claim')
  const ended = ctl.ended
  check('through send, store down: undefined, store ended', [await w.c.send({ op: 'claim', id: 'T-1', holder: 'm1/a' }), ctl.ended - ended], [undefined, 1])
  check('through send, store down: health says why', [w.health().ok, w.health().error], [false, 'claim: down'])
  check('through warn: replays when back', w.c.warn()?.includes('replays to the store'), true)
  ctl.fail.clear()
  ctl.hang.add('claim')
  // the time limit's timer does not hold the process: this one does
  const keep = setInterval(() => {}, 1000)
  check('through send, no answer: undefined after the limit', await w.c.send({ op: 'claim', id: 'T-1', holder: 'm1/a' }), undefined)
  clearInterval(keep)
  check('through send, no answer: said', w.health().error, 'claim: claim: no answer in 50 ms')
  ctl.hang.clear()
}

// kick: the flush runs apart; through mode also starts the listener, unless one lives
{
  const seen = join(root, 'kicked')
  mkdirSync(seen)
  const peers = join(root, 'peers.mjs')
  writeFileSync(peers, `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(seen)} + '/' + process.argv.slice(2).join('-') + '.' + process.pid, '')\n`)
  const kinds = () => readdirSync(seen).map(f => f.split('.')[0]).sort()
  const kicked = async (w, want) => {
    for (const f of readdirSync(seen)) rmSync(join(seen, f))
    w.c.kick(peers)
    await until(() => kinds().length >= want)
    // room for one too many
    await sleep(300)
    return kinds()
  }
  check('kick, shadow: a flush only', await kicked(world(), 1), ['coord-flush'])
  const w = world({ coordMode: 'through' })
  check('kick, through: flush and listen', await kicked(w, 2), ['coord-flush', 'coord-listen'])
  writeFileSync(join(w.run, 'coord-listen.pid'), JSON.stringify({ pid: process.pid }))
  check('kick, through, a listener lives: a flush only', await kicked(w, 1), ['coord-flush'])
  check('status: listener up', w.c.status().listener, true)
  const dead = spawnSync(process.execPath, ['-e', '']).pid
  writeFileSync(join(w.run, 'coord-listen.pid'), JSON.stringify({ pid: dead }))
  check('status: a dead listener pid is down', w.c.status().listener, false)
}

// the listener
{
  const running = () => true
  const changed = () => false
  check('listen, shadow: none', await world().c.listen({}), 'shadow mode: no listener')
  check('listen: a store with no listen', await world({ coordMode: 'through' }).c.listen({ changed, running }), 'the store has no listen')

  const w = world({ coord: wrapper, coordMode: 'through' })
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  const pidFile = join(w.run, 'coord-listen.pid')
  writeFileSync(pidFile, JSON.stringify({ pid: other.pid }))
  check('listen: one per machine', await w.c.listen({ files: w.files, changed, running }), 'already listening')
  other.kill()
  rmSync(pidFile)

  let notify = null
  let subEnded = 0
  ctl.listen = async f => {
    notify = f
    return { end: async () => void subEnded++ }
  }
  // its 60 s check of the version and the sessions, made quick
  const real = globalThis.setInterval
  globalThis.setInterval = (f, ms) => real(f, ms === 60_000 ? 20 : ms)
  try {
    let stop = false
    const done = w.c.listen({ files: w.files, changed, running: () => !stop })
    await until(() => notify)
    check('listen: its pid is written', json(pidFile)?.pid, process.pid)
    await w.s.queueAdd(['Q-1'], { lane: 'main' })
    await w.s.queueAdd(['RUN-1'], { pin: 'run:claude' })
    notify('lease')
    await sleep(700)
    check('listen: a lease notice writes nothing', w.files.wrote, [])
    notify('queue')
    notify('queue')
    await until(() => w.files.wrote.length)
    await sleep(100)
    check('listen: queue notices write the queue once, no run: row', w.files.wrote, [['Q-1']])
    w.c.put({ op: 'claim', id: 'T-1', holder: 'm1/a' })
    notify('queue')
    await sleep(700)
    check('listen: no write while ops wait', w.files.wrote.length, 1)
    stop = true
    check('listen: ends when no session runs', await done, 'listener ended')
    check('listen: unsubscribes, its pid file goes', [subEnded, existsSync(pidFile)], [1, false])
    check('listen: ends when the version changes', await w.c.listen({ files: w.files, changed: () => true, running }), 'listener ended')
  } finally {
    globalThis.setInterval = real
    ctl.listen = null
  }
}

rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
let bad = 0
for (const [name, ok, got, want] of results) {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
process.exit(bad ? 1 : 0)
