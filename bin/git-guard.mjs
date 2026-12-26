#!/usr/bin/env node
// The git shim's check (lib/git-shim.sh): `git <risky sub>` in an agent session asks here first.
// Exit 3: blocked (the reason on stderr). Any other exit, the shim runs git. Fails open: a peers bug never stops git.
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { core, downSelfText, nameOf } from '../lib/core.mjs'
import { resetTo } from '../lib/guard.mjs'
import { findSession } from '../lib/hook.mjs'
import { downSync, nodeIo } from '../lib/io.mjs'
import { slash, winOf } from '../lib/path.mjs'

const argv = process.argv.slice(2)
if (argv[0] === '--') argv.shift()
process.env.PEERS_SHIM_OFF = '1' // our own git calls skip the shim

// A reset that takes another session's commit out of HEAD: the deny text, or null. Whose it is: the ledgers `peers commit`
// writes. A commit in none (a raw `git commit`, a person's) passes, and so does one whose same change is in the target.
const resetDeny = async (argv, dir, k, root, session) => {
  const to = resetTo(argv)
  if (!to) return null
  const run = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout?.trim()
  const sha = run('rev-parse', '-q', '--verify', '--end-of-options', `${to}^{commit}`)
  const gone = sha && run('rev-list', '--right-only', '--cherry-pick', `${sha}...HEAD`)
  if (!gone) return null
  const left = new Set(gone.split('\n'))
  for (const c of (await k.readJson(k.ownPath(root)))?.commits ?? []) left.delete(c.sha)
  const theirs = []
  for (const e of await nodeIo.list(k.ledgerDir(root)).catch(() => [])) {
    if (e.kind !== 'file' || !e.name.endsWith('.json') || e.name === `${session}.json`) continue
    const l = await k.readJson(`${k.ledgerDir(root)}/${e.name}`)
    for (const c of l?.commits ?? []) if (left.has(c.sha)) theirs.push({ sha: c.sha.slice(0, 7), who: nameOf(l) })
  }
  if (!theirs.length) return null
  const few = theirs.slice(0, 5).map(c => `${c.sha} (${c.who})`).join(', ') + (theirs.length > 5 ? ` and ${theirs.length - 5} more` : '')
  return `peers: blocked \`git ${argv.join(' ')}\`, it did not run. It takes commits of other sessions out of HEAD: ${few}. Reset no further back than your own commits after theirs, or undo one commit with \`git revert <sha>\`. Theirs must go too: ask that session, or the person, first.`
}

try {
  const home = homedir()
  const session = process.env.PEERS_SESSION || process.env.CLAUDE_CODE_SESSION_ID || findSession(home)
  if (!session) process.exit(0) // not an agent: a person's git is theirs
  const self = downSync(home).find(d => d.session === session)
  if (self) process.stderr.write(`${downSelfText(self)}\n`)
  // -C dirs compose, as git reads them
  let dir = process.cwd()
  for (let i = 0; i < argv.length && argv[i].startsWith('-'); i += argv[i] === '-C' || argv[i] === '-c' ? 2 : 1) if (argv[i] === '-C') dir = resolve(dir, argv[i + 1])
  const top = spawnSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout?.trim()
  if (!top) process.exit(0) // not a repo: git says so itself
  const win = winOf(home)
  const k = core({ home, session })(nodeIo)
  const snap = await k.before([slash(top, win)])
  // -C is applied above: the hit resolves from the dir git runs in
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '-C') i++
    else rest.push(argv[i])
  }
  const d = (await k.guardGit(rest, slash(dir, win), snap)) ?? (await resetDeny(rest, dir, k, slash(top, win), session))
  if (d) {
    process.stderr.write(`${d}\n`)
    process.exit(3)
  }
} catch (e) {
  process.stderr.write(`peers git shim: check failed, git runs unchecked (${e?.message ?? e})\n`)
}
process.exit(0)
