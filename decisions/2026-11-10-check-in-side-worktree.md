---
title: "Hidden side worktree: gate on HEAD plus own hunks"
status: replaced
date: 2026-11-10
area: Git and checks
replaces: []
replaced_by: [2026-11-11-check-in-place-own-files]
covers: []
verified: 9592ed7
sources: [designs/2026-10-25-peers.md]
---
## Problem

A session's gate failed on another session's uncommitted edit (WA-1295).

## Options

- Tag each failure with the session that owns its file: a type error shows in the importer, so the owner guess can be wrong.
- HEAD plus this session's hunks in a side worktree: exact. (picked)
- CI scopes each commit: CI never sees uncommitted work.

## Choice

`peers check` built the tree as `peers commit` does (`buildTree`), as a commit no ref names, and ran the gate in one hidden worktree per repo. Before it (10-25), `peers check` ran in a fixed check worktree.

## When to switch

Not recorded. Replaced 11-11: 3.2 GB per worktree, an install when deps move; the owner: "the point of peers was to avoid worktrees".
