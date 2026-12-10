// The checks pool and the fast check. One machine, many sessions: checks queue on N lock files (slots), as
// connections on a pool. A fast check holds one free slot; a full gate holds every slot, taken in order, so
// it never deadlocks with another. The fast check: Biome on this session's files, the repo's typecheck, and
// only the test files that import them. The full suite is CI's (`peers check full` runs it here).
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, normalize } from 'node:path'

export const BUSY = 75
const POLL_MS = 1000

/** The slot files: config `checkSlots`, else two in the temp folder. */
export const slotsOf = config =>
  Array.isArray(config?.checkSlots) && config.checkSlots.length ? config.checkSlots : [1, 2].map(n => join(tmpdir(), `peers-checks-${n}.lock`))

// The command's own 75 must not read as a held slot: it runs in a subshell, so its `exit` reaches the remap.
const shell = cmd => ['sh', '-c', `(\n${cmd}\n)\ns=$?; [ "$s" -eq ${BUSY} ] && exit 1; exit "$s"`]

const run = (argv, opts, tap) =>
  new Promise(done => {
    const kid = spawn(argv[0], argv.slice(1), opts)
    tap?.(kid)
    kid.on('close', code => done(code ?? 1))
    kid.on('error', () => done(127))
  })

/**
 * `cmd` (a shell line) runs holding slots. `all`: every slot, in order, waiting. Else the first free one,
 * tried each second. `opts` goes to spawn (cwd, env, stdio); `tap` gets each child; `say` prints the one
 * waiting line. Inside, PEERS_SLOT and CHECKS_LOCKED are set: a nested check runs without a slot of its own.
 */
export async function inSlot(p, slots, cmd, { all = false, opts = {}, tap, say = () => {} } = {}) {
  const vars = opts.env ?? process.env
  opts = { ...opts, env: { ...vars, PEERS_SLOT: all ? 'all' : '1', CHECKS_LOCKED: '1' } }
  if (all) {
    let argv = shell(cmd)
    for (const f of [...slots].reverse()) argv = p.lock(f, argv, true)
    return run(argv, opts, tap)
  }
  for (let said = false; ; said = true) {
    for (const f of slots) {
      const status = await run(p.lock(f, shell(cmd), false), opts, tap)
      if (status !== BUSY) return status
    }
    if (!said) say(`waiting for a free checks slot (${slots.length} in use)`)
    await new Promise(r => setTimeout(r, POLL_MS))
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

/** The fast check's shell line for a repo, or null when it has nothing to run. `tracked`: `git ls-files`. */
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
  return steps.map(([name, cmd]) => `echo ${q(`==> ${name}`)} && ${cmd}`).join(' && ')
}

const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`
