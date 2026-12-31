---
title: "mkdir lock: one claim, close, queue write or sweep at a time per machine"
covers: [bin/peers.mjs]
verified: 4e5801a
---
## In one line

`mkdir ~/.claude/peers-claims/.lock` is the lock. It is atomic on every OS. The holder writes its pid inside; a dead pid frees it at once, a live one after 10 min.

## The pattern

A lock directory: `mkdir` fails with `EEXIST` when the path exists, so create-if-absent is one syscall with no race. A pid file inside lets others detect a dead holder. Reference: [POSIX mkdir](https://pubs.opengroup.org/onlinepubs/9799919799/functions/mkdir.html).

## How it works here

1. **Why.** A sweep that read the claims before a claim landed sent the claimed task back to To Do. Claim (claim file, then board), close (board, then claim file), queue add and take, the claims move and each sweep now run one at a time. Waits: 60 s for claim and close, 30 s for queue, 15 s for a sweep, 2 to 5 s for the mod.
2. **Take.** `lock(waitMs)` tries `mkdirSync(LOCK)`, then writes `LOCK/pid`. On `EEXIST` it checks `stale()`, then waits 100 ms (`Atomics.wait`, a sync sleep) until `waitMs` runs out.
3. **Stale.** `process.kill(pid, 0)` fails with `ESRCH`: dead, free. The pid lives (`EPERM`: as another user's process) but the lock is over 600 s old: a reused pid, free. No pid file and the lock is over 5 s old: the holder died between `mkdir` and the write, free.
4. **Break.** `breakStale()` renames a stale lock to `.lock-old-<inode>` and the loop tries `mkdir` again. A rename onto a folder that is not empty fails, so a second breaker that judged the old lock stale cannot take away the new one. The next break removes old ones after 60 s.
5. **Release.** `unlock()` runs after `withLock` and on `exit`. It removes the lock only when `LOCK/pid` still holds its own pid; a lock taken from it as stale belongs to the new holder.
6. **Look again.** `still()` reads `LOCK/pid` before each write under the lock. Not its own pid: another command took the lock, so this one stops with a message and writes nothing more. A gap of a moment stays between the look and the write.
7. **Refuse.** `withLock` with a name fails loud: "another peers command holds the board lock … Run it again." Without one (the sweep, the mod's take) it returns null and skips.

## Edge cases

- **10 min bound.** Board calls time out at 30 s. A sweep can make many, so `tryBoard` renews the lock's time before each call, and a holder that runs never nears 600 s. One that slept (a closed lid) can pass it and lose the lock: see Look again.
- **One machine.** The lock is per machine. Across machines, each writes only its own holders ([machines](../decisions/2026-11-08-each-machine-writes-own-holders.md)); through mode moves claims to the coordination store ([coord port](../decisions/2026-11-13-coord-port-postgres-through.md)).
- **Reentry.** A process that holds it gets `true` again; the flag `locked` stops a self-deadlock.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Single writer: one claim file per session, CLI-only, under a lock](../decisions/2026-11-08-claim-file-per-session.md)
<!-- /used-by -->
