import { expect, mock, test } from 'claude-code/testing'

// A message another session left in this one's box (`peers send`): a tool result carries it, or a prompt of its own.
const ME = 'aaaa1111-x'
const M = { id: 'm1', from: 'pi_x', by: 'pi-e762', name: 'storage-tiers', to: ME, text: 'The move is done.', at: 5 }

// status: this session's, in Claude Code's list. drop: the prompt is refused, as after Escape.
const setup = (on: any, o: { status: string; drop?: boolean; inbound?: string }) => {
  const clock: any = mock.clock(on, { now: 1_000_000 })
  mock.store(on, {})
  mock.env(on, { HOME: '/h' })
  const got = { prompts: [] as string[], told: [] as string[], toasts: [] as string[] }
  on('session.start', () => ({ cwd: '/w' }))
  on('session.id', () => ({ value: ME }))
  on('session.cwd', () => ({ value: '/w' }))
  on('command.register', () => ({ value: undefined }))
  on('settings.read', () => ({ value: o.inbound ? { crossSessionInbound: o.inbound } : {} }))
  on('ui.toast', (_: any, e: any) => (got.toasts.push(e.text), { value: undefined }))
  on('http.fetch', () => ({ deny: 'no server' }))
  on('process.spawn', async function* () {
    return { value: { exitCode: 1 } }
  })
  on('process.run', (_: any, e: any) => {
    const i = e.argv.indexOf('--told')
    if (e.argv.includes('inbox') && i > 0) got.told.push(...e.argv.slice(i + 1))
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('fs.write', () => ({ value: undefined }))
  on('fs.stat', () => ({ deny: 'none' }))
  on('fs.list', (_: any, e: any) => {
    if (e.path.endsWith('/.claude/sessions')) return { value: [{ name: '7.json', kind: 'file' }] }
    if (e.path.endsWith(`/peers-mail/${ME}/new`) && !got.told.length) return { value: [{ name: 'm1.json', kind: 'file' }] }
    return { value: [] }
  })
  on('fs.read', (_: any, e: any) => {
    if (e.path.endsWith('/sessions/7.json')) return { value: JSON.stringify({ pid: 7, sessionId: ME, status: o.status, statusUpdatedAt: 1, startedAt: 1 }) }
    if (e.path.endsWith('/new/m1.json')) return { value: JSON.stringify(M) }
    return { deny: 'none' }
  })
  on('prompt.submit', (_: any, e: any) => {
    got.prompts.push(e.text)
    return o.drop ? { drop: 'the session was stopped and nobody has sent input since' } : { text: e.text }
  })
  on('tool.call', () => ({ result: 'ok' }))
  return { got, clock }
}
const start = ($: any) => $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/w' })

test('an idle session: the message starts a turn, once', async ($, on) => {
  const { got, clock } = setup(on, { status: 'idle' })
  await start($)
  for (let i = 0; i < 4; i++) await clock.advance(2000)
  expect(got.prompts.length).toBe(1)
  expect(got.prompts[0]).toContain('Message from storage-tiers (pi-e762)')
  expect(got.prompts[0]).toContain('The move is done.')
  expect(got.told).toEqual(['m1'])
})

test('a busy session: no prompt; the next tool result carries it, and a toast says so', async ($, on) => {
  const { got, clock } = setup(on, { status: 'busy' })
  await start($)
  for (let i = 0; i < 3; i++) await clock.advance(2000)
  expect(got.prompts).toEqual([])
  const r: any = await $.tool.call({ tool: 'Glob', pattern: 'x' } as any)
  expect(JSON.stringify(r.context)).toContain('The move is done.')
  expect(got.told).toEqual(['m1'])
  expect(got.toasts[0]).toBe('Message from storage-tiers (pi-e762): The move is done.')
  const again: any = await $.tool.call({ tool: 'Glob', pattern: 'x' } as any)
  expect(JSON.stringify(again.context ?? [])).not.toContain('The move is done.')
})

test('after Escape the prompt is refused: the message stays, for the next turn', async ($, on) => {
  const { got, clock } = setup(on, { status: 'idle', drop: true })
  await start($)
  for (let i = 0; i < 4; i++) await clock.advance(2000)
  expect(got.prompts.length).toBe(1)
  expect(got.told).toEqual([])
  const r: any = await $.tool.call({ tool: 'Glob', pattern: 'x' } as any)
  expect(JSON.stringify(r.context)).toContain('The move is done.')
})

test('crossSessionInbound refuse: nothing arrives', async ($, on) => {
  const { got, clock } = setup(on, { status: 'idle', inbound: 'refuse' })
  await start($)
  for (let i = 0; i < 3; i++) await clock.advance(2000)
  await $.tool.call({ tool: 'Glob', pattern: 'x' } as any)
  expect([got.prompts, got.told]).toEqual([[], []])
})
