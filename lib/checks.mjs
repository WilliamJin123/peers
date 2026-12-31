// The checks pool and the fast check. One machine, many sessions: checks queue on N lock files (slots), as
// connections on a pool. A fast check holds one free slot; a full gate holds every slot, taken in order, so
// it never deadlocks with another. Jobs start in the order they came. The fast check: Biome on this session's files, the repo's typecheck, and
// only the test files that import them. The full suite is CI's (`peers check full` runs it here).
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir, totalmem } from 'node:os'
import { dirname, join, normalize } from 'node:path'

export const BUSY = 75
const POLL_MS = 1000

const GB = 2 ** 30

/**
 * How many slots this machine gets, and from where: config `checkSlots` as a list of files, else env
 * PEERS_CHECK_SLOTS, else config `checkSlots` (a number), else sized from memory: (total - checkReserveGB) / checkSlotGB, at most one slot per 4 cores.
 */
export function slotCount(config = {}, vars = process.env, mem = totalmem(), cores = availableParallelism()) {
  if (Array.isArray(config.checkSlots) && config.checkSlots.length) return { n: config.checkSlots.length, from: 'config checkSlots (files)' }
  const set = Math.floor(Number(vars.PEERS_CHECK_SLOTS))
  if (set >= 1) return { n: set, from: 'PEERS_CHECK_SLOTS' }
  const fixed = Math.floor(Number(config.checkSlots))
  if (fixed >= 1) return { n: fixed, from: 'config checkSlots' }
  const per = config.checkSlotGB ?? 4
  const keep = config.checkReserveGB ?? 6
  const n = Math.max(1, Math.min(Math.floor((mem / GB - keep) / per), Math.floor(cores / 4)))
  return { n, from: `auto: (${Math.round(mem / GB)} GB - ${keep} GB kept) / ${per} GB a slot, at most ${cores} cores / 4` }
}

/** The slot files: config `checkSlots` as a list, else `checkLock` (slot 1) and `<name>.N.lock` after it. */
export function slotsOf(config = {}, vars = process.env, mem, cores) {
  if (Array.isArray(config.checkSlots) && config.checkSlots.length) return config.checkSlots
  const base = config.checkLock ?? join(tmpdir(), 'peers-checks.lock')
  const { n } = slotCount(config, vars, mem, cores)
  return Array.from({ length: n }, (_, i) => (i ? base.replace(/(\.lock)?$/, `.${i + 1}$1`) : base))
}

/** What holds a slot: the note its holder wrote beside it, or '' (free, or a caller that writes none). */
export const slotHolder = f => {
  try {
    return readFileSync(`${f}.who`, 'utf8').trim()
  } catch {
    return ''
  }
}

// The command's own 75 must not read as a held slot: it runs in a subshell, so its `exit` reaches the remap.
// Each slot taken gets a note beside it while held (`<file>.who`: start time and PEERS_SLOT_WHO), for `--status` and the wait line.
const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`
const note = files => files.map(f => `printf '%s %s\\n' "$(date +%H:%M:%S)" "$PEERS_SLOT_WHO" >${q(`${f}.who`)} 2>/dev/null;`).join(' ')
const shell = (cmd, files, ticket) => {
  const drop = `rm -f ${files.map(f => q(`${f}.who`)).join(' ')}; `
  return ['sh', '-c', `rm -f ${q(ticket)}; ${note(files)}(\n${cmd}\n)\ns=$?; ${drop}[ "$s" -eq ${BUSY} ] && exit 1; exit "$s"`]
}

const run = (argv, opts, tap) =>
  new Promise(done => {
    const kid = spawn(argv[0], argv.slice(1), opts)
    tap?.(kid)
    kid.on('close', code => done(code ?? 1))
    kid.on('error', () => done(127))
  })

// The queue: one ticket file for each waiting job, in `<slot 1>.queue/`, named by the time it came. The locks
// still decide who runs; the tickets only decide who may try. A ticket goes when its job starts (inside the
// lock), ends or dies. One not touched for STALE_MS counts for nothing: its job is stopped, or its pid is another's.
const STALE_MS = 60_000
const queueDir = slots => `${slots[0]}.queue`
const alive = pid => {
  try {
    return process.kill(pid, 0)
  } catch (e) {
    return e.code === 'EPERM'
  }
}

/** The jobs that wait, first come first: [{ file, pid, all, who, at }]. Removes the tickets of dead jobs. */
export function queueOf(slots, now = Date.now()) {
  let names = []
  try {
    names = readdirSync(queueDir(slots)).sort()
  } catch {}
  const line = []
  for (const name of names) {
    const file = join(queueDir(slots), name)
    try {
      const { pid, all, who, at } = JSON.parse(readFileSync(file, 'utf8'))
      if (!alive(pid)) rmSync(file, { force: true })
      else if (now - statSync(file).mtimeMs <= STALE_MS) line.push({ file, pid, all, who, at })
    } catch {} // it started just now, or is half written
  }
  return line
}

let tickets = 0
const takeTicket = (slots, all, who) => {
  const at = Date.now()
  const file = join(queueDir(slots), `${at}-${String(process.pid).padStart(7, '0')}-${String(++tickets).padStart(4, '0')}`)
  try {
    mkdirSync(queueDir(slots), { recursive: true })
    writeFileSync(file, JSON.stringify({ pid: process.pid, all, who, at }))
  } catch {} // no queue here: the locks alone decide
  return file
}

/** May this job try for a lock? A full gate: when it is first. One slot: when fewer jobs wait before it than there are slots, and no full gate is among them. */
const mayTry = (slots, ticket, all) => {
  const line = queueOf(slots)
  const before = line.slice(0, Math.max(0, line.findIndex(t => t.file === ticket)))
  return all ? !before.length : before.length < slots.length && !before.some(t => t.all)
}

/**
 * `cmd` (a shell line) runs holding slots. `all`: every slot, in order, waiting. Else the first free one,
 * tried each second. Both start in the order they came. `opts` goes to spawn (cwd, env, stdio); `tap` gets
 * each child; `say` prints the one waiting line; `who` is the note beside each slot it holds. Inside,
 * PEERS_SLOT and CHECKS_LOCKED are set: a nested check runs without a slot of its own.
 */
export async function inSlot(p, slots, cmd, { all = false, opts = {}, tap, say = () => {}, who = cmd.slice(0, 80) } = {}) {
  const vars = opts.env ?? process.env
  opts = { ...opts, env: { ...vars, PEERS_SLOT: all ? 'all' : '1', CHECKS_LOCKED: '1', PEERS_SLOT_WHO: who } }
  const ticket = takeTicket(slots, all, who)
  const beat = setInterval(() => {
    try {
      utimesSync(ticket, new Date(), new Date())
    } catch {} // gone: the job runs
  }, STALE_MS / 6)
  try {
    for (let said = false; ; said = true) {
      if (mayTry(slots, ticket, all)) {
        if (all) {
          let argv = shell(cmd, slots, ticket)
          for (const f of [...slots].reverse()) argv = p.lock(f, argv, true)
          return await run(argv, opts, tap)
        }
        for (const f of slots) {
          const status = await run(p.lock(f, shell(cmd, [f], ticket), false), opts, tap)
          if (status !== BUSY) return status
        }
      }
      if (!said) {
        const before = Math.max(0, queueOf(slots).findIndex(t => t.file === ticket))
        say(`waiting for a free checks slot (${slots.length} in use: ${slots.map(f => slotHolder(f) || '?').join('; ')}), ${before} before this one`)
      }
      await new Promise(r => setTimeout(r, POLL_MS))
    }
  } finally {
    clearInterval(beat)
    rmSync(ticket, { force: true })
  }
}

const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/
const SOURCE = /\.[cm]?[jt]sx?$/
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|vi\.mock\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g
const stem = f => normalize(f).replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '')

/**
 * The test files to run for `files` (repo paths): each changed test file, and each test file in `tests` that
 * imports a changed source file by a relative path. `read` returns a file's text.
 */
export function directTests(files, tests, read) {
  const want = new Set(files.filter(f => SOURCE.test(f) && !TEST.test(f)).map(stem))
  const out = new Set(files.filter(f => TEST.test(f)))
  if (want.size)
    for (const t of tests) {
      if (out.has(t)) continue
      const text = read(t)
      if (!text) continue
      for (const m of text.matchAll(IMPORT))
        if (want.has(stem(join(dirname(t), m[1])))) {
          out.add(t)
          break
        }
    }
  return [...out].sort()
}

const LINT = /\.(c|m)?(j|t)sx?$|\.json(c)?$|\.css$|\.graphql$/

/**
 * The fast check's shell line for a repo, or null when it has nothing to run. `tracked`: `git ls-files`.
 * Every step runs: one that fails in a peer's file must not hide the next. Each ends with `==> <name>: exit <code>`.
 */
export function fastCheck(root, files, tracked) {
  let scripts = {}
  try {
    scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {}
  } catch {}
  const bin = n => existsSync(join(root, 'node_modules', '.bin', n))
  const here = files.filter(f => existsSync(join(root, f)))
  const steps = []
  const lint = here.filter(f => LINT.test(f))
  if (bin('biome') && lint.length)
    steps.push(['biome, your files', `pnpm -s biome check --error-on-warnings --no-errors-on-unmatched --files-ignore-unknown=true ${lint.map(q).join(' ')}`])
  if (scripts.typecheck && here.some(f => SOURCE.test(f) || f.endsWith('.json'))) steps.push(['typecheck', 'pnpm -s typecheck'])
  if (bin('vitest')) {
    const read = f => {
      try {
        return readFileSync(join(root, f), 'utf8')
      } catch {
        return ''
      }
    }
    const tests = directTests(here, tracked.filter(f => TEST.test(f) && !f.includes('node_modules/')), read)
    if (tests.length) steps.push([`tests that import your files (${tests.length})`, `pnpm -s vitest run ${tests.map(q).join(' ')}`])
  }
  if (!steps.length) return null
  // 2>&1: a step's errors stay between its own two marks
  const one = ([name, cmd]) => `echo ${q(`==> ${name}`)}; ${cmd} 2>&1; s=$?; printf '\\n%s: exit %s\\n' ${q(`==> ${name}`)} "$s"; [ "$s" -eq 0 ] || bad=1`
  return `bad=0; ${steps.map(one).join('; ')}; exit "$bad"`
}

/** Each step of a fast check's line `cmd`: [{ name, code, text }], from its output without colors. code null: it did not end. */
export const stepsOf = (cmd, out) => {
  const ended = new Map([...out.matchAll(/^==> (.+)\n([\s\S]*?)^==> \1: exit (\d+)$/gm)].map(([, name, text, code]) => [name, { name, code: Number(code), text }]))
  return [...cmd.matchAll(/echo '==> ([^']+)'/g)].map(([, name]) => ended.get(name) ?? { name, code: null, text: '' })
}
