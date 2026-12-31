---
title: "Shared checkout + per-session edit ledger: parallel agents, no worktrees"
status: current
date: 2026-10-25
area: Runtime
replaces: []
replaced_by: []
covers: [hooks/register.tsx, lib/core.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

About five agent sessions work in one repo at once. Worktrees cost a merge and an install per session; one shared tree costs chatter over each other's edits.

## Options

- Worktree per session: full isolation; a merge and a dependency install per session.
- One shared checkout, a ledger of each session's edits from tool hooks: no merge; every write needs an owner. (picked)

## Choice

One checkout. A Claude Code mod (`hooks/register.tsx`) records each session's edits in its own [ledger](2026-10-25-ledger-single-writer-file.md); the CLI (`bin/peers.mjs`) scopes git to them. Hooks and a CLI only, no MCP. A peer's edits show up as one line in a tool result, only when it touched that exact file. Priorities: time first, then tokens.

## When to switch

Not recorded. 11-11, the owner: "the point of peers was to avoid worktrees".
