---
title: "Work board: peers' own columns, board status names in config"
status: current
date: 2026-11-11
area: Views
replaces: []
replaced_by: []
covers: [lib/office/board.js, lib/board.mjs]
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

The office board's columns had drifted from the backlog's statuses; a task with no holder fell into Done, and the queue did not show.

## Options

- Peers' own columns: no board reads. (picked)
- Columns from each board's own config: a read and a cache per board.
- A fixed peers set each board maps into: the owner, "definitely not an option".

## Choice

Queued, Working, In testing, Needs you, Idle, Done, from peers' own state. Waiting and testing tasks come from optional adapter calls, read once a minute while a page is open. One `statuses` map in the config replaces hardcoded names; `peers doctor` checks each is on the board.

## When to switch

Not recorded.
