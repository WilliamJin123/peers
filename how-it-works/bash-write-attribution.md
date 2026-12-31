---
title: "Bash write attribution: mtime snapshots, then name, place, span"
covers: [lib/core.mjs, lib/lines.mjs, lib/guard.mjs]
verified: 4e5801a
---
## In one line

A shell command has no list of files it wrote. The hook snapshots each reached repo's dirty files (mtime and text) before the command and diffs after. A changed file goes to the command whose text names it, else the one working nearest it, else the tighter time span.

## The pattern

Before/after snapshot diff with a tie-break by evidence strength: explicit name > path proximity > time span. Concurrent commands register in a shared table of running acts so each can yield. No reference fits; this is custom.

## How it works here

1. **Reader.** `readOnly()` in `lib/guard.mjs` parses the command. Every program a reader (`cat`, `grep`, `sed` without `-i`, `find` without `-delete`/`-exec`) and output only to a stream or `/dev/null`: it takes no write and makes no peer yield.
2. **Reach.** `reach()` gives the repos the command can touch: the cwd's, each `cd` target's, each absolute path's, each relative path word's (`../canon/x`), up to 24. A cwd in no repo (`wren_automation/`) also reaches each child repo the text names as a bare word: a script arg, a loop list, `cd $r` (0.52.1). Only these take its writes. A reached repo is also a place, at its root.
3. **Before.** `scope()` picks the repos to snapshot: the reached ones, none for a reader, and every repo of the session for a command the guard may stop. `before()` lists each one's dirty files with mtime and cached body (untracked files no ledger names: bodies for the newest 2 MiB only). Named absolute paths are added even when clean. In pi one core lives as long as the session, so ledgers and HEAD are read again only after they change (0.62.2).
4. **Places.** `placesOf()` lists where the command works: the cwd, each `cd` target, each path word (resolved from the last `cd`), up to 40. `begin()` writes `{from, reach, places, cmd}` to `~/.claude/peers-run/acts/<session>.json`. Entries over 15 min old (`ACT_MS`) drop.
5. **After.** `after()` lists dirty files again. A file whose mtime did not change is skipped. A file newly dirty with an mtime before the start (minus 2 s `SLACK_MS`) came from a HEAD or index move, not a write.
6. **Yield to a recorded edit.** `yields()` in `lib/lines.mjs`: a peer's ledger entry spans the mtime (±2 s). It wins when it named the file, or its span is tighter; if our command names the file, it needs both.
7. **Yield to a running command.** A peer command still running: a file our command names stays ours. Else their `names(cmd, rel)` wins outright. Else `nearest()`, the length of the deepest place that holds the file: the larger wins. A tie: the later starter takes it.
8. **Strip.** A peer recorded the file while ours ran: `unclaimed()` drops their keys from our delta. A peer with no line data takes the whole file from us. A file our command names stays whole.
9. **Record.** The kept delta goes to the ledger as line keys, the same as a tool edit ([hunk attribution](hunk-attribution.md)).

## Edge cases

- **No lines.** A binary (a NUL in the first 8,000 characters) or a dirty text over 512 KiB (`SNAPSHOT_MAX`) has no body in the snapshot: it is recorded as changed, with no line keys. `liveKeys()` reads no file over 4 MiB (`LINES_MAX`); `whole` then says that it differs from HEAD. Before 0.62.2 a session ran out of memory on a peer's images (10edfee).
- **Names.** `names()` matches the repo path, or the file name as a whole word when it is 4+ characters. `wren.c4` matches; `c4` alone does not.
- **Old mod.** An act with no `places` keeps the old rule: it leaves all.
- **Out of reach.** A change in a repo the command does not reach is a peer's long command; it is recorded when that command ends.
- **Warn.** A peer file the command changed is reported only if the command named it or no peer wrote it meanwhile.
- **Lost race.** `setAct` runs serial per process; two writes from one old read dropped an act before that.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Bash write attribution: named file, then deepest place, then span](../decisions/2026-11-05-unnamed-writes-by-place.md)
<!-- /used-by -->
