---
title: "Eventual consistency: each machine writes only its own board holders"
status: current
date: 2026-11-08
area: Tasks
replaces: []
replaced_by: []
covers: [lib/claims.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

Machines share one board. A machine's sweep read every holder as its own and freed other machines' tasks.

## Options

- Each machine writes only its `<who>/<session>` holders and reads the rest; no new store. (picked)
- Claims in a shared git repo: a push and pull per claim, merge conflicts.
- Board leases with heartbeats: board churn; a sleeping laptop loses its task.
- A hosted lease store (Redis, a DB): a service to run, against self-hosting.

## Choice

One writer per holder. Writes are idempotent and computed from a fresh board read; each sweep re-asserts its own marks, so a lost write heals. The last machine out puts the task back. A task only other machines hold, with no board change for 7 days, goes back: commit notes are the heartbeat. Remote holders never block a close. Priorities: no wrong write to another machine's task, no new storage, no board churn.

## When to switch

Not recorded.
