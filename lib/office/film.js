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

// [s, verb, ...args]; verbs below. v2 (WA-1488): each block feeds one named shot in SHOTS
const CUES = [
  // wide 0-4
  [0.8, 'edit', 'a', 'wren/packages/portal/chat.tsx', 9], [1.4, 'edit', 'b', 'wren/packages/portal/shell.tsx', 14], [2.1, 'edit', 'd', 'vireo/src/stats.ts', 12],
  [2.7, 'edit', 'c', 'peers/lib/core.mjs', 8], [3.3, 'edit', 'e', 'engine/weaver/follow.ts', 9],
  // desks 4-7.6
  [4.4, 'edit', 'a', 'wren/packages/portal/chat.tsx', 6], [5.0, 'edit', 'b', 'wren/packages/portal/shell.tsx', 11], [5.6, 'edit', 'a', 'wren/packages/portal/store.ts', 18],
  [6.2, 'edit', 'b', 'wren/packages/portal/shell.tsx', 7], [6.8, 'edit', 'a', 'wren/packages/portal/chat.tsx', 5],
  // msg 8-11.6
  [8.4, 'msg', 'a', 'c', 'can you leave core.mjs to me?'], [9.4, 'edit', 'd', 'vireo/src/index.ts', 15],
  // clash 11.5-13.2
  [11.9, 'edit', 'b', 'wren/db/schema.ts', 10], [12.4, 'edit', 'a', 'wren/db/schema.ts', 7], [12.45, 'clash', 'a', 'b', 'wren/db/schema.ts'],
  // commit 14-19: each takes only its own hunk
  [14.2, 'commit', 'b', 'shell: schema hunk'], [14.8, 'commit', 'a', 'chat: schema hunk'],
  // sleep 19-23.5
  [19.2, 'state', 'e', 'idle'], [21.0, 'edit', 'c', 'peers/lib/hook.mjs', 12],
  // end 23-27
  [23.6, 'edit', 'd', 'vireo/src/stats.ts', 6], [24.4, 'edit', 'b', 'wren/packages/portal/shell.tsx', 5],
]
const CLASH_AT = 12.45
export const LENGTH = 27

export function createFilm({ minutes = 17 * 60 + 40, fps = 60, shot = null } = {}) {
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
    feed: m, length: LENGTH, from: 0,
    get time() { return ft },
    started: false,
    opts: { minutes, fps, ready: (h) => track(h) },
  }

  function track(h) {
    const { S, W, THREE, COUCH } = h
    const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
    const fig = (id) => W.get(id).b.position.clone().setY(1)
    const desk = (id) => W.get(id).desk.position.clone().setY(1)
    // monitor of id: world spot and the az (deg) facing its camera-side screen
    const mon = (id) => W.get(id).desk.localToWorld(V(-0.55, 1.52, -0.3))
    const monAz = (id) => { const n = V(0, 0, 1).applyQuaternion(W.get(id).desk.quaternion); return Math.atan2(n.x, n.z) / D }
    const mid = (...ps) => ps.reduce((a, p) => a.add(p), V()).multiplyScalar(1 / ps.length)
    const sleep = COUCH[0]
    const sofa = V(sleep.lie[0], 0.8, sleep.lie[1])
    const easeIO = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
    const D = Math.PI / 180
    // shot: [start, end, target(k, s), az [from, to], el [from, to], dist [from, to]]; k = 0→1 over the shot, eased
    // ?shot=<name>: that one move over its window (render with --from/--to); else all in a row, blended
    const SHOTS = {
      wide: [0, 4, () => V(0, 0, 0), [10, 32], [52, 34], [150, 96]],
      desks: [4, 7.6, (k) => mid(desk('a'), desk('b')).lerp(mon('a'), easeIO(k)), [18, () => monAz('a')], [30, 2], [34, 2.1]], // ends square on a's monitor: match cut to the 2D pane
      msg: [7.6, 11.6, (k, s) => { const p = Math.min(1, Math.max(0, (s - 8.4) / 1.6)); return fig('a').lerp(fig('c'), easeIO(p)).setY(2.4) }, [40, 58], [38, 34], [26, 22]], // follows the plane
      clash: [11.5, 13.2, () => mid(fig('a'), fig('b')).setY(2), [72, 64], [22, 18], [15, 11]],
      commit: [13.8, 19, (k) => fig('b').lerp(V(0, 1, 0), easeIO(k) * 0.7), [58, 80], [34, 30], [22, 18]], // follows b to the bin
      sleep: [19, 23.5, (k) => fig('e').lerp(sofa, easeIO(k)), [sleep.yaw / D + 40, sleep.yaw / D + 18], [22, 16], [26, 15]],
      end: [23.5, LENGTH, () => V(0, 0, 0), [sleep.yaw / D + 18, sleep.yaw / D + 70], [24, 50], [34, 118]],
    }
    const ORDER = Object.values(SHOTS)
    if (shot) [film.from, film.length] = SHOTS[shot] // film.mjs renders this window
    const at = (shot, s) => {
      const [a, b, tg, az, el, d] = shot, k = easeIO(Math.min(1, Math.max(0, (s - a) / (b - a))))
      const v = (x) => (typeof x === 'function' ? x() : x), L = (r) => v(r[0]) + (v(r[1]) - v(r[0])) * k
      return { t: tg(k, s), az: L(az) * D, el: L(el) * D, d: L(d) }
    }
    const BLEND = 1.1 // s: swoop from the last shot's pose into the next
    const pose = (s) => {
      if (shot) return at(SHOTS[shot], s)
      let i = ORDER.findIndex((x) => s >= x[0] && s < x[1]); if (i < 0) i = ORDER.length - 1
      const cur = at(ORDER[i], s)
      if (i === 0 || s - ORDER[i][0] >= BLEND) return cur
      const prev = at(ORDER[i - 1], s), k = easeIO((s - ORDER[i][0]) / BLEND)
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
      const sh = Math.max(0, 1 - Math.abs(ft - CLASH_AT - 0.1) / 0.45)
      if (sh > 0) off.add(V(Math.sin(ft * 61) * 0.35, Math.sin(ft * 47) * 0.25, Math.cos(ft * 53) * 0.35).multiplyScalar(sh))
      S.camera.position.copy(look).add(off)
      S.camera.lookAt(look)
    }
  }
  return film
}
