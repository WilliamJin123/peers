---
title: "Single-writer JSON ledger per session and repo, local only"
status: current
date: 2026-10-25
area: Runtime
replaces: []
replaced_by: []
covers: [lib/core.mjs, lib/io.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

Every edit hook writes a ledger, and every peer and view reads all of them. Parallel tool calls, torn reads and the mod's 4 MiB read cap lost entries.

## Options

- Append-only event log per session: cheap writes; every reader folds a log and needs compaction (10-27, 11-04).
- A broker process: one writer, but a new service (11-04).
- A ledger per file, or hashed line keys: a format change every reader must learn; old mods compare text (11-05).
- One JSON file per session per repo, single writer, reads cached by mtime, pruned by size. (picked)

## Choice

`~/.claude/peers/<repo>/<session>.json`, written by one session only: its mod, and the `peers` command it runs (a dead pi session's: another hook marks it ended). They share no lock: the command reads the file again right before it writes, and merges. A gap of a few ms is left. Writes queue per file inside a session; node writes go to a temp file, then rename. A ledger that exists but will not parse is TORN and never overwritten. Past 1 MiB, clean files' entries drop; past 3 MiB, the biggest entries lose line keys and hold the whole file. A ledger never leaves the machine: it holds code lines.

## When to switch

11-04: "Revisit if attribution breaks again": then the event log or a broker.
