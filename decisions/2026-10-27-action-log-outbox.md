---
title: "Outbox: board writes as retried sends in a per-session action log"
status: current
date: 2026-10-27
area: Tasks
replaces: []
replaced_by: []
covers: [lib/actions.mjs]
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

Direct board calls lost notes when a call failed, and left no trace.

## Options

- Direct board calls: lost notes, no trace.
- An append-only action log per session, board writes as pending sends retried on the next command. (picked)
- Event-source the whole ledger: rewrites the core; the edit hook fires on every write.

## Choice

`<session>.actions.jsonl` logs each claim, commit, check and close, and each board-write try. A failed send retries on later commands, up to 5 tries. Claim stays a direct call: it must fail loud. A close whose status move fails keeps the ticket bound. Priorities: no lost board writes, a readable trace, no change to hunk ownership.

## When to switch

Not recorded.
