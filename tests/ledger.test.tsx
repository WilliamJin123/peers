import { expect, mock, test } from 'claude-code/testing'

// The mod's own ledger: what an Edit records, and what the band reads while there is none.
const ME = 'aaaa1111-x'
const TEXT = 'let a = OLD\nplain line\nlet b = OLD\n'

const setup = (on: any) => {
  const clock: any = mock.clock(on, { now: 1_000_000 })
  mock.store(on, {})
  mock.env(on, { HOME: '/h' })
  const files: Record<string, string> = { '/w/f.ts': TEXT }
  const got = { statuses: 0, files }
  on('session.start', () => ({ cwd: '/w' }))
  on('session.id', () => ({ value: ME }))
  on('session.cwd', () => ({ value: '/w' }))
  on('command.register', () => ({ value: undefined }))
  on('settings.read', () => ({ value: {} }))
  on('http.fetch', () => ({ deny: 'no server' }))
  on('process.spawn', async function* () {
    return { value: { exitCode: 1 } }
  })
  on('process.run', (_: any, e: any) => {
    if (e.argv.includes('status')) got.statuses++
    return { value: { exitCode: 0, stdout: e.argv.includes('--show-toplevel') ? '/w\n' : '', stderr: '' } }
  })
  on('fs.write', (_: any, e: any) => ((files[e.path] = e.text ?? e.content ?? e.data), { value: undefined }))
  on('fs.stat', (_: any, e: any) => (e.path in files ? { value: { mtimeMs: 1, size: files[e.path].length, kind: 'file' } } : { deny: 'none' }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', (_: any, e: any) => (e.path in files ? { value: files[e.path] } : { deny: 'none' }))
  on('tool.call', () => ({ result: 'ok' }))
  return { got, clock }
}
const start = ($: any) => $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/w' })

test('an Edit with replace_all records every place', async ($, on) => {
  const { got } = setup(on)
  await start($)
  await $.tool.call({ tool: 'Edit', file_path: '/w/f.ts', old_string: 'OLD', new_string: 'NEW', replace_all: true })
  const own = Object.keys(got.files).find(p => p.includes('/.claude/peers/') && p.endsWith(`/${ME}.json`))
  expect(JSON.parse(got.files[own!]).files['f.ts'].added).toEqual(['let a = NEW', 'let b = NEW'])
})

test('no ledger, nothing changed: the band runs git status once, not on each refresh', async ($, on) => {
  const { got, clock } = setup(on)
  await start($)
  for (let i = 0; i < 8; i++) await clock.advance(2000)
  expect(got.statuses).toBe(1)
})
