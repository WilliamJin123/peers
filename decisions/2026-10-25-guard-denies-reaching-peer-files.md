---
title: "Pre-tool guard: deny acts that reach a peer's uncommitted file"
status: current
date: 2026-10-25
area: Attribution
replaces: []
replaced_by: []
covers: [lib/guard.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

In a shared tree, `git add -A`, a stash, a branch switch or a repo-wide formatter stages, discards or rewrites a peer's unfinished work.

## Options

- Deny: a parser miss blocks a real act. (picked)
- Warn only: a warned `git add -A` still stages a peer's unfinished files (12-02).

## Choice

A pre-tool hook parses the Bash command (`scan`) and denies staging, discards, branch switches, writing formatters and the repo gate only when they reach a live peer's uncommitted file. A whole-file Write that drops a peer's lines is denied too. Git inside prose does not count. A `cd` the parser cannot resolve counts as every repo, except after `do` or `then`. A false positive is fixed in the parser, never by a warning.

## When to switch

A git act the parser cannot read: the [git shim](2026-12-03-git-shim-checks-git-as-it-runs.md) checks it as it runs (0.52.0). The parser keeps clear git acts, formatters and the gate.
