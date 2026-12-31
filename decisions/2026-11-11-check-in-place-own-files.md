---
title: "Scoped gate: in place on the session's files via PEERS_FILES"
status: current
date: 2026-11-11
area: Git and checks
replaces: [2026-11-10-check-in-side-worktree]
replaced_by: []
covers: [bin/peers.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

A session's gate must judge only its own work, in a tree that holds peers' uncommitted edits.

## Options

- In place, scoped to this session's files and packages, failures tagged by owner. (picked)
- CI as the only gate: no local check.
- A virtual snapshot fed to tsc: exact, but custom code on tool internals.
- The side worktree: 3.2 GB and installs.

## Choice

`peers check` runs the repo gate in the shared tree with `PEERS_FILES` (no `check` or `scripts/gates.sh`: a [fast check](2026-12-10-checks-pool-and-fast-check.md)); the gate checks those files and their packages. A failure only in a peer's uncommitted file passes, named. The guard sends whole-tree gates to `peers check` while a peer has dirty files. CI stays the exact judge.

## When to switch

Not recorded. Gap taken: a break that needs both sessions' work shows only in CI.
