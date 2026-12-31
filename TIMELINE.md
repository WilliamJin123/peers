# peers timeline

<!-- timeline: made by record.mjs --write; do not edit -->

Each choice as problem → card, oldest first, by area. Indented: a later card that replaces or extends the one above. The why and the options are in each card; the front page is [ARCHITECTURE.md](ARCHITECTURE.md).

## Attribution

- **2026-10-25** In a shared tree, `git add -A`, a stash, a branch switch or a repo-wide formatter stages, discards or rewrites a peer's unfinished work.
  → [Pre-tool guard: deny acts that reach a peer's uncommitted file](decisions/2026-10-25-guard-denies-reaching-peer-files.md)
- **2026-10-29** The guard, the CLI, the band and the view used different open-file rules, so a peer stayed on files someone else had committed (WA-945).
  → [File ownership: a peer holds a file while its lines differ from HEAD](decisions/2026-10-29-held-while-lines-differ-from-head.md)
- **2026-11-02** A Bash write is recorded only when its command ends, so a short command took a peer's long command's writes.
  → [Act records: unnamed Bash writes go to the command that began first](decisions/2026-11-02-running-commands-yield.md) (replaced)
  - **2026-11-05** replaces: Two shell commands run at once. A file one of them wrote must go to that one, with no per-process write tracing.
    → [Bash write attribution: named file, then deepest place, then span](decisions/2026-11-05-unnamed-writes-by-place.md)
- **2026-12-03** The pre-tool guard reads the Bash command as text. It must guess the folder (`cd "$SP/x"`, `$(mktemp -d)`), the quoting and the variables. A guess fails both ways: a false block on a scratch repo, or a miss inside a script, an alias or an `eval`. Five releases (0.17.1, 0.19.1, 0.19.4, 0.48.3, 0.51.1) fixed parser cases, and more would come.
  → [Git shim: check an agent's risky git at run time, with git's real cwd and args](decisions/2026-12-03-git-shim-checks-git-as-it-runs.md)

## Git and checks

- **2026-10-26** Two sessions edit one file. Each commit must take only its own hunks and never a peer's staged files.
  → [Hunk-scoped commits: private index, commit-tree, CAS on HEAD](decisions/2026-10-26-hunk-scoped-commit-private-index.md)
- **2026-11-10** A session's gate failed on another session's uncommitted edit (WA-1295).
  → [Hidden side worktree: gate on HEAD plus own hunks](decisions/2026-11-10-check-in-side-worktree.md) (replaced)
  - **2026-11-11** replaces: A session's gate must judge only its own work, in a tree that holds peers' uncommitted edits.
    → [Scoped gate: in place on the session's files via PEERS_FILES](decisions/2026-11-11-check-in-place-own-files.md)
- **2026-12-10** One lock file queued every check on the machine. A repo with no `changed` mode ran its whole gate for each `peers check`: autobrowse, 459 test files, 559 s for a 2-file change, while every other session's check waited (owner, 12-10: "i want speed especially since its usually just me developing").
  → [Checks pool: N lock-file slots; a fast check by default, the full suite in CI](decisions/2026-12-10-checks-pool-and-fast-check.md)

## Runtime

- **2026-10-25** Every edit hook writes a ledger, and every peer and view reads all of them. Parallel tool calls, torn reads and the mod's 4 MiB read cap lost entries.
  → [Single-writer JSON ledger per session and repo, local only](decisions/2026-10-25-ledger-single-writer-file.md)
- **2026-10-25** About five agent sessions work in one repo at once. Worktrees cost a merge and an install per session; one shared tree costs chatter over each other's edits.
  → [Shared checkout + per-session edit ledger: parallel agents, no worktrees](decisions/2026-10-25-shared-checkout-session-ledgers.md)
- **2026-10-26** Codex and Cursor sessions share the checkout with Claude Code and need the same ledger and guard.
  → [Ports and adapters: one core, a hook adapter per agent](decisions/2026-10-26-agent-neutral-core.md)
- **2026-10-27** OS code sat in 8 inline `process.platform` checks; a missing OS showed only at run time.
  → [Platform layer: one object per OS behind one typed contract](decisions/2026-10-27-platform-object-per-os.md)
- **2026-10-28** `/resume` changed the session id under the mod. Names read from 40–220 MB transcripts came back empty.
  → [Running-session list as identity: id, name, liveness](decisions/2026-10-28-session-id-from-running-list.md)
- **2026-11-10** After a compaction a session must find exact earlier detail (ids, paths, errors) in its own transcript.
  → [Transcript recall: streamed regex scan, no index](decisions/2026-11-10-recall-streamed-scan.md) (dropped)

## Tasks

- **2026-10-27** Direct board calls lost notes when a call failed, and left no trace.
  → [Outbox: board writes as retried sends in a per-session action log](decisions/2026-10-27-action-log-outbox.md)
- **2026-10-27** Sessions claim, note and close tasks on whatever tracker the team uses. The agent never edits task status itself.
  → [Adapter pattern: one task-board interface, Backlog.md by default](decisions/2026-10-27-board-adapter.md)
- **2026-11-07** The board said In Progress for 16 of 18 tasks with no live holder.
  → [Controller pattern: claims in ledgers, projected onto the board](decisions/2026-11-07-claims-in-ledgers-projected.md) (replaced)
  - **2026-11-08** replaces: Claims in ledgers lost updates (two read-modify-write writers), and a sweep during a claim sent the task back to To Do.
    → [Single writer: one claim file per session, CLI-only, under a lock](decisions/2026-11-08-claim-file-per-session.md)
- **2026-11-08** Machines share one board. A machine's sweep read every holder as its own and freed other machines' tasks.
  → [Eventual consistency: each machine writes only its own board holders](decisions/2026-11-08-each-machine-writes-own-holders.md)
- **2026-11-11** Sessions take their next task by themselves. A task is never lost and never done twice.
  → [Work queue: locked file, each session's mod pulls and submits](decisions/2026-11-11-work-queue-file-pull-submit.md)
- **2026-11-12** A task's last holder did not know its co-holder had closed (WA-1358). A board switch had to reach every session mid-task.
  → [Pull, not push: co-holder notes and notices read after a tool result](decisions/2026-11-12-notes-pulled-after-tool-result.md)
- **2026-11-13** Claims, leases and the queue live in files on each machine. Aerie needs one store across machines, and peers must not break on the way.
  → [Coordination port: file store by default, Postgres store in through mode](decisions/2026-11-13-coord-port-postgres-through.md)
- **2026-12-22** One session tells one other session something, by name, across Claude Code and pi. Claude Code's SendMessage reaches Claude Code sessions only: under pi it finds the hidden Claude Code child, and pi never shows the message.
  → [Messages: a file in the receiver's box, delivered by its own mod](decisions/2026-12-22-messages-by-box-file.md)

## Views

- **2026-10-27** The page, pane, TUI and band all need the live state of every session. Polling git and ledgers per session cost forks and stalls.
  → [Local view server: SSE push, cached builds, supervisor restart](decisions/2026-10-27-one-view-server-per-machine.md)
- **2026-11-08** A spatial view of sessions, repos and the task board, with the same data, scope and privacy as the list page.
  → [three.js office page on the view server, DOM board over it](decisions/2026-11-08-office-on-view-server.md)
- **2026-11-09** Show peers' edits arriving as in a shared doc, with who made each.
  → [Live edits: one arrival layer shared by every diff view](decisions/2026-11-09-live-edits-one-layer.md)
- **2026-11-11** The office board's columns had drifted from the backlog's statuses; a task with no holder fell into Done, and the queue did not show.
  → [Work board: peers' own columns, board status names in config](decisions/2026-11-11-work-board-own-columns.md)

<!-- /timeline -->
