---
title: "Checks pool: N lock-file slots; a fast check by default, the full suite in CI"
status: current
date: 2026-12-10
area: Git and checks
replaces: []
replaced_by: []
covers: [lib/checks.mjs, bin/peers.mjs, lib/platform.mjs]
verified: acf7bfb
sources: [WA-1654]
---
## Problem

One lock file queued every check on the machine. A repo with no `changed` mode ran its whole gate for each `peers check`: autobrowse, 459 test files, 559 s for a 2-file change, while every other session's check waited (owner, 12-10: "i want speed especially since its usually just me developing").

## Options

- One lock, whole gate (was): safe for memory, slow, one session blocks all.
- Warm daemons (tsc --watch, a vitest server), like pooled connections: about 4 s more saved on a cached typecheck, about 2 GB held per repo on a 16 GB Mac, and they rerun on peers' edits.
- A pool of N lock-file slots, plus a fast check. (picked)
- No local gate, CI only: fastest, but a type error costs a CI round trip.

## Choice

`checkSlots` (config; default two files in the temp folder) are the pool. A fast check holds the first free slot, tried each second. A full gate (`peers slot --all`) takes every slot in order, so it waits out the light checks and never deadlocks. `PEERS_SLOT` or `CHECKS_LOCKED` set: a nested check runs without a second slot. `lib/platform.mjs` `lock` gives the command per OS (lockf, flock; Windows runs at once).

With no `scripts/gates.sh`, `peers check` runs the fast check: Biome on the session's files, the repo's `typecheck`, and the test files that import a changed file by a relative path (`directTests`). `peers check full` runs the package's `gates`. CI runs the full suite.

## When to switch

Memory, not CPU, is the cap: two typechecks of about 3 GB each fit in 16 GB. If two slots swap the machine, set one slot. If CI catches a break the fast check missed (a test two imports away) more than about once a week, add transitive tests under a file-count cap.
