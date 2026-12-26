// node lib/diff-rows.test.mjs — lib/diff-rows.mjs: syntax spans, the newest-change tags, diff and document rows.
import { diffRows, docRows, highlight, liveTags, tagSpan } from './diff-rows.mjs'

const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])
const text = r => r.spans.map(x => x.s).join('')
const keys = rows => rows.map(r => r.key)
const col = id => ({ me: '#111111', you: '#222222' })[id] ?? '#999999'
const nameOf = id => `name-${id}`

const [KEYWORD, STRING, NUMBER, TITLE, COMMENT] = ['#c792ea', '#c3e88d', '#f78c6c', '#82aaff', '#8e8e93']
const [ADD, DEL, ADD_BG, DEL_BG] = ['#7cc59a', '#f07178', '#1f3a2a', '#3d2226']

{
  check('highlight: no language', highlight('const a', null), [{ s: 'const a' }])
  check('highlight: empty text', highlight('', 'js'), [{ s: '' }])
  // highlight.js itself logs the unknown name; keep the run's output to the check lines.
  const { error, warn } = console
  console.error = console.warn = () => {}
  let unknown
  try {
    unknown = highlight('const a', 'no-such-language')
  } finally {
    Object.assign(console, { error, warn })
  }
  check('highlight: a language highlight.js lacks', unknown, [{ s: 'const a' }])

  const src = `if (a < b && c > 'd') return "&lt; &#x27;"`
  check('highlight: every escaped character comes back, once', highlight(src, 'js').map(x => x.s).join(''), src)
  const js = highlight('const n = 12 // no', 'js')
  const colorOf = (spans, s) => spans.find(x => x.s === s)?.color
  check('highlight: keyword, number, comment', [colorOf(js, 'const'), colorOf(js, '12'), colorOf(js, '// no')], [KEYWORD, NUMBER, COMMENT])
  check('highlight: plain text has no color', js.find(x => x.s.includes('n ='))?.color, undefined)
  check('highlight: a class with a modifier keeps its color', colorOf(highlight('function foo() {}', 'js'), 'foo'), TITLE)
  const tpl = highlight('`a ${b + 1} c`', 'js')
  check('highlight: nested spans, the innermost themed color wins', [colorOf(tpl, '1'), colorOf(tpl, ' c`')], [NUMBER, STRING])
  check('highlight: a scope with no color takes the outer one', colorOf(tpl, '${b + '), STRING)
}

{
  const mixed = [['<script>let a = 1</script>', 'html'], ['<style>a { color: red }</style>', 'html'], ['const t = css`a { color: red }`', 'js'], ['text <b class="x">bold</b>', 'md']]
  for (const [src, lang] of mixed) check(`highlight: a language inside ${lang} shows no markup: ${src}`, highlight(src, lang).map(x => x.s).join(''), src)
  check('highlight: the inner language keeps its color', highlight('<script>let a = 1</script>', 'html').find(x => x.s === 'let')?.color, KEYWORD)
}

{
  const isChange = x => x.t !== ' '
  const old = { t: '+', a: 'me', at: 1000 }
  const newer = { t: '+', a: 'me', at: 2000 }
  const tied = { t: '-', a: 'me', at: 2000 }
  const other = { t: '-', a: 'you', at: 500 }
  const context = { t: ' ', a: 'me', at: 9000 }
  const noAuthor = { t: '+', at: 9000 }
  const noTime = { t: '+', a: 'them' }
  const { cur } = liveTags([old, newer, other, context, noAuthor, noTime], isChange, 3000)
  check('liveTags: one line per author, the newest change', [...cur.values()], ['me', 'you'])
  check('liveTags: it is that line', [cur.has(newer), cur.has(old), cur.has(other)], [true, false, true])
  check('liveTags: a tie goes to the later line', liveTags([newer, tied], isChange, 3000).cur.has(tied), true)
  check('liveTags: an older line later in the file does not take it', liveTags([newer, old], isChange, 3000).cur.has(newer), true)
  const { fresh } = liveTags([], isChange, 20000)
  check('liveTags: fresh under 10 s, not at 10 s', [!!fresh({ t: '+', at: 10001 }), !!fresh({ t: '+', at: 10000 })], [true, false])
  check('liveTags: a context line or one with no time is never fresh', [!!fresh({ t: ' ', at: 20000 }), !!fresh(noTime)], [false, false])
  check('tagSpan', tagSpan('me', col, nameOf), { s: '  ◂ name-me', color: '#111111', bold: true })
}

{
  const lines = [{ t: ' ', s: 'keep' }, { t: '-', s: 'old', a: 'you', at: 1 }, { t: '+', s: 'new', a: 'me', at: 2 }, { t: '+', s: 'more' }, { t: ' ', s: 'tail' }]
  const hunk = { old: 7, new: 10, a: 'me', t: 'Fix it', lines }
  const rows = diffRows([hunk], 'a.txt', col, nameOf, 0, 1e9)
  check('diffRows: keys', keys(rows), ['gap:0', 'h:0', 'h:0:0', 'h:0:1', 'h:0:2', 'h:0:3', 'h:0:4'])
  check('diffRows: the title over the hunk', rows[1].spans, [{ s: 'Fix it', bold: true }, { s: '  name-me', color: '#111111' }])
  check('diffRows: old numbers on removed lines, new ones on the rest', rows.slice(2).map(r => r.spans[0].s.trim()), ['10', '8', '11', '12', '13'])
  check('diffRows: the number is 5 wide and dim', rows[2].spans[0], { s: '   10 ', dim: true })
  check('diffRows: a context line, no bar and no tint', rows[2], { key: 'h:0:0', spans: [{ s: '   10 ', dim: true }, { s: ' ' }, { s: '  ' }, { s: 'keep' }] })
  check('diffRows: a removed line', rows[3], {
    key: 'h:0:1',
    spans: [{ s: '    8 ', dim: true }, { s: '▌', color: '#222222' }, { s: '- ', color: DEL, bold: true, bg: DEL_BG }, { s: 'old', bg: DEL_BG }, { s: '  ◂ name-you', color: '#222222', bold: true }],
    fill: DEL_BG,
  })
  check('diffRows: an added line', rows[4], {
    key: 'h:0:2',
    spans: [{ s: '   11 ', dim: true }, { s: '▌', color: '#111111' }, { s: '+ ', color: ADD, bold: true, bg: ADD_BG }, { s: 'new', bg: ADD_BG }, { s: '  ◂ name-me', color: '#111111', bold: true }],
    fill: ADD_BG,
  })
  check('diffRows: a line with no author takes the hunk’s bar', rows[5].spans[1], { s: '▌', color: '#111111' })

  const fresh = diffRows([hunk], 'a.txt', col, nameOf, 0, 3)
  check('diffRows: a line under 10 s old has bold code', [fresh[3].spans[3].bold, fresh[4].spans[3].bold, fresh[5].spans[3].bold], [true, true, undefined])
  const now = Date.now()
  const live = diffRows([{ old: 1, new: 1, lines: [{ t: '+', s: 'x', at: now }] }], 'a.txt', col, nameOf)
  check('diffRows: now is the clock by default', live.at(-1).spans[3].bold, true)
}

{
  const h = (at, extra = {}) => ({ old: at, new: at, lines: [{ t: ' ', s: 'x' }], ...extra })
  const rows = diffRows([h(5), h(6), h(10)], 'a.txt', col, nameOf, 12)
  check('diffRows: gap rows and spacers', keys(rows), ['gap:0', 'h:0', 'h:0:0', 'gap:1', 'h:1', 'h:1:0', 'gap:2', 'h:2', 'h:2:0', 'gap:3'])
  check('diffRows: the lines no hunk shows', [0, 6, 9].map(i => rows[i].spans), [
    [{ s: '⋯  lines 1–4 not shown', dim: true }],
    [{ s: '⋯  lines 7–9 not shown', dim: true }],
    [{ s: '⋯  lines 11–12 not shown', dim: true }],
  ])
  check('diffRows: hunks that touch get an empty row', rows[3].spans, [])
  check('diffRows: one hidden line is said as one', text(diffRows([h(1)], 'a.txt', col, nameOf, 2).at(-1)), '⋯  line 2 not shown')
  check('diffRows: no size, no gap after the last hunk', keys(diffRows([h(1)], 'a.txt', col, nameOf)), ['h:0', 'h:0:0'])
  check('diffRows: no hunks, no size', diffRows([], 'a.txt', col, nameOf), [])
  check('diffRows: a hunk with no author has a plain title', diffRows([h(1)], 'a.txt', col, nameOf)[0].spans, [{ s: 'line 1', bold: true }])
}

{
  const colors = rel => diffRows([{ old: 1, new: 1, lines: [{ t: ' ', s: 'const a' }] }], rel, col, nameOf)[1].spans.slice(3).map(x => x.color ?? null)
  check('diffRows: language from the extension, any case', [colors('a.js')[0], colors('src/A.JS')[0]], [KEYWORD, KEYWORD])
  check('diffRows: unknown extension, plain', colors('a.nope'), [null])
  check('diffRows: a dot in a folder name is not an extension', colors('v1.js/README'), [null])
  const added = diffRows([{ old: 1, new: 1, lines: [{ t: '+', s: 'const a' }] }], 'a.js', col, nameOf)[1].spans.slice(3)
  check('diffRows: every code span carries the tint', added.map(x => x.bg), added.map(() => ADD_BG))
}

{
  const lines = [{ k: '=', s: '# Title', a: 'me', at: 9 }, { k: '+', s: '- one', pre: '- ', a: 'me', at: 1 }, { k: '-', s: 'gone', a: 'you', at: 2 }, { k: '+', s: 'two', a: 'me', at: 5 }]
  const rows = docRows(lines, col, nameOf, 1e9)
  check('docRows: keys', keys(rows), ['l:0', 'l:1', 'l:2', 'l:3'])
  check('docRows: an unchanged heading is bold, never tagged', rows[0].spans, [{ s: '# Title', bold: true }])
  check('docRows: an added line, its prefix plain', rows[1].spans, [{ s: '- ' }, { s: 'one', color: '#111111', under: true, strike: false }])
  check('docRows: each author’s newest change is tagged', rows.map(r => r.spans.at(-1).s.includes('◂')), [false, false, true, true])
  check('docRows: fresh spans are bold, the unchanged line is not', docRows(lines.slice(0, 2), col, nameOf, 10)[1].spans.slice(0, 2).map(x => x.bold), [true, true])
  const now = Date.now()
  check('docRows: now is the clock by default', docRows([{ k: '+', s: 'x', at: now }], col, nameOf)[0].spans[1].bold, true)
  check('docRows: no lines', docRows([], col, nameOf), [])
}

let bad = 0
for (const [name, ok, got, want] of results) {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
process.exit(bad ? 1 : 0)
