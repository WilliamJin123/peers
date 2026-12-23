// node lib/mail.test.mjs — messages between sessions: lib/mail.mjs, lib/mail-files.mjs, and `peers send` / `inbox` on a throwaway HOME.
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BURST, BURST_MS, findTarget, fromText, mailText, MAX_TEXT, previewText, refuse } from './mail.mjs'
import { mailbox, targetsSync } from './mail-files.mjs'

const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])

{
  const ts = [
    { session: 'eb847918-f786-4a99', id: 'cc-eb84', name: 'redesign' },
    { session: '35c4bf03-8b4d-4eb8', id: 'cc-35c4', name: 'ui, writing, video' },
    { session: 'pi_01a29980-2a03-7414-92bf-3fb9bbe0e762', id: 'pi-e762', name: 'storage-tiers' },
    { session: 'pi_01a29e9a-0a63-7469-ac93-7d727efa4b3b', id: 'pi-4b3b', name: null },
    { session: '99990000-1111', id: 'cc-9999', name: 'redesign two' },
  ]
  const id = w => findTarget(ts, w).hit?.id ?? findTarget(ts, w).many?.map(t => t.id) ?? null
  check('find: a name, any case, with @', id('@Redesign'), 'cc-eb84')
  check('find: a short id', id('pi-4b3b'), 'pi-4b3b')
  check('find: the short id alone', id('e762'), 'pi-e762')
  check('find: a whole session id', id('pi_01a29980-2a03-7414-92bf-3fb9bbe0e762'), 'pi-e762')
  check('find: a session id without its prefix', id('01a29980-2a03'), 'pi-e762')
  check('find: a start two sessions share', id('01a29'), ['pi-e762', 'pi-4b3b'])
  check('find: a name in words, or its start', [id('ui-writing-video'), id('storage')], ['cc-35c4', 'pi-e762'])
  check('find: a start two names share', id('redes'), ['cc-eb84', 'cc-9999'])
  check('find: none', [id('nobody'), id('')], [null, null])
}
{
  const named = (...names) => names.map((name, i) => ({ session: `s${i}`, id: `cc-000${i}`, name }))
  const found = (ts, w) => findTarget(ts, w).hit?.name ?? findTarget(ts, w).many?.map(t => t.name) ?? null
  const ru = named('тесты api', 'деплой api')
  check('non-Latin: each by its name in words', [found(ru, 'тесты-api'), found(ru, 'Деплой_API')], ['тесты api', 'деплой api'])
  check('non-Latin: the shared Latin part matches neither', found(ru, 'api'), null)
  check('non-Latin: a name nobody has does not fall to the Latin part', found(named('api'), 'тесты api'), null)
  check('non-Latin: a start, one and two', [found(ru, 'тест'), found(named('тесты api', 'тесты ui'), 'тесты')], ['тесты api', ['тесты api', 'тесты ui']])
  const many = named('部署 api', 'テスト api', 'परीक्षण api', 'اختبار ٢')
  check('non-Latin: other scripts, their marks and digits', ['部署-api', 'テスト-api', 'परीक्षण-api', 'اختبار-٢'].map(w => found(many, w)), ['部署 api', 'テスト api', 'परीक्षण api', 'اختبار ٢'])
  check('non-Latin: a start does not end before a vowel sign', found(named('की api'), 'क'), null)
  const fr = named('café ui', 'cafe ui')
  check('accents: kept', [found(fr, 'café-ui'), found(fr, 'cafe-ui')], ['café ui', 'cafe ui'])
  check('accents: composed and apart are one name', [found(fr, 'CAFE\u0301 UI'), found(named('cafe\u0301 ui'), 'café-ui')], ['café ui', 'cafe\u0301 ui'])
  check('accents: the plain letter is not a start of the accented one', [found(named('café'), 'cafe'), found(named('q\u0308a'), 'q')], [null, null])
  const em = named('🚀', '🔥', '🚀 api', '🔥 api')
  check('emoji only: each its own', [found(em, '🚀'), found(em, '@🔥')], ['🚀', '🔥'])
  check('emoji: kept beside words', [found(em, '🔥-api'), found(em, '🚀-api'), found(em, 'api')], ['🔥 api', '🚀 api', null])
  check('emoji: one nobody has', [found(em, '🎉'), found(named('🚀'), '🔥')], [null, null])
  check('emoji: a part of a joined or toned one is no start', [found(named('👨\u200d💻'), '👨'), found(named('👍🏽'), '👍')], [null, null])
  check('signs that tell names apart stay', [found(named('c'), 'c#'), found(named('c'), 'c++')], [null, null])
  check('punctuation only: no match by an empty slug', [found(named('...', '!!'), '??'), found(named('...', '!!'), '!!'), found(named('api'), '--')], [null, '!!', null])
}
{
  const m = { id: 'm1', by: 'pi-e762', name: 'storage-tiers', text: 'The move is done.\nPull main.', at: 1 }
  check('from: name and short id', fromText(m), 'storage-tiers (pi-e762)')
  check('from: no name', fromText({ ...m, name: null }), 'pi-e762')
  check('from: a long name is cut', fromText({ ...m, name: 'x'.repeat(60) }), `${'x'.repeat(39)}… (pi-e762)`)
  check('preview: one line, cut', previewText(m, 22), 'Message from storage-tiers (pi-e762): The move is done. Pul…')
  check('text: who, not the user, the words, how to answer', ['Message from storage-tiers (pi-e762)', 'not the user', 'The move is done.\nPull main.', 'peers send pi-e762'].every(x => mailText(m).includes(x)), true)
  check('refuse: empty, long, a burst', [refuse(' ', [], 1), refuse('x'.repeat(MAX_TEXT + 1), [], 1), refuse('x', Array(BURST).fill(5), 6)].every(Boolean), true)
  check('refuse: an old burst, a normal one', [refuse('x', Array(BURST).fill(5), 5 + BURST_MS), refuse('x', [], 1)], [null, null])
}

// The CLI, with this process as each session's own.
const home = mkdtempSync(join(tmpdir(), 'peers-mail-'))
const put = (path, v) => (mkdirSync(join(home, '.claude', path, '..'), { recursive: true }), writeFileSync(join(home, '.claude', path), JSON.stringify(v)))
const cli = fileURLToPath(new URL('../bin/peers.mjs', import.meta.url))
const as = (session, args, input) =>
  new Promise(done => {
    const env = { ...process.env, HOME: home, USERPROFILE: home, PEERS_SESSION: session }
    const kid = execFile(process.execPath, [cli, ...args], { cwd: home, env }, (err, stdout, stderr) => done({ code: err?.code ?? 0, out: `${stdout}${stderr}`.trim() }))
    kid.stdin.end(input ?? '')
  })
const now = Date.now()
const A = 'aaaa1111-0000'
const B = 'pi_01a29980-2a03-7414-92bf-3fb9bbe0e762'
put(`sessions/${process.pid}.json`, { pid: process.pid, sessionId: A, name: 'redesign', nameSource: 'user', status: 'idle', startedAt: now - 5000, cwd: '/w/peers' })
put(`peers-mods/${process.pid}.json`, { pid: process.pid, session: A, version: '0.62.0', at: now, beat: now })
put(`peers-run/agents/${process.pid}.json`, { session: B, agent: 'pi', name: 'storage-tiers', status: 'busy', mail: true, cwd: '/w' })
// pi's own Claude Code child: in the running list, no mod. process.ppid is alive.
put(`sessions/${process.ppid}.json`, { pid: process.ppid, sessionId: 'cccc3333-0000', status: 'busy', startedAt: now })

check('targets: both agents, not a session with no mod', targetsSync(home).map(t => [t.id, t.name, t.ready]), [['pi-e762', 'storage-tiers', true], ['cc-aaaa', 'redesign', true]])
{
  const { out } = await as(A, ['send'])
  check('send: alone it says who you are and lists the others', ['You are redesign (cc-aaaa).', 'storage-tiers  (pi-e762)  pi, busy, w'].map(x => out.includes(x)), [true, true])
}
check('send: nobody by that name, or itself', [(await as(A, ['send', 'nobody', 'hi'])).code, (await as(A, ['send', 'redesign', 'me'])).code], [1, 1])

const box = mailbox(home)
{
  // The receiver takes it while the sender waits.
  const poll = setInterval(() => box.tell(B, box.unread(B).map(m => m.id)), 50)
  const r = await as(A, ['send', 'storage-tiers', 'hello', '--help', 'me'])
  clearInterval(poll)
  check('send: the sender hears it arrived', /^sent m\w+: storage-tiers has it$/.test(r.out), true)
  check('told: the message, whole, from the sender', box.told(B).map(m => [m.from, m.by, m.name, m.text]), [[A, 'cc-aaaa', 'redesign', 'hello --help me']])
}
{
  const r = await as(B, ['send', 'cc-aaaa', '-'], 'a `quoted` $line\nand a second\n')
  check('send: not read yet', /not read yet: redesign is idle/.test(r.out), true)
  const got = JSON.parse((await as(A, ['inbox', '--json'])).out)
  check('inbox --json: the text its model reads', [got.length, got[0].text.includes('a `quoted` $line\nand a second'), got[0].text.startsWith('Message from storage-tiers (pi-e762)')], [1, true, true])
  await as(A, ['inbox', '--told', got[0].id, '../../x'])
  check('inbox --told: it has it, once', [JSON.parse((await as(A, ['inbox', '--json'])).out), box.told(A).length], [[], 1])
  check('inbox: the record', (await as(A, ['inbox'])).out.includes('storage-tiers (pi-e762): a `quoted`'), true)
}
{
  put(`peers-run/agents/${process.pid}.json`, { session: B, agent: 'pi', name: 'storage-tiers' })
  check('send: an older peers there', (await as(A, ['send', 'storage-tiers', 'x'])).out.includes('gets it after a reload'), true)
  for (let i = 0; i < BURST; i++) box.send({ id: `b${i}`, from: A, by: 'cc-aaaa', name: null, to: B, text: 'x', at: Date.now() })
  const r = await as(A, ['send', 'storage-tiers', 'x'])
  check('send: a burst stops', [r.code, r.out.includes('not sent')], [1, true])
  check('box: no half-written file', readdirSync(join(home, '.claude/peers-mail', B, 'new')).every(f => f.endsWith('.json')), true)
}
rmSync(home, { recursive: true, force: true })

let bad = 0
for (const [name, ok, got, want] of results) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
  if (!ok) bad++
}
process.exit(bad ? 1 : 0)
