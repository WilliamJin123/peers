import { expect, mock, test } from 'claude-code/testing'

// A message another session left in this one's box (`peers send`): a tool result carries it, or a prompt of its own.
const ME = 'aaaa1111-x'
const M = { id: 'm1', from: 'pi_x', by: 'pi-e762', name: 'storage-tiers', to: ME, text: 'The move is done.', at: 5 }

// status: this session's, in Claude Code's list. drop: the prompt is refused, as after Escape.
const setup = (on: any, o: { status: string; drop?: boolean; inbound?: string; notice?: boolean }) => {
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
    if (e.argv.includes('notes')) return { value: { exitCode: 0, stdout: JSON.stringify([{ key: 'notice:n1', text: 'peers notice from kai: new board' }]), stderr: '' } }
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
    if (o.notice && e.path.endsWith('/peers-claims/notices.json')) return { value: JSON.stringify([{ id: 'n1', at: 1_000_000 }]) }
    return { deny: 'none' }
  })
  on('turn.step', async function* (_: any, e: any) {
    yield { kind: 'tool', index: 0, id: e.agentId ? 'sub1' : 'main1', name: 'Glob' }
    return { turnId: 't', index: 0, answer: '', toolUses: [], stopReason: 'tool_use' as const, usage: null }
  })
  on('prompt.submit', (_: any, e: any) => {
    got.prompts.push(e.text)
    return o.drop ? { drop: 'the session was stopped and nobody has sent input since' } : { text: e.text }
  })
  on('tool.call', () => ({ result: 'ok' }))
  return { got, clock }
}
// One request to the model: this session's, or a subagent's.
const step = async ($: any, agentId?: string) => {
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, ...(agentId ? { agentId } : {}) })) {}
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
  // A reload here loses nothing: the box still has it, until the model answers with this result on record.
  expect(got.told).toEqual([])
  await step($, 'a1')
  expect(got.told).toEqual([])
  await step($)
  await step($)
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

test("a subagent's tool result carries no notice: the main conversation gets it", async ($, on) => {
  const { clock } = setup(on, { status: 'busy', notice: true })
  await start($)
  await clock.advance(2000)
  await step($, 'a1')
  const sub: any = await $.tool.call({ tool: 'Glob', pattern: 'x', tool_use_id: 'sub1' } as any)
  expect(JSON.stringify(sub.context ?? [])).toBe('[]')
  const r: any = await $.tool.call({ tool: 'Glob', pattern: 'x', tool_use_id: 'main1' } as any)
  expect(JSON.stringify(r.context)).toContain('new board')
})
