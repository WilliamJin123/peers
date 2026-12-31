// node lib/board.test.mjs — lib/board.mjs: Jira against a fake server (Cloud and Data Center), acli and gh by their argv, a custom module.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { backlog, boardOf, ended, github, jira, jiraAcli, OLD_KEYS, statusesOf } from './board.mjs'
import { shortTicket } from './core.mjs'

const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])

// A fake Jira: records each call; `cloud` false answers /search/jql with 404, as Data Center does.
const fake = cloud => {
  const calls = [], log = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', d => (body += d))
    req.on('end', () => {
      const u = new URL(req.url, 'http://x')
      calls.push({ method: req.method, path: u.pathname, jql: u.searchParams.get('jql'), auth: req.headers.authorization, body: body ? JSON.parse(body) : null })
      const send = (code, v) => (res.writeHead(code, { 'Content-Type': 'application/json' }), res.end(v === undefined ? '' : JSON.stringify(v)))
      const p = u.pathname.replace('/rest/api/2', '')
      if (p === '/search/jql' && !cloud) return send(404, { errorMessages: ['no'] })
      if (p === '/search/jql' || p === '/search') return send(200, { issues: [{ key: 'PROJ-1', fields: { summary: 'Fix login', status: { name: 'To Do' }, comment: { comments: log.map(body => ({ body })) } } }] })
      if (p === '/issue/PROJ-1' && req.method === 'GET') return send(200, { key: 'PROJ-1', fields: { summary: 'Fix login', comment: { comments: log.map(body => ({ body })) } } })
      if (p === '/issue/PROJ-1/comment' && req.method === 'POST') log.push(JSON.parse(body).body)
      if (p === '/issue/NOPE' || p === '/issue/NOPE/transitions') return send(404, { errorMessages: ['Issue does not exist'] })
      if (p === '/issue/PROJ-1/transitions' && req.method === 'GET')
        return send(200, {
          transitions: [
            { id: '11', name: 'Start work', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
            { id: '31', name: 'Resolve', to: { name: 'Closed', statusCategory: { key: 'done' } } },
            { id: '21', name: 'Stop work', to: { name: 'To Do', statusCategory: { key: 'new' } } },
          ],
        })
      if (p === '/myself') return send(200, cloud ? { accountId: 'acc-1' } : { name: 'will' })
      return send(204)
    })
  })
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ calls, log, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })))
}

// Cloud: /search/jql, basic auth, accountId, a close by status category when no name matches.
{
  const j = await fake(true)
  const b = jira({ url: j.url }, { JIRA_API_TOKEN: 't', JIRA_EMAIL: 'w@x' })
  check('jira cloud: ready lines', await b.ready(), 'PROJ-1 - Fix login (To Do)')
  check('jira cloud: search path and default jql', [j.calls[0].path, /currentUser\(\)/.test(j.calls[0].jql)], ['/rest/api/2/search/jql', true])
  check('jira cloud: basic auth', j.calls[0].auth, `Basic ${Buffer.from('w@x:t').toString('base64')}`)
  j.calls.length = 0
  check('jira: claim gives the title', await b.claim('PROJ-1'), { title: 'Fix login', others: [] })
  check(
    'jira: claim moves by target name, assigns by accountId',
    j.calls.filter(c => c.method !== 'GET').map(c => [c.path, c.body]),
    [
      ['/rest/api/2/issue/PROJ-1/transitions', { transition: { id: '11' } }],
      ['/rest/api/2/issue/PROJ-1/assignee', { accountId: 'acc-1' }],
    ],
  )
  j.calls.length = 0
  await b.note('PROJ-1', 'abc1234 Fix the form')
  check('jira: note is a comment', [j.calls[0].path, j.calls[0].body], ['/rest/api/2/issue/PROJ-1/comment', { body: 'abc1234 Fix the form' }])
  j.calls.length = 0
  await b.close('PROJ-1', 'shipped (abc1234)')
  check(
    'jira: close moves into done, then comments',
    j.calls.filter(c => c.method === 'POST').map(c => c.body),
    [{ transition: { id: '31' } }, { body: 'Done: shipped (abc1234)' }],
  )
  check('jira: no open items', b.open('PROJ-1'), [])
  let err = null
  await b.claim('NOPE').catch(e => (err = e.message))
  check('jira: claim of a missing issue throws', /404/.test(err), true)
  j.close()
}

// Data Center: /search only, a PAT as Bearer, a name for the assignee, a status named in the config.
{
  const j = await fake(false)
  const b = jira({ url: `${j.url}/`, jql: 'project = PROJ', assign: true }, { JIRA_API_TOKEN: 'pat' }, undefined, '', statusesOf({ statuses: { doing: 'start work' } }))
  check('jira dc: ready falls back to /search', [await b.ready(), j.calls.map(c => c.path)], ['PROJ-1 - Fix login (To Do)', ['/rest/api/2/search/jql', '/rest/api/2/search']])
  check('jira dc: own jql, bearer', [j.calls[1].jql, j.calls[1].auth], ['project = PROJ', 'Bearer pat'])
  j.calls.length = 0
  await b.claim('PROJ-1')
  check('jira dc: transition by its own name, assignee by name', j.calls.filter(c => c.method === 'PUT' || c.method === 'POST').map(c => c.body), [{ transition: { id: '11' } }, { name: 'will' }])
  j.close()
}

// Status names: one map for every board.
{
  check('statuses: defaults', statusesOf({}), { ready: 'To Do', doing: 'In Progress', done: 'Done', waiting: null, testing: null })
  check('statuses: github doing is a label', statusesOf({ board: 'github' }).doing, 'in progress')
  check('statuses: set, blanks and strangers dropped', statusesOf({ statuses: { waiting: 'Needs Human Input', done: ' ', x: 'y' } }), { ready: 'To Do', doing: 'In Progress', done: 'Done', waiting: 'Needs Human Input', testing: null })
  check('statuses: old keys named', OLD_KEYS({ jira: { claim: 'a', close: 'b' }, github: { label: 'c' } }), ['jira.claim', 'jira.close', 'github.label'])
  const ran = []
  const out = { list: JSON.stringify({ tasks: [{ id: 'WA-9', title: 'Pick a plan', status: 'Waits' }] }), config: 'To Do, Doing, Waits, Shipped\n' }
  const b = backlog(args => (ran.push(args), { status: 0, stdout: args[0] === '--version' ? '1' : out[args[0] === 'config' ? 'config' : 'list'] }), '', statusesOf({ statuses: { doing: 'Doing', done: 'Shipped', waiting: 'Waits' } }))
  check('backlog: waiting lists its status', [b.waiting(), ran.at(-1)], [[{ id: 'WA-9', title: 'Pick a plan' }], ['task', 'list', '-s', 'Waits', '--json']])
  check('backlog: names from its config', b.names(), ['To Do', 'Doing', 'Waits', 'Shipped'])
  ran.length = 0
  b.held()
  check('backlog: held reads the doing name', ran.at(-1), ['task', 'list', '-s', 'Doing', '--json'])
  check('backlog: no waiting name, no read', backlog(() => ({ status: 0, stdout: '1' })).waiting(), [])
  const t = backlog(args => (ran.push(args), { status: 0, stdout: args[0] === '--version' ? '1' : out.list }), '', statusesOf({ statuses: { testing: 'In Testing' } }))
  check('backlog: testing lists its status', [t.testing(), ran.at(-1)], [[{ id: 'WA-9', title: 'Pick a plan' }], ['task', 'list', '-s', 'In Testing', '--json']])
  check('backlog: no testing name, no read', backlog(() => ({ status: 0, stdout: '1' })).testing(), [])
}

// Lint: a missing line, and with ends, a time past.
{
  const now = Date.parse('2026-11-15T12:00:00Z')
  check('ended: time past', ended('x\nTest ends: 2026-11-15 00:25Z (clean day)', 'Test ends:', now), true)
  check('ended: T form, future', ended('Test ends: 2026-11-16T00:25Z', 'Test ends:', now), false)
  check('ended: a date alone ends at its last second', [ended('Test ends: 2026-11-15', 'Test ends:', now), ended('Test ends: 2026-11-14', 'Test ends:', now)], [false, true])
  check('ended: the last line wins', ended('Test ends: 2026-11-15 00:25Z\nTest ends: 2026-11-17 01:27Z', 'Test ends:', now), false)
  check('ended: no time, not past', ended('Test ends: when the soak is clean', 'Test ends:', now), false)
  const views = { 'WA-1': 'Test ends: 2000-01-01 00:00Z', 'WA-2': 'Test ends: 2999-01-01 00:00Z', 'WA-3': 'no line' }
  const list = JSON.stringify({ tasks: Object.keys(views).map(id => ({ id })) })
  const b = backlog(args => ({ status: 0, stdout: args[0] === '--version' ? '1' : args[1] === 'list' ? list : views[args[2]] }))
  check('lint: missing line and time past', b.lint([{ status: 'In Testing', needs: 'Test ends:', ends: true }]), ['In Testing, no "Test ends:" line: WA-3', 'In Testing, "Test ends:" time past: WA-1'])
  check('lint: no ends, no time check', b.lint([{ status: 'In Testing', needs: 'Test ends:' }]), ['In Testing, no "Test ends:" line: WA-3'])
}

// No token: one plain message.
{
  let err = null
  await jira({ url: 'http://127.0.0.1:1' }, {}).ready().catch(e => (err = e.message))
  check('jira: no token says what to set', /JIRA_API_TOKEN/.test(err), true)
}

// acli: the argv it runs, and both JSON shapes it may print.
{
  const ran = []
  const out = {
    search: JSON.stringify([{ key: 'PROJ-1', fields: { summary: 'Fix login', status: { name: 'To Do' } } }]),
    view: JSON.stringify({ key: 'PROJ-1', fields: { summary: 'Fix login' } }),
  }
  const b = jiraAcli({ jql: 'project = PROJ' }, args => (ran.push(args), { status: 0, stdout: out[args[2]] ?? '' }))
  check('acli: ready', b.ready(), 'PROJ-1 - Fix login (To Do)')
  check('acli: search argv', ran[0], ['jira', 'workitem', 'search', '--jql', 'project = PROJ', '--fields', 'key,summary,status', '--limit', '50', '--json'])
  ran.length = 0
  check('acli: claim gives the title', b.claim('PROJ-1'), { title: 'Fix login', others: [] })
  check('acli: claim moves and self-assigns', ran.slice(1), [
    ['jira', 'workitem', 'transition', '--key', 'PROJ-1', '--status', 'In Progress', '--yes'],
    ['jira', 'workitem', 'assign', '--key', 'PROJ-1', '--assignee', '@me', '--yes'],
  ])
  ran.length = 0
  b.note('PROJ-1', 'abc1234 Fix the form')
  b.close('PROJ-1', 'shipped')
  check('acli: note and close', ran, [
    ['jira', 'workitem', 'comment', 'create', '--key', 'PROJ-1', '--body', 'abc1234 Fix the form'],
    ['jira', 'workitem', 'transition', '--key', 'PROJ-1', '--status', 'Done', '--yes'],
    ['jira', 'workitem', 'comment', 'create', '--key', 'PROJ-1', '--body', 'Done: shipped'],
  ])
  check('acli: keys upper case', b.key('proj-7'), 'PROJ-7')
  {
    const w = []
    const a2 = jiraAcli({}, args => (w.push(args), { status: 0, stdout: JSON.stringify([{ key: 'PROJ-4', fields: { summary: 'Approve copy' } }]) }), '', statusesOf({ statuses: { waiting: 'Blocked' } }))
    check('acli: waiting by status name', [a2.waiting(), w[0][4]], [[{ id: 'PROJ-4', title: 'Approve copy' }], 'assignee = currentUser() AND status = "Blocked" ORDER BY updated DESC'])
    check('acli: no waiting name, no call', jiraAcli({}, () => { throw new Error('called') }).waiting(), [])
    const w3 = []
    const a3 = jiraAcli({ testingJql: 'status = QA' }, args => (w3.push(args), { status: 0, stdout: '[]' }), '', statusesOf({ statuses: { testing: 'QA' } }))
    check('acli: testing takes its own JQL', [a3.testing(), w3[0][4]], [[], 'status = QA'])
  }
  out.search = JSON.stringify({ things: [{ key: 'PROJ-3' }] })
  let shape = null
  try {
    b.ready()
  } catch (e) {
    shape = e.message
  }
  check('acli: an unknown JSON shape fails loud', /cannot read \(keys: things\)/.test(shape), true)
  out.search = JSON.stringify({ issues: [], total: 0 })
  check('acli: an empty result is empty', b.ready(), '')
  const stuck = jiraAcli({}, () => ({ status: null, error: { code: 'ETIMEDOUT' } }))
  let slow = null
  try {
    stuck.ready()
  } catch (e) {
    slow = e.message
  }
  check('acli: a hang times out', /no answer in 30 s/.test(slow), true)
  const noDone = jiraAcli({}, args => (args[2] === 'transition' ? { status: 1, stderr: 'Resolution is required' } : { status: 0, stdout: '' }))
  let held = null
  try {
    noDone.close('PROJ-1', 'x')
  } catch (e) {
    held = e.message
  }
  check('acli: a close that cannot move fails', /Resolution is required/.test(held), true)
  out.search = JSON.stringify({ issues: [{ key: 'PROJ-2', summary: 'Flat', status: 'In Review' }] })
  check('acli: flat JSON shape', b.ready(), 'PROJ-2 - Flat (In Review)')
  const missing = jiraAcli({}, () => ({ status: 1, stderr: 'work item not found' }))
  let err = null
  try {
    missing.claim('NOPE-1')
  } catch (e) {
    err = e.message
  }
  check('acli: a missing item fails the claim', /not found/.test(err), true)
  const none = jiraAcli({}, () => ({ status: null, error: { code: 'ENOENT' } }))
  try {
    none.ready()
  } catch (e) {
    err = e.message
  }
  check('acli: not installed says so', /acli not on PATH/.test(err), true)
  check('jira picks acli by default, rest on ask', [(await boardOf({ board: 'jira' }, '.')).ready === undefined, typeof (await boardOf({ board: 'jira', jira: { via: 'rest' } }, '.')).ready], [false, 'function'])
}

// gh: the argv it runs; ids are full, owner/repo#N.
{
  const ran = []
  const R = 'acme/tasks'
  const out = { body: '- [x] #1 done\n- [ ] #2 tests pass\n  * [ ] nested\ntext - [ ] not a box', state: 'OPEN', labelMissing: false }
  const fake = args => {
    ran.push(args)
    const [a, b] = args
    if (a === 'repo') return { status: 0, stdout: JSON.stringify({ nameWithOwner: 'acme/here' }) }
    if (a === 'issue' && b === 'list')
      return { status: 0, stdout: JSON.stringify([{ number: 3, title: 'Fix login', labels: [] }, { number: 4, title: 'Taken', labels: [{ name: 'in progress' }] }]) }
    if (a === 'issue' && b === 'view')
      return { status: 0, stdout: JSON.stringify(args.includes('body') ? { body: out.body } : { title: 'Fix login', state: out.state }) }
    if (a === 'issue' && b === 'edit' && args.includes('--add-label') && out.labelMissing) return { status: 1, stderr: "'in progress' not found" }
    if (a === 'label') return (out.labelMissing = false), { status: 0, stdout: '' }
    return { status: 0, stdout: '' }
  }
  const b = github({ repo: R }, fake)
  {
    const w = []
    const g = github({ repo: R }, args => (w.push(args), { status: 0, stdout: JSON.stringify([{ number: 8, title: 'Pick a price' }]) }), '', statusesOf({ board: 'github', statuses: { waiting: 'needs human' } }))
    check('gh: waiting is a label', [g.waiting(), w[0]], [[{ id: 'acme/tasks#8', title: 'Pick a price' }], ['issue', 'list', '--repo', R, '--state', 'open', '--label', 'needs human', '--json', 'number,title', '--limit', '50']])
    const g2 = github({ repo: R }, args => (w.push(args), { status: 0, stdout: '[]' }), '', statusesOf({ board: 'github', statuses: { testing: 'in testing' } }))
    check('gh: testing is a label', [g2.testing(), w.at(-1).slice(6, 8)], [[], ['--label', 'in testing']])
  }
  check('gh: keys', [b.key('12'), b.key('#12'), b.key('other/x#5'), b.key(' 7 ')], ['acme/tasks#12', 'acme/tasks#12', 'other/x#5', 'acme/tasks#7'])
  check('gh: ready leaves out the taken', b.ready(), '#3 - Fix login')
  check('gh: ready argv', ran.at(-1), ['issue', 'list', '--repo', R, '--state', 'open', '--json', 'number,title,labels', '--limit', '50'])
  ran.length = 0
  check('gh: claim gives the title', b.claim('acme/tasks#3'), { title: 'Fix login', others: [] })
  check('gh: claim labels and self-assigns', ran.slice(1), [
    ['issue', 'edit', '3', '--repo', R, '--add-label', 'in progress'],
    ['issue', 'edit', '3', '--repo', R, '--add-assignee', '@me'],
  ])
  ran.length = 0
  out.labelMissing = true
  b.claim('acme/tasks#3')
  check('gh: first claim makes the label', ran.slice(1, 4).map(x => x.slice(0, 2)), [['issue', 'edit'], ['label', 'create'], ['issue', 'edit']])
  out.state = 'CLOSED'
  let shut = null
  try {
    b.claim('acme/tasks#3')
  } catch (e) {
    shut = e.message
  }
  check('gh: a closed issue fails the claim', /is closed/.test(shut), true)
  check('gh: open lists unticked boxes', b.open('acme/tasks#3'), ['- [ ] #2 tests pass', '* [ ] nested'])
  check('gh: open hint', b.openHint('acme/tasks#3'), 'Tick each box on the issue: gh issue view 3 --repo acme/tasks --web.')
  ran.length = 0
  b.note('acme/tasks#3', 'abc1234 Fix the form')
  b.close('acme/tasks#3', 'shipped')
  check('gh: note and close', ran, [
    ['issue', 'comment', '3', '--repo', R, '--body', 'abc1234 Fix the form'],
    ['issue', 'close', '3', '--repo', R, '--reason', 'completed', '--comment', 'Done: shipped'],
    ['issue', 'edit', '3', '--repo', R, '--remove-label', 'in progress'],
  ])
  const cwd = github({}, fake)
  check('gh: no repo set: the cwd repo', cwd.key('9'), 'acme/here#9')
  const searched = github({ repo: R, search: 'label:bug' }, args => (ran.push(args), fake(args)))
  check('gh: search keeps every hit', [searched.ready(), ran.at(-1).slice(-2)], ['#3 - Fix login\n#4 - Taken', ['--search', 'label:bug']])
  const noClose = github({ repo: R }, args => (args[1] === 'close' ? { status: 1, stderr: 'HTTP 403' } : { status: 0, stdout: '' }))
  let held = null
  try {
    noClose.close('acme/tasks#3', 'x')
  } catch (e) {
    held = e.message
  }
  check('gh: a close that fails throws', /HTTP 403/.test(held), true)
  let bad = null
  try {
    b.note('WA-12', 'x')
  } catch (e) {
    bad = e.message
  }
  check('gh: a foreign id fails loud', /not a GitHub issue: WA-12/.test(bad), true)
  const none = github({ repo: R }, () => ({ status: null, error: { code: 'ENOENT' } }))
  try {
    none.ready()
  } catch (e) {
    bad = e.message
  }
  check('gh: not installed says so', /gh not on PATH/.test(bad), true)
  check('gh: picked by board', (await boardOf({ board: 'github', github: { repo: R } }, '.')).name, 'github')
  check('short ticket', [shortTicket('acme/tasks#12'), shortTicket('WA-12'), shortTicket(undefined)], ['#12', 'WA-12', null])
}

// A custom module, by a path relative to the config's folder.
{
  const dir = mkdtempSync(`${tmpdir()}/peers-board-`)
  writeFileSync(`${dir}/mine.mjs`, "export default cfg => ({ name: 'mine', ready: () => `from ${cfg.mine.team}`, claim: id => ({ title: `T ${id}` }), note() {}, close() {} })\n")
  const b = await boardOf({ board: './mine.mjs', mine: { team: 'red' } }, dir)
  check('custom: its calls, defaults for the rest', [await b.ready(), await b.claim('X-1'), b.open('X-1'), b.on()], ['from red', { title: 'T X-1' }, [], true])
  writeFileSync(`${dir}/half.mjs`, "export default () => ({ ready: () => '', claim: () => ({}) })\n")
  const err = await boardOf({ board: './half.mjs' }, dir).then(() => '', e => e.message)
  check('custom: a needed method left out fails at load, by name', /board \.\/half\.mjs: lacks note, close/.test(err), true)
  check('default: backlog', (await boardOf({}, dir)).name, 'backlog')
}

// Backlog.md by its argv: a fake board in memory. Holder marks live beside the board's own assignees, one edit per change.
{
  const tasks = { 'WA-1': { id: 'WA-1', title: 'One', status: 'To Do', assignees: ['@william'] } }
  const ran = []
  const fake = args => {
    ran.push(args)
    if (args[0] === '--version') return { status: 0 }
    const [, verb, id] = args
    if (verb === 'view') return tasks[id] ? { status: 0, stdout: JSON.stringify({ task: tasks[id] }) } : { status: 1, stderr: 'not found' }
    if (verb === 'list') return { status: 0, stdout: JSON.stringify({ tasks: Object.values(tasks).filter(t => t.status === args[args.indexOf('-s') + 1]) }) }
    if (verb === 'edit') {
      const at = f => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined)
      if (at('-s')) tasks[id].status = at('-s')
      if (at('-a') !== undefined) tasks[id].assignees = at('-a') ? at('-a').split(',') : []
      return { status: 0, stdout: '' }
    }
    return { status: 0, stdout: '' }
  }
  const b = backlog(fake)
  check('backlog: claim gives the title', b.claim('WA-1', ['peers-dev-85d6']), { id: 'WA-1', title: 'One', others: [], from: 'To Do' })
  check('backlog: claim is one edit, status and mark', ran.filter(a => a[1] === 'edit'), [['task', 'edit', 'WA-1', '-s', 'In Progress', '-a', '@william,@peers:peers-dev-85d6']])
  check('backlog: held reads the marks', b.held(), [{ id: 'WA-1', title: 'One', holders: ['peers-dev-85d6'], updated: null }])
  ran.length = 0
  b.hold('WA-1', ['peers-dev-85d6'])
  check('backlog: hold with no change writes nothing', ran.filter(a => a[1] === 'edit'), [])
  b.hold('WA-1', ['a-1', 'b-2'])
  check('backlog: hold keeps the board own', tasks['WA-1'].assignees, ['@william', '@peers:a-1', '@peers:b-2'])
  b.release('WA-1')
  check('backlog: release', [tasks['WA-1'].status, tasks['WA-1'].assignees], ['To Do', ['@william']])
  b.claim('WA-1', ['a-1'])
  ran.length = 0
  b.close('WA-1', 'shipped')
  check('backlog: close drops the marks in the same edit', ran.filter(a => a[1] === 'edit'), [['task', 'edit', 'WA-1', '-s', 'Done', '--final-summary', 'shipped', '-a', '@william']])
  tasks['WA-1'].assignees = ['@peers:x-1']
  b.release('WA-1')
  check('backlog: the last mark off clears', ran.at(-1).slice(-2), ['-a', ''])
}

// A Backlog.md that fails is not "no board".
{
  const said = f => {
    try {
      return f()
    } catch (e) {
      return e.message
    }
  }
  let asked = 0
  const slow = backlog(() => (asked++, { status: null, error: { code: 'ETIMEDOUT' } }))
  const no = 'backlog --version: no answer in 30 s'
  check('backlog: no answer fails each call, asked once', [said(() => slow.claim('WA-1')), said(() => slow.close('WA-1', 'x')), said(slow.on), asked], [no, no, no, 1])
  check('backlog: a broken install fails', said(backlog(() => ({ status: 1, stderr: null })).on), 'backlog --version: exit 1')
  const gone = () => ({ status: null, error: { code: 'ENOENT' } })
  check('backlog: not installed, no board set: off', [backlog(gone).on(), backlog(gone).claim('WA-1')], [false, { title: null }])
  check('backlog: not installed, a board set: says so', said(() => backlog(gone, '', undefined, true).claim('WA-1')), 'backlog not on PATH (npm i -g backlog.md)')
}

// GitHub: In Progress is the label; held gives full ids and no marks; release takes the label off.
{
  const ran = []
  const b = github({ repo: 'acme/tasks' }, args => (ran.push(args), args[1] === 'list' ? { status: 0, stdout: JSON.stringify([{ number: 4, title: 'Taken' }]) } : args[1] === 'view' ? { status: 0, stdout: JSON.stringify({ title: 'T', state: 'OPEN' }) } : { status: 0, stdout: '' }))
  check('gh: held', b.held(), [{ id: 'acme/tasks#4', title: 'Taken', holders: [], updated: null }])
  check('gh: held argv', ran.at(-1), ['issue', 'list', '--repo', 'acme/tasks', '--state', 'open', '--label', 'in progress', '--json', 'number,title,comments,updatedAt', '--limit', '100'])
  ran.length = 0
  b.claim('acme/tasks#4', ['peers-dev-85d6'])
  check('gh: claim names the holder in a comment', ran.at(-1), ['issue', 'comment', '4', '--repo', 'acme/tasks', '--body', 'peers: peers-dev-85d6 holds this'])
  ran.length = 0
  b.release('acme/tasks#4')
  check('gh: release', ran.map(a => a.slice(0, 2).concat(a.includes('--remove-label') ? ['-label'] : [])), [['issue', 'view'], ['issue', 'edit', '-label'], ['issue', 'comment']])
}

// Many machines, one board: each adapter changes only its own machine's holders.
{
  const tasks = { 'WA-1': { id: 'WA-1', title: 'One', status: 'To Do', assignees: ['@william'] } }
  const fake = args => {
    if (args[0] === '--version') return { status: 0 }
    const [, verb, id] = args
    if (verb === 'view') return { status: 0, stdout: JSON.stringify({ task: tasks[id] }) }
    if (verb === 'list') return { status: 0, stdout: JSON.stringify({ tasks: Object.values(tasks).filter(t => t.status === args[args.indexOf('-s') + 1]) }) }
    const at = f => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined)
    if (at('-s')) tasks[id].status = at('-s')
    if (at('-a') !== undefined) tasks[id].assignees = at('-a') ? at('-a').split(',') : []
    return { status: 0, stdout: '' }
  }
  const m1 = backlog(fake, 'w@one'), m2 = backlog(fake, 'k@two')
  m1.claim('WA-1', ['w@one/a-1'])
  check('backlog 2: second machine is told of the first', m2.claim('WA-1', ['k@two/b-2']).others, ['w@one/a-1'])
  check('backlog 2: both marks', tasks['WA-1'].assignees, ['@william', '@peers:w@one/a-1', '@peers:k@two/b-2'])
  m2.hold('WA-1', [])
  check('backlog 2: a hold drops only its own', tasks['WA-1'].assignees, ['@william', '@peers:w@one/a-1'])
  m2.hold('WA-1', ['k@two/b-2'])
  check('backlog 2: others', [m1.others('WA-1'), m2.others('WA-1')], [['k@two/b-2'], ['w@one/a-1']])
  check('backlog 2: release while another holds: stays', [m1.release('WA-1', true), tasks['WA-1'].status, tasks['WA-1'].assignees], [false, 'In Progress', ['@william', '@peers:k@two/b-2']])
  check('backlog 2: the last one out queues it', [m2.release('WA-1', true), tasks['WA-1'].status, tasks['WA-1'].assignees], [true, 'To Do', ['@william']])
  tasks['WA-1'].status = 'In Progress'
  tasks['WA-1'].assignees = ['@peers:k@two/b-2', '@peers:z@three/c-3']
  check('backlog 2: a quiet holder freed, another still holds: stays', [m1.release('WA-1', true, ['k@two/b-2']), tasks['WA-1'].assignees], [false, ['@peers:z@three/c-3']])
  check('backlog 2: the last quiet holder freed: queued', [m1.release('WA-1', true, ['z@three/c-3']), tasks['WA-1'].status, tasks['WA-1'].assignees], [true, 'To Do', []])
  tasks['WA-1'].status = 'In Progress'
  tasks['WA-1'].assignees = ['@peers:old-1', '@peers:k@two/b-2']
  m1.hold('WA-1', ['w@one/a-1'])
  check('backlog 2: a mark from before 0.22 is own, replaced', tasks['WA-1'].assignees, ['@peers:k@two/b-2', '@peers:w@one/a-1'])
  m1.close('WA-1', 'x')
  check('backlog 2: close takes every mark', tasks['WA-1'].assignees, [])
}

// GitHub, many machines: the comment log says who holds it; a release while another holds keeps the label.
{
  const log = ['peers: k@two/b-2 holds this'], ran = []
  const b = github({ repo: 'acme/tasks' }, args => {
    ran.push(args)
    if (args[0] === 'api') return { status: 0, stdout: 'me\n' }
    if (args[1] === 'comment') log.push(args.at(-1))
    if (args[1] === 'view') return { status: 0, stdout: JSON.stringify({ title: 'T', state: 'OPEN', comments: log.map(body => ({ body })), assignees: [{ login: 'me' }, { login: 'kai' }] }) }
    return { status: 0, stdout: '' }
  }, 'w@one')
  check('gh 2: claim tells of the other machine', b.claim('acme/tasks#4', ['w@one/a-1']).others, ['k@two/b-2'])
  check('gh 2: others: machines and people', b.others('acme/tasks#4'), ['k@two/b-2', '@kai'])
  b.hold('acme/tasks#4', ['w@one/a-1', 'w@one/c-3'])
  check('gh 2: hold posts only the change', log.slice(-1), ['peers: w@one/c-3 holds this'])
  ran.length = 0
  check('gh 2: release while another holds: label stays', [b.release('acme/tasks#4', true), ran.some(a => a.includes('--remove-label'))], [false, false])
  check('gh 2: release lets go of its own', log.slice(-2), ['peers: w@one/a-1 lets go', 'peers: w@one/c-3 lets go'])
  check('gh 2: a quiet holder freed: its let-go, then the queue', [b.release('acme/tasks#4', true, ['k@two/b-2']), log.at(-2).split('\n')[0], log.at(-1)], [true, 'peers: k@two/b-2 lets go', 'peers: back to the queue, no session holds it'])
  log.push('peers: k@two/b-2 holds this')
  log.push('peers: k@two/b-2 lets go')
  check('gh 2: the last one out queues it', [b.release('acme/tasks#4', true), log.at(-1)], [true, 'peers: back to the queue, no session holds it'])
}

// A long issue: `gh issue list` stops at 100 comments; held reads the whole log by view.
{
  const many = [...Array(100)].map((_, i) => ({ body: i ? `abc${i} commit` : 'peers: k@two/b-2 holds this' }))
  const all = [...many, { body: 'peers: k@two/b-2 lets go' }]
  const b = github({ repo: 'acme/tasks' }, args =>
    args[1] === 'list' ? { status: 0, stdout: JSON.stringify([{ number: 4, title: 'T', comments: many }]) } : { status: 0, stdout: JSON.stringify({ comments: all }) },
  )
  check('gh: past 100 comments, the whole log', b.held()[0].holders, [])
}
// acli: a part of the log is no log (holders unknown), never a stale replay.
{
  const out = JSON.stringify([{ key: 'P-1', fields: { summary: 'S', comment: { total: 3, comments: [{ body: 'peers: x/a holds this' }] } } }])
  check('acli: part of the log: holders unknown', jiraAcli({}, () => ({ status: 0, stdout: out }), 'w').held()[0].holders, null)
}

// Jira REST, many machines: the same log, in comments.
{
  const j = await fake(true)
  j.log.push('peers: k@two/b-2 holds this')
  const b = jira({ url: j.url }, { JIRA_API_TOKEN: 't', JIRA_EMAIL: 'w@x' }, undefined, 'w@one')
  check('jira 2: claim tells of the other machine', (await b.claim('PROJ-1', ['w@one/a-1'])).others, ['k@two/b-2'])
  check('jira 2: held from comments', (await b.held())[0].holders, ['k@two/b-2', 'w@one/a-1'])
  check('jira 2: release while another holds: stays', [await b.release('PROJ-1', true), j.log.at(-1)], [false, 'peers: w@one/a-1 lets go'])
  j.log.push('peers: k@two/b-2 lets go')
  check('jira 2: the last one out queues it', [await b.release('PROJ-1', true), j.log.at(-1)], [true, 'peers: back to the queue, no session holds it'])
  j.close()
}
// Jira REST: a page of comments in the issue, the rest by /comment pages.
{
  const calls = []
  const f = async u => {
    calls.push(u)
    const page = u.includes('/comment?') ? { comments: [{ body: 'peers: k@two/b lets go' }] } : { key: 'P-1', fields: { comment: { total: 2, comments: [{ body: 'peers: k@two/b holds this' }] } } }
    return { ok: true, text: async () => JSON.stringify(page) }
  }
  const b = jira({ url: 'http://j' }, { JIRA_API_TOKEN: 't' }, f, 'w')
  check('jira: the rest of the log by pages', [await b.others('P-1'), calls.some(u => u.includes('/comment?startAt=1'))], [[], true])
}

let bad = 0
for (const [name, ok, got, want] of results) {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
process.exit(bad ? 1 : 0)
