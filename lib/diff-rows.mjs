// One file's diff or document as rows (lib/rows.mjs), with syntax color: `peers tui` and the pi view draw them.
import { ADD, DEL, docRow, gapText, gaps, hunkHead } from './rows.mjs'
import hljs from './vendor/highlight.mjs'

const TINT = { '+': '#1f3a2a', '-': '#3d2226' }
// Syntax colors in soft tones, no yellow. Comments are the one gray: they are not the change.
const THEME = {
  keyword: '#c792ea',
  built_in: '#82aaff',
  type: '#82aaff',
  title: '#82aaff',
  string: '#c3e88d',
  number: '#f78c6c',
  literal: '#f78c6c',
  regexp: '#f07178',
  attr: '#89ddff',
  property: '#89ddff',
  meta: '#89ddff',
  tag: '#f07178',
  name: '#f07178',
  comment: '#8e8e93',
}

// One line of code in syntax color: highlight.js gives HTML, so walk its spans.
const ENT = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#x27;': "'", '&#39;': "'" }
const langOf = rel => {
  const ext = rel.slice(rel.lastIndexOf('.') + 1).toLowerCase()
  return ext && hljs.getLanguage(ext) ? ext : null
}
export const highlight = (s, lang) => {
  if (!lang || !s) return [{ s }]
  let html
  try {
    html = hljs.highlight(s, { language: lang, ignoreIllegals: true }).value
  } catch {
    return [{ s }]
  }
  const out = []
  const stack = []
  // An embedded language (a script in HTML) is a span with no hljs- scope: it takes no color of its own.
  for (const m of html.matchAll(/<span class="(?:hljs-([\w-]+))?[^"]*">|<\/span>|[^<]+/g)) {
    if (m[0].startsWith('<span')) stack.push(m[1])
    else if (m[0] === '</span>') stack.pop()
    else out.push({ s: m[0].replace(/&(?:lt|gt|amp|quot|#x27|#39);/g, x => ENT[x]), color: [...stack].reverse().map(x => THEME[x]).find(Boolean) })
  }
  return out
}

// A diff as rows: the owner's title over each hunk, then each line with its number, an author bar, a tinted sign.
// Lines no hunk shows get one row, as GitHub's expander: before a hunk, between two, after the last.
// live: each author's newest changed line ends in ' ◂ name'; a line from the last 10 s is bold
const FRESH = 10000
export const liveTags = (lines, isChange, now = Date.now()) => {
  const best = new Map()
  for (const x of lines) if (isChange(x) && x.a && x.at && !(best.get(x.a)?.at > x.at)) best.set(x.a, x)
  return { cur: new Map([...best].map(([a, x]) => [x, a])), fresh: x => isChange(x) && x.at && now - x.at < FRESH }
}
export const tagSpan = (a, col, nameOf) => ({ s: `  ◂ ${nameOf(a)}`, color: col(a), bold: true })
export const diffRows = (hunks, rel, col, nameOf, size = 0, now = Date.now()) => {
  const lang = langOf(rel)
  const out = []
  const tags = liveTags(hunks.flatMap(h => h.lines), x => x.t !== ' ', now)
  const gap = new Map(gaps(hunks, size).map(g => [g.before, g]))
  const gapRow = i => gap.has(i) && out.push({ key: `gap:${i}`, spans: [{ s: gapText(gap.get(i)), dim: true }] })
  for (const [i, hunk] of hunks.entries()) {
    if (!gapRow(i) && i) out.push({ key: `gap:${i}`, spans: [] })
    out.push({ key: `h:${i}`, spans: hunkHead(hunk, col, nameOf) })
    let o = hunk.old
    let n = hunk.new
    for (const [j, x] of hunk.lines.entries()) {
      const at = x.t === '-' ? o++ : n++
      if (x.t === ' ') o++
      const bg = TINT[x.t]
      const sign = x.t === '+' ? { s: '+ ', color: ADD, bold: true, bg } : x.t === '-' ? { s: '- ', color: DEL, bold: true, bg } : { s: '  ' }
      out.push({
        key: `h:${i}:${j}`,
        spans: [
          { s: `${String(at).padStart(5)} `, dim: true },
          x.t === ' ' ? { s: ' ' } : { s: '▌', color: col(x.a ?? hunk.a) },
          sign,
          ...highlight(x.s, lang).map(sp => ({ ...sp, bg, ...(tags.fresh(x) ? { bold: true } : {}) })),
          ...(tags.cur.has(x) ? [tagSpan(x.a, col, nameOf)] : []),
        ],
        fill: bg,
      })
    }
  }
  gapRow(hunks.length)
  return out
}

export const docRows = (lines, col, nameOf, now = Date.now()) => {
  const tags = liveTags(lines, x => x.k !== '=', now)
  return lines.map((x, i) => ({ key: `l:${i}`, spans: [...docRow(x, col).map(sp => (tags.fresh(x) ? { ...sp, bold: true } : sp)), ...(tags.cur.has(x) ? [tagSpan(x.a, col, nameOf)] : [])] }))
}
