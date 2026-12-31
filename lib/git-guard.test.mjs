// node lib/git-guard.test.mjs — bin/git-guard.mjs, the git shim's check, run on real temp repos.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { slash } from './path.mjs'

const tmp = slash(realpathSync.native(mkdtempSync(`${tmpdir()}/peers-git-guard-`)), process.platform === 'win32')
const home = `${tmp}/home`
const root = `${tmp}/repo`
const GUARD = fileURLToPath(new URL('../bin/git-guard.mjs', import.meta.url))
mkdirSync(`${root}/sub`, { recursive: true })
const git = (...a) => execFileSync('git', ['-C', root, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf8' }).trim()
const commit = f => (writeFileSync(`${root}/${f}`, `${f} line\n`), git('add', f), git('commit', '-qm', f), git('rev-parse', 'HEAD'))
const ledger = (session, commits, files = {}, more = {}) => {
  const dir = `${home}/.claude/peers/${encodeURIComponent(root)}`
  mkdirSync(dir, { recursive: true })
  const now = Date.now()
  writeFileSync(`${dir}/${session}.json`, JSON.stringify({ v: 1, session, root, started: now, updated: now, files, commits: commits.map(sha => ({ sha, at: now, files: [] })), ...more }))
}
const guard = (args, cwd = root) => {
  const r = spawnSync(process.execPath, [GUARD, '--', ...args], { cwd, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, PEERS_SESSION: 'mine-1' } })
  return { blocked: r.status === 3, text: r.stderr }
}
let bad = 0
const check = (name, ok, got) => {
  if (!ok) bad++
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : JSON.stringify(got))
}
const blocks = (name, args, want, cwd) => {
  const g = guard(args, cwd)
  check(`blocked: ${name}`, g.blocked && want.every(w => g.text.includes(w)), g)
}
const passes = (name, args, cwd) => {
  const g = guard(args, cwd)
  check(`passes: ${name}`, !g.blocked && g.text === '', g)
}

git('init', '-q')
const base = commit('base.txt')
const theirs = commit('theirs.txt')
const mine1 = commit('mine1.txt')
commit('plain.txt') // in no ledger: a person's, or a raw `git commit`
const mine2 = commit('mine2.txt')
ledger('mine-1', [mine1, mine2])
ledger('peer-2', [theirs])

// A reset that drops a peer's commit from HEAD
const who = ['cc-peer', theirs.slice(0, 7), 'did not run', 'git revert']
blocks('reset --soft past a peer commit', ['reset', '--soft', 'HEAD~4'], who)
blocks('reset --mixed <sha>', ['reset', '--mixed', base], who)
blocks('reset <sha>, the mode after it', ['reset', base, '-q'], who)
blocks('reset --hard <sha>', ['reset', '--hard', base], who)
blocks('reset <sha> -- with no path', ['reset', base, '--'], who)
blocks('reset from a subfolder', ['reset', '--soft', base], who, `${root}/sub`)
blocks('git -C sub reset', ['-C', 'sub', 'reset', '--soft', base], who)
blocks('git -c, --namespace, -C sub reset', ['-c', 'a.b=c', '--namespace', 'n', '-C', 'sub', 'reset', '--soft', base], who)
blocks('git --git-dir x reset', ['--git-dir', `${root}/.git`, 'reset', '--soft', base], who)
passes('past my own commits', ['reset', '--soft', 'HEAD~3'])
passes('to the peer commit itself', ['reset', '--hard', theirs])
passes('reset', ['reset'])
passes('reset HEAD', ['reset', '-q', 'HEAD'])
passes('unstage a path', ['reset', 'mine1.txt'])
passes('a path from an old commit', ['reset', base, '--', 'mine1.txt'])
passes('a path from an old commit, no --', ['reset', base, 'mine1.txt'])
passes('a rev git does not know', ['reset', '--soft', 'nope'])

// The peer's commit is in the target too, under another sha: nothing is lost
git('checkout', '-qb', 'landed', base)
commit('other.txt')
git('cherry-pick', theirs)
git('checkout', '-q', '-')
passes('to a branch that has the same change', ['reset', '--hard', 'landed'])

// A closed session's commit is still not mine
ledger('peer-2', [theirs], {}, { ended: Date.now(), updated: Date.now() - 1000 })
blocks("past a closed session's commit", ['reset', '--soft', base], who)

// Paths of `git commit` with no `--`, and the pattern of `clean -e`
writeFileSync(`${root}/new.txt`, 'peer line here\n')
writeFileSync(`${root}/theirs.txt`, 'peer change here\n')
writeFileSync(`${root}/mine1.txt`, 'my change here\n')
const e = t => ({ first: 1, last: Date.now() + 1000, added: [t], removed: [] })
ledger('peer-2', [], { 'theirs.txt': e('peer change here'), 'new.txt': e('peer line here') })
blocks('commit -m wip <peer file>', ['commit', '-m', 'wip', 'theirs.txt'], ['theirs.txt (cc-peer)'])
blocks('commit . -m wip', ['commit', '.', '-m', 'wip'], ['theirs.txt'])
blocks('clean -fde <pattern>', ['clean', '-fde', 'node_modules'], ['new.txt'])
blocks('git --git-dir x add -A', ['--git-dir', `${root}/.git`, 'add', '-A'], ['theirs.txt'])
blocks('git --namespace n -C sub add -A', ['--namespace', 'n', '-C', root, 'add', '-A'], ['theirs.txt'], tmp)
blocks('rebase --autostash', ['rebase', '--autostash', base], ['theirs.txt (cc-peer)', 'did not run'])
blocks('git -c rebase.autoStash=true pull', ['-c', 'rebase.autoStash=true', 'pull', '--rebase'], ['theirs.txt (cc-peer)'])
passes('rebase with no autostash', ['rebase', base])
passes('commit <my file>', ['commit', 'mine1.txt', '-m', 'wip'])
passes('commit with a message that names a peer file', ['commit', '-qm', 'theirs.txt'])
passes('clean -fdn', ['clean', '-fdn'])

// The shim itself asks for these subcommands: an autostash through it does not run, with no peer file open it does.
if (process.platform !== 'win32') {
  const shim = `${tmp}/bin/git`
  mkdirSync(`${tmp}/bin`)
  writeFileSync(shim, readFileSync(new URL('./git-shim.sh', import.meta.url), 'utf8').replace('@GUARD@', GUARD), { mode: 0o755 })
  const env = { ...process.env, HOME: home, USERPROFILE: home, PEERS_SESSION: 'mine-1', PATH: `${tmp}/bin:${process.env.PATH}` }
  delete env.PEERS_SHIM_OFF
  delete env.PEERS_SHIMS
  for (const sub of ['merge', 'rebase', 'pull']) {
    const r = spawnSync(shim, [sub, '--autostash'], { cwd: root, encoding: 'utf8', env })
    check(`shim: ${sub} --autostash is blocked`, r.status === 1 && r.stderr.includes('theirs.txt (cc-peer)'), r)
  }
  ledger('peer-2', [])
  const r = spawnSync(shim, ['merge', '--autostash', 'HEAD'], { cwd: root, encoding: 'utf8', env })
  check('shim: with no open peer file it runs', r.status === 0, r)
}

rmSync(tmp, { recursive: true, force: true })
console.log(bad ? `${bad} failed` : 'all passed')
process.exit(bad ? 1 : 0)
