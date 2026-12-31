---
title: "Adapter pattern: one task-board interface, Backlog.md by default"
status: current
date: 2026-10-27
area: Tasks
replaces: []
replaced_by: []
covers: [lib/board.mjs, lib/board.contract.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

Sessions claim, note and close tasks on whatever tracker the team uses. The agent never edits task status itself.

## Options

- beads: replaced 10-25 by Backlog.md (plain Markdown, git history, readable on GitHub).
- Shell command templates in the config: no code; fragile quoting on Windows.
- One JS adapter per tracker behind one interface. (picked)

## Choice

Adapters: Backlog.md (default), Jira (acli or REST), GitHub Issues (gh), or a custom `.mjs` held to `lib/board.contract.mjs`. `acli` and `gh` use their own login; a Jira REST token comes from env only; peers stores none. Status names come from one `statuses` map. A `Ticket:` trailer links a commit to its task; `close` finds live commits by that trailer, which survives a squash.

## When to switch

Not recorded.
