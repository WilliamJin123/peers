// node lib/lines.test.mjs
import { delta, editDelta, owner, statusPaths, unclaimed, yields } from './lines.mjs'

const peer = (rel, last, added = [], removed = []) => ({ files: { [rel]: { first: last, last, added, removed } } })
const d = { added: ['const mine = 1', 'const theirs = 2'], removed: ['const old = 0'] }
const cases = [
  ['Edit mid-line: keys are the whole lines', editDelta('a\nconst SHOT = 1 // check, more\nb', 'SHOT = 1 // check', 'SHOT = 2 // check'), { added: ['const SHOT = 2 // check, more'], removed: ['const SHOT = 1 // check, more'] }],
  ['Edit across lines, mid-line both ends', editDelta('let x = 1\nlet y = 2\n', 'x = 1\nlet y', 'x = 3\nlet z'), { added: ['let x = 3', 'let z = 2'], removed: ['let x = 1', 'let y = 2'] }],
  ['Edit string not in the file: as given', editDelta('other text', 'const a = 1', 'const a = 2'), { added: ['const a = 2'], removed: ['const a = 1'] }],
  // replace_all: each place counts, a mid-line one as its whole line, a line with no key by its marks.
  ['Edit replace_all: every place', editDelta('let a = OLD\nplain line\nlet b = OLD + OLD\n', 'OLD', 'N$&', true), { added: ['let a = N$&', 'let b = N$& + N$&'], removed: ['let a = OLD', 'let b = OLD + OLD'] }],
  ['Edit replace_all: marks at every place', editDelta('line one\n;\nline two\n;\n', ';', '!', true).near?.length, 8],
  ['Edit without replace_all: the first place', editDelta('let a = OLD\nlet b = OLD\n', 'OLD', 'NEW'), { added: ['let a = NEW'], removed: ['let a = OLD'] }],
  ['no peer touched it since: ours whole', unclaimed(d, [peer('a.ts', 5)], 'a.ts', 10), d],
  ['peer touched another file: ours', unclaimed(d, [peer('b.ts', 20)], 'a.ts', 10), d],
  ['peer lines dropped, ours kept', unclaimed(d, [peer('a.ts', 20, ['const theirs = 2'])], 'a.ts', 10), { added: ['const mine = 1'], removed: ['const old = 0'] }],
  ['all lines the peer\'s: not ours', unclaimed(d, [peer('a.ts', 20, ['const mine = 1', 'const theirs = 2'], ['const old = 0'])], 'a.ts', 10), null],
  ['no delta, peer touched it: not ours', unclaimed(undefined, [peer('a.ts', 20)], 'a.ts', 10), null],
  ['blind peer (no lines) touched it: not ours', unclaimed(d, [peer('a.ts', 20)], 'a.ts', 10), null],
  // Real cases (2026-10-26): a quick edit inside a peer's long command stays the quick one's.
  ['peer Edit at 34:19 inside our 30s Bash: theirs', yields('a.md', 100_000, { from: 80_000, to: 110_000 }, [{ files: { 'a.md': { first: 1, from: 100_100, last: 100_100 } } }]), true],
  ['our quick python inside a peer 5m run: ours', yields('a.ts', 100_000, { from: 99_000, to: 101_000 }, [{ files: { 'a.ts': { first: 1, from: 0, last: 300_000 } } }]), false],
  ['two commands at once, the peer named it: theirs', yields('w.c4', 100_000, { from: 99_000, to: 101_000 }, [{ files: { 'w.c4': { from: 50_000, last: 200_000, named: true } } }]), true],
  ['two commands at once, ours named it: ours', yields('w.c4', 100_000, { from: 50_000, to: 200_000, named: true }, [{ files: { 'w.c4': { from: 99_000, last: 101_000 } } }]), false],
  ['both named it: the tighter one', yields('w.c4', 100_000, { from: 50_000, to: 200_000, named: true }, [{ files: { 'w.c4': { from: 99_000, last: 101_000, named: true } } }]), true],
  ['peer action long before the change: ours', yields('a.ts', 100_000, { from: 90_000, to: 110_000 }, [{ files: { 'a.ts': { first: 1, from: 10_000, last: 10_000 } } }]), false],
  ['old entry without from, edited at the change: theirs', yields('a.ts', 100_000, { from: 90_000, to: 110_000 }, [{ files: { 'a.ts': { first: 1, last: 100_500 } } }]), true],
  ['blind peer: hunk with no line of ours is theirs', owner({ plus: ['const x = 1'], minus: [] }, { added: new Set(), removed: new Set() }, { added: new Set(), removed: new Set() }, true), 'theirs'],
  ['no line recorded by either: no one\'s', owner({ plus: ['const x = 1'], minus: [] }, { added: new Set(['other']), removed: new Set() }, { added: new Set(['else']), removed: new Set() }), 'none'],
  ['blind peer: hunk with our line is ours', owner({ plus: ['const x = 1'], minus: [] }, { added: new Set(['const x = 1']), removed: new Set() }, { added: new Set(), removed: new Set() }, true), 'mine'],
  // Real case (2026-10-26): README line 71 edited past char 300 read as no change.
  ['edit past char 300 of a long line: a delta', delta(`${'x'.repeat(320)} old`, `${'x'.repeat(320)} new`).added.length, 1],
  ['rename row: both paths, whole', statusPaths('R  bin/peers.mjs\0bin/mine.mjs\0 M README.md\0?? new.ts\0'), ['bin/peers.mjs', 'bin/mine.mjs', 'README.md', 'new.ts']],
]
let bad = 0
for (const [name, got, want] of cases) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) bad++
  console.log(`${ok ? 'ok ' : 'BAD'} ${name}${ok ? '' : `: ${JSON.stringify(got)}`}`)
}
process.exit(bad ? 1 : 0)
