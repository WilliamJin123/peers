---
title: "Live edits: one arrival layer shared by every diff view"
status: current
date: 2026-11-09
area: Views
replaces: []
replaced_by: []
covers: [lib/office/livefx.js, lib/doc.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

Show peers' edits arriving as in a shared doc, with who made each.

## Options

- A new per-file monitor page with cursors: a copy of the diff view.
- One live layer on the diff views that exist (list, dock, pins, peek; the TUI only bolds). (picked)
- A keystroke op stream (OT or CRDT): no source; agents write whole edits.

## Choice

A line's identity is its sign plus text. The first read of a file learns; a later read marks new identities as arrived. The server stamps each line with its ledger edit time, so a reload keeps true ages. Priorities: true to what happened, one seam, no new surface.

## When to switch

Not recorded.
