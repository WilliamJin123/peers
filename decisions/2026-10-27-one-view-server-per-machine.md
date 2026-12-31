---
title: "Local view server: SSE push, cached builds, supervisor restart"
status: current
date: 2026-10-27
area: Views
replaces: []
replaced_by: []
covers: [lib/view.mjs, lib/platform.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

The page, pane, TUI and band all need the live state of every session. Polling git and ledgers per session cost forks and stalls.

## Options

- Clients ping the server's version and stop an older one over HTTP. (picked, 10-27)
- A pid file and `process.kill`: pid reuse, stale files.
- The server watches its own plugin folder: per-OS watch quirks.
- Builds: cache by input identity (picked, 11-09); a worker thread copies state and keeps the cost; an incremental store fed by watch events is a second truth.

## Choice

One server per machine on 127.0.0.1:6421 under the OS supervisor, if installed (macOS `ProcessType Interactive`). Async git; a repo rebuilds only when its tree, index, HEAD or a ledger moved, or after a quiet minute; one build at a time. SSE `/events` is the trigger; the mod's poll fallbacks drop to 30 s while it is up. On a new install it exits and the supervisor starts the new code. A public host sees only public repos.

## When to switch

Not recorded. Open (11-09): per-repo deltas on the stream; a page still fetches the whole index per event.
