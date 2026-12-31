---
title: "Transcript recall: streamed regex scan, no index"
status: dropped
date: 2026-11-10
area: Runtime
replaces: []
replaced_by: []
covers: []
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

After a compaction a session must find exact earlier detail (ids, paths, errors) in its own transcript.

## Options

- A streamed scan, no index: no state, exact match. (picked)
- A SQLite FTS5 index per session: ranked and fast; a second store to keep in step and migrate.
- Embeddings: finds paraphrases; model calls, cost, a vector store.

## Choice

`peers recall` streams the session's JSONL, its subagents and its `tool-results/` files, tests a case-insensitive regex on each raw line before `JSON.parse`, and skips raw request copies. Measured: 776 MB in 3.0 s. Priorities: exact recall, no new state, fast enough.

## When to switch

"B is the next step if ranking matters."

## Moved

2026-12-20: to self-compact, `hooks/recall.mjs`, same design. The Recall tool runs it there; `peers recall` runs that copy (William, 12-20: recall belongs with compaction).
