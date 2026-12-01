// Scripted film of the office: a fixed cast, events on cue, a camera track. film.html loads it; scripts/film.mjs renders it frame by frame.
// Time is film seconds from the first frame after the scene is built; cues and camera both read it, so a render is the same every time.
import { createModel, statusOf } from './model.js'

const CAST = [ // id, name, colour, repo, task id, task
  ['a', 'wren lead', '#4a86e8', 'wren', 'WA-1154', 'Vireo chat agent'],
  ['b', 'wren helper', '#e8590c', 'wren', 'WA-1144', 'Shell side chat'],
  ['c', 'peers dev', '#37b24d', 'peers', 'WA-1181', 'Ledger size cap'],
  ['d', 'vireo', '#be4bdb', 'vireo', 'WA-1140', 'Hero batch 5'],
  ['e', 'weaver', '#e64980', 'engine', 'WA-1157', 'Follow by person'],
]
const REPOS = ['wren', 'peers', 'vireo', 'engine'] // order = room order
const START = { a: ['wren/packages/portal/chat.tsx'], b: ['wren/packages/portal/shell.tsx'], c: ['peers/lib/core.mjs', 'peers/lib/lines.mjs'], d: ['vireo/src/stats.ts'], e: ['engine/weaver/follow.ts'] }

// [s, verb, ...args]; verbs below
const CUES = [
  [3.9, 'edit', 'a', 'wren/packages/portal/chat.tsx', 9], [4.5, 'edit', 'b', 'wren/packages/portal/shell.tsx', 14], [5.2, 'edit', 'a', 'wren/packages/portal/chat.tsx', 6],
  [5.9, 'edit', 'b', 'wren/packages/portal/shell.tsx', 11], [6.6, 'edit', 'a', 'wren/packages/portal/store.ts', 18],
  [8.4, 'msg', 'a', 'c', 'can you leave core.mjs to me?'],
  [9.0, 'edit', 'd', 'vireo/src/stats.ts', 12], [10.2, 'edit', 'c', 'peers/lib/core.mjs', 8],
  [10.9, 'edit', 'b', 'wren/db/schema.ts', 10], [11.6, 'edit', 'a', 'wren/db/schema.ts', 7], [11.65, 'clash', 'a', 'b', 'wren/db/schema.ts'],
  [12.8, 'edit', 'e', 'engine/weaver/follow.ts', 9],
  [14.4, 'commit', 'c', 'cap ledger size'],
  [15.6, 'edit', 'd', 'vireo/src/index.ts', 15], [16.6, 'edit', 'a', 'wren/packages/portal/chat.tsx', 5],
  [18.4, 'state', 'e', 'idle'],
  [20.4, 'state', 'd', 'blocked', 'asks: which tone?'],
  [21.2, 'edit', 'b', 'wren/packages/portal/shell.tsx', 7],
  [24.2, 'commit', 'a', 'side chat skeleton'], [25.4, 'edit', 'c', 'peers/lib/hook.mjs', 12],
]
export const LENGTH = 28

export function createFilm({ minutes = 17 * 60 + 40, fps = 60 } = {}) {
  const m = createModel('demo')
  let sha = 0x3a91c
  for (const [id, name, color, repo, taskId, task] of CAST) {
    m.byId[id] = { id, name, color, repo, state: 'work', why: null, closed: false, holds: new Map(START[id].map((k, i) => [k, 12 + i * 9])), focus: START[id][0], taskId, task, commits: 3, shas: [] }
  }
  const sync = () => {
    m.sessions = Object.values(m.byId)
    m.repos = REPOS.map((id) => ({ id, name: id }))
    m.tasks = m.sessions.map((x) => ({ id: x.taskId, title: x.task, repo: x.repo, holders: [x.id], files: new Set(x.holds.keys()), commits: x.shas }))
    for (const t of m.tasks) t.status = statusOf(t, m.byId)
    m.taskById = Object.fromEntries(m.tasks.map((t) => [t.id, t]))
  }
  sync()
  const emit = (e) => { m.emit(e); sync(); m.emit({ type: 'sync' }) }
  m.ready = Promise.resolve()
  m.fileInfo = (key) => { const hs = m.sessions.filter((x) => x.holds.has(key)); return hs.length ? { lines: 120, holders: hs.map((x) => x.id), adds: 0, dels: 0, edits: [] } : null }
  m.diff = async () => null

  const VERB = {
    edit: (who, key, add) => { const x = m.byId[who]; x.holds.set(key, (x.holds.get(key) ?? 0) + add); x.focus = key; emit({ type: 'edit', who, key, add, rem: 2 }) },
    msg: (from, to, text) => emit({ type: 'msg', from, to, text }),
    clash: (who, other, key) => emit({ type: 'clash', who, other, key }),
    commit: (who, msg) => { const x = m.byId[who], keys = [...x.holds.keys()]; x.holds.clear(); x.focus = null; x.commits++; sha += 0x2f1; const s = sha.toString(16); x.shas.unshift(s); emit({ type: 'commit', who, keys, sha: s, msg, task: x.taskId }) },
    state: (who, state, why = null) => { const x = m.byId[who]; x.state = state; x.why = why; emit({ type: 'state', who, state, why }) },
  }

  let T0 = null, ft = 0, next = 0
  const film = {
    feed: m, length: LENGTH,
    get time() { return ft },
    started: false,
    opts: { minutes, fps, ready: (h) => track(h) },
  }

  function track(h) {
    const { S, W, THREE, COUCH } = h
    const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
    const fig = (id) => W.get(id).b.position.clone().setY(1)
    const desk = (id) => W.get(id).desk.position.clone().setY(1)
    const mid = (...ps) => ps.reduce((a, p) => a.add(p), V()).multiplyScalar(1 / ps.length)
    const sleep = COUCH[0]
    const sofa = V(sleep.lie[0], 0.8, sleep.lie[1])
    const easeIO = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
    const D = Math.PI / 180
    // shot: [start, end, target(k, s), az [from, to], el [from, to], dist [from, to]]; k = 0→1 over the shot, eased
    const SHOTS = [
      [0, 3.6, () => V(0, 0, 0), [10, 32], [48, 36], [150, 104]],
      [3.6, 7.6, () => mid(desk('a'), desk('b')), [18, 38], [30, 26], [34, 27]],
      [7.6, 10.6, (k, s) => { const p = Math.min(1, Math.max(0, (s - 8.4) / 1.6)); return fig('a').lerp(fig('c'), easeIO(p)).setY(2.4) }, [40, 58], [40, 36], [34, 30]], // follows the plane
      [10.6, 14.2, () => mid(desk('a'), desk('b')), [72, 58], [24, 22], [28, 19]],
      [14.2, 19.0, () => fig('c'), [58, 96], [32, 36], [24, 30]], // commit walk to the bin
      [19.0, 23.6, (k) => fig('e').lerp(sofa, easeIO(k)), [sleep.yaw / D + 40, sleep.yaw / D + 18], [22, 16], [26, 15]],
      [23.6, LENGTH, () => V(0, 0, 0), [sleep.yaw / D + 18, sleep.yaw / D + 70], [24, 50], [34, 118]],
    ]
    const at = (shot, s) => {
      const [a, b, tg, az, el, d] = shot, k = easeIO(Math.min(1, Math.max(0, (s - a) / (b - a))))
      const L = (r) => r[0] + (r[1] - r[0]) * k
      return { t: tg(k, s), az: L(az) * D, el: L(el) * D, d: L(d) }
    }
    const BLEND = 1.1 // s: swoop from the last shot's pose into the next
    const pose = (s) => {
      let i = SHOTS.findIndex((x) => s >= x[0] && s < x[1]); if (i < 0) i = SHOTS.length - 1
      const cur = at(SHOTS[i], s)
      if (i === 0 || s - SHOTS[i][0] >= BLEND) return cur
      const prev = at(SHOTS[i - 1], s), k = easeIO((s - SHOTS[i][0]) / BLEND)
      return { t: prev.t.lerp(cur.t, k), az: prev.az + (cur.az - prev.az) * k, el: prev.el + (cur.el - prev.el) * k, d: prev.d + (cur.d - prev.d) * k }
    }
    const look = V(), want = V()
    let first = true, lastT = 0
    S.onFrame((dt, t) => {
      if (T0 == null) T0 = t
      ft = t - T0; film.started = true
      while (next < CUES.length && CUES[next][0] <= ft) { const [, v, ...args] = CUES[next++]; VERB[v](...args) }
    })
    S.cam = () => {
      const p = pose(ft), dt = Math.max(0, ft - lastT); lastT = ft
      want.copy(p.t)
      if (first) { look.copy(want); first = false } else look.lerp(want, 1 - Math.exp(-dt * 5)) // target lag: soft follow
      const off = V(Math.sin(p.az) * Math.cos(p.el), Math.sin(p.el), Math.cos(p.az) * Math.cos(p.el)).multiplyScalar(p.d)
      // clash: a short hand-held shake
      const sh = Math.max(0, 1 - Math.abs(ft - 11.75) / 0.45)
      if (sh > 0) off.add(V(Math.sin(ft * 61) * 0.35, Math.sin(ft * 47) * 0.25, Math.cos(ft * 53) * 0.35).multiplyScalar(sh))
      S.camera.position.copy(look).add(off)
      S.camera.lookAt(look)
    }
  }
  return film
}
