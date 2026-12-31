# peers architecture

Many agent sessions (Claude Code, Codex, Cursor, pi) in one git checkout, with no worktrees and no merges.

- **Capture:** a Claude Code mod and hook adapters for other agents record each session's edits in its own ledger. Bash writes are attributed from an mtime snapshot.
- **CLI:** `peers` scopes git to one session's hunks (status, diff, commit, check) and drives tasks (claim, close, queue) on the board through adapters.
- **Guard:** a pre-tool hook denies git and formatter acts that reach a peer's uncommitted file; a git shim first on PATH checks the git acts the hook cannot read, as they run.
- **Views:** one local view server per machine pushes over SSE to the band, pane, list page and 3D office; the TUI polls.
- **State:** JSON files under `~/.claude/` on each machine; an optional Postgres coordination store (Aerie) for claims and the queue.

Each card in `decisions/` is one hard-to-change choice (an ADR). This page is the Q&A index; each answer links the current card.

<!-- sets: architecture-record-questions architecture-record-realtime-ui -->

## Runtime

- **AQ-1 Topology** The mod runs in Claude Code's process; Codex and Cursor run one hook process per event. One view server per machine, under the OS supervisor after `peers view --install`; the CLI runs on demand [shared checkout](decisions/2026-10-25-shared-checkout-session-ledgers.md), [ports and adapters](decisions/2026-10-26-agent-neutral-core.md), [view server](decisions/2026-10-27-one-view-server-per-machine.md).
- **AQ-2 Ownership and dependencies** Owns edit attribution, scoped git, the guard, claims and the queue. Calls git, the task board through adapters, and optionally Aerie's coordination store [board adapter](decisions/2026-10-27-board-adapter.md), [coord port](decisions/2026-11-13-coord-port-postgres-through.md).
- **AQ-3 Invariants** Never stages, discards or formats a peer's uncommitted file [guard](decisions/2026-10-25-guard-denies-reaching-peer-files.md); a commit leaves a peer's hunks out, and names each mixed hunk or uncut file it takes whole [hunk commits](decisions/2026-10-26-hunk-scoped-commit-private-index.md); one writer per ledger and claim file [ledger](decisions/2026-10-25-ledger-single-writer-file.md); code lines never leave the machine.
- **AQ-4 Durable execution** N/A: no long-running jobs. Each command is short; its board writes go through an [outbox](decisions/2026-10-27-action-log-outbox.md).
- **AQ-10 Store of record** Edits: the ledger per session and repo [ledger](decisions/2026-10-25-ledger-single-writer-file.md). Tasks: the claim file per session [claim file](decisions/2026-11-08-claim-file-per-session.md); the board is a projection. Through mode: the coordination store [coord port](decisions/2026-11-13-coord-port-postgres-through.md).
- **AQ-11 Tenant isolation** One file per session, single writer [ledger](decisions/2026-10-25-ledger-single-writer-file.md); each machine writes only its own `<who>/` board holders [machines](decisions/2026-11-08-each-machine-writes-own-holders.md).
- **AQ-12 Format changes** Mixed mod versions run until each session's turn ends, so readers keep old formats: an act without places keeps the old rule [by place](decisions/2026-11-05-unnamed-writes-by-place.md); hashed keys and a ledger per file were rejected as format breaks [ledger](decisions/2026-10-25-ledger-single-writer-file.md).
- **AQ-13 Outside services** The board through its own CLI or REST (backlog, acli, gh, Jira REST) [board adapter](decisions/2026-10-27-board-adapter.md); a failed write retries from the outbox, up to 5 tries; claim fails loud [outbox](decisions/2026-10-27-action-log-outbox.md).
- **AQ-14 Caps** N/A: no paid calls. Ledger size caps at 1 and 3 MiB [ledger](decisions/2026-10-25-ledger-single-writer-file.md).
- **AQ-15 Secrets** None held: adapters reuse the tool's own login; a Jira REST token comes from env only [board adapter](decisions/2026-10-27-board-adapter.md).
- **AQ-16 Human approval** N/A: no money or outward acts. `close` refuses while an acceptance item is unchecked [board adapter](decisions/2026-10-27-board-adapter.md).
- **AQ-17 Release** Claude Code plugin; sessions reload the mod after their turn and `peers doctor` names stale mods [session identity](decisions/2026-10-28-session-id-from-running-list.md). The view server exits on a new install and its supervisor restarts it [view server](decisions/2026-10-27-one-view-server-per-machine.md).
- **AQ-18 Settings** `~/.claude/peers/config.json`, read live; status names in one `statuses` map [board columns](decisions/2026-11-11-work-board-own-columns.md); tokens only from env [board adapter](decisions/2026-10-27-board-adapter.md).
- **AQ-19 Observability** `peers log` reads the action log [outbox](decisions/2026-10-27-action-log-outbox.md); the views show every session's edits live [view server](decisions/2026-10-27-one-view-server-per-machine.md).
- **AQ-20 Partitioning** By session: one claim file per session [claim file](decisions/2026-11-08-claim-file-per-session.md); each hunk belongs to the session that wrote its lines [hunk commits](decisions/2026-10-26-hunk-scoped-commit-private-index.md). One machine, one checkout; no shards.
- **R-6 Session identity** Claude Code's running-session list gives id, name and liveness; the mod follows it across `/resume` [session identity](decisions/2026-10-28-session-id-from-running-list.md).
- **R-7 Platform layer** One object per OS behind a typed contract; a test holds every OS to every key [platform](decisions/2026-10-27-platform-object-per-os.md).
- **R-8 Transcript recall** N/A: moved to self-compact on 2026-12-20 (its Recall tool, `hooks/recall.mjs`); `peers recall` runs that copy.

## Attribution

- **R-1 Write attribution** Tool edits from hooks; Bash writes by [mtime snapshot](how-it-works/bash-write-attribution.md), given to the command that names the file, else the deepest place, else the span [by place](decisions/2026-11-05-unnamed-writes-by-place.md).
- **R-2 File ownership** A peer holds a file while its recorded lines differ from HEAD [holding](decisions/2026-10-29-held-while-lines-differ-from-head.md).
- **R-3 Guard** Pre-tool deny on staging, discards, branch switches and writing formatters that reach a peer's dirty file; never a warning [guard](decisions/2026-10-25-guard-denies-reaching-peer-files.md). Git the hook cannot read is checked at run time [git shim](decisions/2026-12-03-git-shim-checks-git-as-it-runs.md).

## Git and checks

- **R-4 Scoped commit** Hunks owned by distinctive lines ([hunk attribution](how-it-works/hunk-attribution.md)); tree built in a private index from HEAD, `commit-tree`, CAS `update-ref` [hunk commits](decisions/2026-10-26-hunk-scoped-commit-private-index.md).
- **R-5 Scoped gate** In place: the repo gate gets the session's files in `PEERS_FILES`; CI judges the pushed commit [in place](decisions/2026-11-11-check-in-place-own-files.md).
- **R-5a Checks pool** Checks queue on N lock-file slots: a fast check (Biome, typecheck, the tests that import your files) holds one, a full gate all; the full suite is CI's. `slotRunner` in the config gives the queue to another program [pool](decisions/2026-12-10-checks-pool-and-fast-check.md).

## Tasks

- **AQ-5 Queues and claims** One claim file per session, CLI-only writer [claim file](decisions/2026-11-08-claim-file-per-session.md). Queue: one file by lane or pin; each session's mod pulls the head item when idle [queue](decisions/2026-11-11-work-queue-file-pull-submit.md).
- **AQ-6 Ordering and mutual exclusion** A [mkdir lock](how-it-works/mkdir-lock.md) over claims, queue and sweep [claim file](decisions/2026-11-08-claim-file-per-session.md); CAS on HEAD for commits [hunk commits](decisions/2026-10-26-hunk-scoped-commit-private-index.md).
- **AQ-7 Leases and dead-worker recovery** A claim lives while its session runs, plus 2 h [claim file](decisions/2026-11-08-claim-file-per-session.md). Another machine's hold frees after 7 days of board quiet [machines](decisions/2026-11-08-each-machine-writes-own-holders.md). Through mode: 2 h store leases [coord port](decisions/2026-11-13-coord-port-postgres-through.md).
- **AQ-8 Dead letters** A board write past 5 tries stays in the action log for `peers log` [outbox](decisions/2026-10-27-action-log-outbox.md); a dead holder's queued task goes back to the head [queue](decisions/2026-11-11-work-queue-file-pull-submit.md).
- **AQ-9 Idempotent retries** Queue delivery id checked against the transcript after a reload [queue](decisions/2026-11-11-work-queue-file-pull-submit.md); board writes computed from a fresh read [machines](decisions/2026-11-08-each-machine-writes-own-holders.md); through-mode takes carry a key [coord port](decisions/2026-11-13-coord-port-postgres-through.md).
- **R-9 Board adapters** One JS interface per tracker (Backlog.md default, Jira, GitHub Issues, custom) held to a contract suite [board adapter](decisions/2026-10-27-board-adapter.md).
- **R-10 Cross-session notes** Pulled by each mod after a tool result, never pushed as a message [notes](decisions/2026-11-12-notes-pulled-after-tool-result.md).
- **R-10a Messages to one session** A file in the receiver's box; its own mod or pi extension delivers it, at least once, and wakes an idle session [box file](decisions/2026-12-22-messages-by-box-file.md).

## Views

- **RQ-1 Update source** Ledgers and git, built by the view server into one index; each line stamped with its ledger edit time [view server](decisions/2026-10-27-one-view-server-per-machine.md), [live edits](decisions/2026-11-09-live-edits-one-layer.md).
- **RQ-2 Transport** SSE `/events` from the server; clients re-read the index on each signal [view server](decisions/2026-10-27-one-view-server-per-machine.md).
- **RQ-3 Viewer** Browser pages (list, three.js office), an Ink TUI, and Claude Code's pane and band [office](decisions/2026-11-08-office-on-view-server.md).
- **RQ-4 Idle cost** A repo rebuilds only when its tree, index, HEAD or a ledger moves, or after a quiet minute [view server](decisions/2026-10-27-one-view-server-per-machine.md); the office drops to 30 fps when idle and stops while hidden [office](decisions/2026-11-08-office-on-view-server.md).
- **RQ-5 Backpressure** One build at a time, spaced at 3× the last build; a request gets the last build [view server](decisions/2026-10-27-one-view-server-per-machine.md).
- **RQ-6 Input path** N/A: the views only read; no input reaches a session.
- **RQ-7 Access control** Bound to 127.0.0.1 with a Host check; a public host sees only public repos [view server](decisions/2026-10-27-one-view-server-per-machine.md).
- **RQ-8 Viewer failure** No effect: ledgers, guards and claims run without the server [view server](decisions/2026-10-27-one-view-server-per-machine.md).
- **RQ-9 Attention** The band above the prompt and the Needs you column; no focus taken [board columns](decisions/2026-11-11-work-board-own-columns.md).
- **R-11 Live edits** One arrival layer on every web and pane diff view; line identity is sign plus text [live edits](decisions/2026-11-09-live-edits-one-layer.md).

## How it works

The mechanisms the cards name, explained step by step.

<!-- notes: made by record.mjs --write; do not edit -->

- [Bash write attribution: mtime snapshots, then name, place, span](how-it-works/bash-write-attribution.md): A shell command has no list of files it wrote. The hook snapshots each reached repo's dirty files (mtime and text) before the command and diffs after. A changed file goes to the command whose text names it, else the one working nearest it, else the tighter time span.
- [Hunk attribution: line keys pick whose hunks go into a commit](how-it-works/hunk-attribution.md): Each session records the line keys its edits added and removed. `peers commit` diffs each file against HEAD, scores every hunk by those keys, writes only its own hunks onto HEAD in a private index, and lands the commit with a compare-and-swap on HEAD.
- [mkdir lock: one claim, close, queue write or sweep at a time per machine](how-it-works/mkdir-lock.md): `mkdir ~/.claude/peers-claims/.lock` is the lock. It is atomic on every OS. The holder writes its pid inside; a dead pid frees it at once, a live one after 10 min.

<!-- /notes -->

## Timeline

<!-- timeline: made by record.mjs --write; do not edit -->

Every choice as problem → card: [TIMELINE.md](TIMELINE.md).

### Attribution

- 2026-11-02 [Act records: unnamed Bash writes go to the command that began first](decisions/2026-11-02-running-commands-yield.md) → 2026-11-05 [Bash write attribution: named file, then deepest place, then span](decisions/2026-11-05-unnamed-writes-by-place.md) (current)

### Git and checks

- 2026-11-10 [Hidden side worktree: gate on HEAD plus own hunks](decisions/2026-11-10-check-in-side-worktree.md) → 2026-11-11 [Scoped gate: in place on the session's files via PEERS_FILES](decisions/2026-11-11-check-in-place-own-files.md) (current)

### Tasks

- 2026-11-07 [Controller pattern: claims in ledgers, projected onto the board](decisions/2026-11-07-claims-in-ledgers-projected.md) → 2026-11-08 [Single writer: one claim file per session, CLI-only, under a lock](decisions/2026-11-08-claim-file-per-session.md) (current)

<!-- /timeline -->
