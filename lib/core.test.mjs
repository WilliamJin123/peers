// node lib/core.test.mjs — lib/core.mjs and the agent hooks (lib/hook.mjs) against real temp repos.
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { compact, core, DOWN_MS, downOf, downText, holding, isLive, LEDGER_CAP, LOOSE_BODIES, SNAPSHOT_MAX, LEDGER_PRUNE, nameOf, peerLinesLost, runningOf } from './core.mjs'
import { handle, install, reap, setState } from './hook.mjs'
import { namesSync, nodeIo, statusSync } from './io.mjs'
import { delta, editDelta } from './lines.mjs'
import { isAbs, slash, winOf } from './path.mjs'
import { pick, terms } from './rows.mjs'

// One spelling on Windows too: core keys ledgers by git's root, `C:/x` with long names (native expands `RUNNER~1`).
const tmp = slash(realpathSync.native(mkdtempSync(`${tmpdir()}/peers-core-`)), process.platform === 'win32')
const home = `${tmp}/home`
const root = `${tmp}/repo`
const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' })
mkdirSync(root, { recursive: true })
git('init', '-q')
writeFileSync(`${root}/a.txt`, 'first line here\nsecond line here\n')
writeFileSync(`${root}/b.txt`, 'bee line one\n')
git('add', '.')
git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init')

const ledger = s => JSON.parse(readFileSync(`${home}/.claude/peers/${encodeURIComponent(root)}/${s}.json`, 'utf8'))
const peer = (session, files) => {
  const now = Date.now()
  const path = `${home}/.claude/peers/${encodeURIComponent(root)}/${session}.json`
  mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true })
  writeFileSync(path, JSON.stringify({ v: 1, session, root, started: now, updated: now, files, commits: [] }))
}
const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])

// Claude Code's path: the mod binds core to `$`; here to node.
const c = core({ home, session: 'claude-1' })
const k = c(nodeIo)

await k.record(root, ['a.txt'], new Map([['a.txt', delta('first line here\n', 'first line changed\n')]]), 'Change the first line')
const l1 = ledger('claude-1')
check('Edit: lines added and removed', [l1.files['a.txt'].added, l1.files['a.txt'].removed], [['first line changed'], ['first line here']])
check('Edit: the title', l1.files['a.txt'].edits[0].t, 'Change the first line')
check('Claude session name', nameOf(l1), 'cc-clau')

// A command edits a file that was already dirty: the delta is the command's lines only.
writeFileSync(`${root}/a.txt`, 'first line changed\nsecond line here\n')
let snap = await k.before([root])
snap.at = Date.now()
appendFileSync(`${root}/a.txt`, 'third line by bash\n')
check('Bash on a dirty file: no peer hit', await k.after(snap, 'Append a line'), [])
check('Bash on a dirty file: its line only', ledger('claude-1').files['a.txt'].added, ['first line changed', 'third line by bash'])

check('openFiles: the dirty paths', [...(await k.openFiles(root))].sort(), ['a.txt'])

// WA-933: a Write into a folder that does not exist yet still finds the repo, and an Edit after it too.
{
  const kn = core({ home, session: 'claude-new' })(nodeIo)
  check('new folder: the repo from its parent', await kn.locate(`${root}/map/system/w.c4`), { root, rel: 'map/system/w.c4' })
  mkdirSync(`${root}/map/system`, { recursive: true })
  check('new folder: found again once made', (await kn.locate(`${root}/map/system/w.c4`))?.rel, 'map/system/w.c4')
  check('outside a repo: none', await kn.locate(`${tmp}/elsewhere/x.md`), null)
  rmSync(`${root}/map`, { recursive: true, force: true })
}

// A command makes a clean file dirty: the delta is against HEAD.
snap = await k.before([root])
snap.at = Date.now()
writeFileSync(`${root}/b.txt`, 'bee line one\nbee line two\n')
await k.after(snap)
check('Bash on a clean file: delta against HEAD', ledger('claude-1').files['b.txt'].added, ['bee line two'])

// A command makes a new file: every line added.
snap = await k.before([root])
snap.at = Date.now()
writeFileSync(`${root}/n.txt`, 'new by bash\n')
await k.after(snap)
check('Bash new file: its lines', ledger('claude-1').files['n.txt'].added, ['new by bash'])
rmSync(`${root}/n.txt`)

// A peer's uncommitted file: staging it all is denied, a status is not.
writeFileSync(`${root}/c.txt`, 'peer line here\n')
peer('peer-2', { 'c.txt': { first: 1, last: Date.now() - 10_000, added: ['peer line here'], removed: [] } })
snap = await k.before([root])
check('guard: git add -A reaches the peer file', /c\.txt \(cc-peer\)/.test((await k.guard('git add -A', root, snap)) ?? ''), true)
check('guard: git status passes', await k.guard('git status', root, snap), null)
check('guard: git add of our own file passes', await k.guard('git add a.txt', root, snap), null)
check('guard: git add -A after cd to a fresh dir passes', await k.guard('D=$(mktemp -d); cd "$D" && git init -q && git add -A', root, snap), null)
check('guard: git add -A after cd to a named outside dir passes', await k.guard(`SP=${tmp}/elsewhere; cd "$SP/hooktest" && git init -q && git add -A`, root, snap), null)
check('guard: git add -A after cd to an unknown dir blocks', /c\.txt/.test((await k.guard('cd "$NOPE/x" && git add -A', root, snap)) ?? ''), true)
check('guard: git add -A after cd back into the repo blocks', /c\.txt/.test((await k.guard(`R=${root}; cd $R && git add -A`, root, snap)) ?? ''), true)
check('guard: biome on stdin passes', await k.guard('printf x | biome check --write --stdin-file-path=c.txt', root, snap), null)
check('guard: biome --write on the tree blocks', /c\.txt/.test((await k.guard('biome check --write', root, snap)) ?? ''), true)
check('guardGit: real argv add -A blocks', /did not run.*c\.txt/.test((await k.guardGit(['add', '-A'], root, snap)) ?? ''), true)
check('guardGit: real argv add of my file passes', await k.guardGit(['add', 'a.txt'], root, snap), null)
check('guardGit: status passes', await k.guardGit(['status'], root, snap), null)
check('guardGit: add -A -- my file passes', await k.guardGit(['add', '-A', '--', 'a.txt'], root, snap), null)
check('guardGit: add -A -- . blocks', /c\.txt/.test((await k.guardGit(['add', '-A', '--', '.'], root, snap)) ?? ''), true)
mkdirSync(`${root}/sub`, { recursive: true })
check('guardGit: add -A -- .. from a subdir blocks', /c\.txt/.test((await k.guardGit(['add', '-A', '--', '..'], `${root}/sub`, snap)) ?? ''), true)
check('guardGit: add -A -- c.txt from a subdir is sub/c.txt: passes', await k.guardGit(['add', '-A', '--', 'c.txt'], `${root}/sub`, snap), null)
mkdirSync(`${home}/.claude/peers`, { recursive: true })
writeFileSync(`${home}/.claude/peers/shim.json`, JSON.stringify({ on: true }))
check('shim on: a blind git hit is left to it', await k.guard('git add -- "$F"', root, snap), null)
check('shim on: a clear git hit still blocks', /c\.txt/.test((await k.guard('git add -A', root, snap)) ?? ''), true)
check('shim on: formatters still block', /c\.txt/.test((await k.guard('biome check --write', root, snap)) ?? ''), true)
rmSync(`${home}/.claude/peers/shim.json`)
check('shim off: a blind git hit blocks', /c\.txt/.test((await k.guard('git add -- "$F"', root, snap)) ?? ''), true)
if (process.platform !== 'win32') {
  const { shim } = await import('./git-shim.mjs')
  const sh = shim(home, false, () => `${home}/.local/bin/git`)
  check('shim install: on', [sh.ok, JSON.parse(readFileSync(`${home}/.claude/peers/shim.json`, 'utf8')).on], [true, true])
  const PATH = `${home}/.local/bin:${process.env.PATH}`
  const run = (args, extra = {}) => spawnSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, PATH, HOME: home, PEERS_SESSION: 'claude-1', PEERS_SHIM_OFF: '', ...extra } })
  const blocked = run(['add', '-A'])
  check('shim: git add -A blocked as it runs', [blocked.status, /peers: blocked `git add -A`.*c\.txt/.test(blocked.stderr), execFileSync('git', ['-C', root, 'diff', '--cached', '--name-only'], { encoding: 'utf8' }).includes('c.txt')], [1, true, false])
  check('shim: a global option with a value hides no subcommand', run(['--attr-source', 'HEAD', 'add', '-A']).status, 1)
  check('shim: git status runs', run(['status', '--short']).status, 0)
  check('shim: no agent session, git runs', run(['add', '-n', '-A'], { PEERS_SESSION: '', CLAUDE_CODE_SESSION_ID: '' }).status, 0)
  check('shim: PEERS_SHIM_OFF, git runs', run(['add', '-n', '-A'], { PEERS_SHIM_OFF: '1' }).status, 0)
  const other = `${tmp}/shim-fresh`
  mkdirSync(other, { recursive: true })
  const fresh = spawnSync('sh', ['-c', `cd "$D" && git init -q && echo x > n.txt && git add -A && git diff --cached --name-only`], { encoding: 'utf8', env: { ...process.env, PATH, HOME: home, PEERS_SESSION: 'claude-1', PEERS_SHIM_OFF: '', D: other } })
  check('shim: git add -A in a fresh repo runs', [fresh.status, fresh.stdout.trim()], [0, 'n.txt'])
  // a wrapper ahead of the shim on PATH that calls it: the shim takes the git after itself, no loop
  const wrap = `${tmp}/wrapgit`
  mkdirSync(wrap, { recursive: true })
  writeFileSync(`${wrap}/git`, `#!/bin/sh\nexec "${home}/.local/bin/git" "$@"\n`, { mode: 0o755 })
  const w = spawnSync('git', ['--version'], { encoding: 'utf8', timeout: 10_000, env: { ...process.env, PATH: `${wrap}:${PATH}`, HOME: home } })
  check('shim: a wrapper before it on PATH does not loop', [w.status, /git version/.test(w.stdout)], [0, true])
  shim(home, true)
  check('shim uninstall: gone, off', [existsSync(`${home}/.local/bin/git`), JSON.parse(readFileSync(`${home}/.claude/peers/shim.json`, 'utf8')).on], [false, false])
  rmSync(`${home}/.claude/peers/shim.json`)
}

// A whole-file write that drops the peer's line is denied.
const deny = await k.writeDeny(root, 'c.txt', delta('peer line here\n', 'mine only now\n'))
check('Write deny: names the peer and the line', /cc-peer \(`peer line here`\)/.test(deny ?? ''), true)
check('Write keep: passes', await k.writeDeny(root, 'c.txt', delta('peer line here\n', 'peer line here\nmine too\n')), null)

// A command that changes the peer's file warns.
snap = await k.before([root])
snap.at = Date.now()
appendFileSync(`${root}/c.txt`, 'bash line in peer file\n')
check('Bash hit on a peer file: warned', await k.after(snap), ['c.txt (cc-peer)'])

// session end: the ledger stops counting as live.
k.roots.add(root)
await k.end()
check('end: ended set', typeof ledger('claude-1').ended, 'number')

// Codex: Bash pre and post, in two processes' worth of state.
const S = 'cdx-0001'
const cx = (ev, extra) => handle('codex', { hook_event_name: ev, session_id: S, cwd: root, tool_use_id: 't1', ...extra }, { home, pid: 0 })
check('codex start', (await cx('SessionStart', {})).out, {})
check('codex pre Bash', (await cx('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'echo codex line one >> b.txt' } })).out, {})
appendFileSync(`${root}/b.txt`, 'codex line one\n')
check('codex post Bash', (await cx('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'echo' }, tool_response: '' })).out, {})
const lc = ledger(`codex_${S}`)
check('codex: the line recorded', lc.files['b.txt'].added, ['codex line one'])
check('codex: agent and name', [lc.agent, nameOf(lc)], ['codex', 'codex-cdx-'])
const cd = await cx('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'git add -A' } })
check('codex: guard deny', cd.out.hookSpecificOutput?.permissionDecision, 'deny')
// apply_patch names its files: a clean file it edits is recorded.
git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'two')
const patch = '*** Begin Patch\n*** Update File: b.txt\n@@\n+patched in by codex\n*** End Patch\n'
await cx('PreToolUse', { tool_name: 'apply_patch', tool_use_id: 't2', tool_input: { command: patch } })
appendFileSync(`${root}/b.txt`, 'patched in by codex\n')
await cx('PostToolUse', { tool_name: 'apply_patch', tool_use_id: 't2', tool_input: { command: patch } })
check('codex apply_patch: recorded', ledger(`codex_${S}`).files['b.txt'].added.includes('patched in by codex'), true)
await cx('SessionEnd', {})
check('codex end: ended set', typeof ledger(`codex_${S}`).ended, 'number')

// Cursor: Write pre and post; a Write that drops a peer's line is denied.
const cu = (ev, extra) =>
  handle('cursor', { hook_event_name: ev, conversation_id: 'cur-0001', workspace_roots: [root], cwd: '', tool_use_id: 'u1', ...extra }, { home, pid: 0 })
const w = await cu('preToolUse', { tool_name: 'Write', tool_input: { file_path: `${root}/c.txt`, content: 'cursor only\n' } })
check('cursor: Write deny', [w.out.permission, /cc-peer/.test(w.out.agent_message)], ['deny', true])
await cu('preToolUse', { tool_name: 'Write', tool_input: { file_path: `${root}/d.txt`, content: 'cursor new file\n' } })
writeFileSync(`${root}/d.txt`, 'cursor new file\n')
await cu('postToolUse', { tool_name: 'Write', tool_input: { file_path: `${root}/d.txt` } })
check('cursor: new file recorded', ledger('cursor_cur-0001').files['d.txt'].added, ['cursor new file'])
check('cursor: Read is skipped', (await cu('preToolUse', { tool_name: 'Read', tool_input: { file_path: `${root}/a.txt` } })).out, {})
check('cursor: snapshot cleaned up', existsSync(`${home}/.claude/peers-run/snap/cursor_cur-0001-u1.json`), false)

// pi: in process, pi's tool names; the text before the call titles the edit; a write that drops a peer's line is blocked.
const pe = (ev, extra) => handle('pi', { hook_event_name: ev, session_id: 'pi-0001', cwd: root, tool_use_id: 'p1', ...extra }, { home, pid: 0 })
check('pi start', (await pe('start', {})).out, {})
await pe('pre', { tool_name: 'edit', tool_input: { path: 'e.txt', edits: [] }, title: 'Add the pi line.\n' })
writeFileSync(`${root}/e.txt`, 'pi edit line\n')
await pe('post', { tool_name: 'edit', tool_input: { path: 'e.txt' } })
const lp = ledger('pi_pi-0001')
check('pi: edit recorded', lp.files['e.txt'].added, ['pi edit line'])
check('pi: agent and name', [lp.agent, nameOf(lp)], ['pi', 'pi-pi-0'])
check('pi: title from the text before the call', JSON.stringify(lp).includes('Add the pi line'), true)
const pw = await pe('pre', { tool_name: 'write', tool_use_id: 'p2', tool_input: { path: `${root}/c.txt`, content: 'pi only\n' } })
check('pi: write block', [pw.out.block, /cc-peer/.test(pw.out.reason)], [true, true])
check('pi: guard block', (await pe('pre', { tool_name: 'bash', tool_use_id: 'p3', tool_input: { command: 'git add -A' } })).out.block, true)
check('pi: read skipped', (await pe('pre', { tool_name: 'read', tool_input: { path: 'a.txt' } })).out, {})
await pe('end', {})
check('pi end: ended set', typeof ledger('pi_pi-0001').ended, 'number')
check('pi: a clock id is named by its end', ['pi_01a29e11-74dd-7673-b98e-586163343c47', 'pi_01a2994c-db58-7599-aa03-e64fcc95f24f'].map(x => nameOf({ agent: 'pi', session: x })), ['pi-3c47', 'pi-f24f'])
await handle('pi', { hook_event_name: 'start', session_id: 'pi-0001', cwd: root, session_name: 'pi port' }, { home, pid: process.pid })
check('pi: its /name is its label', await core({ home, session: 'x' })(nodeIo).sessionLabel({ session: 'pi_pi-0001', agent: 'pi' }), 'pi port')
// In process, pi keeps a memory: what a peer did to a file since this session read it (Claude Code's read note).
{
  const mem = { seen: new Map(), told: new Map(), notes: new Map() }
  const pm = (ev, id, extra) => handle('pi', { hook_event_name: ev, session_id: 'pi-0002', cwd: root, tool_use_id: id, ...extra }, { home, pid: 0, mem })
  const rd = async id => {
    const x = { tool_name: 'read', tool_input: { path: 'c.txt' } }
    await pm('pre', id, x)
    return (await pm('post', id, x)).out
  }
  check('pi: a read says who edited it', /^peers: cc-peer edited it .* leave them\.$/.test((await rd('r1')).context ?? ''), true)
  check('pi: told once', await rd('r2'), {})
  const body = readFileSync(`${root}/c.txt`, 'utf8')
  const theirs = 'peer line here'
  const cut = { tool_name: 'edit', tool_input: { path: 'c.txt', edits: [{ oldText: theirs, newText: 'mine' }] } }
  await pm('pre', 'e1', cut)
  writeFileSync(`${root}/c.txt`, body.replace(theirs, 'mine'))
  check('pi: an edit that drops a peer line says so', /removed uncommitted lines of cc-peer/.test((await pm('post', 'e1', cut)).out.context ?? ''), true)
  writeFileSync(`${root}/c.txt`, body)
  // A crash: the mark's process is gone, so its ledger ends and the mark goes. A resume makes it live again.
  const dead = `${home}/.claude/peers-run/agents/999999.json`
  writeFileSync(dead, JSON.stringify({ session: 'pi_pi-0002', agent: 'pi', at: Date.now() }))
  await reap(home)
  check('pi: a crashed session ends', [typeof ledger('pi_pi-0002').ended, existsSync(dead)], ['number', false])
  await handle('pi', { hook_event_name: 'start', session_id: 'pi-0002', cwd: root, session_name: 'two' }, { home, pid: process.pid })
  check('pi: a resumed session is live', ledger('pi_pi-0002').ended, undefined)
  setState(home, process.pid, { status: 'busy', waitingFor: null })
  check('pi: its state and name for the views', [statusSync(home).get('pi_pi-0002').status, namesSync(home).get('pi_pi-0002')], ['busy', 'two'])
  rmSync(`${home}/.claude/peers-run/agents/${process.pid}.json`)
  await handle('pi', { hook_event_name: 'end', session_id: 'pi-0002', cwd: root }, { home, pid: 0 })
}
let piInstall = ''
try {
  install('pi', { home })
} catch (e) {
  piInstall = e.message
}
check('install pi: refused, names the extension', /pi\/index\.ts/.test(piInstall), true)

// install merges into an existing config, once, and uninstall takes only ours out.
mkdirSync(`${home}/.cursor`, { recursive: true })
writeFileSync(`${home}/.cursor/hooks.json`, JSON.stringify({ version: 1, hooks: { preToolUse: [{ command: 'theirs' }] } }))
install('cursor', { home })
install('cursor', { home })
const cfg = JSON.parse(readFileSync(`${home}/.cursor/hooks.json`, 'utf8'))
check('install: kept theirs, added ours once', cfg.hooks.preToolUse.map(h => h.command), ['theirs', process.platform === 'win32' ? `${home.replace(/\//g, '\\')}\\.local\\bin\\peers.cmd hook cursor` : `${home}/.local/bin/peers hook cursor`])
install('cursor', { home, remove: true })
check('uninstall: only theirs left', JSON.parse(readFileSync(`${home}/.cursor/hooks.json`, 'utf8')).hooks, { preToolUse: [{ command: 'theirs' }] })
install('codex', { home })
check('install codex: four events', Object.keys(JSON.parse(readFileSync(`${home}/.codex/hooks.json`, 'utf8')).hooks), ['SessionStart', 'PreToolUse', 'PostToolUse', 'SessionEnd'])

// What a session is on: its task's title (open or archived), else its transcript's title, the person's name first.
const board = `${tmp}/board/backlog`
mkdirSync(`${board}/tasks`, { recursive: true })
mkdirSync(`${board}/archive/tasks`, { recursive: true })
writeFileSync(`${board}/tasks/wa-1 - Ship-the-thing.md`, '')
writeFileSync(`${board}/archive/tasks/wa-2 - Old-work.md`, '')
const proj = `${home}/.claude/projects/-x`
mkdirSync(proj, { recursive: true })
writeFileSync(`${proj}/uuid-1.jsonl`, '{"type":"ai-title","aiTitle":"Made by \\"Claude\\""}\n{"type":"user"}\n')
writeFileSync(`${proj}/uuid-2.jsonl`, '{"type":"custom-title","customTitle":"mine"}\n{"type":"ai-title","aiTitle":"later"}\n')
const t = core({ home, session: 'x', backlog: `${tmp}/board` })(nodeIo)
check('title: open task', await t.sessionTitle({ session: 'uuid-1', ticket: 'WA-1' }), 'Ship the thing')
check('title: archived task', await t.sessionTitle({ session: 'uuid-1', ticket: 'wa-2' }), 'Old work')
check('title: the made title', await t.sessionTitle({ session: 'uuid-1' }), 'Made by "Claude"')
check('title: the person\'s name beats a later made one', await t.sessionTitle({ session: 'uuid-2' }), 'mine')
check('title: no transcript', await t.sessionTitle({ session: 'uuid-3' }), null)
check('title: other agents have none', await t.sessionTitle({ session: 'codex_uuid-1' }), null)

// Caches: a peer's ledger is parsed once per change; git status runs again only when the index, HEAD or a ledger moved.
{
  let runs = 0
  let reads = 0
  const ck = core({ home, session: 'claude-1' })({
    ...nodeIo,
    run: argv => (argv.includes('status') && runs++, nodeIo.run(argv, { timeoutMs: 10000 })),
    read: p => (p.includes('cache-peer') && reads++, nodeIo.read(p)),
  })
  peer('cache-peer', { 'a.txt': { first: 1, last: Date.now(), added: ['x'] } })
  await ck.peersOf(root)
  await ck.peersOf(root)
  check('cache: an unchanged ledger is parsed once', reads, 1)
  peer('cache-peer', { 'a.txt': { first: 1, last: Date.now(), added: ['x', 'y'] } })
  check('cache: a changed ledger is parsed again', (await ck.peersOf(root)).find(p => p.session === 'cache-peer').files['a.txt'].added, ['x', 'y'])
  await ck.openFiles(root, 's1')
  await ck.openFiles(root, 's1')
  check('cache: git status once for one sig', runs, 1)
  await ck.openFiles(root, 's2')
  check('cache: git status again for a new sig', runs, 2)
  // A session with no ledger here: the band's key (hooks/register.tsx) stays the same while nothing changed.
  let clock = Date.now()
  const nk = core({ home, session: 'no-ledger' })({ ...nodeIo, now: async () => clock++ })
  const [n1, n2] = [await nk.loadMine(root), await nk.loadMine(root)]
  check('cache: no ledger, the same key on each read', n1.updated, n2.updated)
  writeFileSync(`${root}/c.txt`, 'cee\n')
  git('add', 'c.txt')
  await ck.openFiles(root, 's2')
  check('cache: git status again when the index moved', runs, 3)
  git('rm', '-q', '--cached', 'c.txt')
  rmSync(`${root}/c.txt`)
  await ck.openFiles(root)
  check('cache: no sig, no cache', runs, 4)
  rmSync(`${home}/.claude/peers/${encodeURIComponent(root)}/cache-peer.json`)
}

// peers commit: a committed edit keeps its time and title, not its line keys.
{
  const ch = `${tmp}/ch`
  const cr = `${tmp}/crepo`
  const cg = (...a) => execFileSync('git', ['-C', cr, ...a], { encoding: 'utf8' })
  mkdirSync(cr, { recursive: true })
  cg('init', '-q')
  writeFileSync(`${cr}/f.txt`, 'one line\n')
  cg('add', '.')
  cg('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init')
  const rr = slash(realpathSync.native(cr), process.platform === 'win32')
  writeFileSync(`${cr}/f.txt`, 'one line\nan added line\n')
  const ck = core({ home: ch, session: 'cm-1' })(nodeIo)
  await ck.record(rr, ['f.txt'], new Map([['f.txt', delta('one line\n', 'one line\nan added line\n')]]), 'Add a line')
  execFileSync(process.execPath, [new URL('../bin/peers.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'commit', '-m', 'add'], {
    cwd: cr,
    env: { ...process.env, HOME: ch, USERPROFILE: ch, PEERS_SESSION: 'cm-1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
    stdio: 'pipe',
  })
  const cl = JSON.parse(readFileSync(`${ch}/.claude/peers/${encodeURIComponent(rr)}/cm-1.json`, 'utf8'))
  check('commit: the edit keeps its title and drops its keys', cl.files['f.txt'].edits.map(x => [x.t, x.k]), [['Add a line', []]])

  // WA-1067.10: a stale entry (no lines, older than a commit of the file) and a hunk no session recorded.
  const env = { ...process.env, HOME: ch, USERPROFILE: ch, PEERS_SESSION: 'cm-1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  const peersCli = (...a) => execFileSync(process.execPath, [new URL('../bin/peers.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), ...a], { cwd: cr, env, encoding: 'utf8', stdio: 'pipe' })
  const body = n => Array.from({ length: 30 }, (_, i) => `line ${i} of the stories`).join('\n') + '\n'
  writeFileSync(`${cr}/s.ts`, body())
  cg('add', '.')
  cg('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'stories')
  const ledgerPath = s => `${ch}/.claude/peers/${encodeURIComponent(rr)}/${s}.json`
  const mineL = JSON.parse(readFileSync(ledgerPath('cm-1'), 'utf8'))
  mineL.files['s.ts'] = { first: 1000, last: 1000, from: 1000, named: false, added: [], removed: [], edits: [] }
  writeFileSync(ledgerPath('cm-1'), JSON.stringify(mineL))
  const lines = body().split('\n')
  lines.splice(2, 0, 'import { peerThing } from "./peer.js";')
  lines.splice(25, 0, 'export const MapAll = tidy(story("/research/map"));', 'export const MapPicked = story("/research/map?at=1");')
  writeFileSync(`${cr}/s.ts`, lines.join('\n'))
  const now = Date.now()
  writeFileSync(ledgerPath('peer-x'), JSON.stringify({ v: 1, session: 'peer-x', agent: 'codex', root: rr, started: now, updated: now, commits: [], files: { 's.ts': { first: now, last: now, from: now, added: ['import { peerThing } from "./peer.js";'], removed: [] } } }))
  check('stale entry: not my file', peersCli('files').split('\n').filter(Boolean), [])
  writeFileSync(`${cr}/mine.txt`, 'mine to commit\n')
  await ck.record(rr, ['mine.txt'], new Map([['mine.txt', delta('', 'mine to commit\n')]]), 'Mine')
  peersCli('commit', '-m', 'mine')
  check('stale entry: the commit leaves the file', cg('show', '--name-only', '--format=', 'HEAD').trim(), 'mine.txt')
  // I hold the file now: my hunk goes, the peer's and the unrecorded one stay.
  const fresh = lines.slice()
  fresh.splice(12, 0, 'const mineInStories = 1;')
  writeFileSync(`${cr}/s.ts`, fresh.join('\n'))
  await ck.record(rr, ['s.ts'], new Map([['s.ts', delta(lines.join('\n'), fresh.join('\n'))]]), 'My line')
  const said = execFileSync(process.execPath, [new URL('../bin/peers.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'commit', '-m', 'mine in stories'], { cwd: cr, env, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
  const got = cg('show', '--format=', '-U0', 'HEAD', '--', 's.ts').split('\n').filter(x => /^\+[^+]/.test(x))
  check('unrecorded hunk: only my line goes', got, ['+const mineInStories = 1;'])
  check('diff --who: no one\'s hunk named', /## no one's/.test(peersCli('diff', '--who', 's.ts')), true)
  void said
  peersCli('drop', 's.ts')
  check('drop: the file leaves my ledger, stays gone', [JSON.parse(readFileSync(ledgerPath('cm-1'), 'utf8')).files['s.ts'], !!JSON.parse(readFileSync(ledgerPath('cm-1'), 'utf8')).files['mine.txt']], [undefined, true])
  // An own edit over a day old stays out unless named (autobrowse cdc15bc).
  writeFileSync(`${cr}/old.txt`, 'from two days ago\n')
  writeFileSync(`${cr}/new.txt`, 'from now\n')
  await ck.record(rr, ['new.txt'], new Map([['new.txt', delta('', 'from now\n')]]), 'New')
  const oldL = JSON.parse(readFileSync(ledgerPath('cm-1'), 'utf8'))
  const two = Date.now() - 2 * 86400_000
  oldL.files['old.txt'] = { first: two, last: two, from: two, added: ['from two days ago'], removed: [], edits: [] }
  writeFileSync(ledgerPath('cm-1'), JSON.stringify(oldL))
  const r = spawnSync(process.execPath, [new URL('../bin/peers.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'commit', '-m', 'new only'], { cwd: cr, env, encoding: 'utf8' })
  check('stale own edit: left out, named', [cg('show', '--name-only', '--format=', 'HEAD').trim(), /left out, your edit is over a day old.*old\.txt/.test(r.stderr)], ['new.txt', true])
  peersCli('commit', '-m', 'old named', '--', 'old.txt')
  check('stale own edit: named, it goes', cg('show', '--name-only', '--format=', 'HEAD').trim(), 'old.txt')
  // pre-commit runs on the private index: it sees the commit's files as staged, and a fail commits nothing.
  if (process.platform !== 'win32') {
    const hook = `${cr}/.git/hooks/pre-commit`
    writeFileSync(hook, '#!/bin/sh\ngit diff --cached --name-only > "$(git rev-parse --git-dir)/hook-saw"\ngit diff --cached | grep -q BAD && exit 1\nexit 0\n', { mode: 0o755 })
    const before = cg('rev-parse', 'HEAD').trim()
    writeFileSync(`${cr}/bad.txt`, 'BAD unformatted\n')
    await ck.record(rr, ['bad.txt'], new Map([['bad.txt', delta('', 'BAD unformatted\n')]]), 'Bad')
    const fail = spawnSync(process.execPath, [new URL('../bin/peers.mjs', import.meta.url).pathname, 'commit', '-m', 'bad'], { cwd: cr, env, encoding: 'utf8' })
    check('pre-commit: a fail commits nothing', [fail.status !== 0, /pre-commit hook failed/.test(fail.stderr), cg('rev-parse', 'HEAD').trim() === before], [true, true, true])
    check('pre-commit: it saw the private index', readFileSync(`${cr}/.git/hook-saw`, 'utf8').trim(), 'bad.txt')
    peersCli('commit', '-m', 'bad, no verify', '--no-verify')
    check('pre-commit: --no-verify skips it', cg('show', '--name-only', '--format=', 'HEAD').trim(), 'bad.txt')
    writeFileSync(`${cr}/good.txt`, 'good\n')
    await ck.record(rr, ['good.txt'], new Map([['good.txt', delta('', 'good\n')]]), 'Good')
    peersCli('commit', '-m', 'good')
    check('pre-commit: a pass commits', cg('show', '--name-only', '--format=', 'HEAD').trim(), 'good.txt')
    rmSync(hook)
    const mh = `${cr}/.git/hooks/commit-msg`
    writeFileSync(mh, '#!/bin/sh\ngrep -q WIP "$1" && exit 1\necho "Checked: yes" >> "$1"\n', { mode: 0o755 })
    writeFileSync(`${cr}/msg.txt`, 'a message file line\n')
    await ck.record(rr, ['msg.txt'], new Map([['msg.txt', delta('', 'a message file line\n')]]), 'Msg')
    const wip = spawnSync(process.execPath, [new URL('../bin/peers.mjs', import.meta.url).pathname, 'commit', '-m', 'WIP thing'], { cwd: cr, env, encoding: 'utf8' })
    check('commit-msg: a fail commits nothing', [wip.status !== 0, /commit-msg hook failed/.test(wip.stderr), cg('show', '--name-only', '--format=', 'HEAD').trim()], [true, true, 'good.txt'])
    peersCli('commit', '-m', 'msg file')
    check('commit-msg: its rewrite lands', cg('log', '-1', '--format=%B').trim().endsWith('Checked: yes'), true)
    rmSync(mh)
  }
}

// peers commit with two sessions in one file: each commit takes its own lines, and says what it leaves.
{
  let n = 0
  const cli = new URL('../bin/peers.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
  // A repo with `files` in HEAD; edit(session, rel, old, new) is an Edit tool call, write(...) a whole-file write.
  const setup = files => {
    const h = `${tmp}/two-h${++n}`
    const dir = `${tmp}/two-r${n}`
    mkdirSync(`${dir}/sub`, { recursive: true })
    const r = slash(realpathSync.native(dir), process.platform === 'win32')
    const ids = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
    const g = (...a) => execFileSync('git', ['-C', r, ...a], { encoding: 'utf8', env: { ...process.env, ...ids }, stdio: 'pipe' })
    g('init', '-q', '-b', 'main')
    g('config', 'core.autocrlf', 'false')
    for (const [f, t] of Object.entries(files)) writeFileSync(`${r}/${f}`, t)
    g('add', '.')
    g('commit', '-qm', 'init')
    const read = f => readFileSync(`${r}/${f}`, 'utf8')
    const put = async (s, f, d, next) => {
      writeFileSync(`${r}/${f}`, next)
      await core({ home: h, session: s })(nodeIo).record(r, [f], new Map([[f, d]]), 'Edit')
    }
    return {
      r, g, read,
      edit: (s, f, a, b) => put(s, f, editDelta(read(f), a, b), read(f).replace(a, () => b)),
      write: (s, f, next) => put(s, f, delta(read(f), next), next),
      run: (s, a, cwd = r) => {
        const x = spawnSync(process.execPath, [cli, ...a], { cwd, encoding: 'utf8', env: { ...process.env, ...ids, HOME: h, USERPROFILE: h, PEERS_SESSION: s } })
        return { code: x.status, said: x.stdout + x.stderr }
      },
      head: f => g('show', `HEAD:${f}`),
      ledger: (s, change) => {
        const p = `${h}/.claude/peers/${encodeURIComponent(r)}/${s}.json`
        const v = JSON.parse(readFileSync(p, 'utf8'))
        if (change) change(v), writeFileSync(p, JSON.stringify(v))
        return v
      },
    }
  }
  const filler = (w, k = 6) => Array.from({ length: k }, (_, i) => `const ${w}${i} = ${i}\n`).join('')
  const src = `function one(x) {\n  return null\n}\n${filler('mid')}function two(y) {\n  work(y)\n}\n${filler('end')}`

  // 1. A peer's change made only of lines the file already has is still the peer's.
  {
    const t = setup({ 'a.js': src })
    await t.edit('sess-b', 'a.js', '  work(y)\n', '  work(y)\n  return null\n')
    await t.edit('sess-a', 'a.js', 'const mid0 = 0', 'const mid0 = 100')
    const { said } = t.run('sess-a', ['commit', '-m', 'mine'])
    check('peer adds a line the file has: stays out, named', [t.head('a.js') === src.replace('mid0 = 0', 'mid0 = 100'), /note: a\.js: left 1 hunk/.test(said)], [true, true])
    t.run('sess-b', ['commit', '-m', 'theirs'])
    check('peer adds a line the file has: their commit takes it', t.head('a.js') === t.read('a.js'), true)
  }
  {
    const t = setup({ 'a.js': `${src}stop()\n${filler('gap')}stop()\n${filler('tail')}` })
    const was = t.head('a.js')
    await t.edit('sess-b', 'a.js', 'const gap5 = 5\nstop()\n', 'const gap5 = 5\n')
    await t.edit('sess-a', 'a.js', 'const mid0 = 0', 'const mid0 = 100')
    t.run('sess-a', ['commit', '-m', 'mine'])
    check('peer deletes one of two copies: stays out', t.head('a.js') === was.replace('mid0 = 0', 'mid0 = 100'), true)
  }
  // Both add the same line: neither commit takes the other's copy.
  {
    const t = setup({ 'a.js': src })
    await t.edit('sess-b', 'a.js', '  work(y)\n', '  work(y)\n  await client.close()\n')
    await t.edit('sess-a', 'a.js', 'const mid0 = 0\n', 'const mid0 = 100\n  await client.close()\n')
    const { said } = t.run('sess-a', ['commit', '-m', 'mine'])
    check('both add the same line: mine goes, theirs stays, named', [t.head('a.js') === src.replace('mid0 = 0\n', 'mid0 = 100\n  await client.close()\n'), /left 1 hunk/.test(said)], [true, true])
  }
  // take is the way to commit a peer's lines: all of them go, repeated ones and braces too.
  {
    const t = setup({ 'a.js': src })
    await t.edit('sess-b', 'a.js', '  work(y)\n', '  if (y) {\n  await client.close()\n  work(y)\n  }\n  await client.close()\n')
    t.run('sess-a', ['take', 'a.js'])
    t.run('sess-a', ['commit', '-m', 'taken'])
    check('take: the whole file goes', t.head('a.js') === t.read('a.js'), true)
  }

  // 2. A session's own braces and repeated lines go with its commit; a peer's stay out.
  for (const how of ['edit', 'write', 'edits']) {
    const t = setup({ 'a.js': src })
    await t.edit('sess-b', 'a.js', 'const end3 = 3', 'const end3 = 300')
    if (how === 'edits') {
      await t.edit('sess-a', 'a.js', 'function two(y) {\n', 'function two(y) {\n  if (y) {\n')
      await t.edit('sess-a', 'a.js', '  work(y)\n', '  work(y)\n  }\n')
      await t.edit('sess-a', 'a.js', 'const end0 = 0', 'const end0 = 100')
    } else await t[how]('sess-a', 'a.js', ...(how === 'edit' ? ['  work(y)\n', '  if (y) {\n  work(y)\n  }\n'] : [t.read('a.js').replace('  work(y)\n', '  if (y) {\n  work(y)\n  }\n')]))
    const want = t.read('a.js').replace('end3 = 300', 'end3 = 3')
    t.run('sess-a', ['commit', '-m', 'wrap'])
    check(`own closing brace goes (${how})`, t.head('a.js'), want)
    t.run('sess-b', ['commit', '-m', 'theirs'])
    check(`own closing brace: the peer's own commit after it (${how})`, t.head('a.js') === t.read('a.js'), true)
  }
  {
    const t = setup({ 'a.js': src })
    await t.edit('sess-b', 'a.js', '  work(y)\n', '  if (y) {\n  work(y)\n  }\n')
    await t.edit('sess-a', 'a.js', 'const mid0 = 0\n', 'const mid0 = 100\n')
    // A rewrites the line beside B's brace: the brace stays B's.
    await t.edit('sess-a', 'a.js', '}\nconst end0 = 0\n', '}\nconst end0 = 100\n')
    t.run('sess-a', ['commit', '-m', 'mine'])
    check("a peer's brace stays out", t.head('a.js'), src.replace('mid0 = 0', 'mid0 = 100').replace('end0 = 0', 'end0 = 100'))
  }
  // A peer whose only change is a brace still holds the file after my commit of it.
  {
    const t = setup({ 'a.js': src })
    await t.edit('sess-b', 'a.js', '  work(y)\n', '  work(y)\n  ;\n')
    await t.edit('sess-a', 'a.js', 'const mid0 = 0\n', 'const mid0 = 100\n')
    await new Promise(done => setTimeout(done, 1100)) // git's commit time has whole seconds
    t.run('sess-a', ['commit', '-m', 'mine'])
    await t.edit('sess-a', 'a.js', 'const mid1 = 1\n', 'const mid1 = 100\n')
    t.run('sess-a', ['commit', '-m', 'mine again'])
    check("a peer's short line stays out of a second commit", t.head('a.js'), src.replace('mid0 = 0', 'mid0 = 100').replace('mid1 = 1', 'mid1 = 100'))
  }
  // A peer on an older mod records no marks: its brace beside mine stays out, and mine waits with a note.
  {
    const t = setup({ 'a.js': src })
    await t.edit('sess-b', 'a.js', 'const end3 = 3\n', 'const end3 = 300\n')
    await t.edit('sess-b', 'a.js', '  work(y)\n', '  work(y)\n  ;\n')
    t.ledger('sess-b', v => delete v.files['a.js'].near)
    await t.edit('sess-a', 'a.js', 'const mid0 = 0\n', 'const mid0 = 100\n')
    await t.edit('sess-a', 'a.js', '  ;\n', '  ;\n  }\n')
    const { said } = t.run('sess-a', ['commit', '-m', 'mine'])
    check("older peer: its short line beside mine stays out, noted", [t.head('a.js') === src.replace('mid0 = 0', 'mid0 = 100'), /no clear owner/.test(said)], [true, true])
  }
  // A ledger from an older mod has no `near`: the brace stays out as before, and the note says where it is.
  {
    const t = setup({ 'a.js': src })
    await t.edit('sess-b', 'a.js', 'const end3 = 3', 'const end3 = 300')
    await t.edit('sess-a', 'a.js', '  work(y)\n', '  if (y) {\n  work(y)\n  }\n')
    t.ledger('sess-a', v => delete v.files['a.js'].near)
    const { said } = t.run('sess-a', ['commit', '-m', 'wrap'])
    const line = t.read('a.js').split('\n').indexOf('  }') + 1
    check('older ledger: the brace left out is named by line', new RegExp(`note: a\\.js: left 1 hunk\\(s\\).*line ${line}\\b`).test(said), true)
  }

  // 3. A merge in progress: a commit of its files from HEAD alone would lose the merged side.
  {
    const t = setup({ 'a.js': src, 'b.js': filler('bee') })
    t.g('checkout', '-qb', 'side')
    writeFileSync(`${t.r}/a.js`, src.replace('mid0 = 0', 'mid0 = 1'))
    t.g('commit', '-qam', 'side')
    t.g('checkout', '-q', 'main')
    writeFileSync(`${t.r}/a.js`, src.replace('mid0 = 0', 'mid0 = 2'))
    t.g('commit', '-qam', 'main')
    const was = t.g('rev-parse', 'HEAD')
    spawnSync('git', ['-C', t.r, 'merge', 'side'])
    await t.write('sess-a', 'a.js', src.replace('mid0 = 0', 'mid0 = 12'))
    const stop = t.run('sess-a', ['commit', '-m', 'merged'])
    check('merge: a merged file is refused, nothing committed', [stop.code !== 0, /merge is in progress.*a\.js/.test(stop.said), t.g('rev-parse', 'HEAD') === was], [true, true, true])
    // Another session's own file still goes, and the merge can finish.
    await t.edit('sess-b', 'b.js', 'bee0 = 0', 'bee0 = 100')
    check('merge: a file it does not touch goes', [t.run('sess-b', ['commit', '-m', 'bee']).code, t.head('b.js') === t.read('b.js')], [0, true])
    t.g('add', 'a.js')
    t.g('commit', '-qm', 'merged')
    check('merge: git commit then keeps both parents and the peer file', [t.g('log', '-1', '--format=%P').trim().split(' ').length, t.head('b.js') === t.read('b.js')], [2, true])
  }

  // 4. A path is read from the folder the command runs in; one that is not there, from the root (as peers prints it).
  {
    const t = setup({ 'README.md': 'root readme\n', 'sub/README.md': 'sub readme\n', 'sub/x.js': filler('ex') })
    writeFileSync(`${t.r}/README.md`, 'root readme\na line by a person\n')
    await t.edit('sess-a', 'sub/README.md', 'sub readme\n', 'sub readme changed\n')
    t.run('sess-a', ['commit', '-m', 'docs', '--', 'README.md'], `${t.r}/sub`)
    check('path from a subfolder: its own file', t.g('show', '--name-only', '--format=', 'HEAD').trim(), 'sub/README.md')
    check('path from a subfolder: a clean file there never means the root one', [t.run('sess-a', ['commit', '-m', 'docs 2', '--', 'README.md'], `${t.r}/sub`).code, t.head('README.md')], [1, 'root readme\n'])
    await t.edit('sess-a', 'sub/x.js', 'ex0 = 0', 'ex0 = 100')
    t.run('sess-a', ['commit', '-m', 'code', '--', 'sub/x.js'], `${t.r}/sub`)
    check('path from the root still works in a subfolder', t.head('sub/x.js') === t.read('sub/x.js'), true)
  }

  // 5. Hooks see this commit's files only: a peer's staged file, or a peer's commit made meanwhile, is not in it.
  if (process.platform !== 'win32') {
    const t = setup({ 'a.js': src, 'b.js': filler('bee') })
    writeFileSync(`${t.r}/b.js`, filler('bee').replace('bee0 = 0', 'bee0 = 100'))
    t.g('add', 'b.js')
    const hook = (name, text) => writeFileSync(`${t.r}/.git/hooks/${name}`, `#!/bin/sh\n${text}\n`, { mode: 0o755 })
    const refuse = 'git diff --cached --name-only | grep -q b.js && exit 1\nexit 0'
    hook('commit-msg', refuse)
    await t.edit('sess-a', 'a.js', 'mid0 = 0', 'mid0 = 100')
    check("commit-msg: a peer's staged file is not in its index", t.run('sess-a', ['commit', '-m', 'one']).code, 0)
    rmSync(`${t.r}/.git/hooks/commit-msg`)
    // The first run finds a peer's commit landed since the index was built; `git diff --cached` then lists b.js.
    hook('pre-commit', `if [ ! -f .git/ran ]; then touch .git/ran; (unset GIT_INDEX_FILE; git commit -q --no-verify -m peer); fi\n${refuse}`)
    await t.edit('sess-a', 'a.js', 'mid1 = 1', 'mid1 = 100')
    const two = t.run('sess-a', ['commit', '-m', 'two'])
    check("pre-commit: a peer's commit meanwhile does not fail it", [two.code, t.g('log', '--format=%s').trim().split('\n').slice(0, 2)], [0, ['two', 'peer']])
    hook('pre-commit', 'exit 1')
    await t.edit('sess-a', 'a.js', 'mid2 = 2', 'mid2 = 200')
    check('pre-commit: its own fail still commits nothing', [t.run('sess-a', ['commit', '-m', 'three']).code !== 0, t.g('log', '-1', '--format=%s').trim()], [true, 'two'])
  }
}

// Races (WA-1078 audit): parallel records, torn ledgers, a finished act brought back.
{
  // The mod binds core once per dispatch: two parallel calls, two bindings.
  const cr1 = core({ home, session: 'race-1' })
  const kr = cr1(nodeIo)
  await Promise.all([
    cr1(nodeIo).record(root, ['r1.txt'], new Map([['r1.txt', { added: ['first parallel line'], removed: [] }]]), 'one'),
    cr1(nodeIo).record(root, ['r2.txt'], new Map([['r2.txt', { added: ['second parallel line'], removed: [] }]]), 'two'),
  ])
  check('race: parallel records keep both', Object.keys(ledger('race-1').files).sort(), ['r1.txt', 'r2.txt'])
  const own = kr.ownPath(root)
  const good = readFileSync(own, 'utf8')
  writeFileSync(own, good.slice(0, 20))
  await kr.record(root, ['r3.txt'])
  check('race: a torn own ledger is not written over', readFileSync(own, 'utf8').length, 20)
  const cli = (...args) =>
    execFileSync(process.execPath, [new URL('../bin/peers.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), ...args], {
      cwd: root,
      env: { ...process.env, HOME: home, USERPROFILE: home, PEERS_SESSION: 'race-1' },
      stdio: 'pipe',
    })
  let cliFailed = false
  try {
    cli('take', 'a.txt')
  } catch {
    cliFailed = true
  }
  check('race: the CLI stops on a torn ledger, never starts it fresh', [cliFailed, readFileSync(own, 'utf8').length], [true, 20])
  writeFileSync(own, good)
  // A held symlink to a directory: status and take read the link's target, never the dir (EISDIR before).
  if (process.platform !== 'win32') {
    mkdirSync(`${root}/linked-dir`, { recursive: true })
    writeFileSync(`${root}/linked-dir/in.txt`, 'inside the linked dir\n')
    symlinkSync('linked-dir', `${root}/dir-link`)
    await kr.record(root, ['dir-link'], new Map([['dir-link', { added: ['linked-dir'], removed: [] }]]), 'link')
    const st = spawnSync(process.execPath, [new URL('../bin/peers.mjs', import.meta.url).pathname, 'status'], {
      cwd: root,
      env: { ...process.env, HOME: home, USERPROFILE: home, PEERS_SESSION: 'race-1' },
      encoding: 'utf8',
    })
    check('symlink to a dir: status runs and lists it', [st.status, st.stderr.includes('EISDIR'), st.stdout.includes('dir-link')], [0, false, true])
    let took = true
    try {
      cli('take', 'dir-link')
    } catch {
      took = false
    }
    check('symlink to a dir: take runs', took, true)
  }
  // A peer mid-write: the last good parse stays in the guard.
  const watcher = core({ home, session: 'race-2' })(nodeIo)
  check('race: peer seen', (await watcher.peersOf(root)).some(l => l.session === 'race-1'), true)
  writeFileSync(own, good.slice(0, 20) + ' '.repeat(good.length))
  check('race: torn peer keeps its last good parse', (await watcher.peersOf(root)).some(l => l.session === 'race-1'), true)
  writeFileSync(own, good)
  // A begin that read the acts file before a finish wrote it does not bring the finished act back.
  let slow = true
  const ka = core({ home, session: 'race-act' })({
    ...nodeIo,
    read: async p => {
      const t = await nodeIo.read(p)
      if (slow && p.includes('peers-run/acts')) {
        slow = false
        await new Promise(r => setTimeout(r, 60))
      }
      return t
    },
  })
  const a1 = Object.assign(await ka.before([root]), { at: Date.now(), cmd: 'make a', reach: [root] })
  slow = false
  await ka.begin(a1)
  slow = true
  const a2 = Object.assign(await ka.before([root]), { at: Date.now(), cmd: 'make b', reach: [root] })
  const b2 = ka.begin(a2)
  await new Promise(r => setTimeout(r, 10))
  await ka.finish(a1)
  await b2
  const acts = JSON.parse(readFileSync(`${home}/.claude/peers-run/acts/race-act.json`, 'utf8'))
  check('race: a finished act stays gone', [a1.id in acts, a2.id in acts], [false, true])
  await ka.finish(a2)
  // Mirror: the finish writes last. Its old read must not drop a begin made meanwhile.
  let slowWrite = false
  const cm = core({ home, session: 'race-act2' })
  const mio = {
    ...nodeIo,
    write: async (p, t) => {
      if (slowWrite && p.includes('peers-run/acts')) {
        slowWrite = false
        await new Promise(r => setTimeout(r, 60))
      }
      return nodeIo.write(p, t)
    },
  }
  const m1 = Object.assign(await cm(mio).before([root]), { at: Date.now(), cmd: 'make a', reach: [root] })
  await cm(mio).begin(m1)
  slowWrite = true
  const fin = cm(mio).finish(m1)
  await new Promise(r => setTimeout(r, 10))
  const m2 = Object.assign(await cm(mio).before([root]), { at: Date.now(), cmd: 'make b', reach: [root] })
  await Promise.all([fin, cm(mio).begin(m2)])
  const acts2 = JSON.parse(readFileSync(`${home}/.claude/peers-run/acts/race-act2.json`, 'utf8'))
  check('race: a begin during a finish stays', [m1.id in acts2, m2.id in acts2], [false, true])
  rmSync(`${home}/.claude/peers-run/acts`, { recursive: true, force: true })
}

// peers commit while the mod records an edit (a parallel tool call): the edit stays, and its file stays uncommitted.
{
  const ch = `${tmp}/ch2`
  const cr = `${tmp}/crepo2`
  const cg = (...a) => execFileSync('git', ['-C', cr, ...a], { encoding: 'utf8' })
  mkdirSync(cr, { recursive: true })
  cg('init', '-q')
  writeFileSync(`${cr}/f.txt`, 'one line\n')
  cg('add', '.')
  cg('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init')
  const rr = slash(realpathSync.native(cr), process.platform === 'win32')
  writeFileSync(`${cr}/f.txt`, 'one line\nan added line\n')
  const ck = core({ home: ch, session: 'cm-2' })(nodeIo)
  await ck.record(rr, ['f.txt'], new Map([['f.txt', delta('one line\n', 'one line\nan added line\n')]]), 'Add a line')
  const own = `${ch}/.claude/peers/${encodeURIComponent(rr)}/cm-2.json`
  // A git on PATH that, at write-tree, records an edit as the mod would: newer f.txt, a new late.txt.
  const bin = `${tmp}/fakegit`
  mkdirSync(bin, { recursive: true })
  const real = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['git'], { encoding: 'utf8' }).split('\n')[0].trim()
  const js = `const fs=require('fs');const p=process.argv[1];const l=JSON.parse(fs.readFileSync(p,'utf8'));const n=Date.now();l.files['f.txt'].last=n;l.files['late.txt']={first:n,from:n,last:n,added:['a late edit line'],removed:[]};fs.writeFileSync(p,JSON.stringify(l))`
  writeFileSync(`${bin}/git`, `#!/bin/sh\ncase " $* " in *" write-tree "*) "${process.execPath}" -e "${js.replace(/"/g, '\\"')}" "${own}";; esac\nexec "${real}" "$@"\n`, { mode: 0o755 })
  if (process.platform !== 'win32') {
    execFileSync(process.execPath, [new URL('../bin/peers.mjs', import.meta.url).pathname, 'commit', '-m', 'add'], {
      cwd: cr,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: ch, PEERS_SESSION: 'cm-2', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
      stdio: 'pipe',
    })
    const cl = JSON.parse(readFileSync(own, 'utf8'))
    check('commit race: an edit recorded during the commit stays', Object.keys(cl.files).sort(), ['f.txt', 'late.txt'])
    check('commit race: a file edited during the commit stays uncommitted', cl.commits.at(-1).at < cl.files['f.txt'].last, true)
  }
}

// A peer's lines committed with plain git: it holds nothing, though its ledger has no commit.
{
  const now = Date.now()
  writeFileSync(`${root}/plain.txt`, 'peer wrote this line\n')
  git('add', 'plain.txt')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plain')
  peer('plain-git', { 'plain.txt': { first: now, from: now, last: now, added: ['peer wrote this line'], removed: [] } })
  writeFileSync(`${root}/plain.txt`, 'peer wrote this line\nmy own new line\n')
  const kp = core({ home, session: 'me-plain' })(nodeIo)
  const s = await kp.before([root])
  check('plain git commit: guard sees no peer file', (s.peer[root] ?? []).filter(([r]) => r === 'plain.txt'), [])
  check('plain git commit: Write may drop the line', await kp.writeDeny(root, 'plain.txt', delta('peer wrote this line\n', 'x line here\n')), null)
  const pl = ledger('plain-git')
  check('plain git commit: band lists no open file', await kp.heldFiles(root, pl, new Set(['plain.txt'])), [])
  writeFileSync(`${root}/plain.txt`, 'peer wrote this line\npeer second line\n')
  peer('plain-git', { 'plain.txt': { first: now, from: now, last: now, added: ['peer wrote this line', 'peer second line'], removed: [] } })
  const s2 = await kp.before([root])
  check('peer line not in HEAD: still held', (s2.peer[root] ?? []).filter(([r]) => r === 'plain.txt').length, 1)
  // mtime may not move within the same ms: the cache key also has the size.
  check('peer line not in HEAD: band lists it', await kp.heldFiles(root, ledger('plain-git'), new Set(['plain.txt'])), ['plain.txt'])
  writeFileSync(`${root}/plain.txt`, 'peer wrote this line\n')
  // No line data, last edit before HEAD's last change of the file: an old record, it holds nothing.
  writeFileSync(`${root}/plain.txt`, 'peer wrote this line\nmy own new line\n')
  peer('blind-old', { 'plain.txt': { first: 1000, from: 1000, last: 1000 } })
  check('blind, before the last commit: not held', await kp.heldFiles(root, ledger('blind-old'), new Set(['plain.txt'])), [])
  peer('blind-new', { 'plain.txt': { first: now + 60_000, from: now + 60_000, last: now + 60_000 } })
  check('blind, after the last commit: held', await kp.heldFiles(root, ledger('blind-new'), new Set(['plain.txt'])), ['plain.txt'])
  writeFileSync(`${root}/plain.txt`, 'peer wrote this line\n')
}

// An appended peer file forks no git: HEAD's side waits on the index, HEAD or the reflog (load storm, 11-02).
{
  let forks = 0
  const io = { ...nodeIo, run: (argv, o) => (argv[0] === 'git' && forks++, nodeIo.run(argv, o)) }
  const kf = core({ home, session: 'me-forks' })(io)
  writeFileSync(`${root}/runs.jsonl`, '{"n":1}\n')
  writeFileSync(`${root}/a.txt`, 'first line here\nsecond line here\nthird\n')
  for (const rel of ['runs.jsonl', 'a.txt']) await kf.liveNow(root, rel)
  check('untracked: one fork, no log walk', forks, 3)
  forks = 0
  appendFileSync(`${root}/runs.jsonl`, '{"n":2}\n')
  appendFileSync(`${root}/a.txt`, 'fourth\n')
  const [u, t] = [await kf.liveNow(root, 'runs.jsonl'), await kf.liveNow(root, 'a.txt')]
  check('appended: no fork', forks, 0)
  check('appended: lines seen', [u.added, t.added.filter(x => !x.includes(' ')), t.at > 0], [['{"n":1}', '{"n":2}'], ['third', 'fourth'], true])
  git('add', 'runs.jsonl')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'runs')
  check('committed: HEAD side again', (await kf.liveNow(root, 'runs.jsonl')).added, [])
  check('committed: at set', (await kf.liveKeys(root, 'runs.jsonl')).at > 0, true)
  git('rm', '-q', 'runs.jsonl')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'rm runs')
  writeFileSync(`${root}/a.txt`, 'first line here\nsecond line here\n')
}

// A command takes writes only in repos it reaches (cwd, cd, a named path): a peer's long command writes elsewhere.
{
  const kr = core({ home, session: 'me-reach' })(nodeIo)
  check('reach: cwd', await kr.reach('ls', `${root}`), [root])
  check('reach: none from outside', await kr.reach('node -e 1', tmp), [])
  check('reach: cd relative', await kr.reach('cd repo && ls', tmp), [root])
  check('reach: named path', await kr.reach(`cat ${root}/a.txt`, tmp), [root])
  // cwd above the repos: the repo shows only as a word (script arg, loop list, `cd $r`) or a ../ path
  check('reach: script arg names a child repo', await kr.reach('python3 $S/apply.py repo $S/x.py', tmp), [root])
  check('reach: loop list with cd $r', await kr.reach('for r in nope repo; do (cd $r && node ../x/record.mjs . --write); done', tmp), [root])
  check('reach: a child dir that is no repo', await kr.reach('ls home', tmp), [])
  check('reach: ../ path into a repo', await kr.reach('cat ../repo/a.txt', home), [root])
  const s = await kr.before([root])
  s.at = Date.now()
  s.cmd = 'node -e 1'
  s.reach = []
  writeFileSync(`${root}/reach.txt`, 'written by a peer command\n')
  await kr.after(s)
  check('reach: no write taken outside', existsSync(kr.ownPath(root)) ? Object.keys(ledger('me-reach').files) : [], [])
  s.reach = [root]
  await kr.after(s)
  check('reach: taken inside', Object.keys(ledger('me-reach').files), ['reach.txt'])
  rmSync(`${root}/reach.txt`)
}

// A peer's long command still runs: a short command leaves it the writes where it works nearer; it takes them when it ends.
{
  const long = core({ home, session: 'act-long' })(nodeIo)
  const short = core({ home, session: 'act-short' })(nodeIo)
  mkdirSync(`${root}/out`, { recursive: true })
  const sl = await long.before([root])
  Object.assign(sl, { at: Date.now() - 5000, cmd: 'cd out && birdwatch run', cwd: root, reach: [root] })
  await long.begin(sl)
  const ss = await short.before([root])
  Object.assign(ss, { at: Date.now(), cmd: 'make', cwd: root, reach: [root] })
  await short.begin(ss)
  writeFileSync(`${root}/out/act.jsonl`, '{"n":1}\n')
  writeFileSync(`${root}/mine.txt`, 'short named this\n')
  await short.after(ss)
  check('act: short leaves the write where the long one works', Object.keys(ledger('act-short').files), ['mine.txt'])
  check('act: short record gone', Object.keys(JSON.parse(readFileSync(`${home}/.claude/peers-run/acts/act-short.json`, 'utf8'))), [])
  await long.after(sl)
  check('act: long takes the write in its dir', Object.keys(ledger('act-long').files).includes('out/act.jsonl'), true)
  // A command that began first keeps a write made before a later one began.
  const s2 = await long.before([root])
  Object.assign(s2, { at: Date.now(), cmd: 'ls', reach: [root] })
  const later = Object.assign(await short.before([root]), { at: Date.now() + 5000, reach: [root] })
  await short.begin(later)
  appendFileSync(`${root}/out/act.jsonl`, '{"n":2}\n')
  await long.after(s2)
  check('act: earlier command keeps its writes', ledger('act-long').files['out/act.jsonl'].added, ['{"n":1}', '{"n":2}'])
  await short.finish(later)
  // WA-1076/1077: a later command (biome) rewrites a file while an earlier one (tests) runs. The earlier one ends
  // first: it leaves the write to the later one, which takes it when it ends (biome names src: a deeper place).
  mkdirSync(`${root}/src`, { recursive: true })
  writeFileSync(`${root}/src/fmt.ts`, 'const x = 1\n')
  const tests = Object.assign(await long.before([root]), { at: Date.now() - 60000, cmd: 'vitest run', cwd: root, reach: [root] })
  await long.begin(tests)
  const fmt = Object.assign(await short.before([root]), { at: Date.now() - 1000, cmd: 'biome check --write src', cwd: root, reach: [root] })
  await short.begin(fmt)
  writeFileSync(`${root}/src/fmt.ts`, 'const x = 1\nconst formatted = "by biome"\n')
  await long.after(tests)
  check('act: earlier leaves a later command its write', Object.keys(ledger('act-long').files).includes('src/fmt.ts'), false)
  await short.after(fmt)
  check('act: later takes it when it ends', ledger('act-short').files['src/fmt.ts']?.added, ['const formatted = "by biome"'])
  rmSync(`${root}/src`, { recursive: true })
  rmSync(`${root}/out`, { recursive: true })
  rmSync(`${root}/mine.txt`)
  rmSync(`${home}/.claude/peers-run/acts`, { recursive: true })
}

// WA-1067.10: a peer's 2-min browser run in packages/ui took a short command's drizzle output, biome rewrite and ffmpeg files.
{
  const fps = core({ home, session: 'act-fps' })(nodeIo)
  const gen = core({ home, session: 'act-gen' })(nodeIo)
  const has = (s, rel) => existsSync(fps.ownPath(root).replace('act-fps', s)) && Object.keys(ledger(s).files).includes(rel)
  const run = async (cmd, cwd, write) => {
    const s = Object.assign(await gen.before([root]), { at: Date.now(), cmd, cwd, reach: [root] })
    await gen.begin(s)
    write()
    await gen.after(s)
  }
  const reader = Object.assign(await fps.before([root]), { at: Date.now() - 60000, cmd: 'node scripts/fps.mjs', cwd: `${root}/packages/ui`, reach: [root] })
  await fps.begin(reader)
  mkdirSync(`${root}/packages/db/drizzle`, { recursive: true })
  await run('pnpm --filter @wren/db generate', root, () => writeFileSync(`${root}/packages/db/drizzle/0371.sql`, 'create table v ();\n'))
  check('act: short at root takes its write outside the long one\'s dir', has('act-gen', 'packages/db/drizzle/0371.sql'), true)
  const deep = `${root}/apps/sb/public/variants`
  mkdirSync(deep, { recursive: true })
  await run('ffmpeg -i in.mov frame-%02d.jpg', deep, () => writeFileSync(`${deep}/frame-01.jpg`, 'jpg bytes\n'))
  check('act: short in a deeper cwd takes its write', has('act-gen', 'apps/sb/public/variants/frame-01.jpg'), true)
  // Both at root: the command begun inside the other's span takes the write now.
  const atRoot = Object.assign(await fps.before([root]), { at: Date.now() - 60000, cmd: 'node fps.mjs', cwd: root, reach: [root] })
  await fps.begin(atRoot)
  await run('pnpm generate', root, () => writeFileSync(`${root}/gen.ts`, 'export const gen = 1\n'))
  check('act: tie, short inside the long span takes it', has('act-gen', 'gen.ts'), true)
  await fps.after(atRoot)
  await fps.after(reader)
  check('act: long reader takes none at its end', ['packages/db/drizzle/0371.sql', 'apps/sb/public/variants/frame-01.jpg', 'gen.ts'].filter(r => has('act-fps', r)), [])
  // A named dir is a place: it beats a later act at root.
  const tidy = Object.assign(await gen.before([root]), { at: Date.now() - 1000, cmd: 'biome check --write packages/variants', cwd: root, reach: [root] })
  await gen.begin(tidy)
  const watch = Object.assign(await fps.before([root]), { at: Date.now(), cmd: 'node watch.mjs', cwd: root, reach: [root] })
  await fps.begin(watch)
  mkdirSync(`${root}/packages/variants`, { recursive: true })
  writeFileSync(`${root}/packages/variants/a.ts`, 'export const a = 1\n')
  await gen.after(tidy)
  check('act: named dir takes the write', has('act-gen', 'packages/variants/a.ts'), true)
  await fps.finish(watch)
  // A peer on a 0.19.3 mod (act without places or cmd) named a file: this command leaves its write, as 0.19.3 did.
  writeFileSync(`${home}/.claude/peers-run/acts/act-old.json`, JSON.stringify({ x: { from: Date.now() - 1000, reach: [root] } }))
  await run(`node -e 1 ${root}`, root, () => writeFileSync(`${root}/packages/variants/a.ts`, 'export const a = 2\n'))
  check('act: old peer act keeps its write', ledger('act-gen').files['packages/variants/a.ts'].added, ['export const a = 1'])
  for (const d of ['packages', 'apps', 'gen.ts']) rmSync(`${root}/${d}`, { recursive: true })
  rmSync(`${home}/.claude/peers-run/acts`, { recursive: true, force: true })
}

{
  const short = core({ home, session: 'act-short' })(nodeIo)
  // A reader takes no write: a peer's edit while `git log` runs stays the peer's.
  const ro = await short.before([root])
  Object.assign(ro, { at: Date.now(), cmd: 'git fetch -q origin && git log --oneline | head -3 2>/dev/null', reach: [root] })
  await short.begin(ro)
  writeFileSync(`${root}/ro.txt`, 'a peer wrote this\n')
  check('read-only: no act, no write taken', [existsSync(`${home}/.claude/peers-run/acts/act-short.json`), Object.keys(ledger('act-short').files).includes('ro.txt'), (await short.after(ro)).length], [false, false, 0])
  check('read-only: still none after', Object.keys(ledger('act-short').files).includes('ro.txt'), false)
  rmSync(`${root}/ro.txt`)
}

// WA-1099: the mod's $.fs.read rejects a file over 4 MiB. The ledger read failed as "no file" and a fresh one replaced it.
{
  const kc = core({ home, session: 'cap-1' })(nodeIo)
  await kc.record(root, ['a.txt'], new Map([['a.txt', delta('', 'kept line one\n')]]), 'First')
  const path = kc.ownPath(root)
  const before = readFileSync(path, 'utf8')
  const capped = core({ home, session: 'cap-1' })({ ...nodeIo, read: async p => (p === path ? Promise.reject(new Error('over 4 MiB')) : nodeIo.read(p)) })
  await capped.record(root, ['b.txt'], new Map([['b.txt', delta('', 'new\n')]]), 'Second')
  check('read cap: the ledger is not replaced', readFileSync(path, 'utf8'), before)
  // Past LEDGER_PRUNE: clean files' entries go; past LEDGER_CAP: the biggest dirty entries lose their keys.
  const keys = (n, w) => Array.from({ length: n }, (_, i) => `${w} ${i} `.padEnd(60, 'x'))
  const l = { files: { 'clean.json': { first: 1, last: 1, added: keys(20000, 'c'), removed: [] }, 'open.ts': { first: 1, last: 1, added: ['mine'], removed: [] } }, commits: [] }
  check('compact: small ledger untouched', compact({ files: { 'x': { added: ['a'] } }, commits: [] }, new Set()), false)
  compact(l, new Set(['open.ts']))
  check('compact: clean entry gone, open kept', Object.keys(l.files), ['open.ts'])
  const huge = { files: { 'big.json': { first: 1, last: 1, added: keys(70000, 'b'), removed: [], edits: [{ at: 1, t: 'Gen', k: ['b 0'] }] }, 'open.ts': { first: 1, last: 1, added: ['mine'], removed: [] } }, commits: [] }
  compact(huge, new Set(['big.json', 'open.ts']))
  check('compact: under the cap, small entry keeps keys', [JSON.stringify(huge).length <= LEDGER_CAP, huge.files['big.json'].added.length, huge.files['big.json'].edits[0].t, huge.files['open.ts'].added], [true, 0, 'Gen', ['mine']])
  // record prunes: a ledger past LEDGER_PRUNE with a clean file loses that entry on the next edit.
  const own = JSON.parse(readFileSync(path, 'utf8'))
  own.files['gone.json'] = { first: 1, last: 1, from: 1, added: keys(Math.ceil(LEDGER_PRUNE / 60) + 10, 'g'), removed: [] }
  writeFileSync(path, JSON.stringify(own))
  writeFileSync(`${root}/cap.txt`, 'cap\n')
  await kc.record(root, ['cap.txt'], new Map([['cap.txt', delta('', 'cap\n')]]), 'Third')
  const after = JSON.parse(readFileSync(path, 'utf8'))
  check('record: prunes a clean entry past the limit', [!!after.files['gone.json'], !!after.files['cap.txt']], [false, true])
  rmSync(`${root}/cap.txt`)
}


// A line both sessions claim counts for neither, as `peers diff --who` counts it: no block, no warning on it.
{
  const p = { commits: [], files: { 'u.ts': { first: 1, last: 2, added: ['const shared = 1', 'const theirs = 2'], removed: [] } } }
  const live = { added: ['const shared = 1'], removed: [], at: 0 }
  const mine = { added: ['const shared = 1'], removed: [] }
  check('shared: peer holds it alone', holding(p, 'u.ts', live), true)
  check('shared: not when I claim it too', holding(p, 'u.ts', live, mine), false)
  check('shared: their own line still holds', holding(p, 'u.ts', { ...live, added: ['const theirs = 2'] }, mine), true)
  check('shared: removing it loses nothing of theirs', peerLinesLost([p], 'u.ts', ['const shared = 1'], live, mine), [])
}

// WA-936: /resume gives the process a new id; the old id's ledger merges into it, ended and empty.
{
  peer('res-new', { 'b.txt': { first: 1, from: 1, last: 2, added: ['bee old line'], removed: [] } })
  const kr = core({ home, session: 'res-old' })(nodeIo)
  await kr.record(root, ['b.txt', 'n.txt'], new Map([['b.txt', delta('', 'bee new line\n')]]), 'Edit b')
  await kr.rename('res-new')
  const n = ledger('res-new')
  check('rename: lines of both ids', [n.files['b.txt'].added, Object.keys(n.files).sort()], [['bee old line', 'bee new line'], ['b.txt', 'n.txt']])
  check('rename: old ledger empty and ended', [Object.keys(ledger('res-old').files).length, !!ledger('res-old').ended, ledger('res-old').into], [0, true, 'res-new'])
  check('rename: own path follows', kr.ownPath(root).endsWith('/res-new.json'), true)
}

// 0.21.0: a claim is its own file. /resume moves it to the new id; the band shows it on the session's ledger.
{
  const cdir = `${home}/.claude/peers-claims`
  mkdirSync(cdir, { recursive: true })
  writeFileSync(`${cdir}/cl-old.json`, JSON.stringify({ v: 1, session: 'cl-old', ticket: 'WA-7', title: 'Seven', claimed: 5, updated: 5 }))
  const kc = core({ home, session: 'cl-old' })(nodeIo)
  await kc.rename('cl-new')
  const moved = JSON.parse(readFileSync(`${cdir}/cl-new.json`, 'utf8'))
  check('claim: moves on /resume', [moved.session, moved.ticket, moved.claimed], ['cl-new', 'WA-7', 5])
  check('claim: old file keeps no ticket', JSON.parse(readFileSync(`${cdir}/cl-old.json`, 'utf8')).ticket, undefined)
  peer('cl-new', { 'c.txt': { first: 1, from: 1, last: 2, added: ['claimed line'], removed: [] } })
  const seen = (await core({ home, session: 'someone' })(nodeIo).peersOf(root)).find(p => p.session === 'cl-new')
  check('claim: band reads it on the ledger', [seen?.ticket, seen?.title], ['WA-7', 'Seven'])
  rmSync(cdir, { recursive: true, force: true })
}

// WA-1584: a session whose mod Claude Code unloaded writes no ledger. Its beat goes stale; peers stop taking its edits.
{
  const now = 1e12
  const ss = [{ pid: 1, sessionId: 's1' }, { pid: 2, sessionId: 's2' }, { pid: 3, sessionId: 's3' }, { pid: 4, sessionId: 's4', parkedJobId: 'j' }, { pid: 6, sessionId: 's6', startedAt: now - 1000 }]
  const ms = [
    { pid: 1, version: '0.55.0', at: now - 9e5, beat: now - DOWN_MS - 1 },
    { pid: 2, version: '0.55.0', at: now - 9e5, beat: now - 1000 },
    { pid: 3, version: '0.54.0', at: now - 9e5 },
    { pid: 4, version: '0.55.0', at: now - 9e5, beat: now - 9e5 },
    { pid: 5, version: '0.55.0', at: now - 9e5, beat: now - 9e5 },
    { pid: 6, version: '0.55.0', at: now - 9e5, beat: now - 9e5 },
  ]
  check('downOf: stale beat only; old mod, parked, no process, reused pid: never', downOf(ms, ss, now).map(d => d.session), ['s1'])
  check('downText: names the session and files', /^peers: cc-s1 has had no peers mod since .*left x\.md unowned/.test(downText(downOf(ms, ss, now), ['x.md'])), true)

  const hd = `${tmp}/hd`
  mkdirSync(`${hd}/.claude/sessions`, { recursive: true })
  mkdirSync(`${hd}/.claude/peers-mods`, { recursive: true })
  const beatAt = t => writeFileSync(`${hd}/.claude/peers-mods/${process.pid}.json`, JSON.stringify({ pid: process.pid, session: 'down-1', version: '0.55.0', at: t, beat: t }))
  writeFileSync(`${hd}/.claude/sessions/${process.pid}.json`, JSON.stringify({ pid: process.pid, sessionId: 'down-1', cwd: tmp, name: 'app sys', nameSource: 'user' }))
  beatAt(Date.now() - DOWN_MS - 60_000)
  const mineIn = () => (existsSync(`${hd}/.claude/peers/${encodeURIComponent(root)}/me-1.json`) ? JSON.parse(readFileSync(`${hd}/.claude/peers/${encodeURIComponent(root)}/me-1.json`, 'utf8')).files : {})
  const kd = core({ home: hd, session: 'me-1' })(nodeIo)
  let sd = await kd.before([root], [`${root}/b.txt`])
  sd.at = Date.now()
  writeFileSync(`${root}/down.txt`, 'made while a peer was down\n')
  appendFileSync(`${root}/b.txt`, 'bee line by an edit\n')
  await kd.after(sd, 'Edit b')
  check('down peer: a command change is left unowned', [sd.unowned?.files, sd.unowned?.down.map(d => d.name)], [['down.txt'], ['app sys']])
  // The command names a file: ours, as before.
  sd = await kd.before([root])
  Object.assign(sd, { at: Date.now(), cmd: 'echo x > named.txt' })
  writeFileSync(`${root}/named.txt`, 'x\n')
  await kd.after(sd, 'Write named')
  check('down peer: a file the command names stays mine', [sd.unowned, 'named.txt' in mineIn()], [undefined, true])
  rmSync(`${root}/named.txt`)
  check('down peer: a tool-named file stays mine', [Object.keys(mineIn()).sort(), mineIn()['b.txt']?.added], [['b.txt', 'named.txt'], ['bee line by an edit']])

  // Cache bound: untracked files no ledger names keep bodies newest first, LOOSE_BODIES in all; a tracked one always.
  mkdirSync(`${root}/loose`, { recursive: true })
  const n = Math.ceil(LOOSE_BODIES / (SNAPSHOT_MAX - 1)) + 1
  for (let i = 0; i < n; i++) {
    writeFileSync(`${root}/loose/${i}.txt`, 'x'.repeat(SNAPSHOT_MAX - 1))
    utimesSync(`${root}/loose/${i}.txt`, 1e6 + i, 1e6 + i)
  }
  sd = await kd.before([root])
  check('loose bodies: the oldest has none', [sd.roots[root]['loose/0.txt'][1], typeof sd.roots[root][`loose/${n - 1}.txt`][1]], [null, 'string'])
  check('tracked dirty: body kept', typeof sd.roots[root]['b.txt'][1], 'string')
  rmSync(`${root}/loose`, { recursive: true })

  // A fresh beat: the session is up, the change is ours again.
  beatAt(Date.now())
  const ku = core({ home: hd, session: 'me-1' })(nodeIo)
  sd = await ku.before([root])
  sd.at = Date.now()
  appendFileSync(`${root}/down.txt`, 'second line\n')
  await ku.after(sd, 'Append')
  check('beat fresh: the change is mine', [sd.unowned, 'down.txt' in mineIn()], [undefined, true])
  rmSync(`${root}/down.txt`)
  git('checkout', '--', 'b.txt')
}


// A session quiet for 13 h with an open file: guarded while its process runs, whatever the time; never once it is dead.
{
  const hq = `${tmp}/hq`
  const ldir = `${hq}/.claude/peers/${encodeURIComponent(root)}`
  for (const d of [ldir, `${hq}/.claude/sessions`]) mkdirSync(d, { recursive: true })
  writeFileSync(`${root}/quiet.txt`, 'a quiet line of a peer\n')
  const at = h => Date.now() - h * 3600e3
  const deadPid = spawnSync(process.execPath, ['-e', '']).pid
  const plant = (pid, h) => {
    writeFileSync(`${hq}/.claude/sessions/1.json`, JSON.stringify({ pid, sessionId: 'quiet-1' }))
    writeFileSync(`${ldir}/quiet-1.json`, JSON.stringify({ v: 1, session: 'quiet-1', root, started: at(h), updated: at(h), files: { 'quiet.txt': { first: at(h), last: at(h), added: ['a quiet line of a peer'], removed: [] } }, commits: [] }))
  }
  const denied = async io => {
    const kq = core({ home: hq, session: 'me-q' })(io)
    return !!(await kq.guard('git add -A', root, await kq.before([root])))
  }
  // The mod's io has no `gone`: it asks through a process.
  const mod = { ...nodeIo, gone: undefined }
  const broken = { ...mod, run: (argv, o) => (argv[0] === 'node' ? Promise.reject(new Error('no node')) : nodeIo.run(argv, o)) }
  for (const [name, io] of [['hook', nodeIo], ['mod', mod]]) {
    plant(process.pid, 13)
    check(`${name}: quiet 13 h, its process runs: guarded`, await denied(io), true)
    plant(deadPid, 13)
    check(`${name}: quiet 13 h, its process is dead: free`, await denied(io), false)
    plant(deadPid, 1)
    check(`${name}: quiet 1 h, its process is dead: free`, await denied(io), false)
  }
  // The mod binds core to a new io on each dispatch: one process a minute asks, not one a dispatch.
  plant(process.pid, 13)
  let asks = 0
  const cq = core({ home: hq, session: 'me-q' })
  for (let i = 0; i < 3; i++) await cq({ ...mod, run: (argv, o) => (argv[0] === 'node' && asks++, nodeIo.run(argv, o)) }).peersOf(root)
  check('mod: three dispatches ask for the pids once', asks, 1)
  check('no pid check possible, quiet 13 h: the command goes through', await denied(broken), false)
  plant(process.pid, 1)
  check('no pid check possible, quiet 1 h: guarded as before', await denied(broken), true)
  rmSync(`${root}/quiet.txt`)
}

rmSync(tmp, { recursive: true, force: true })
let bad = 0
// Live: the running list decides; an end mark alone lets a late write bring a closed session back.
{
  const now = 1e12
  const l = { session: 'a', files: { x: {} }, updated: now - 1000, ended: now - 600_000 }
  const running = runningOf(['{"sessionId":"b"}', 'not json'])
  check('live: closed session written after its end', isLive(l, now, running), false)
  check('live: running session', isLive({ ...l, session: 'b' }, now, running), true)
  const quiet = { ...l, session: 'b', updated: now - 13 * 3600e3 }
  check('live: a running session quiet for 13 h', isLive(quiet, now, running), true)
  check('live: quiet for 13 h with no list, or another agent: gone', [isLive({ ...quiet, ended: undefined }, now, null), isLive({ ...quiet, agent: 'pi', ended: undefined }, now, running)], [false, false])
  check('live: every listed process dead is an empty list, not a missing one', runningOf(['{"sessionId":"b","pid":5}'], pid => pid === 5)?.size, 0)
  check('live: a parked terminal is gone; its job runs on', [...runningOf(['{"sessionId":"p","parkedJobId":"j"}', '{"sessionId":"j"}'])], ['j'])
  check('live: no list, end mark decides', isLive(l, now, null), true)
  check('live: empty ledger never', isLive({ ...l, session: 'b', files: {} }, now, running), false)
  check('running: no ids is null', runningOf(['{}']), null)
  check('live: codex session not in the list', isLive({ ...l, session: 'codex_x', agent: 'codex', ended: undefined }, now, running), true)
}

// Windows: tools give `c:\x`, Git Bash `/c/x`, git `C:/x`. All meet as `C:/x`; macOS paths stay as given.
{
  check('win: home shape', [winOf('C:\\Users\\w'), winOf('/Users/w'), winOf(undefined)], [true, false, false])
  check('win: one spelling', ['c:\\Users\\w\\a.ts', '/c/Users/w', 'C:/x', '/c'].map(p => slash(p, true)), ['C:/Users/w/a.ts', 'C:/Users/w', 'C:/x', 'C:'])
  check('win: macOS paths untouched', [slash('/c/x', false), slash('a\\b', false)], ['/c/x', 'a\\b'])
  check('win: absolute', [isAbs('C:/x'), isAbs('/x'), isAbs('x/y'), isAbs('C:x')], [true, true, false, false])
  const wh = 'C:\\Users\\w'
  check('win: terms', terms(['.', '..\\lander', '~/tasks', 'D:\\repo', 'wren'], 'c:\\Users\\w\\wa\\wren', wh), ['C:/Users/w/wa/wren', 'C:/Users/w/wa/lander', 'C:/Users/w/tasks', 'D:/repo', 'wren'])
  const repos = [{ root: 'C:/Users/w/wa/wren' }, { root: 'C:/Users/w/wa/lander' }]
  check('win: pick by folder and name', [pick(repos, ['C:/Users/w/wa/lander'], 'C:/Users/w'), pick(repos, ['wa'], 'C:/Users/w').length], [[repos[1]], 2])
  // A fake io: git prints `C:/...` for any dir under the repo.
  const R = 'C:/Users/w/repo'
  const runs = []
  const wio = {
    ...nodeIo,
    run: async argv => {
      runs.push(argv)
      if (argv[0] === 'perl') throw new Error('ENOENT')
      const dir = slash(argv[argv.indexOf('-C') + 1], true)
      return dir === R || dir.startsWith(`${R}/`) ? { exitCode: 0, stdout: `${R}\n` } : { exitCode: 128, stdout: '' }
    },
  }
  const wk = core({ home: wh, session: 'claude-w' })(wio)
  check('win: locate a tool path', await wk.locate('c:\\Users\\w\\repo\\src\\a.ts'), { root: R, rel: 'src/a.ts' })
  check('win: ledger dir', wk.ledgerDir(R), `C:/Users/w/.claude/peers/${encodeURIComponent(R)}`)
  check('win: Git Bash path in a command', (await wk.commandRoots('cat /c/Users/w/repo/a.ts', 'C:\\elsewhere')).includes(R), true)
  check('win: drive path in a command', (await wk.commandRoots('cat C:\\Users\\w\\repo\\a.ts', 'C:\\elsewhere')).includes(R), true)
}

// No perl (Windows): the titles come from a scan in JS.
{
  const th = `${tmp}/th`
  const tdir = `${th}/.claude/projects/x`
  mkdirSync(tdir, { recursive: true })
  writeFileSync(`${tdir}/s-1.jsonl`, '{"type":"ai-title","aiTitle":"first"}\n{"customTitle":"Say \\"hi\\""}\n{"aiTitle":"second"}\n')
  const tk = core({ home: th, session: 'x' })({ ...nodeIo, run: async argv => { if (argv[0] === 'perl') throw new Error('ENOENT'); return nodeIo.run(argv) } })
  check('no perl: titles', [await tk.sessionLabel({ session: 's-1' }), await tk.sessionAbout({ session: 's-1' })], ['Say "hi"', 'second'])
  // The running list's /rename name beats the transcript; a derived name is no name.
  mkdirSync(`${th}/.claude/sessions`, { recursive: true })
  writeFileSync(`${th}/.claude/sessions/1.json`, JSON.stringify({ pid: 1, sessionId: 's-1', name: 'peers dev', nameSource: 'user' }))
  writeFileSync(`${th}/.claude/sessions/2.json`, JSON.stringify({ pid: 2, sessionId: 's-2', name: 'repo-95', nameSource: 'derived' }))
  const tn = core({ home: th, session: 'x' })(nodeIo)
  check('running list: the name', [await tn.sessionLabel({ session: 's-1' }), await tn.sessionLabel({ session: 's-2' })], ['peers dev', null])
  // A perl that fails (a timeout on a cold transcript) keeps the last titles and stays on.
  let fail = false
  const tf = core({ home: th, session: 'x' })({ ...nodeIo, now: async () => (fail ? 1e13 : 0), run: async argv => (argv[0] === 'perl' && fail ? { exitCode: 124, stdout: '' } : nodeIo.run(argv, {})) })
  check('perl fails: titles before', await tf.sessionAbout({ session: 's-1' }), 'second')
  fail = true
  check('perl fails: last titles kept', await tf.sessionAbout({ session: 's-1' }), 'second')
  // Each scan after the first reads only what was added; an unchanged file is not read at all.
  let at = 0
  const froms = []
  const big = `${tdir}/s-3.jsonl`
  writeFileSync(big, `{"customTitle":"mine"}\n{"aiTitle":"old"}\n${'x'.repeat(3 * 2 ** 20)}\n`)
  const ti = core({ home: th, session: 'x' })({ ...nodeIo, now: async () => at, run: async (argv, o) => (argv[0] === 'perl' && froms.push(Number(argv[4])), nodeIo.run(argv, o ?? {})) })
  const about = async () => ((at += 60_000), [await ti.sessionAbout({ session: 's-3' }), await ti.sessionLabel({ session: 's-3' })])
  check('titles: first scan', await about(), ['old', 'mine'])
  check('titles: unchanged file', [await about(), froms.length], [['old', 'mine'], 1])
  writeFileSync(big, '{"aiTitle":"new"}\n', { flag: 'a' })
  check('titles: only the added part, the other kind kept', [await about(), froms.length, froms[1] > 2 ** 20], [['new', 'mine'], 2, true])
}


for (const [name, ok, got, want] of results) {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
process.exit(bad ? 1 : 0)
