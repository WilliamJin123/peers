---
title: "Coordination port: file store by default, Postgres store in through mode"
status: current
date: 2026-11-13
area: Tasks
replaces: []
replaced_by: []
covers: [lib/coord-sync.mjs, lib/coord.contract.mjs, lib/coord-files.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

Claims, leases and the queue live in files on each machine. Aerie needs one store across machines, and peers must not break on the way.

## Options

- A store call awaited inline per command: ~1 s on claim and close; a slow store stalls them.
- A full rewrite onto the port at once: every live session moves at once, no shadow day.
- A port with two stores: shadow (write both, read files, diff), then through. (picked)

## Choice

`CoordStore` port (`types/index.d.ts`) with a contract suite; `lib/coord-files.mjs` is the port's file store (`coord: "files"`); with no `coord`, peers runs on its own files. Config `coord` names another store module (Aerie's Postgres store); `coordMode` sets shadow or through. Through: each command calls the store inside the board lock (2 s cap); a take gets the store's pick, and the queue file follows the store; store down → op files replayed in order. Rollback is one config line.

## When to switch

Not recorded. The owner, 11-13: files stay the default and the fallback, "so nothing totally breaks".
