// pi (pi.dev): no hook config; the extension pi/index.ts calls lib/hook.mjs `handle` in process with these events.
// Tools are pi's own: bash, edit ({ path, edits: [{ oldText, newText }] }), write ({ path, content }); read, grep, find
// and ls only read.

const EVENTS = { start: 'start', pre: 'pre', post: 'post', end: 'end' }
const WRITES = { bash: 'shell', edit: 'edit', write: 'edit' }

export const name = 'pi'
export const exe = 'pi'
// The hook runs inside pi: the pid it is given is the agent's own, never a parent to search for.
export const self = true

export const parse = e => {
  const event = EVENTS[e.hook_event_name]
  if (!event) return null
  const i = e.tool_input ?? {}
  return {
    event,
    session: e.session_id,
    cwd: e.cwd ?? '',
    id: e.tool_use_id ?? '',
    tool: WRITES[e.tool_name] ?? (event === 'start' || event === 'end' ? 'edit' : 'read'),
    command: i.command ?? '',
    files: i.path ? [i.path] : [],
    content: e.tool_name === 'write' ? i.content : undefined,
    edits: e.tool_name === 'edit' && Array.isArray(i.edits) ? i.edits : undefined,
    reads: e.tool_name === 'read',
    failed: !!e.is_error,
    title: e.title ?? '',
    name: e.session_name ?? '',
  }
}

export const deny = reason => ({ out: { block: true, reason } })
export const context = text => ({ out: { context: text } })
