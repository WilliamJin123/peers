---
title: "File ownership: a peer holds a file while its lines differ from HEAD"
status: current
date: 2026-10-29
area: Attribution
replaces: []
replaced_by: []
covers: [lib/core.mjs]
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

The guard, the CLI, the band and the view used different open-file rules, so a peer stayed on files someone else had committed (WA-945).

## Options

Not recorded.

## Choice

One predicate, `holding`, in every reader: a peer holds a file only while its recorded lines still differ from HEAD, so a commit by any route frees it. The HEAD side is cached on repo state (index, HEAD, reflog), not file mtime: 11-02, per-tick `git show` forks drove load to 500–900.

## When to switch

Not recorded.
