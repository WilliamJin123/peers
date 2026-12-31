---
title: "Hunk-scoped commits: private index, commit-tree, CAS on HEAD"
status: current
date: 2026-10-26
area: Git and checks
replaces: []
replaced_by: []
covers: [bin/peers.mjs, lib/lines.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

Two sessions edit one file. Each commit must take only its own hunks and never a peer's staged files.

## Options

Not recorded. Rejected tool: `git apply --unidiff-zero` (10-06: `-U0` patches with dropped hunks shifted lines).

## Choice

Each edit records its distinctive lines (4+ chars with a letter or digit) ([hunk attribution](../how-it-works/hunk-attribution.md)). A `-U0` hunk is a peer's when it holds their lines and none of yours; a hunk no session recorded is no one's (a peer's if one has no line data). The blob is built in code from the base text into a private index from HEAD, then `commit-tree` and a compare-and-swap `update-ref`, rebuilt if HEAD moved. pre-commit runs on that index. An own edit over 24 h old goes only when named.

## When to switch

Not recorded.
