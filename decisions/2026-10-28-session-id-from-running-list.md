---
title: "Running-session list as identity: id, name, liveness"
status: current
date: 2026-10-28
area: Runtime
replaces: []
replaced_by: []
covers: [hooks/register.tsx, lib/core.mjs]
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

`/resume` changed the session id under the mod. Names read from 40–220 MB transcripts came back empty.

## Options

- The running list is the id: the mod finds its pid file, follows it, merges the old id's ledgers. (picked)
- An alias list in each ledger: every reader changes, aliases grow.
- `$.session.id()` per event: undocumented on /resume.

## Choice

Claude Code's `~/.claude/sessions/<pid>.json` gives the id, the `/rename` name and liveness. The mod follows it before each action. Each mod writes its version per pid, so `peers doctor` names sessions on a stale mod. Priorities: one id everywhere, the source liveness already uses, no reader change.

## When to switch

Not recorded.
