// `peers shim --install|--uninstall`: the git shim (lib/git-shim.sh) as `git` first on PATH, and its state in
// ~/.claude/peers/shim.json. `on` only when a login shell finds it first: the Bash guard then leaves git it cannot read to it.
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { platform } from './platform.mjs'

const MARK = 'peers git shim'
export const statePath = home => join(home, '.claude', 'peers', 'shim.json')
export const shimPath = home => join(home, '.local', 'bin', 'git')
const ours = p => existsSync(p) && readFileSync(p, 'utf8').includes(MARK)

// The git a login shell runs: the agent's Bash starts from the same profile.
export const loginGit = () => spawnSync(process.env.SHELL || '/bin/sh', ['-lc', 'command -v git'], { encoding: 'utf8', timeout: 15_000 }).stdout?.trim() ?? ''

export const shim = (home, remove, firstGit = loginGit) => {
  if (!platform(process.platform).gitShim) return { ok: false, text: 'the git shim is for macOS and Linux' }
  const p = shimPath(home)
  const state = statePath(home)
  mkdirSync(join(home, '.claude', 'peers'), { recursive: true })
  if (remove) {
    if (ours(p)) rmSync(p)
    writeFileSync(state, JSON.stringify({ on: false, at: Date.now() }))
    return { ok: true, text: `removed ${p}; the Bash guard reads git commands again` }
  }
  if (existsSync(p) && !ours(p)) return { ok: false, text: `${p} is not the peers shim: move it, then run this again` }
  mkdirSync(join(home, '.local', 'bin'), { recursive: true })
  const guard = fileURLToPath(new URL('../bin/git-guard.mjs', import.meta.url))
  const sh = readFileSync(new URL('./git-shim.sh', import.meta.url), 'utf8').replace('@GUARD@', guard.replace(/'/g, `'\\''`))
  writeFileSync(p, sh)
  chmodSync(p, 0o755)
  const first = firstGit()
  const on = first === p
  writeFileSync(state, JSON.stringify({ on, path: p, guard, at: Date.now() }))
  return on
    ? { ok: true, text: `git is ${p}: agent git commands are checked as they run` }
    : { ok: false, text: `wrote ${p}, but a login shell runs ${first || 'no git'}: put ${join(home, '.local', 'bin')} before it on PATH, then run this again` }
}

export const shimState = home => {
  try {
    return JSON.parse(readFileSync(statePath(home), 'utf8'))
  } catch {
    return null
  }
}
