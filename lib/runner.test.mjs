// node lib/runner.test.mjs — `slotRunner`: found or not, the arguments it gets, and the real CLI through a stand-in runner.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runnerArgs, runnerOf, slotArgs, statusArgs } from './runner.mjs'

const results = []
const same = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got])
const win = process.platform === 'win32'
const T = mkdtempSync(join(tmpdir(), 'peers-runner-'))

// which program
const said = []
const warn = t => said.push(t)
same('none set: null, and no word', [runnerOf({}, warn), said.length], [null, 0])
same('a full path', runnerOf({ slotRunner: [process.execPath, 'run'] }, warn), { file: process.execPath, args: ['run'] })
same('a name on PATH', runnerOf({ slotRunner: ['node'] }, warn, { PATH: join(process.execPath, '..') })?.args, [])
same('not found: null and one line', [runnerOf({ slotRunner: ['no-such-runner', 'run'] }, warn), said.splice(0).length], [null, 1])
same('not a list: null and one line', [runnerOf({ slotRunner: 'x run' }, warn), said.splice(0).length], [null, 1])

// the flags of `peers slot`
const o = (all, fast, mem, ...words) => ({ all, fast, mem, words })
same('no flags', slotArgs(['--', 'a b']), o(false, false, null, 'a b'))
same('each flag', slotArgs(['--all', '--mem', '2G', '--fast', '--', 'x', '--all', '--fast']), o(true, true, '2G', 'x', '--all', '--fast'))
same('no --: flags first', slotArgs(['--fast', 'npm', 'test', '--fast']), o(false, true, null, 'npm', 'test', '--fast'))
same('no --: --all at any place, as before', slotArgs(['npm', 'test', '--all']), o(true, false, null, 'npm', 'test'))
const r = { file: '/r', args: ['run'] }
same('its arguments', runnerArgs(r, ['a b', 'c'], { all: true, fast: true, mem: '2G', key: 'k', label: 'l' }), ['run', '--mem', '2G', '--fast', '--all', '--key', 'k', '--label', 'l', '--', 'a b', 'c'])
same('status: without the last run', [statusArgs(r, true), statusArgs({ args: ['x'] }, false)], [['--json'], ['x']])

// The CLI, with a stand-in runner that notes its arguments, then runs the command as the contract says.
const home = join(T, 'home')
const repo = join(T, 'repo')
const fake = join(T, 'fake.mjs')
const notes = join(T, 'notes')
mkdirSync(join(home, '.claude', 'peers'), { recursive: true })
mkdirSync(join(home, '.claude', 'sessions'), { recursive: true })
writeFileSync(join(home, '.claude', 'sessions', '1.json'), JSON.stringify({ pid: process.pid, sessionId: 'aaaa1111-0' }))
mkdirSync(join(repo, 'sub'), { recursive: true })
const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' })
git('init', '-q')
git('config', 'user.email', 't@t')
git('config', 'user.name', 't')
writeFileSync(join(repo, 'a.ts'), 'const first = the original line of a\n')
git('add', '.')
git('commit', '-qm', 'init')
writeFileSync(join(repo, 'a.ts'), 'const first = a line this session wrote\n')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'; import { spawnSync } from 'node:child_process'
const a = process.argv.slice(2)
appendFileSync(${JSON.stringify(notes)}, JSON.stringify(a) + '\\n')
if (a[0] !== 'run') { console.log('STATUS'); process.exit(0) }
process.env.PEERS_SLOT = '1'
const w = a.slice(a.indexOf('--') + 1), opts = { stdio: 'inherit' }
const r = w.length === 1 ? spawnSync(w[0], { ...opts, shell: true }) : spawnSync(w[0], w.slice(1), opts)
process.exit(r.status ?? 1)`,
)
const peers = fileURLToPath(new URL('../bin/peers.mjs', import.meta.url))
const vars = { ...process.env, HOME: home, USERPROFILE: home, PEERS_SESSION: 'aaaa1111-0' }
for (const k of ['PEERS_SLOT', 'CHECKS_LOCKED', 'CLAUDE_CODE_SESSION_ID']) delete vars[k]
const conf = c => writeFileSync(join(home, '.claude', 'peers', 'config.json'), JSON.stringify({ checkSlots: [join(T, 's.lock')], ...c }))
const run = (args, more = {}) => {
  const got = spawnSync(process.execPath, [peers, ...args], { cwd: join(repo, 'sub'), encoding: 'utf8', env: vars, ...more })
  return { code: got.status, out: got.stdout.replaceAll('\r', ''), err: got.stderr }
}
const noted = () => {
  const t = existsSync(notes) ? readFileSync(notes, 'utf8').trim().split('\n').map(x => JSON.parse(x)) : []
  rmSync(notes, { force: true })
  return t
}
const node = JSON.stringify(process.execPath)
const show = ['-e', 'console.log(JSON.stringify([process.argv.slice(1), require("path").basename(process.cwd())])); process.exit(7)', '--']

// The pool runs a line through sh: its cases here are POSIX only, as in checks.test.mjs.
if (!win) {
  conf({})
  same('unset: the slots here run it', [run(['slot', '--fast', '--', `${node} --version`]).out.trim(), noted().length], [process.version, 0])
}

conf({ slotRunner: [process.execPath, fake, 'run'] })
const odd = ['a  b', "c'd", '$X', '', '"', '--all']
let got = run(['slot', '--mem', '2G', '--', process.execPath, ...show, ...odd])
same('words arrive whole, in the folder it was called from', [got.code, got.out], [7, `${JSON.stringify([odd, 'sub'])}\n`])
let args = noted()[0] ?? []
same('the runner gets the flags and a label', [args.slice(0, 4), args[4]?.startsWith('sub: ')], [['run', '--mem', '2G', '--label'], true])
if (!win) {
  got = run(['slot', '--', `${node} -p "'a  b'" && exit 3`])
  same('one argument stays one shell line', [got.code, got.out, noted()[0]?.slice(-2)], [3, 'a  b\n', ['--', `${node} -p "'a  b'" && exit 3`]])
  same('inside a slot: no runner', [run(['slot', '--', 'exit 4'], { env: { ...vars, PEERS_SLOT: '1' } }).code, noted().length], [4, 0])
}
same('stdin goes through', run(['slot', '--', process.execPath, '-e', 'process.stdin.pipe(process.stdout)', 'x'], { input: 'in\nput' }).out, 'in\nput')
noted()
same("--status is the runner's", [run(['slot', '--status']).out, run(['slot', '--status', '--json']).out, noted()], ['STATUS\n', 'STATUS\n', [[], ['--json']]])

// check: its command goes through it, and its output still says whose failure it is
const gate = join(T, 'gate.mjs')
const fails = text => writeFileSync(gate, `console.log('files ' + process.env.PEERS_FILES); console.error(${JSON.stringify(text)}); process.exit(${text ? 1 : 0})`)
const check = { check: `${node} ${JSON.stringify(gate)}`, slotRunner: [process.execPath, fake, 'run'] }
conf(check)
run(['take', 'a.ts'], { cwd: repo })
fails('')
got = run(['check'])
args = noted()[0] ?? []
same('check: passes, with its files', [got.code, got.out.includes('files a.ts\n')], [0, true])
same('check: one key for each file set, and a label', args.slice(0, 5), ['run', '--key', 'peers check', '--label', 'repo: peers check'])
if (!win) same('check: inside a slot, no runner', [run(['check'], { env: { ...vars, PEERS_SLOT: '1' } }).code, noted().length], [0, 0])
fails('a.ts:1:7 lint error')
got = run(['check'])
same('check: a failure in your file fails', [got.code, got.err.includes('a.ts:1:7')], [1, true])
writeFileSync(join(home, '.claude', 'sessions', '2.json'), JSON.stringify({ pid: process.pid, sessionId: 'bbbb2222-0' }))
writeFileSync(join(repo, 'b.ts'), 'const second = a line of the other session\n')
run(['take', 'b.ts'], { cwd: repo, env: { ...vars, PEERS_SESSION: 'bbbb2222-0' } })
fails('b.ts:1:7 lint error')
got = run(['check'])
same("check: a failure only in a peer's file passes and names it", [got.code, got.out.includes('b.ts (cc-bbbb)')], [0, true])
noted()

// the runner is gone: one warning, and the work is done all the same
conf({ ...check, slotRunner: [join(T, 'gone'), 'run'] })
fails('')
got = run(['check'])
same('gone: the check still runs', [got.code, got.err.split('is not found').length - 1], [0, 1])
if (!win) {
  got = run(['slot', '--fast', '--mem', '1G', '--', process.execPath, ...show, 'a  b'])
  same('gone: the slots here run it', [got.code, got.out, got.err.split('is not found').length - 1], [7, `${JSON.stringify([['a  b'], 'sub'])}\n`, 1])

  // a signal to a check goes on to the runner
  const slow = join(T, 'slow.sh')
  writeFileSync(slow, `#!/bin/sh\ntrap 'echo stopped; exit 143' TERM\necho up\nwhile :; do sleep 0.1; done\n`, { mode: 0o755 })
  conf({ ...check, slotRunner: [slow] })
  const kid = spawn(process.execPath, [peers, 'check'], { cwd: repo, env: vars, stdio: ['ignore', 'pipe', 'inherit'] })
  let out = ''
  kid.stdout.on('data', d => {
    out += d
    if (`${d}`.includes('up')) kid.kill('SIGTERM')
  })
  const code = await new Promise(done => kid.on('close', done))
  same('a signal goes on', [code !== 0, out.includes('stopped')], [true, true])
}
rmSync(T, { recursive: true, force: true })

let bad = 0
for (const [name, ok, g] of results) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(g)}`}`)
  if (!ok) bad++
}
process.exit(bad ? 1 : 0)
