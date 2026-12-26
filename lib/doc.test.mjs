// node lib/doc.test.mjs — lib/doc.mjs: a file's lines in suggestion style, their authors, fences and edit times.
import { docLines, editTimes, isDoc, stamp } from './doc.mjs'
import { key } from './lines.mjs'

const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])
const NONE = { added: {}, removed: {} }
// authors as view.mjs builds them: key(line) → session id, per side.
const by = (added = {}, removed = {}) => ({
  added: Object.fromEntries(Object.entries(added).map(([line, id]) => [key(line), id])),
  removed: Object.fromEntries(Object.entries(removed).map(([line, id]) => [key(line), id])),
})
const rows = lines => lines.map(x => `${x.k}${x.s}`)
const groups = lines => lines.map(x => x.g ?? null)
const who = lines => lines.map(x => x.a)
const runs = x => x.runs?.map(r => r.t + r.s)

{
  check('isDoc: Markdown names', ['a.md', 'b/c.markdown', 'D.MDX'].map(isDoc), [true, true, true])
  check('isDoc: other names', ['a.mjs', 'md', 'a.md.bak', 'a.mdown'].map(isDoc), [false, false, false, false])
}
{
  const l = docLines('one line\ntwo line\n', 'one line\ntwo line\n', by({ 'one line': 's1' }))
  check('unchanged: every line =, no author', [rows(l), who(l)], [['=one line', '=two line'], [null, null]])
  check('unchanged: not in a fence, no group', [l.map(x => x.fence), groups(l)], [[false, false], [null, null]])
}
{
  const l = docLines('', 'first line\nsecond line\n', NONE)
  check('new file: a run of added lines is one block', [rows(l), groups(l)], [['+first line', '+second line'], [1, 1]])
  const d = docLines('first line\nsecond line\n', '', NONE)
  check('emptied file: a run of removed lines is one block', [rows(d), groups(d)], [['-first line', '-second line'], [1, 1]])
}
{
  const l = docLines('head line\ntail line\n', 'head line\nmid line\ntail line\n', NONE)
  check('one added line is inline', [rows(l), groups(l)], [['=head line', '+mid line', '=tail line'], [null, null, null]])
  const b = docLines('head line\ntail line\n', 'head line\n\ntail line\n', NONE)
  check('one added blank line is a block', [rows(b), groups(b)], [['=head line', '+', '=tail line'], [null, 1, null]])
  const d = docLines('head line\nmid line\ntail line\n', 'head line\ntail line\n', NONE)
  check('one removed line is a block', [rows(d), groups(d)], [['=head line', '-mid line', '=tail line'], [null, 1, null]])
  const two = docLines('a line\nb line\nc line\n', 'a line\nnew one\nnew two\nb line\nnew three\nnew four\nc line\n', NONE)
  check('each block has its own group', groups(two), [null, 1, 1, null, 2, 2, null])
}
{
  const [x] = docLines('the quick fox\n', 'the slow fox\n', NONE)
  check('changed line: ~ with the new text', [x.k, x.s, x.g ?? null], ['~', 'the slow fox', null])
  check('changed line: a word diff', runs(x), ['=the ', '-quick', '+slow', '= fox'])
}
{
  const l = docLines('# Old title\n> quoted words\n- [ ] do it\n2) step one\n', '## New title\n> quoted text\n- [x] do it\n2) step two\n', NONE)
  check('prefix: heading, quote, checkbox, numbered item', l.map(x => x.pre), ['## ', '> ', '- [x] ', '2) '])
  check('prefix: stays outside the word diff', l.map(x => runs(x).join('').includes(x.pre.trim())), [false, false, false, false])
  check('prefix: heading words only', runs(l[0]), ['-Old', '+New', '= title'])
  const plain = docLines('', '**bold** words\n  indented text\n', NONE)
  check('prefix: none on plain text', plain.map(x => x.pre), ['', ''])
}
{
  const l = docLines('- apple pie\n- banana\n', '- apple tart\n- banana split\n- cherry\n', NONE)
  check('list that grows: pairs are ~, the new item is + in the list', [rows(l), groups(l)], [['~- apple tart', '~- banana split', '+- cherry'], [null, null, null]])
  const d = docLines('- apple pie\n- banana\n- cherry\n', '- apple tart\n', NONE)
  check('list that shrinks: the leftover items are - in the list', [rows(d), groups(d)], [['~- apple tart', '-- banana', '-- cherry'], [null, null, null]])
  const p = docLines('one line\nkeep this\n', 'first para\nsecond para\nkeep this\n', NONE)
  check('other leftovers: the old block, then the new', [rows(p), groups(p)], [['-one line', '+first para', '+second para', '=keep this'], [1, 2, 2, null]])
}
{
  const added = docLines('', 'alpha line\n}\n\nbeta line\n', by({ 'alpha line': 's1', 'beta line': 's2' }))
  check('authors: a plain line takes the one above it', who(added), ['s1', 's1', 's1', 's2'])
  const gap = docLines('', 'alpha line\nunknown line\n}\n', by({ 'alpha line': 's1' }))
  check('authors: a distinct line nobody owns passes on none', who(gap), ['s1', null, null])
  const removed = docLines('gone line\n}\n', '', by({ 'gone line': 'add' }, { 'gone line': 'rm' }))
  check('authors: a removed line reads the removed side', who(removed), ['rm', 'rm'])
  const [n] = docLines('old words\n', 'new words\n', by({ 'new words': 's1' }, { 'old words': 's2' }))
  check('authors: a changed line is the adder’s', n.a, 's1')
  const [r] = docLines('old words\n', 'new words\n', by({}, { 'old words': 's2' }))
  check('authors: a changed line falls back to the remover', r.a, 's2')
  const [u] = docLines('old words\n', 'new words\n', NONE)
  check('authors: nobody', u.a, null)
}
{
  const l = docLines('intro text\n```\nold code\n```\nafter text\n', 'intro text\n```\nnew code\n```\nafter text\n', NONE)
  // The opening fence line counts as outside, the closing one as inside.
  check('fence: the lines inside', l.map(x => x.fence), [false, false, true, true, false])
  const t = docLines('', '~~~\ncode here\n~~~\ntext here\n', NONE)
  check('fence: tildes', t.map(x => x.fence), [false, true, true, false])
  const gone = docLines('alpha line\n```\nbeta line\n', 'alpha line\nbeta line\n', NONE)
  check('fence: a removed fence line opens nothing', gone.map(x => x.fence), [false, false, false])
}
{
  const own = docLines('', 'constructor\ntoString\n', NONE)
  check('a line named like an object member has no author', own.map(x => x.a), [null, null])
  const kinds = (old, now) => docLines(old, now, NONE).map(x => `${x.k}${x.s}`)
  check('append after a last line with no newline', kinds('alpha\nbravo', 'alpha\nbravo\ncharlie\n'), ['=alpha', '=bravo', '+charlie'])
  check('CRLF against LF: only the real change shows', kinds('alpha\nbravo\n', 'alpha\r\nbravo\r\ncharlie\r\n'), ['=alpha', '=bravo', '+charlie'])
}
{
  const k = key('const one = 1')
  const ledgers = [
    { files: { 'a.md': { edits: [{ at: 300, k: [k] }] }, 'b.md': { edits: [{ at: 900, k: [k] }] } } },
    { files: { 'a.md': { edits: [{ at: 100, k: [k] }, { at: 200 }] } } },
    { files: { 'a.md': {} } },
    {},
  ]
  check('editTimes: the newest edit of this file, over all ledgers', [...editTimes(ledgers, 'a.md')], [[k, 300]])
  check('editTimes: a file no ledger holds', editTimes(ledgers, 'c.md').size, 0)
}
{
  const times = new Map([[key('first line'), 100], [key('third line'), 200], [key('other line'), 50]])
  const L = (s, a, c = true) => ({ s, a, c })
  const lines = [L('first line', 'a'), L('}', 'a'), L('unchanged', null, false), L('}', 'a'), L('third line', 'a'), L('other line', 'b'), L('}', 'c')]
  const out = stamp(lines, times, x => (x.c ? '+' : ''))
  check('stamp: returns the same list', out === lines, true)
  check('stamp: a run shares its newest time, runs end at unchanged lines and new authors', lines.map(x => x.at ?? null), [100, 100, null, 200, 200, 50, null])
  const own = [{ s: 'first line', a: 'a' }, { s: 'third line', a: 'a' }]
  check('stamp: a named line keeps its own time', stamp(own, times, () => '+').map(x => x.at), [100, 200])
  check('stamp: no times, no change', stamp([{ s: 'first line' }], new Map(), () => '+'), [{ s: 'first line' }])
  const other = [{ text: 'third line', a: 'a' }]
  check('stamp: sOf picks the text', stamp(other, times, () => '+', x => x.text)[0].at, 200)
}

let bad = 0
for (const [name, ok, got, want] of results) {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
process.exit(bad ? 1 : 0)
