// node lib/checks.test.mjs — the test picker, and the pool: a held slot sends a check to the next, a full gate waits.
import { existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { directTests, inSlot, queueOf, slotCount, slotsOf } from './checks.mjs'
import { platform } from './platform.mjs'

const results = []
const check = (name, ok, got) => results.push([name, !!ok, got])

// the picker
const files = {
  'test/overlay.test.ts': `import { overlayFor } from "../src/explore/overlay.js";`,
  'test/other.test.ts': `import { x } from "../src/other";`,
  'src/explore/overlay.test.ts': `const m = await import('./overlay')`,
  'test/pkg.test.ts': `import { y } from "../src/pkg/index.ts"; vi.mock("../src/explore/overlay.js")`,
  'test/near.test.ts': `import { z } from "../src/explore/overlay-kit.js";`,
}
const read = f => files[f] ?? ''
const tests = Object.keys(files)
const got = directTests(['src/explore/overlay.ts', 'README.md'], tests, read)
check('picks each test that imports the file, by any spelling', got.join() === 'src/explore/overlay.test.ts,test/overlay.test.ts,test/pkg.test.ts', got)
check('a name that only starts the same is not a match', !got.includes('test/near.test.ts'), got)
const pkg = directTests(['src/pkg/index.ts'], tests, read)
check('an index file matches its folder', pkg.join() === 'test/pkg.test.ts', pkg)
const own = directTests(['test/other.test.ts'], tests, read)
check('a changed test file runs itself', own.join() === 'test/other.test.ts', own)
check('no source, no tests', directTests(['README.md'], tests, read).length === 0)

// the pool's size: memory sets it, cores cap it; a person's number or env wins
const G = 2 ** 30
check('16 GB, 10 cores: 2 slots', slotCount({}, {}, 16 * G, 10).n === 2)
check('8 GB: still 1 slot', slotCount({}, {}, 8 * G, 8).n === 1)
check('64 GB, 8 cores: cores cap it at 2', slotCount({}, {}, 64 * G, 8).n === 2)
check('64 GB, 64 cores: memory sets 14', slotCount({}, {}, 64 * G, 64).n === 14)
check('own GB a slot and reserve', slotCount({ checkSlotGB: 2, checkReserveGB: 4 }, {}, 16 * G, 32).n === 6)
check('config number wins over auto', slotCount({ checkSlots: 3 }, {}, 16 * G, 10).n === 3)
check('env wins over config number', slotCount({ checkSlots: 3 }, { PEERS_CHECK_SLOTS: '5' }, 16 * G, 10).n === 5)
check('a list of files is the pool, whatever the env', slotCount({ checkSlots: ['a', 'b'] }, { PEERS_CHECK_SLOTS: '5' }).n === 2)
const named = slotsOf({ checkLock: '/tmp/x-checks.lock', checkSlots: 3 })
check('checkLock is slot 1, then .N.lock', named.join() === '/tmp/x-checks.lock,/tmp/x-checks.2.lock,/tmp/x-checks.3.lock', named)
check('a name with no .lock gets .N', slotsOf({ checkLock: '/tmp/y', checkSlots: 2 })[1] === '/tmp/y.2')

// the pool (POSIX: lockf or flock)
if (process.platform !== 'win32') {
  const p = platform(process.platform)
  const dir = mkdtempSync(join(tmpdir(), 'peers-checks-'))
  const slots = [join(dir, '1.lock'), join(dir, '2.lock')]
  const t0 = Date.now()
  const hold = inSlot(p, slots, 'sleep 1.5', {})
  await new Promise(r => setTimeout(r, 200))
  const second = await inSlot(p, slots, 'exit 0', {})
  check('a held slot sends the next check to the free one, at once', second === 0 && Date.now() - t0 < 1200, Date.now() - t0)
  const exit = await inSlot(p, slots, 'exit 3', {})
  check("the check's own exit comes back", exit === 3, exit)
  const busy = await inSlot(p, slots, 'exit 75', {})
  check('a command that exits 75 is not read as a held slot', busy === 1, busy)
  const t1 = Date.now()
  const all = await inSlot(p, slots, 'exit 0', { all: true })
  check('a full gate waits for every slot', all === 0 && Date.now() - t1 > 700, Date.now() - t1)
  await hold
  const t2 = Date.now()
  const a = inSlot(p, slots, 'sleep 0.6', {})
  const b = inSlot(p, slots, 'sleep 0.6', {})
  await Promise.all([a, b])
  check('two checks run side by side', Date.now() - t2 < 1100, Date.now() - t2)

  // the queue: jobs start in the order they came, full gates among them
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const queue = `${slots[0]}.queue`
  const order = join(dir, 'order')
  const first = inSlot(p, slots, 'sleep 1', { all: true })
  await wait(300)
  const jobs = []
  for (const [name, all] of [['one', false], ['gate', true], ['two', false], ['gate2', true], ['three', false]]) {
    jobs.push(inSlot(p, slots, `echo ${name} >> '${order}'; sleep 0.2`, { all }))
    await wait(20)
  }
  const line = queueOf(slots)
  check('those that wait are listed, first come first', line.map(t => t.all).join() === 'false,true,false,true,false', line)
  await Promise.all([first, ...jobs])
  const ran = readFileSync(order, 'utf8').trim().split('\n').join()
  check('they start in the order they came', ran === 'one,gate,two,gate2,three', ran)
  check('no ticket is left', readdirSync(queue).length === 0, readdirSync(queue))
  const dead = join(queue, '0000000000001-dead')
  writeFileSync(dead, JSON.stringify({ pid: 2 ** 30, all: true, who: 'dead', at: 1 }))
  const stopped = join(queue, '0000000000002-stopped')
  writeFileSync(stopped, JSON.stringify({ pid: process.pid, all: true, who: 'stopped', at: 2 }))
  utimesSync(stopped, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000))
  const past = await inSlot(p, slots, 'exit 0', {})
  check('a dead job and a stopped one hold up nobody', past === 0 && !existsSync(dead), past)
}

let bad = 0
for (const [name, ok, g] of results) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(g)}`}`)
  if (!ok) bad++
}
process.exit(bad ? 1 : 0)
