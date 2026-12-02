---
title: "three.js office page on the view server, DOM board over it"
status: current
date: 2026-11-08
area: Views
replaces: []
replaced_by: []
covers: [lib/office/office.js, lib/office/board.js]
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

A spatial view of sessions, repos and the task board, with the same data, scope and privacy as the list page.

## Options

- A page at `/office/` on the view server, reading `/api/index` and the SSE stream. (picked)
- Replace `view.html`: the pane and TUI need its line-level diff view.
- A static Pages app over CORS: opens the server to other origins, breaks the Host check.
- Board (11-09): 3D at a higher texture size blurs text; a DOM window over the scene (picked); dock-only loses the motion.

## Choice

three.js and fonts vendored, so it works offline and on the public host. The board and pins are DOM windows wired to desks; diffs share one renderer and one stale-while-revalidate cache. Looks are hooks on one scene (`lib/office/looks.js`). Priorities: one source of truth, privacy unchanged, no new service.

## When to switch

Not recorded.
