#!/usr/bin/env node
// Render lib/office/film.html frame by frame: a paused fake clock steps the page one frame at a time, a screenshot per frame, piped to ffmpeg.
// Usage: PLAYWRIGHT=<path to playwright/index.mjs> node scripts/film.mjs <page url> <out.mp4> [--fps 60] [--size 1280x720] [--scale 3] [--out 1920x1080] [--from 0] [--to <s>] [--slow 1]
// url ?shot=<name>: one named camera move; from/to default to its window. --slow N: the page steps 1/(fps*N) a frame, encoded at fps (slow motion, no frame blend)
// size = CSS viewport (sets name-tag scale), scale = DPR (supersample), out = video size. Fast draft: --fps 30 --size 960x540 --scale 1 --out 960x540
// Needs ffmpeg on PATH. Serve the repo first, e.g. `python3 -m http.server 6499` from the repo root.
import { spawn } from 'node:child_process'

const args = process.argv.slice(2)
const flag = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1] }
const [url, out] = args
if (!url || !out) { console.error('usage: film.mjs <url> <out.mp4> [--fps 60] [--size WxH] [--scale 3] [--out WxH] [--from s] [--to s]'); process.exit(2) }
const fps = +flag('fps', 60), scale = +flag('scale', 3), slow = +flag('slow', 1)
const [W, H] = flag('size', '1280x720').split('x').map(Number)
const [OW, OH] = flag('out', '1920x1080').split('x').map(Number)
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright')

const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu-rasterization'] })
const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: scale })
const errs = []
p.on('pageerror', (e) => errs.push(e.message))
// same random draws every render: fidgets, blinks
await p.addInitScript(() => { let a = 7; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } })
// paused: fake time moves only on runFor
await p.clock.install({ time: new Date('2026-06-20T12:00:00') }); await p.clock.pauseAt(new Date('2026-06-20T12:00:01'))
await p.goto(`${url}${url.includes('?') ? '&' : '?'}fps=${fps * slow}`)
// built when the first film frame runs: step until then (fonts and modules load on real time)
// fake rAF fires every 16 ms: one 16 ms step = one frame; the page steps its film 1/fps per frame
const step = (n) => p.clock.runFor(16 * n)
for (let i = 0; !(await p.evaluate(() => window.__film?.started)); i++) {
  if (i > 600) throw new Error(`film never started${errs.length ? `: ${errs[0]}` : ''}`)
  await new Promise((r) => setTimeout(r, 20)); await step(1)
}
const from = +flag('from', await p.evaluate(() => window.__film.from ?? 0))
const length = +flag('to', await p.evaluate(() => window.__film.length))
while ((await p.evaluate(() => window.__film.time)) < from) await step(1)

const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
  '-vf', `scale=${OW}:${OH}:flags=lanczos`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] })
const frames = Math.round((length - from) * fps * slow), t0 = Date.now()
for (let f = 0; f < frames; f++) {
  ff.stdin.write(await p.screenshot({ type: 'png' }))
  await step(1)
  if (f % fps === 0) process.stdout.write(`\r${(f / fps).toFixed(0)}/${(frames / fps).toFixed(0)} s  ${((Date.now() - t0) / 1000).toFixed(0)} s wall`)
}
ff.stdin.end()
await new Promise((r) => ff.on('close', r))
await b.close()
console.log(`\n${out}${errs.length ? `  page errors: ${errs.slice(0, 3).join(' | ')}` : ''}`)
