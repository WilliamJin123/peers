// Bash commands that can wreck a peer's uncommitted files: whole-tree staging,
// discards (stash, reset --hard, checkout/restore, clean), branch switches and
// formatters that write. Also the repo gate on the shared tree: a peer's break fails it (peers check instead). `scan` reads a command and returns each hit with the
// paths it targets; `targets: null` means the whole tree. The mod denies a hit
// only when a live peer has an uncommitted file among those paths.

export const HINT = {
  stage: 'Use `peers commit -m "..."` (your files only) or `git add -- <your files>`. A peer\'s file you must commit (its session is done): `peers take <file...>` first.',
  discard: 'Name only your own files (`git restore -- <file>`), or wait until they commit.',
  switch: 'A branch switch changes the files of every session in this checkout. Wait until they commit, or work in a worktree under ~/worktrees.',
  format: 'Run it on your files only, e.g. `pnpm biome check --write $(peers files)`.',
  gate: "The gate here builds the whole checkout, a peer's unfinished work too, so their break fails your run. Run `peers check`: the same gate on your files and their packages only. Gate args pass through: `peers check ui`.",
}

const WRITES = {
  biome: a => a.some(x => /^--(write|apply|apply-unsafe|fix)$/.test(x)),
  prettier: a => a.includes('--write') || a.includes('-w'),
  eslint: a => a.includes('--fix'),
  oxlint: a => a.includes('--fix'),
  stylelint: a => a.includes('--fix'),
  markdownlint: a => a.includes('--fix'),
  'markdownlint-cli2': a => a.includes('--fix'),
  ruff: a => (a[0] === 'format' && !a.includes('--check') && !a.includes('--diff')) || a.includes('--fix'),
  black: a => !a.includes('--check') && !a.includes('--diff'),
  dprint: a => a[0] === 'fmt',
  gofmt: a => a.includes('-w'),
  rustfmt: a => !a.includes('--check'),
}
const TOOL_WORDS = new Set(['check', 'format', 'lint', 'ci', 'fmt'])
// package.json scripts that rewrite the whole tree (wren and autobrowse: `lint:fix`).
const FIX_SCRIPT = /^(lint[:-]fix|format(:write)?|fmt|fix|check[:-]fix)$/
const LAUNCHERS = new Set(['pnpm', 'npm', 'yarn', 'bun', 'npx', 'bunx', 'turbo'])
const LAUNCH_WORDS = new Set(['exec', 'dlx', 'x', 'run', '-s', '--silent', '-y', '--yes', '-w', '--workspace-root'])
const STASH_SAFE = new Set(['list', 'show', 'pop', 'apply', 'drop', 'branch', 'clear', 'create', 'store'])
const PREFIX = new Set(['sudo', 'time', 'command', 'env', 'nice', 'nohup'])

const MINE = '__mine__'
// `$(mktemp -d)`: a new empty dir, so in no repo. Absolute, so it resolves outside every root.
const FRESH = '/__peers_mktemp__'
const OPAQUE = '__q__'

// Paths, or null for the whole tree. `$(peers files)` names only this session's files.
const pathsOf = tokens => {
  const t = tokens.filter(x => x !== MINE)
  if (t.length === 0) return tokens.length ? [] : null
  if (t.some(x => x === OPAQUE || x.includes('*') || x.includes('$') || x === ':/')) return null
  return t
}

const afterDashes = a => {
  const i = a.indexOf('--')
  return i < 0 ? null : a.slice(i + 1)
}

// Non-flag words, skipping the values of the given flags.
const words = (a, valued = []) => {
  const out = []
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--') break
    if (valued.includes(a[i])) i++
    else if (!a[i].startsWith('-')) out.push(a[i])
  }
  return out
}

const shortFlag = (a, ch) => a.some(x => /^-[A-Za-z]+$/.test(x) && x.includes(ch))

const git = a => {
  let dir
  let i = 0
  while (i < a.length && a[i].startsWith('-')) {
    if (a[i] === '-C') dir = a[i + 1]
    i += a[i] === '-C' || a[i] === '-c' ? 2 : 1
  }
  const sub = a[i]
  const r = a.slice(i + 1)
  // blind: a word the parser cannot read (a quote with `$(`, an unknown `$NAME`, a glob). With the shim on, git checks these at run time.
  const blind = [dir ?? '', ...r].some(x => x === OPAQUE || x.includes('$') || x.includes('*'))
  const hit = (rule, targets, extra = {}) => ({ rule, targets, dir, git: true, blind, ...extra })
  // a dry run writes nothing
  if (['add', 'rm', 'commit'].includes(sub) && r.some(x => x === '--dry-run' || (sub !== 'commit' && /^-[A-Za-z]*n[A-Za-z]*$/.test(x)))) return null
  switch (sub) {
    case 'add': {
      // -A / -u stage the whole tree only with no pathspec; with one, just those paths
      const flags = r.includes('--') ? r.slice(0, r.indexOf('--')) : r
      if (flags.some(x => x.startsWith('--pathspec-from-file'))) return hit('stage', null)
      const all = flags.some(x => x === '--all' || x === '--update') || shortFlag(flags, 'A') || shortFlag(flags, 'u')
      const p = afterDashes(r) ?? words(r, ['--chmod'])
      return p.length ? hit('stage', pathsOf(p)) : all ? hit('stage', null) : null
    }
    case 'commit': {
      if (r.includes('--all') || r.some(x => /^-[A-Za-z]*a[A-Za-z]*$/.test(x))) return hit('stage', null)
      const p = afterDashes(r)
      return p?.length ? hit('stage', pathsOf(p)) : null
    }
    case 'stash': {
      if (STASH_SAFE.has(r[0])) return null
      const p = afterDashes(r)
      return hit('discard', p?.length ? pathsOf(p) : null)
    }
    case 'reset':
      return r.some(x => ['--hard', '--merge', '--keep'].includes(x)) ? hit('discard', null) : null
    case 'clean':
      if (r.includes('-n') || r.includes('--dry-run') || !(r.includes('--force') || shortFlag(r, 'f'))) return null
      return hit('discard', pathsOf(words(r, ['-e', '--exclude'])))
    case 'restore': {
      const staged = r.includes('--staged') || r.includes('-S')
      if (staged && !(r.includes('--worktree') || r.includes('-W'))) return null
      const p = afterDashes(r) ?? words(r, ['-s', '--source'])
      return p.length ? hit('discard', pathsOf(p)) : null
    }
    case 'checkout': {
      if (r.includes('-f') || r.includes('--force')) return hit('discard', null)
      const p = afterDashes(r)
      if (p) return hit('discard', pathsOf(p))
      if (r.includes('-b')) return null
      const w = words(r, ['-B', '--orphan'])
      if (!w.length) return null
      // `git checkout X`: a path if X exists in the tree, else a branch. The mod checks.
      return hit('discard', pathsOf(w), { branchy: w[0] })
    }
    case 'switch':
      if (r.includes('-c') || r.includes('--create')) return null
      return hit(r.includes('-f') || r.includes('--discard-changes') ? 'discard' : 'switch', null)
    case 'rm':
      return hit('discard', pathsOf(afterDashes(r) ?? words(r)))
    default:
      return null
  }
}

// The shim's check: git's own argv, after the shell expanded it (no quotes, no `$`, no `cd` to guess).
export const gitHit = argv => git(argv)

// stdin in, stdout out (`--stdin-file-path`, `--stdin-filepath`, `--stdin`): no file is written, the path only names the language.
const STDIN = /^--stdin(-|=|$)/
const formatter = (name, a) => {
  const writes = WRITES[name]
  if (!writes || !writes(a) || a.some(x => STDIN.test(x))) return null
  return { rule: 'format', targets: pathsOf(a.filter(x => !x.startsWith('-') && !TOOL_WORDS.has(x) && !/^\d+$/.test(x))) }
}

// scripts/gates.sh, run or through bash/sh: dir = its folder, inside the repo it checks.
const GATE = /(^|\/)gates\.sh$/
const gate = p => ({ rule: 'gate', targets: null, dir: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.' })

const segment = t => {
  while (t.length && (PREFIX.has(t[0]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0]))) t = t.slice(1)
  if (!t.length) return null
  const base = t[0].slice(t[0].lastIndexOf('/') + 1)
  if (GATE.test(t[0])) return gate(t[0])
  if ((base === 'bash' || base === 'sh') && t[1] && GATE.test(t[1])) return gate(t[1])
  if (base === 'git') return git(t.slice(1))
  if (base === 'cargo' && t[1] === 'fmt') return t.includes('--check') ? null : { rule: 'format', targets: null }
  if (WRITES[base]) return formatter(base, t.slice(1))
  if (LAUNCHERS.has(base)) {
    let i = 1
    while (i < t.length && LAUNCH_WORDS.has(t[i])) i++
    const name = t[i]
    if (!name) return null
    if (WRITES[name]) return formatter(name, t.slice(i + 1))
    if (base !== 'npx' && base !== 'bunx' && FIX_SCRIPT.test(name)) return { rule: 'format', targets: null }
    // `pnpm gates`, `pnpm gates:changed`: the same gate
    if (base !== 'npx' && base !== 'bunx' && /^gates(:|$)/.test(name)) return { rule: 'gate', targets: null }
  }
  return null
}

/**
 * @typedef {{ rule: 'stage' | 'discard' | 'switch' | 'format' | 'gate', targets: string[] | null, dir?: string, branchy?: string, cwd?: string }} Hit
 * @param {string} cmd
 * @returns {Hit[]}
 */
export const scan = cmd => {
  // quoted strings: prose, never split into commands. A plain literal stays one word (backlog paths have spaces); `$(`/backtick → opaque
  const lits = []
  const text = cmd
    .replace(/\$\(\s*peers\s+files\s*\)/g, ` ${MINE} `)
    .replace(/\$\(\s*mktemp\b[^)`"']*\)/g, FRESH)
    .replace(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?\n\s*\1\s*(?=\n|$)/g, ' ')
    .replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'|`[^`]*`/g, (m, dq, sq) => {
      // "$SP/x": a literal while its only `$` are plain names (expanded below); `$(`, a backtick or `\` stay opaque
      const lit = sq ?? (dq !== undefined && !/`|\\|\$[^A-Za-z_{]|\$\{[^}]*[^\w}]/.test(dq) ? dq : null)
      return lit === null ? ` ${OPAQUE} ` : `__lit${lits.push({ v: lit, dq: sq === undefined }) - 1}__`
    })
  // Names this command sets (`SP=/x; cd $SP/y`): their literal values. Single quotes never expand.
  const vars = { HOME: '~' }
  const exp = x => x.replace(/\$(?:\{(\w+)\}|(\w+))/g, (m, a, b) => vars[a ?? b] ?? m)
  const unq = x => exp(x).replace(/__lit(\d+)__/g, (_, i) => (lits[+i].dq ? exp(lits[+i].v) : lits[+i].v))
  const hits = []
  let cwd
  for (const seg of text.split(/&&|\|\||[;&|\n()]/)) {
    const raw = seg.trim().split(/\s+/).filter(Boolean)
    const t = raw.map(unq)
    const sets = (t[0] === 'export' || t[0] === 'local' || t[0] === 'declare' ? t.slice(1) : t).filter(x => !x.startsWith('-'))
    if (sets.length && sets.every(x => /^[A-Za-z_]\w*=/.test(x))) {
      for (const x of sets) vars[x.slice(0, x.indexOf('='))] = x.slice(x.indexOf('=') + 1)
      continue
    }
    if (t[0] === 'cd') {
      cwd = t[1]
      continue
    }
    const h = segment(t)
    if (h) hits.push({ ...h, cwd })
  }
  return hits
}

// Programs that write no work-tree file. git: subcommands that touch only .git.
const READ = new Set('cat head tail ls grep rg egrep fgrep wc echo printf pwd which type stat file du df date sleep true false test [ jq diff cmp sort uniq cut tr basename dirname realpath readlink ps pgrep lsof uptime whoami hostname tree export set : column nl od xxd shasum md5 sha256sum'.split(' '))
const READ_GIT = new Set('log show status diff fetch ls-tree ls-files ls-remote rev-parse rev-list blame grep describe cat-file merge-base shortlog reflog whatchanged for-each-ref show-ref name-rev count-objects var help version'.split(' '))
const READ_PEERS = new Set('status diff ls log files ready doctor'.split(' '))
const readSeg = t => {
  while (t.length && (PREFIX.has(t[0]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0]))) t = t.slice(1)
  if (!t.length || t[0] === 'cd') return true
  const base = t[0].slice(t[0].lastIndexOf('/') + 1)
  const a = t.slice(1)
  if (base === 'git') {
    let i = 0
    while (i < a.length && a[i].startsWith('-')) i += a[i] === '-C' || a[i] === '-c' ? 2 : 1
    return READ_GIT.has(a[i]) && !(a[i] === 'diff' && a.some(x => x === '--output' || x.startsWith('--output=')))
  }
  if (base === 'gh') return !a.some(x => ['checkout', 'clone', 'download', '--output', '-O'].includes(x))
  if (base === 'peers') return READ_PEERS.has(a[0])
  if (base === 'sed') return !a.some(x => /^(-[A-Za-z]*i|--in-place)/.test(x))
  if (base === 'find') return !a.some(x => /^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/.test(x))
  return READ.has(base)
}
// A command that writes no work-tree file: every program is a reader, output goes nowhere but /dev/null or a stream.
export const readOnly = cmd => {
  const text = cmd
    .replace(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?\n\s*\1\s*(?=\n|$)/g, ' ')
    .replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, ` ${OPAQUE} `)
  if (/`/.test(text)) return false
  const out = text.replace(/\d*>&\d+|&>\s*\/dev\/null|\d*>>?\s*\/dev\/null/g, ' ')
  if (/>/.test(out) || /<\(|>\(/.test(text)) return false
  return !!cmd.trim() && out.split(/&&|\|\||[;&|\n()]/).every(seg => readSeg(seg.replace(/^\s*\$/, '').trim().split(/\s+/).filter(Boolean)))
}
