---
title: "Git shim: check an agent's risky git at run time, with git's real cwd and args"
status: current
date: 2026-12-03
area: Attribution
replaces: []
replaced_by: []
covers: [lib/git-shim.sh, bin/git-guard.mjs, lib/guard.mjs]
verified: 4e5801a
sources: [designs/2026-10-25-peers.md]
---
## Problem

The pre-tool guard reads the Bash command as text. It must guess the folder (`cd "$SP/x"`, `$(mktemp -d)`), the quoting and the variables. A guess fails both ways: a false block on a scratch repo, or a miss inside a script, an alias or an `eval`. Five releases (0.17.1, 0.19.1, 0.19.4, 0.48.3, 0.51.1) fixed parser cases, and more would come.

## Options

- Keep the parser, fix each case as it comes: no new parts; a fix every week or two, in both directions.
- A git shim first on PATH: git's own argv after the shell expanded it, in its real cwd. Exact for git; about 7 ms on every git call, about 0.24 s on a checked one. (picked, William 12-03: "yes")
- One worktree per session: no shared files, so no guard. A node_modules per session on a 16 GB Mac, port clashes, late merge conflicts, no live view of peers' edits. In-place was chosen 11-11 ([check in place](2026-11-11-check-in-place-own-files.md)).

## Choice

`peers shim --install` writes `~/.local/bin/git` (an sh script) and turns the shim on only when a login shell runs it first. For add, commit, stash, reset, checkout, restore, clean, switch, rm, merge, rebase and pull in an agent session, the shim asks `bin/git-guard.mjs`. That runs the same matcher as the pre-tool guard (`guardHits`) on the real argv and cwd. Exit 3 blocks git; any other result, or any failure, runs git. A person's git (no session), peers' own git calls and git's children (hooks) skip the check (`PEERS_SHIM_OFF`).

The pre-tool guard stays. It still blocks a git act it reads clearly, before anything runs, and every formatter and gate. With the shim on, it leaves a git act it cannot read (an unknown `$NAME`, an opaque quote, a glob) to the shim.

`peers commit` also runs `commit-msg` now (after `pre-commit`, 0.51.0), so of those hooks it skips only `prepare-commit-msg`.

## When to switch

- The shim's cost shows: a session that runs git in a tight loop, or the 0.24 s check on every `git add`. Then make the check a long-lived process (the view server), not a new Node.
- A false block from a clear parse that the shim would pass: move that git form to the shim too.
- Windows: no sh shim (`gitShim: false` in `lib/platform.mjs`); the parser alone guards there.
