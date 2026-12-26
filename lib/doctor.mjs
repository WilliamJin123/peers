// `peers doctor`: what this machine runs against what is installed, one line per check. Exit 1 when a check fails.
// Each check reads only; it changes nothing.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { MODS, SESSIONS, downName } from './core.mjs'
import { CONTRACT, OLD_KEYS, boardOf, customOf, gaps, statusesOf } from './board.mjs'
import { loginGit, shimState } from './git-shim.mjs'
import { configSync, downSync, gone } from './io.mjs'
import { homeOf } from './path.mjs'
import { platform } from './platform.mjs'
import { loaded, older, ping, supervision, VERSION } from './view.mjs'

const has = (cmd, args = ['--version']) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 15_000 }).trim().split('\n')[0]
  } catch {
    return null
  }
}

// The newest peers in Claude Code's plugin cache.
const newest = home => {
  try {
    return readdirSync(join(home, '.claude', 'plugins', 'cache', 'wrenautomation', 'peers'))
      .filter(v => /^\d+\.\d+\.\d+$/.test(v))
      .reduce((a, v) => (!a || older(a, v) ? v : a), '')
  } catch {
    return ''
  }
}

// The version the shim runs: the version folder in its link's target or its script's text.
const shimVersion = home => {
  const s = platform(process.platform).shims(homeOf(home), '')
  try {
    const target = s.links.length ? realpathSync(s.links[0][1]) : readFileSync(s.files[0][0], 'utf8')
    return /[\\/](\d+\.\d+\.\d+)[\\/]bin[\\/]peers\.mjs/.exec(target)?.[1] ?? '?'
  } catch {
    return null
  }
}

export const doctor = async () => {
  const home = homedir()
  const out = []
  const line = (ok, name, text) => out.push({ ok, text: `${ok === true ? 'ok  ' : ok === false ? 'FAIL' : 'warn'} ${name}: ${text}` })

  const node = process.versions.node
  line(+node.split('.')[0] >= 20, 'node', `${node}${+node.split('.')[0] >= 20 ? '' : ' (needs 20 or newer)'}`)
  const git = has('git')
  line(!!git, 'git', git ?? 'not on PATH')

  const top = newest(home)
  line(!top || !older(VERSION, top), 'peers', top && older(VERSION, top) ? `this is ${VERSION}, ${top} is installed: restart Claude Code` : VERSION)

  const shim = shimVersion(home)
  const bin = join(home, '.local', 'bin')
  const onPath = (process.env.PATH ?? '').split(delimiter).some(d => d && homeOf(d).replace(/\/$/, '') === homeOf(bin))
  if (shim === null) line(false, 'shim', `none in ${bin}: start a Claude Code session to write it`)
  else line(shim === VERSION || shim === '?', 'shim', `${bin} runs ${shim}${shim !== VERSION && shim !== '?' ? `, not ${VERSION}: start a Claude Code session to rewrite it` : ''}`)
  line(onPath || null, 'PATH', onPath ? `has ${bin}` : `lacks ${bin}: add it`)
  // The git shim: on only while a login shell still runs it first (PATH changes after the install).
  const gs = shimState(home)
  if (gs?.on) {
    const first = loginGit()
    line(first === gs.path || null, 'git shim', first === gs.path ? `on (${gs.path})` : `on, but a login shell runs ${first || 'no git'}: peers shim --install`)
  } else line(null, 'git shim', 'off: the Bash guard reads git commands as text (peers shim --install)')

  // Each open session's loaded mod: one older than the install runs old code until it restarts.
  const json = p => {
    try {
      return JSON.parse(readFileSync(p, 'utf8'))
    } catch {
      return null
    }
  }
  const procs = (() => {
    try {
      return readdirSync(SESSIONS(home)).filter(f => /^\d+\.json$/.test(f)).map(f => json(join(SESSIONS(home), f))).filter(s => s?.sessionId && !gone(JSON.stringify(s)))
    } catch {
      return []
    }
  })()
  const stale = []
  for (const s of procs) {
    const m = json(join(MODS(home), `${s.pid}.json`))
    // A file older than the process is a pid reused: that process's mod wrote none (loaded before 0.18.3).
    const v = m && m.at >= (s.startedAt ?? 0) ? m.version : null
    if (!v || (top && older(v, top))) stale.push(`${s.name ?? s.sessionId.slice(0, 8)} (${v ?? 'before 0.18.3'})`)
  }
  if (procs.length)
    line(stale.length ? null : true, 'sessions', stale.length ? `${stale.length} of ${procs.length} run an old mod: ${stale.join(', ')}. Restart each: exit, then claude --resume` : `${procs.length} open, all on ${top || VERSION}`)

  // WA-1584: a mod Claude Code unloaded stops its beat; that session's edits reach no ledger.
  const down = downSync(home)
  if (down.length)
    line(false, 'mods', `${down.map(d => `${downName(d)} (pid ${d.pid}) since ${new Date(d.since).toTimeString().slice(0, 5)}`).join(', ')}: mod down, edits unrecorded. In that session: /reload-plugins, or exit and claude --resume`)

  const p = await ping()
  if (!p) line(true, 'server', 'not running (the pane, the TUI and peers view start it)')
  else if (p.old) line(false, 'server', 'from before 0.16.7: stop it once by hand (README, After an update)')
  else line(!older(p.version, VERSION), 'server', `${p.version}, pid ${p.pid}${p.keep ? ', supervised' : ''}${older(p.version, VERSION) ? `: older than ${VERSION}; the next pane, TUI or peers view replaces it` : ''}`)

  const s = supervision()
  const file = existsSync(s.sv.path(s.c))
  if (!file) line(true, 'supervisor', `${s.sv.name}: not installed (peers view --install)`)
  else line(loaded(s) || null, 'supervisor', `${s.sv.name}: ${loaded(s) ? 'runs the server' : 'installed, not running: peers view --install'}; log ${s.c.log}`)

  const cfg = configSync(home)
  const kind = cfg.board ?? 'backlog'
  if (kind === 'backlog') {
    const c = platform(process.platform).npmCommand('backlog', ['--version'])
    const r = spawnSync(c.cmd, c.args, { encoding: 'utf8', shell: c.shell, windowsHide: true, timeout: 15_000 })
    line(r.status === 0 || null, 'board', r.status === 0 ? `backlog ${r.stdout.trim()}` : 'backlog not on PATH (npm i -g backlog.md)')
  } else if (kind === 'jira' && cfg.jira?.via !== 'rest') {
    const v = has('acli', ['--version'])
    line(!!v, 'board', v ? `jira via acli ${v}` : 'jira via acli, but acli is not on PATH')
  } else if (kind === 'github') {
    const r = spawnSync('gh', ['auth', 'status'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 })
    const repo = cfg.github?.repo ?? 'the cwd repo'
    line(r.status === 0, 'board', r.error?.code === 'ENOENT' ? 'github, but gh is not on PATH' : r.status === 0 ? `github via gh, issues of ${repo}` : 'github via gh, not signed in: gh auth login')
  } else if (kind === 'jira') line(true, 'board', 'jira via REST')
  else {
    // A custom module: the methods it leaves out, against the Board contract.
    try {
      const g = gaps(await customOf(cfg, join(home, '.claude', 'peers')))
      const bad = [...g.missing, ...g.half]
      if (bad.length) line(false, 'board', `${kind} lacks ${bad.join(', ')}${g.half.length ? ` (a sweep needs ${CONTRACT.sweep.join(', ')})` : ''}: see Board in peers types/index.d.ts`)
      else line(g.sweeps || null, 'board', `${kind}${g.sweeps ? '' : `: no sweep (${CONTRACT.sweep.join(', ')}), so a dead session's task stays In Progress`}${g.given.length ? `; defaults for ${g.given.join(', ')}` : ''}`)
    } catch (e) {
      line(false, 'board', `${kind} does not load: ${e.message}`)
    }
  }
  // Status names: each one the config uses must be on the board, or claim and close fail mid-way.
  const old = OLD_KEYS(cfg)
  if (old.length) line(false, 'statuses', `${old.join(', ')}: gone since 0.38.0; set "statuses": { ready, doing, done, waiting, testing } instead`)
  const st = statusesOf(cfg)
  // GitHub: ready and done are open and closed; the doing label is made on the first claim.
  const want = kind === 'github' ? [st.waiting, st.testing].filter(Boolean) : Object.values(st).filter(Boolean)
  try {
    const b = await boardOf(cfg, join(home, '.claude', 'peers'))
    const names = b.names ? await b.names() : null
    if (!names) line(null, 'statuses', `${want.join(', ') || 'none'} (unchecked: the board cannot list its names)`)
    else {
      const miss = want.filter(n => !names.some(x => x.toLowerCase() === n.toLowerCase()))
      line(!miss.length, 'statuses', miss.length ? `not on the board: ${miss.join(', ')} (it has ${names.join(', ')})` : `${want.join(', ') || 'none'}: on the board${st.waiting ? '' : '; no waiting column set'}`)
    }
  } catch (e) {
    line(null, 'statuses', `unchecked: ${e.message}`)
  }

  for (const o of out) console.log(o.text)
  return out.some(o => o.ok === false) ? 1 : 0
}
