// `slotRunner` in the config: another program decides when a heavy command runs, in place of the pool in checks.mjs.
// It is an argv prefix, such as ["my-balancer", "run"]. peers calls it as
//   <prefix> [--mem 2G] [--fast] [--all] [--key K] --label L -- <command>
// One argument after `--` is a shell line; more are words, each kept whole. It passes stdio through, exits with the
// command's code, and sets PEERS_SLOT for the command. `slot --status` runs the prefix without its last `run`.
import { spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve } from 'node:path'

/** The program's full path, or null. */
const find = (name, vars) => {
  const dirs = isAbsolute(name) || /[\\/]/.test(name) ? [''] : (vars.PATH ?? vars.Path ?? '').split(delimiter).filter(Boolean)
  for (const d of dirs)
    for (const e of ['', '.exe']) {
      const f = resolve(join(d, name + e))
      try {
        accessSync(f, constants.X_OK)
        if (statSync(f).isFile()) return f
      } catch {}
    }
  return null
}

/** The runner of this machine as `{ file, args }`, or null: none set, or not found (`warn` gets one line, and the pool does the work). */
export function runnerOf(config = {}, warn = () => {}, vars = process.env) {
  const set = config.slotRunner
  if (set == null) return null
  if (!Array.isArray(set) || !set.length || !set.every(x => typeof x === 'string' && x)) {
    warn('slotRunner must be a list of words, such as ["my-balancer", "run"]; using the built-in slots')
    return null
  }
  const file = find(set[0], vars)
  if (!file) warn(`slotRunner ${set[0]} is not found; using the built-in slots`)
  return file && { file, args: set.slice(1) }
}

/** `peers slot`'s arguments after the word `slot`: its flags, and the command's words after `--`. Without `--`, `--all` counts at any place. */
export function slotArgs(rest) {
  const at = rest.indexOf('--')
  const o = { all: false, fast: false, mem: null, words: [] }
  const flags = at < 0 ? rest : rest.slice(0, at)
  let i = 0
  for (; i < flags.length; i++) {
    if (flags[i] === '--all') o.all = true
    else if (flags[i] === '--fast') o.fast = true
    else if (flags[i] === '--mem') o.mem = flags[++i] ?? ''
    else if (at < 0) break
  }
  o.words = at < 0 ? rest.slice(i).filter(a => a !== '--all') : rest.slice(at + 1)
  o.all ||= at < 0 && rest.includes('--all')
  return o
}

export const runnerArgs = (runner, words, { all, fast, mem, key, label }) => [
  ...runner.args, ...(mem != null ? ['--mem', mem] : []), ...(fast ? ['--fast'] : []), ...(all ? ['--all'] : []),
  ...(key ? ['--key', key] : []), '--label', label, '--', ...words,
]
export const statusArgs = (runner, json) => [...(runner.args.at(-1) === 'run' ? runner.args.slice(0, -1) : runner.args), ...(json ? ['--json'] : [])]

/** Runs it beside this process: its exit code, or null when it could not start. A signal to peers goes on to it. */
export const viaRunner = (runner, args, { opts = {}, tap } = {}) =>
  new Promise(done => {
    const kid = spawn(runner.file, args, opts)
    if (kid.pid) tap?.(kid)
    const pass = ['SIGINT', 'SIGTERM', 'SIGHUP'].map(s => [s, () => kid.kill(s)])
    for (const [s, f] of pass) process.on(s, f)
    const end = code => {
      for (const [s, f] of pass) process.off(s, f)
      done(code)
    }
    kid.on('error', () => end(null))
    kid.on('close', code => end(code ?? 1))
  })

/** This process becomes it, so no node stays beside a job that waits or runs. Older node, or Windows: beside it. */
export async function becomeRunner(runner, args, cwd) {
  if (process.execve) {
    try {
      process.chdir(cwd)
      process.execve(runner.file, [runner.file, ...args], process.env)
    } catch {} // Windows has none
  }
  return await viaRunner(runner, args, { opts: { stdio: 'inherit', cwd } })
}
