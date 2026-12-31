---
title: "Checks pool: N lock-file slots; a fast check by default, the full suite in CI"
status: current
date: 2026-12-10
area: Git and checks
replaces: []
replaced_by: []
covers: [lib/checks.mjs, lib/runner.mjs, lib/platform.mjs]
verified: 4e5801a
sources: [WA-1654, WA-1849, WA-1874]
---
## Problem

One lock file queued every check on the machine. A repo with no `changed` mode ran its whole gate for each `peers check`: autobrowse, 459 test files, 559 s for a 2-file change, while every other session's check waited (owner, 12-10: "i want speed especially since its usually just me developing").

## Options

- One lock, whole gate (was): safe for memory, slow, one session blocks all.
- Warm daemons (tsc --watch, a vitest server), like pooled connections: about 4 s more saved on a cached typecheck, about 2 GB held per repo on a 16 GB Mac, and they rerun on peers' edits.
- A pool of N lock-file slots, plus a fast check. (picked)
- No local gate, CI only: fastest, but a type error costs a CI round trip.

## Choice

The pool: a fast check holds the first free slot, tried each second. A full gate (`peers slot --all`) takes every slot in order, so it waits out the light checks and never deadlocks. `PEERS_SLOT` or `CHECKS_LOCKED` set: a nested `peers slot` or `peers check` runs without a second slot. `lib/platform.mjs` `lock` gives the command per OS (lockf, flock; Windows runs at once).

The pool's size is set per machine, in `~/.claude/peers/config.json`, never in a repo: env `PEERS_CHECK_SLOTS`, else `checkSlots` (a number), else sized from memory: (total GB − `checkReserveGB`, 6) ÷ `checkSlotGB` (4), at most one slot per 4 cores; 16 GB and 10 cores give 2. Memory sets it, as the OOM killer was the failure, not the CPU. Slot 1 is `checkLock` (default `peers-checks.lock` in the temp folder), slot N is `<name>.N.lock`; this Mac's `checkLock` is the old `/tmp/wren_automation-checks.lock`, so the stories runner still holds one slot. A list in `checkSlots` names the files outright. Each held slot has a note beside it (`<file>.who`: start time, repo, command) until the check ends; `peers slot --status [--json]` shows the size, its source and the holders, and the wait line names them.

With a `gates` script and no `check` or `scripts/gates.sh`, `peers check` runs the fast check: Biome on the session's files, the repo's `typecheck`, and the test files that import a changed file by a relative path (`directTests`). Every step runs, and each failed step is judged alone: a peer's type error excuses only the typecheck. `peers check full` runs the package's `gates`. CI runs the full suite.

## When to switch

Memory, not CPU, is the cap: two typechecks of about 3 GB each fit in 16 GB. If two slots swap the machine, set one slot. If CI catches a break the fast check missed (a test two imports away) more than about once a week, add transitive tests under a file-count cap.

2026-12-22 (WA-1849): the pool got a queue. Before, a full gate waited in the kernel's lock queue and single jobs tried once a second, so a loop of full gates took every slot again and again, and a single job waited 18 minutes. Now each waiting job holds a ticket file (`<slot 1>.queue/`), and jobs start in the order they came. The locks still decide who runs, so a job from an older version is safe: it only skips the line. `peers slot --status` lists who waits.

2026-12-22 (WA-1874): equal slots do not fit unequal jobs. A 15 s type check waited up to 9.5 minutes behind renders, and one job used 4.7 GB of a 4 GB slot, as nobody measures. A pool that measures needs OS calls Node does not have, and it serves jobs that are not checks, so it is another program. Config `slotRunner` names it, and `lib/runner.mjs` is the whole contract. The options were to put sizes in this pool (stated by hand, so wrong), to make peers need the program (peers runs on three OSes), or a port with this pool as the default (picked). Not set: nothing changes. Not found: one warning, then this pool, as a check must never fail because the balancer is gone. `peers slot` becomes the program (`process.execve`), so no node process (12 MB) waits beside a job. `peers check` stays beside it, to read whose file failed.
