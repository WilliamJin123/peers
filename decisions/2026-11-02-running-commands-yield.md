---
title: "Act records: unnamed Bash writes go to the command that began first"
status: replaced
date: 2026-11-02
area: Attribution
replaces: []
replaced_by: [2026-11-05-unnamed-writes-by-place]
covers: []
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

A Bash write is recorded only when its command ends, so a short command took a peer's long command's writes.

## Options

- An in-flight act record `{from, reach}` per command that peers yield to. (picked)
- One record in the ledger: a ledger write per command makes every peer parse it again.

## Choice

Each shell command wrote an act file at start and removed it at end. An unnamed write went to a still-running command that began first; 0.19.1 gave a later one the write too (the last to end). A named file stayed with the command that named it.

## When to switch

Not recorded. Replaced 11-05: a 2-min Playwright run took a short command's drizzle output and biome rewrite.
