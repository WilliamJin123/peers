---
title: "Platform layer: one object per OS behind one typed contract"
status: current
date: 2026-10-27
area: Runtime
replaces: []
replaced_by: []
covers: [lib/platform.mjs, lib/platform.d.mts]
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

OS code sat in 8 inline `process.platform` checks; a missing OS showed only at run time.

## Options

- One object per OS with the same keys, methods that return argv and run nothing, a `.d.mts` contract, a test holding every OS to every key. (picked)
- Inline checks plus a lint rule: misses tools that exist on one OS only.
- npm packages (`open`, `ps-list`, `cross-spawn`): none covers shims, hooks or a supervisor; peers has no dependencies.

## Choice

`lib/platform.mjs`: macOS launchd, Linux systemd user unit, Windows Startup-folder VBScript loop as the supervisor. The test, not the types, catches a gap. Priorities: a gap fails CI before release, works for both node and the mod, no dependencies.

## When to switch

Not recorded.
