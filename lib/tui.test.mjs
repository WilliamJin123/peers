// node lib/tui.test.mjs — the pure parts of `peers tui`: syntax spans and diff rows.
import { bandMarked, bandRows, boxCols, boxWindow, boxes, clip, fit, listRows, markSpan, openAt, others, pick, terms } from './rows.mjs'
import { diffRows, highlight } from './diff-rows.mjs'

const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])

const js = highlight("const a = '<b>' && 1", 'js')
check('highlight: the text comes back whole, entities undone', js.map(x => x.s).join(''), "const a = '<b>' && 1")
check('highlight: a keyword and a string get colors', [js[0].color, js.find(x => x.s.includes('<b>'))?.color], ['#c792ea', '#c3e88d'])
check('highlight: no language, one plain span', highlight('x < y', null), [{ s: 'x < y' }])

const col = id => (id === 'me' ? '#4a86e8' : '#8e8e93')
const rows = diffRows(
  [{ old: 10, new: 10, a: 'me', t: 'Fix it', lines: [{ t: ' ', s: 'keep' }, { t: '-', s: 'old line' }, { t: '+', s: 'new line' }, { t: ' ', s: 'tail' }] }],
  'a.txt',
  col,
  () => 'me-name',
  20,
)
const text = r => r.spans.map(x => x.s).join('')
// Lines 1-9 and 13-20 sit outside the hunk: a gap row before and after says so.
check('diff: a gap row before the hunk', text(rows[0]).trim(), '⋯  lines 1–9 not shown')
check('diff: a gap row after the last hunk', text(rows.at(-1)).trim(), '⋯  lines 13–20 not shown')
check('diff: hunk head carries the title and owner', text(rows[1]), 'Fix it  me-name')
const body = rows.slice(2, -1)
check('diff: line numbers old for -, new for + and context', body.map(r => text(r).slice(0, 5).trim()), ['10', '11', '11', '12'])
check('diff: an author bar on changed lines only', body.map(r => r.spans[1].s), [' ', '▌', '▌', ' '])
check('diff: changed lines fill their tint', body.map(r => Boolean(r.fill)), [false, true, true, false])

// The repo filter: paths are folders made absolute, other words are parts of folder names under home.
const H = '/Users/w'
check('terms: paths absolute, names kept', terms(['.', '../lander', '~/x', 'wren', 'a/b'], `${H}/wa/wren/packages`, H), [`${H}/wa/wren/packages`, `${H}/wa/wren/lander`, `${H}/x`, 'wren', `${H}/wa/wren/packages/a/b`])
const repos = ['wa/wren', 'wa/autobrowse', 'wa/lander', 'other/site'].map(p => ({ root: `${H}/${p}`, name: p.split('/')[1] }))
const names = only => pick(repos, only, H).map(r => r.name)
check('pick: no words, every repo', names([]), ['wren', 'autobrowse', 'lander', 'site'])
check('pick: a folder holds its repos', names([`${H}/wa`]), ['wren', 'autobrowse', 'lander'])
check('pick: a folder inside a repo picks that repo', names([`${H}/wa/wren/packages`]), ['wren'])
check('pick: a repo name first', names(['wren']), ['wren'])
check('pick: then part of a repo name, any case', names(['AUTO']), ['autobrowse'])
check('pick: then a folder in the path', names(['wa']), ['wren', 'autobrowse', 'lander'])
check('pick: then part of a folder in the path', names(['oth']), ['site'])
check('pick: the home folder name matches nothing by itself', names(['users']), [])
check('pick: words add up', names(['lander', 'site']), ['lander', 'site'])
const none = listRows({ sig: '', repos: [], only: ['nope'], live: ['wren', 'lander'] }, { flip: [] }, 0)
check('filter row: no match lists the live repos', none.map(r => r.spans.map(x => x.s).join('')), ['filter nope  →  no live repo matches. Live: wren, lander', ''])

// A folder row ends in a slash, in the list and in Activity; a file does not.
const S = 'cc_s1'
const dirIx = {
  sig: '',
  repos: [{ root: '/r', name: 'r', sessions: [{ id: S, name: 'cc-s1', title: null, doing: null, started: 0, updated: 0, commits: [] }],
    files: [{ rel: 'devboard', isDir: true, authors: [S], kind: 'add', isNew: true, mtime: 0, hunks: [] }, { rel: 'vendor/', count: 50, authors: [S], kind: 'add', isNew: true, mtime: 0, hunks: [] }, { rel: 'a/b.md', authors: [S], kind: 'edit', isNew: false, mtime: 0, hunks: [] }],
    feed: [{ a: S, at: 0, kind: 'edit', t: 'x', rels: ['devboard', 'vendor/', 'a/b.md'] }] }],
}
const dirRows = listRows(dirIx, { flip: [] }, 0).map(r => r.spans.map(x => x.s).join(''))
check('folder: a linked folder gets a slash', dirRows.some(t => t.includes('devboard/')), true)
check('folder: a bulk folder keeps one slash', dirRows.some(t => t.includes('vendor/') && !t.includes('vendor//')), true)
check('folder: a file gets none', dirRows.some(t => t.includes('a/b.md/')), false)
check('folder: Activity shows the last parts', dirRows.some(t => t.includes('devboard/, vendor/, b.md')), true)

// A short list opens in place and folds back: 5 commits, then the rest the server sent; 6 events, then all.
{
  const cs = Array.from({ length: 7 }, (_, i) => ({ sha: `${i}`.repeat(8), at: 100 - i, files: 1, t: `c${i}` }))
  const feed = Array.from({ length: 9 }, (_, i) => ({ a: S, at: 50 - i, kind: 'edit', t: `e${i}`, rels: ['f'] }))
  const ix = { sig: '', repos: [{ root: '/r', name: 'r', sessions: [{ id: S, name: 'cc-s1', started: 0, updated: 0, commits: cs, commitCount: 9 }], files: [], feed }] }
  const text = fold => listRows(ix, fold, 0).map(r => r.spans.map(x => x.s).join(''))
  const shut = text({ flip: [] })
  check('more: 5 commits, then how many are older', [shut.filter(t => t.startsWith('✓')).length, shut.includes('▶ 4 older')], [5, true])
  check('more: 6 events, then how many more', [shut.filter(t => / e\d/.test(t)).length, shut.includes('▶ 3 more')], [6, true])
  const open = text({ flip: [`c:${S}:more`, 'feed:more'] })
  check('more: open shows every commit sent, and what only peers log has', [open.filter(t => t.startsWith('✓')).length, open.includes('▼ fewer (2 older in peers log)')], [7, true])
  check('more: open shows every event', [open.filter(t => / e\d/.test(t)).length, open.includes('▼ fewer')], [9, true])
}

// A session's row wraps to 2 rows at most: the cut spans shorten at a word, the last first.
const txt = sp => sp.map(x => x.s).join('')
check('fit: short text whole', txt(fit([{ s: 'cc-1' }, { s: '  a title', cut: true }], 20)), 'cc-1  a title')
check('fit: no width, whole', txt(fit([{ s: 'cc-1' }, { s: ' x'.repeat(50), cut: true }], 0)).length, 104)
const long = fit([{ s: 'cc-b641  2m' }, { s: '  the session title that runs on and on', cut: true }, { s: '  what it did last, also long', cut: true }], 20)
check('fit: two rows at most, the last span cut first', txt(long), 'cc-b641  2m  the session title that…')
check('fit: a span with no room goes', long.length, 2)
check('fit: wraps whole when 2 rows hold it', txt(fit([{ s: 'cc-1' }, { s: '  one two three four five', cut: true }], 16)), 'cc-1  one two three four five')

// Boxes: the session that waits on you first, then working, then idle; each says its state.
const ses = (id, x) => ({ id, name: `cc-${id}`, updated: 100, commits: [], ...x })
const bx = boxes(
  {
    repos: [
      {
        name: 'r',
        root: '/r',
        files: [],
        feed: [{ a: 'b', at: 90, t: 'Edit the thing', kind: 'edit' }],
        sessions: [ses('a', { updated: 300, status: 'idle' }), ses('b', { status: 'busy' }), ses('c', { updated: 50, status: 'idle', waitingFor: 'approve Bash' })],
      },
    ],
  },
  1000,
  40,
)
check('boxes: waiting, then working, then idle', bx.map(b => b.id), ['c', 'b', 'a'])
check('boxes: each says its state', bx.map(b => text(b.head[1]).split('  ')[0]), ['◆ waits on you: approve Bash', '● working', '○ idle'])
check('boxes: the last things it did', bx[1].body.some(r => text(r).startsWith('· Edit the thing')), true)
check('boxes: columns by width', [60, 100, 150, 300].map(boxCols), [1, 2, 3, 3])

// The box window: the head whole, the body from its scroll, a row above and below saying what is hidden.
const tall = { id: 'x', head: [{ key: 'h', spans: [{ s: 'name' }] }], body: Array.from({ length: 10 }, (_, i) => ({ key: `b${i}`, spans: [{ s: `row ${i}` }] })) }
const w0 = boxWindow(tall, 6, 0, 40)
check('window: head, then rows to the room, then what is below', w0.rows.map(text), ['name', ' ', 'row 0', 'row 1', 'row 2', '↓ 7 more'])
const w1 = boxWindow(tall, 6, 99, 40)
check('window: scroll stops at the end', [w1.off, w1.rows.map(text).at(-2), text(w1.rows[1])], [7, 'row 9', '↑ 7 more'])
check('window: a body that fits shows whole', boxWindow({ ...tall, body: tall.body.slice(0, 2) }, 6, 3, 40).rows.length, 3)

// The band (pi): a row per other session, never wider than the terminal, … where it is cut.
const bf = (rel, authors, adds) => ({ rel, authors, mtime: 1, changes: authors.map(a => ({ a, adds, dels: 1 })), adds, dels: 1 })
const bix = {
  repos: [
    {
      name: 'r',
      root: '/r',
      feed: [],
      files: [bf('a.js', ['s1', 'me'], 12), bf('b.js', ['s1'], 3), bf('c.js', ['s2'], 40_000)],
      sessions: [
        ses('me', { updated: 999 }),
        ses('s1', { updated: 900, label: 'ui, writing, video, agentic benchmarks', ticket: 'WA-1842.6', doing: 'Numbers check out by hand too' }),
        ses('s2', { updated: 800, label: '映画 b', waitingFor: 'approve Bash' }),
        ses('s3', { updated: 700, ticket: 'WA-9' }),
        ses('s4', { updated: 600 }),
      ],
    },
  ],
}
const bl = others(bix, 'me')
check('band: not me, not one with no file and no task', bl.map(p => p.id), ['s1', 's2', 's3'])
check('band: its files, its own lines, the files we both changed', [bl[0].files, bl[0].adds, bl[0].shared], [2, 15, 1])
const bandAt = (width, x) => bandRows(bl, { now: 1000, width, ...x }).map(r => r.map(y => y.s).join(''))
const cell = t => [...t].reduce((n, c) => n + (/[\u2e80-\u9fff]/.test(c) ? 2 : 1), 0)
const wide = []
for (let w = 1; w <= 160; w++) for (const x of [{}, { wide: false }, { max: 2 }]) if (bandAt(w, x).some(t => cell(t) > w || t !== t.trimEnd())) wide.push(w)
check('band: no row passes the width or ends in a blank, at any width', wide, [])
check('band: names cut with …, columns in line', bandAt(200)[0].startsWith('ui, writing, video, agen…'.slice(0, 20)) && bandAt(200)[0].includes('…  WA-1842.6'), true)
check('band: shared files come before what it does', bandAt(200)[0].endsWith('1 shared with you · Numbers check out by hand too'), true)
check('band: a session that waits says so', bandAt(200)[1].endsWith('waits on you: approve Bash'), true)
check('band: past the row count, one row names the rest', bandAt(200, { max: 2 })[1], '+2 more: 映画 b, cc-s3')
check('band: a cut row ends in …', bandAt(20, { max: 2 })[1], '+2 more: 映画 b, cc…')
const markedAt = (width, x) => bandMarked(bl, { now: 1000, width, ...x }).map(r => r.map(y => y.s).join(''))
check('band: the mark ends the first row at the edge', [markedAt(80)[0], markedAt(80, { wide: false })[0]].map(t => [t.slice(-3), cell(t)]), [['[−]', 80], ['[+]', 80]])
const off = []
for (let w = 1; w <= 160; w++) for (const x of [{}, { wide: false }]) if (markedAt(w, x).some(t => cell(t) > w)) off.push(w)
check('band: with the mark, no row passes the width', off, [])
check('band: no peers, no mark', bandMarked([], { now: 1000, width: 80 }), [])
{
  const [one] = bandMarked(bl, { now: 1000, width: 120, wide: false })
  const at = one.map(y => y.s).join('').indexOf('ui, writing')
  check('band: a press on a name opens that session, on `peers` the view, else nothing', [openAt(one, at), openAt(one, 0), openAt(one, 119), openAt(one, 500)], ['s1', '', undefined, undefined])
}
check('band: one line', bandAt(200, { wide: false }), ['peers 3   ui, writing, video, age… 2 1 shared   映画 b 1   cc-s3 0'])
check('clip', [clip('abc', 3), clip('abcd', 3), clip('映画館', 4), clip('a', 0)], ['abc', 'ab…', '映…', ''])

// Marks: A green, D red, M plain.
check('marks', ['add', 'edit', 'delete'].map(k => [markSpan(k).s, markSpan(k).color ?? null]), [['A', '#7cc59a'], ['M', null], ['D', '#f07178']])

// Each said title heads its files, open by default; a file sits under its newest title.
const ch = (t, when) => ({ line: 1, t, said: true, when, a: 's1', adds: 1, dels: 0 })
const gix = {
  repos: [
    {
      name: 'r',
      root: '/r',
      feed: [],
      sessions: [ses('s1', { status: 'busy' })],
      files: [
        { rel: 'a.js', authors: ['s1'], mtime: 30, changes: [ch('Old', 1), ch('Fix login', 5)] },
        { rel: 'b.js', authors: ['s1'], mtime: 20, changes: [ch('Fix login', 4)] },
        { rel: 'c.js', authors: ['s1'], mtime: 10, changes: [{ ...ch('', 0), said: false }] },
      ],
    },
  ],
}
const keysOf = rows => rows.map(r => r.key).filter(k => /^[gf]:/.test(k))
const opened = listRows(gix, { flip: [] }, 100, 120)
check('group: open by default, files under their title, untitled alone', keysOf(opened), ['g:s1:Fix login', 'f:s1:/r/a.js', 'f:s1:/r/b.js', 'f:s1:/r/c.js'])
const g = opened.find(r => r.key === 'g:s1:Fix login')
check('group: the title first, white and bold', [g.spans[1].s, g.spans[1].bold, g.spans[1].color ?? null], ['Fix login', true, null])
check('group: shuts on a press', keysOf(listRows(gix, { flip: ['g:s1:Fix login'] }, 100, 120)), ['g:s1:Fix login', 'f:s1:/r/c.js'])
check('group: a file keeps its other titles', text(opened.find(r => r.key === 'f:s1:/r/a.js')).endsWith('Old'), true)
check('path: in its session color', opened.find(r => r.key === 'f:s1:/r/b.js').spans.find(x => x.s === 'b.js')?.color != null, true)

let bad = 0
for (const [name, ok, got, want] of results) {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
process.exit(bad ? 1 : 0)
