# Sources

Each design doc, with its cards or the reason it has none. `designs/2026-10-25-peers.md` is a dated log; each entry's verdict is listed under it.

- designs/2026-10-25-peers.md → [](2026-10-25-shared-checkout-session-ledgers.md) [](2026-10-25-ledger-single-writer-file.md) [](2026-10-26-agent-neutral-core.md) [](2026-10-27-platform-object-per-os.md) [](2026-10-28-session-id-from-running-list.md) [](2026-10-26-hunk-scoped-commit-private-index.md) [](2026-10-29-held-while-lines-differ-from-head.md) [](2026-11-02-running-commands-yield.md) [](2026-11-05-unnamed-writes-by-place.md) [](2026-10-25-guard-denies-reaching-peer-files.md) [](2026-12-03-git-shim-checks-git-as-it-runs.md) [](2026-11-10-check-in-side-worktree.md) [](2026-11-11-check-in-place-own-files.md) [](2026-10-27-board-adapter.md) [](2026-10-27-action-log-outbox.md) [](2026-11-07-claims-in-ledgers-projected.md) [](2026-11-08-claim-file-per-session.md) [](2026-11-08-each-machine-writes-own-holders.md) [](2026-11-12-notes-pulled-after-tool-result.md) [](2026-11-13-coord-port-postgres-through.md) [](2026-10-27-one-view-server-per-machine.md) [](2026-11-08-office-on-view-server.md) [](2026-11-09-live-edits-one-layer.md) [](2026-11-11-work-board-own-columns.md) [](2026-11-10-recall-streamed-scan.md)
  - Shape, hunk attribution, private index, Write deny, no MCP: the shared-checkout, hunk-commit and guard cards.
  - Board: Backlog.md (replaced beads), adapter, GitHub Issues: board adapter card.
  - Action log and outbox: outbox card. Ledger cost, race audit, ledger size cap, storage local only: ledger card.
  - Server lifecycle, band colors from the server, view server off the event loop, view server stalls, updates itself, build watchdog, freeze root cause: view server card (the watchdog and freeze are bug fixes).
  - Platform layer: platform card. One id per process, names from the running list, loaded mod version: session identity card.
  - Bash attribution by name, paths and reach, readers take no writes: by-place card. Running commands yield, concurrent commands: running-commands-yield card (replaced). Place beats start time: by-place card.
  - One open-file rule, HEAD side cached: holding card. Close names live commits: board adapter card.
  - Claims one truth: claims-in-ledgers card (replaced). Claims review: no card, fixes. Claims race review, one task system: claim-file card. Many machines, close and sweep review, gone machines: each-machine card.
  - Office, second pass, looks and daylight: office card. Yard, sleepers, board and keys, film, film shots, caret face: no card, looks.
  - Live edits: live-edits card. Work board columns, testing column: board columns card.
  - Recall: recall card. Short compaction: no card here, the compaction mod lives in its own repo (`wren_automation/compaction`, github.com/WilliamJin123/compaction).
  - Gate failures stay with their session: side-worktree card (replaced). In place, no worktree: in-place card.
  - Co-holder close notes, broadcast notices: notes card. viewHint, custom board contract: board adapter card.
  - Coordination port, shadow, through mode, flush limit, shadow skips `run:` rows, Aerie phase 3 gate: coord card.
  - `peers close <id>`, old own edits stay out, dir symlinks, pre-commit, check owner match, quoted paths, guard false positives: no card, fixes inside a held choice (the hunk-commit and guard cards name the rules they kept).
  - Band off switch: no card, a config flag.
- designs/2026-11-10-nested-compaction.md: no card here; the ladder is the compaction mod's design, now `engine/packages/compaction`, and its card lives in engine's record.
- designs/2026-11-11-work-queue.md → [](2026-11-11-work-queue-file-pull-submit.md)
