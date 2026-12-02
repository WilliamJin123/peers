---
title: "Controller pattern: claims in ledgers, projected onto the board"
status: replaced
date: 2026-11-07
area: Tasks
replaces: []
replaced_by: [2026-11-08-claim-file-per-session]
covers: []
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

The board said In Progress for 16 of 18 tasks with no live holder.

## Options

- Ledger only, views join at read time: one truth; the board shows nothing.
- Board assignee as truth: two truths, stale names; sessions are not board users.
- Ledger as truth, projected onto the board with the status, a sweep repairs drift. (picked)
- Append-only claims log in the tasks repo: more machinery, a commit per heartbeat.

## Choice

The holder rode in the status edit as `@peers:<name>`; `peers sweep` made board marks follow live claims. Priorities: one truth, visible where people look, no churn, never undo a person's move.

## When to switch

Not recorded. Replaced 11-08: the race review found lost updates (the mod and the CLI both wrote claims into one ledger) and a sweep that freed a task mid-claim.
