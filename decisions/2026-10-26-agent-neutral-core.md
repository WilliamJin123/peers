---
title: "Ports and adapters: one core, a hook adapter per agent"
status: current
date: 2026-10-26
area: Runtime
replaces: []
replaced_by: []
covers: [lib/core.mjs, lib/hook.mjs, lib/agents/codex.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

Codex and Cursor sessions share the checkout with Claude Code and need the same ledger and guard.

## Options

Not recorded.

## Choice

`lib/core.mjs` holds the ledger, the Bash snapshot, the guard and the Write deny over a small io port (read, write, list, stat, run, now, sleep). Claude Code's mod binds it in process; `lib/io.mjs` binds it to node. `lib/agents/{codex,cursor}.mjs` map each agent's hook JSON to one event shape, one process per event (`lib/hook.mjs`). pi has no hook config: its extension (`pi/index.ts`) calls the same `handle` in process through `lib/agents/pi.mjs`.

## When to switch

Not recorded.
