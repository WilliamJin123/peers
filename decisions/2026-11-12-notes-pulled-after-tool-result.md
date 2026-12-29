---
title: "Pull, not push: co-holder notes and notices read after a tool result"
status: current
date: 2026-11-12
area: Tasks
replaces: []
replaced_by: []
covers: [hooks/register.tsx]
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

A task's last holder did not know its co-holder had closed (WA-1358). A board switch had to reach every session mid-task.

## Options

- A cross-session message from `close`: the CLI has no socket; a message starts a turn; a busy or closed session misses it.
- The mod reads the claim, `closing/` and `notices.json` at most every 30 s, after a tool result. (picked)

## Choice

One note per item, appended to a tool result as context. Told keys live in the mod's store, so a reload does not repeat them. A notice lasts 2 days (7 until 2026-12-29: old ones cost every new session tokens).

## When to switch

Not recorded.
