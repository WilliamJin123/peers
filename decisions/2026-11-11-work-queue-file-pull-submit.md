---
title: "Work queue: locked file, each session's mod pulls and submits"
status: current
date: 2026-11-11
area: Tasks
replaces: []
replaced_by: []
covers: [lib/queue.mjs, hooks/register.tsx]
verified: 4e5801a
sources: [designs/2026-11-11-work-queue.md, designs/2026-10-25-peers.md]
---
## Problem

Sessions take their next task by themselves. A task is never lost and never done twice.

## Options

- Q1 `queue.json` under the claims lock, the board mirrors it. (picked)
- Q2 The board's labels and order: a take is read-then-write, so peers needs a lock anyway.
- D1 Push by cross-session message: needs the receiver at queue time; no exactly-once.
- D2 Pull: the receiver's mod takes the head item and submits it as a prompt. (picked)
- D3 Pull into the prompt box as a suggestion: a person must press Tab at each session.

## Choice

`peers next --auto` takes the first item this session may take (its lane, or a pin to its name) under the lock and writes it into the claim with `told: false`. The mod submits it only when idle, the box empty, 60 s after the last turn. A dead holder's task goes back to the head with that session's name and the task's commits (`before`), and the prompt says them. After a reload it looks for the delivery id in the transcript before it submits again. Priorities: never lost or doubled, the board shows the queue, no interrupts, survives compaction and resume, few parts.

## When to switch

Not recorded.
