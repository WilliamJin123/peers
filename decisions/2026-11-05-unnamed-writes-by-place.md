---
title: "Bash write attribution: named file, then deepest place, then span"
status: current
date: 2026-11-05
area: Attribution
replaces: [2026-11-02-running-commands-yield]
replaced_by: []
covers: [lib/core.mjs, lib/guard.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

Two shell commands run at once. A file one of them wrote must go to that one, with no per-process write tracing.

## Options

- The command whose text names the file wins, then the tighter span: right for the common case, no root, no OS code. (picked, 10-28)
- Per-process write watch (fs_usage, dtrace, ETW): root on macOS, a new path per OS.
- Serialize Bash per repo: blocks real parallel work.

## Choice

Each act records its places: cwd, `cd` targets, path words ([Bash write attribution](../how-it-works/bash-write-attribution.md)). An unnamed write goes to the command that names it, else the deepest place that holds it, else the one that began inside the other's span. While a session's mod is down in the repo, an unnamed write goes to none. A pure reader (an allowlist: git log/status, rg, cat) takes nothing; an unknown program counts as a writer. `peers take` and `drop` fix a miss.

## When to switch

Not recorded.
