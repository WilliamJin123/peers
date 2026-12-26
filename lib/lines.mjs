// Line attribution, shared by the mod (hooks/register.tsx) and `peers` (bin/peers.mjs).
// A session owns the lines its edits added and removed. Only distinctive lines count:
// a `}` or a blank line could be anyone's.

const CAP = 2000

// A long line keeps its head and a hash of the whole: an edit past the head still changes the key.
const fnv = s => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}
export const key = line => {
  const t = line.trimEnd()
  if (t.trim().length < 4 || !/[A-Za-z0-9]/.test(t)) return null
  return t.length > 300 ? `${t.slice(0, 280)}#${fnv(t)}` : t
}

export const keys = text => {
  const out = new Set()
  for (const line of text.split('\n')) {
    const k = key(line)
    if (k) out.add(k)
  }
  return out
}

const counts = lines => {
  const out = new Map()
  for (const line of lines) {
    const k = key(line)
    if (k) out.set(k, (out.get(k) ?? 0) + 1)
  }
  return out
}

// How two texts differ, by copies: one more `return null` counts, though the text had one.
// twice: lines with two or more copies more or less, so two sessions can each own one.
export const change = (before, after) => {
  const a = counts(before.split('\n'))
  const b = counts(after.split('\n'))
  const more = (x, y, n) => [...x].filter(([k, c]) => c - (y.get(k) ?? 0) >= n).map(([k]) => k)
  return { added: more(b, a, 1), removed: more(a, b, 1), twice: [...more(b, a, 2), ...more(a, b, 2)] }
}

// A line that names no owner by itself (a `}`, a repeated line) is known by its place: a mark for the line with
// the keyed line above it, and one with the keyed line below. An edit on one side leaves the other mark whole.
// at: the keyed line each mark leans on, so a mark found beside two of them can be told as ambiguous.
const marksOf = lines => {
  const ks = lines.map(key)
  const up = []
  const down = []
  for (let i = 0, p = -1; i < ks.length; i++) (up[i] = p), ks[i] && (p = i)
  for (let i = ks.length - 1, p = ks.length; i >= 0; i--) (down[i] = p), ks[i] && (p = i)
  return (i, sign) => {
    const t = lines[i].trimEnd()
    return [
      { m: `${sign}${fnv(`${ks[up[i]] ?? ''}\n${t}`)}`, at: up[i] },
      { m: `${sign}${fnv(`${t}\n\n${ks[down[i]] ?? ''}`)}`, at: down[i] },
    ]
  }
}

// Past this many cells the line diff costs too much: no marks, and such lines stay unowned.
const NEAR_MAX = 4e6
// The marks of the changed lines that name no owner by themselves. A new or emptied file commits whole: none.
export const nearOf = (before, after) => {
  if (!before || !after || before === after) return []
  const a = before.split('\n')
  const b = after.split('\n')
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) s++
  let e = 0
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++
  const n = a.length - s - e
  const m = b.length - s - e
  if (n * m > NEAR_MAX) return []
  // Longest common run of lines, from the end: the rest was removed or added.
  const w = m + 1
  const len = new Uint16Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) len[i * w + j] = a[s + i] === b[s + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1])
  const ca = counts(a)
  const cb = counts(b)
  const vague = line => {
    const k = key(line)
    return !k || (ca.get(k) ?? 0) + (cb.get(k) ?? 0) > 1
  }
  const [ma, mb] = [marksOf(a), marksOf(b)]
  const out = new Set()
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[s + i] === b[s + j]) i++, j++
    else if (j >= m || (i < n && len[(i + 1) * w + j] >= len[i * w + j + 1])) {
      if (vague(a[s + i])) for (const x of ma(s + i, '-')) out.add(x.m)
      i++
    } else {
      if (vague(b[s + j])) for (const x of mb(s + j, '+')) out.add(x.m)
      j++
    }
  }
  return [...out]
}

// Give each line of git's hunks its marks (nearPlus, nearMinus). A mark at two places in the text says nothing: out.
export const placeHunks = (hunks, before, after) => {
  const side = (text, sign) => {
    const lines = text.split('\n')
    const marks = marksOf(lines)
    const seen = new Map()
    for (let i = 0; i < lines.length; i++) for (const x of marks(i, sign)) seen.set(x.m, seen.has(x.m) && seen.get(x.m) !== x.at ? null : x.at)
    return (from, n) => Array.from({ length: n }, (_, i) => (from + i < lines.length ? marks(from + i, sign).filter(x => seen.get(x.m) !== null).map(x => x.m) : []))
  }
  const [minus, plus] = [side(before, '-'), side(after, '+')]
  for (const h of hunks) {
    h.nearPlus = plus(h.c - 1, h.plus.length)
    h.nearMinus = minus(h.a - 1, h.minus.length)
  }
}

// What an edit from `before` to `after` added and removed. near: marks of the lines no key can own, when there are any.
export const delta = (before, after) => {
  const { added, removed } = change(before, after)
  const near = nearOf(before, after)
  return near.length ? { added, removed, near } : { added, removed }
}

// An Edit's strings can start or end mid-line; keys are whole lines, so widen both to the lines they sit in.
// `text` is the file before the edit; a string not found there stays as given.
export const editDelta = (text, before, after) => {
  const i = before && text ? text.indexOf(before) : -1
  if (i < 0) return delta(before, after)
  const head = text.slice(text.lastIndexOf('\n', i - 1) + 1, i)
  const end = i + before.length, nl = text.indexOf('\n', end)
  const tail = text.slice(end, nl < 0 ? text.length : nl)
  const { added, removed } = change(head + before + tail, head + after + tail)
  // The place of a line needs the whole file around it.
  const near = nearOf(text, text.slice(0, i) + after + text.slice(end))
  return near.length ? { added, removed, near } : { added, removed }
}

export const merge = (old = [], more = []) => [...new Set([...old, ...more])].slice(-CAP)

// A Bash edit seen while peers worked: drop the lines a peer recorded for `rel` since `since`.
// Returns the delta left, or null when the file is not ours at all.
export const unclaimed = (d, peers, rel, since) => {
  const them = peers.filter(p => (p.files[rel]?.last ?? 0) >= since)
  if (!them.length) return d ?? { added: [], removed: [] }
  // A peer with no line data could own any line: safer to drop ours than to take theirs.
  if (!d || them.some(p => !p.files[rel].added?.length && !p.files[rel].removed?.length)) return null
  const theirs = new Set(them.flatMap(p => [...(p.files[rel].added ?? []), ...(p.files[rel].removed ?? [])]))
  const kept = { added: d.added.filter(k => !theirs.has(k)), removed: d.removed.filter(k => !theirs.has(k)) }
  return kept.added.length + kept.removed.length ? kept : null
}

// Who made a change a Bash command saw: the session whose recorded action spans the file's mtime
// most tightly. Each ledger entry keeps `from` (when the action that recorded it began) and `last`
// (when it ended); a tool edit spans a moment. A peer with a tighter span over the change made it,
// so a long command (tests, a formatter on other files) never takes a quick edit made during it.
// Naming the file beats span (WA-932): two commands run at once, and the one whose text names the file
// wrote it. ours.named: our command names rel; e.named: the peer's action did.
const SLACK = 2000
export const yields = (rel, mtime, ours, peers) =>
  peers.some(p => {
    const e = p.files[rel]
    if (!e) return false
    const from = e.from ?? e.last
    if (!(from - SLACK <= mtime && mtime <= e.last + SLACK)) return false
    const tighter = e.last - from < ours.to - ours.from
    return ours.named ? !!e.named && tighter : !!e.named || tighter
  })

// Paths in `git status --porcelain -z`. A rename or copy row is followed by its old path, a field of
// its own with no status; a rename's old path counts too (it is deleted).
export const statusPaths = out => {
  const rows = out.split('\0')
  const paths = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (r.length < 4) continue
    paths.push(r.slice(3))
    if (/[RC]/.test(r.slice(0, 2))) {
      i++
      if (r[0] === 'R' || r[1] === 'R') paths.push(rows[i])
    }
  }
  return paths
}

// `git diff -U0` text for one file: header, then hunks with their old range and lines.
export const parseDiff = text => {
  const head = []
  const hunks = []
  let h = null
  for (const line of text.split('\n')) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (m) {
      h = { a: +m[1], b: m[2] === undefined ? 1 : +m[2], c: +m[3], text: [line], plus: [], minus: [] }
      hunks.push(h)
      continue
    }
    if (!h) {
      if (line) head.push(line)
      continue
    }
    if (line.startsWith('+')) h.plus.push(line.slice(1))
    else if (line.startsWith('-')) h.minus.push(line.slice(1))
    else if (line.startsWith('\\')) h.noEol = true
    else continue
    h.text.push(line)
  }
  return { head, hunks, binary: /^Binary files /m.test(text) }
}

// Whose is a hunk in a file a peer holds: 'mine', 'theirs', 'mixed', or 'none' when neither side recorded a line of it.
// A line no side or both sides claim goes by its marks (placeHunks); then it counts for neither. A hunk with no line of ours is never 'mine' (WA-1067.10: an unrecorded
// hunk went into a commit). With marks alone it is mine only when each line of it is, once: a peer on an older mod
// records no marks, so a line left over may be theirs. With `blind` (a peer has no line data), such a hunk is theirs.
export const owner = (h, mine, theirs, blind = false) => {
  let m = 0
  let t = 0
  let keyed = false
  let open = false
  const used = new Set()
  const score = (line, mineSet, theirSet, near = []) => {
    const k = key(line)
    let a = !!k && mineSet.has(k)
    let b = !!k && theirSet.has(k)
    if (a && !b) keyed = true
    if (a === b) {
      a = near.some(x => mine.near?.has(x))
      b = near.some(x => theirs.near?.has(x))
      if (a === b || near.some(x => used.has(x))) open = true
      for (const x of near) used.add(x)
    }
    if (a && !b) m++
    if (b && !a) t++
  }
  h.plus.forEach((line, i) => score(line, mine.added, theirs.added, h.nearPlus?.[i]))
  h.minus.forEach((line, i) => score(line, mine.removed, theirs.removed, h.nearMinus?.[i]))
  if (m > 0 && !keyed && (open || t > 0)) return 'none'
  return t > 0 ? (m > 0 ? 'mixed' : 'theirs') : m > 0 ? 'mine' : blind ? 'theirs' : 'none'
}

// Apply some -U0 hunks of a diff to the base text. Old ranges stay valid: they count
// lines of the base, and the hunks are applied in order.
export const applyHunks = (base, hunks) => {
  const lines = base.split('\n')
  const out = []
  let pos = 0
  for (const h of [...hunks].sort((x, y) => x.a - y.a)) {
    const start = h.b === 0 ? h.a : h.a - 1
    out.push(...lines.slice(pos, start), ...h.plus)
    pos = start + h.b
  }
  out.push(...lines.slice(pos))
  return out.join('\n')
}
