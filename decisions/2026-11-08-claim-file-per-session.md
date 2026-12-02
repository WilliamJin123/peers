---
title: "Single writer: one claim file per session, CLI-only, under a lock"
status: current
date: 2026-11-08
area: Tasks
replaces: [2026-11-07-claims-in-ledgers-projected]
replaced_by: []
covers: [lib/claims.mjs, bin/peers.mjs]
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

Claims in ledgers lost updates (two read-modify-write writers), and a sweep during a claim sent the task back to To Do.

## Options

- Keep claims in ledgers and guard each write: a millisecond window stays; the mod has no lock.
- One claim file per session, written only by the CLI under a lock: no lost update by construction. (picked)
- An append-only claims log: more machinery for the same result.

## Choice

`~/.claude/peers-claims/<session>.json`. Claim, close and sweep hold a [mkdir lock](../how-it-works/mkdir-lock.md) (a dead pid or 10 min frees it). The newest claim is current; earlier ones wait in `also` (11-10). A claim lives while its session runs, plus 2 h. Co-holders: the last one out closes it Done. The board is a projection the sweep repairs. Priorities: no lost update, fewest parts, no reader churn.

## When to switch

Not recorded. With the [coordination store](2026-11-13-coord-port-postgres-through.md) in through mode, the store holds the truth and these files follow.
