# peers

Run many agent sessions in one checkout: Claude Code, Codex, Cursor. No worktrees, no merges.

Why it is built this way: `ARCHITECTURE.md` (one card per hard-to-change choice in `decisions/`).

Each session gets a ledger of the files it edited. The ledger drives four things:

- **Scoped git.** `peers status`, `peers diff`, `peers commit -m "..."` see only this session's files. In a file a peer also edits, they see only this session's hunks. `peers check` runs the repo's gate in place, on this session's files alone: it passes them in `PEERS_FILES` (a line each) and the gate checks only them and their packages. No worktree, no commit first. With no `check` set and no `scripts/gates.sh`, a repo with a `gates` script gets a fast check (see Task boards, `check`). A failure names whose file it is; failures only in a peer's uncommitted files do not fail your check. CI judges the pushed commit. The guard sends the gate on the shared tree (`scripts/gates.sh`, `pnpm gates`) to `peers check` while a peer has uncommitted files.
- **Peer awareness.** When a peer edited the exact file this session reads or edits, the tool result carries one line: who, when, committed or not. Nothing else reaches the model.
- **Work queue.** One ordered list of tasks for sessions to take, by lane (a topic word) or pinned to one session by its `/rename` name. `peers queue add <id...> [--lane L] [--pin <name>] [--top | --after <id>]` adds or moves; `peers queue` lists the order and who serves each lane; `peers queue rm <id...>` takes items out. A session that runs `peers serve [lane...]` (no lane: every lane; `--off` stops) gets its next task by itself: when it is idle, holds no task, no question waits, the prompt box is empty and 60 s passed since its last turn (`queueQuietSec` in the config), the peers mod takes the head item under the lock and submits it as a prompt. A pin reaches its session whether it serves or not. Each task goes to one session; a delivery id in the prompt stops a second prompt after a mod reload. `peers next` takes one now by hand (Codex, Cursor). A queued task claimed by hand leaves the queue; `peers unclaim` and a dead holder's sweep put it back at the head, once no live session holds it. A close takes it out, and `peers next` skips a task that is Done on the board (boards that can look a task up: Backlog.md, or your own with `look`). Backlog.md shows queued tasks with the labels `queued`, `lane:<L>` and `pin:<name>`. The queue is `~/.claude/peers-claims/queue.json`, one per machine. Design: `designs/2026-11-11-work-queue.md`.
- **Messages.** `peers send <name or id> "text"` reaches one session, Claude Code or pi, from either (0.62.0). `-` in place of the text reads stdin. Alone it lists who you are and the sessions you can reach. The id may be the short one (`pi-e762`), the whole one, or its start. A busy session reads it after its current tool call; an idle one starts a turn; one you stopped with Escape waits for your next prompt. The receiver shows `Message from storage-tiers (pi-e762): …`. `peers inbox` shows the messages a session got (kept 30 days). A sender hears within 5 s if the message arrived. Limits: 8,000 characters, 20 messages to one session in 10 minutes. `peers notice` goes to every session. Codex and Cursor get no messages.
- **A band above the prompt.** Live peers by name, their task, file counts, last edit. Zero tokens. `{"band": false}` in `~/.claude/peers/config.json` hides it in every session within 30 s, no restart (a screen recording); remove the line to show it again.
- **Tasks.** `peers ready` lists open work. `peers claim <id>` binds a task and sets it In Progress. Every `peers commit` appends the sha to its notes. The board shows who holds it as `<who>/<session name>`: `@peers:<holder>` beside the task's own assignees on Backlog.md, a comment on GitHub or Jira (`peers: <holder> holds this`, `… lets go`); the claim file (`~/.claude/peers-claims/<session>.json`, written only by the CLI) stays the one truth. `peers held` lists who holds what. `peers sweep` (also run by `peers ready`) holds the board to the claims: marks follow live claims, and a task whose holder is gone (closed or crashed, with no write for 2 h) goes back to To Do once; one set In Progress by hand is only reported. A session may hold several tasks. The newest claim is the current one: it binds commits and `close` in every repo. The earlier ones stay held, marked `(next)` in `peers held`. `peers close` ends the current task and makes the newest held one current (`now on <id>`). `peers close <id>` ends that held task instead; the current one stays current. An id the session does not hold closes nothing. A session that holds several tasks must name one: `peers close` with no id refuses (0.54.0). `peers reopen [id]` undoes a close: the task is held again, with the status it came from and its old summary; each close prints the line for it. `peers unclaim [task]` lets go of a task (default: the current one). The last holder out puts back the status the first claim found: To Do, or Done for a closed task claimed again to tag a commit (0.53.0). A task moved off In Progress by hand keeps its status. `peers <cmd> --help` prints the usage and never acts; `close` refuses any flag but `-r <reason>` and `--force`. A session that accepts a hand-off claims the task at once. Ids match in any case: `wa-12` holds `WA-12`. Claim, close and sweep take a lock, so a sweep never frees a task mid-claim. Many machines or people can share one board. `who` names this machine: set `{"who": "kai"}` in `~/.claude/peers/config.json`, else it is `user@host`. Set it once: holders under an old `who` read as another machine's. Each machine writes only its own holders and reads the rest, so the board converges whatever its lag. A task another machine holds stays In Progress; the last machine out sends it back. A machine gone for good does not pin a task: each commit writes to the task, so the board's last change is the heartbeat. A task only other machines hold, with no change for 7 days (`remoteTtlDays` in the config), goes back to To Do (Done, if its other holders closed). The sweep warns after a day. A machine that comes back after that finds its task off In Progress, is told, and claims again. `peers held` lists other machines' holds too. A mark from before 0.22 (no `who/`) counts as this machine's. `peers close` marks it Done; it stays on the board in the Done column; it refuses while an acceptance criterion or DoD item is unchecked (`--force` overrides). A close while another live session on this machine holds the task does not refuse: your part is done (a note on the task), your mark goes, and the last holder's close marks it Done. If the last holder ends without a close, the sweep marks it Done, never To Do. `peers held` lists who is done. Each remaining holder is told once, after its next tool result (`peers notes` gives the text; 0.40.0): who closed, and whether it is now the last holder. `peers notice "<text>"` sends one message to every session (0.43.0): each sees it once, after its next tool result, for 2 days. Use it for a change all sessions must know, such as a board switch. `peers notice` lists them; `peers notice rm <id>` takes one back. Other machines and people (marks, comments, GitHub or Jira assignees) never block a close: their liveness is unknown here, so close prints a line and goes on. The agent never edits the task by hand. The board is [Backlog.md](https://github.com/MrLesk/Backlog.md) by default: one Markdown file per task. Point `BACKLOG_CWD` at the board folder so every repo uses one board. Without `backlog` on PATH and with no board set (no `board` in the config, no `BACKLOG_CWD`, no Backlog.md project in the repo), the task id still lands in the commit trailer. With a board set, a missing `backlog` or one that gives no answer in 30 s is an error: `peers claim` and `peers close` say so and change nothing. Jira, GitHub Issues or your own board: see Task boards.

The system prompt gets a short fixed section. Its first rule: peers' changes in files you did not touch are theirs, never mention, revert, stage or commit them. The rest says how to commit, check, take tasks and send messages.

Bash edits count too. The mod snapshots dirty files (and their text) before a Bash call and attributes the ones whose mtime changed.

## Guards

Each guard acts only when a live peer has uncommitted edits in the files the action reaches. Otherwise it stays out of the way.

| Action | Denied when it reaches a peer's uncommitted file |
|---|---|
| Staging | `git add -A`, `.`, `-u` or a folder; `git commit -a`, `git commit <path>` with a peer's lines in it |
| Discards | `git stash`, `merge`, `rebase` or `pull` with an autostash (`--autostash`, `-c rebase.autoStash=true`), `reset --hard`, a `reset` past another session's commit (with the git shim on), `checkout`/`restore` of `.` or a peer's path, `clean -f`, `git rm` |
| Branch switch | `git switch`, `git checkout <branch>`: it changes every session's files. `switch -c` and `checkout -b` pass |
| Formatters that write | `biome --write`, `prettier --write`, `eslint --fix`, `ruff format`, `cargo fmt` and others on `.`, a folder or no path; `pnpm lint:fix`, `format`, `fmt`. Run them on your files: `biome check --write $(peers files)` |
| Write | a whole-file Write that drops a peer's uncommitted lines. Use Edit |

An Edit that removes a peer's uncommitted lines goes through with a warning. A Bash command that changes a peer's uncommitted file goes through with a warning. Git in prose (quotes, heredocs, commit messages) does not count. A `cd` sets the repo for what follows it. A name the command sets itself (`SP=/x; cd "$SP/y"`) and `$HOME` expand; a `$(mktemp -d)` dir is in no repo. Any other `cd $VAR` hides which repo a command is in, so it counts as every repo. A formatter on stdin (`--stdin-file-path`, `--stdin`) writes no file, so it passes (0.51.1). `git add -A` or `-u` with a path stages only that path, so only that path is judged (0.52.1).

The git shim (0.52.0, macOS and Linux) checks git as it runs. `peers shim --install` writes `~/.local/bin/git`. Put `~/.local/bin` first on PATH; the command says if a login shell still runs another git. In an agent session, `git add`, `commit`, `stash`, `reset`, `checkout`, `restore`, `clean`, `switch`, `rm`, `merge`, `rebase` and `pull` ask peers first, with git's real folder and expanded args. A blocked one does not run. The pre-tool guard still blocks what it reads clearly, before anything runs; git it cannot read (an unknown `$NAME`, a glob) goes to the shim. A person's git, peers' own git and git hooks skip the check. Cost: about 7 ms on each git call, about 0.24 s on a checked one. `peers shim --uninstall` removes it; `peers doctor` says if a login shell still runs it first. The shim keeps the path of the copy of peers that installed it. After a marketplace update, run `peers shim --install` again (`scripts/live.sh` does it itself).

## Install

At the prompt of a Claude Code session:

```
/plugin install peers --marketplace WilliamJin123/peers
```

From a shell:

```
claude plugin install peers --marketplace WilliamJin123/peers
```

Answer `y` to add the marketplace, then pick the user scope. The next session links `peers` into `~/.local/bin`. Needs Claude Code 2.1.287 or newer.

### Windows

The next session writes `~/.local/bin/peers.cmd` (cmd, PowerShell) and `~/.local/bin/peers` (Git Bash). Put `~/.local/bin` on PATH if it is not there. Node and Git for Windows must be on PATH. `peers view --install` keeps the server up through a hidden script in the Startup folder. Without it, the pane, the TUI and `peers view` start the server when none answers. CI runs the unit tests on Windows and installs the supervisor there. `peers doctor` checks the setup.

### After an update

An open session keeps the mod it started with. A plugin from a marketplace updates only at a restart. To skip restarts, run peers from a plugin folder that sessions watch. Name the folder in `CLAUDE_CODE_PLUGIN_DIRS` in the `env` of `~/.claude/settings.json`, for example `~/.claude/mods/peers`. Disable the marketplace copy. `scripts/live.sh` copies HEAD into `~/.claude/mods/peers` (`PEERS_LIVE` to change), and each open session reloads the mod when its current turn ends. Until then it runs the old version, so act records stay readable across versions. The view server checks the installed version every 10 s; after a new install it exits and its supervisor starts the new code (0.39.0). Set `PEERS_HOST` to reinstall the view server from it too. The env change itself needs one restart.

Each client (the pane, the TUI, `peers view`) asks the server its version (`/api/ping`). If the server is older, the client stops it (`POST /api/stop`, local only) and starts its own. A supervised server comes back on the new code by itself.

A server from before 0.16.7 has no stop. Stop it once by hand, then any client starts the new one.

PowerShell:

```
Get-NetTCPConnection -LocalPort 6421 -State Listen | % { Stop-Process -Id $_.OwningProcess -Force }
```

macOS or Linux:

```
pkill -f "peers(\.mjs)? view --serve"
```

## Other agents

Codex and Cursor use hooks. Install the plugin once (it links `peers`), then add the hooks:

```
peers install codex            # ~/.codex/hooks.json
peers install cursor           # ~/.cursor/hooks.json
peers install cursor --project # <repo>/.cursor/hooks.json
peers install codex --project  # <repo>/.codex/hooks.json
peers install codex --uninstall
```

The install merges into the config and keeps your own hooks. Each hook event runs `peers hook <agent>`. It records edits and shell commands, denies the same guarded commands, and tells the agent when a command changed a peer's file. Their sessions show as `codex-xxxx` and `cursor-xxxx` (Claude Code's as `cc-xxxx`) in the band, the pane and `peers view`. A session with no edit, commit or task shows nowhere and writes no ledger. `peers status|diff|commit` in the agent's shell find its session through the agent's process.

Claude Code needs none of this: its mod calls the same code in process (`lib/core.mjs`).

Differences from Claude Code:

- No read awareness line and no prompt rule. Put the rule in `AGENTS.md` or a Cursor rule.
- An Edit that drops a peer's lines is not stopped. A whole-file Write in Cursor is.
- A tool call whose pre-tool hook did not run (a timeout, a crash) records nothing.
- A `peers` command finds the session through the agent's process. Under a Claude Code shell, `CLAUDE_CODE_SESSION_ID` wins. Set `PEERS_SESSION` to choose.

Tested live on cursor-agent 2026.09.18. Codex is tested with fixtures from its hook docs only.

### pi

[pi](https://pi.dev) loads an extension, not hooks: add `~/.claude/mods/peers/pi/index.ts` (the live copy, `scripts/live.sh`) to `"extensions"` in `~/.pi/agent/settings.json`. `peers install pi` prints the path of the copy you run. It calls `handle` (`lib/hook.mjs`, adapter `lib/agents/pi.mjs`) in process on pi's `bash`, `edit`, `write` and `read` calls. Its sessions show by their `/name`, else as `pi-xxxx` (the end of the id: pi's ids start with the clock).

- **The band.** Above the editor, a row per other session: name, task, open files, lines, age, files you both changed, what it does. A row never wraps: a narrow terminal drops columns, then cuts with `…`. A click on a name opens the view on that session. A click elsewhere, or `/peers`, folds the band to one line and opens it again (`[−]`, `[+]`). `/peers rows`, `/peers line` and `/peers off` set it too. The band needs the view server: `/peers-view` or `peers view` starts it. New sessions start with your last choice. In `~/.claude/peers/config.json`, `"bandRows"` sets the row count (1 to 9, default 5) and `"band": false` hides it. Clicks need pi's fullscreen mode, its default.
- **The view.** `/peers-view` opens the pane of Claude Code: the list, a box per session (`v`), a file's document or diff, live. Again, or `q`, closes it. Escape goes back first, then closes. `/peers-view wren` shows only the repos those words match. It sits at the right of the chat in a terminal of 130 columns or more, else on the whole screen; `w` switches. `tab` gives the keys to the chat, a click takes them back. `?` lists the keys. `"piView": { "sideFrom": 130, "sideWidth": 50 }` in the config sets where the side starts (columns) and its share (percent).
- **State.** A pi session shows as working, idle or waiting on you, by its `/name`, in every view. A question tool and a dialog count as waiting. It is kept in `~/.claude/peers-run/agents/<pid>.json`.
- **Notes.** A `read` or an `edit` of a file a peer changed since this session read it says who, when and why. An `edit` that takes out a peer's uncommitted lines goes through with a warning. A co-holder's close and a `peers notice` come as a message of their own.
- **Messages.** `peers send` works both ways between pi and Claude Code. A session open before 0.62.0 needs `/reload`; its messages wait till then. Claude Code's `crossSessionInbound` set to `refuse` or `hold` stops delivery to that session.
- **Work queue.** `peers serve`, pins and `peers next` work as in Claude Code: an idle session gets its next task by itself. A pin takes the `/name`.
- **Ends.** A pi that crashed leaves the views at the next pass of the view server or the next pi start; a resumed session comes back with its files.
- **File changes for other extensions.** After a shell command, peers emits `file-changes` on pi's event bus: `{ session, callId, part, since, files }`, each file `{ path, before, after, exec }` with `null` for no such file, or `{ path, missed: true }` when a side is not known (a binary, over 512 KB before, not UTF-8, another session wrote in it meanwhile). `file-changes:on` says at the start that they will come. pi-harness's `/rewind` puts files back with it.
- **Updates.** `/reload` takes the new code, `lib/*.mjs` too (`pi/fresh.ts`; Node alone keeps an old module). It needs Node 22.15; before that, restart pi.
- The rules go into pi's prompt as one fixed section, `<peers>`. A section that changed each turn would cost pi-claude-bridge a full uncached import.
- The text the model wrote before the call, back to the user's message, titles the edit.
- Subagents (`@tintinweb/pi-subagents`) run in pi's process and load extensions too. The first session owns the peer id: a subagent's edits count as its owner's, as in Claude Code.
- `peers` in pi's shell: the extension sets `PEERS_SESSION`.
- Inside pi-claude-bridge's Claude Code child (`PI_CODING_AGENT` set), this mod stands down: the pi extension is the peer there.

Tested live on pi 1.11.0 with pi-claude-bridge 0.13.3.

## Use

```
peers ready                 # open tasks
peers claim wa-b5f          # bind a task, set In Progress
peers held                  # who holds each task
peers sweep                 # board In Progress = live claims; prints column rule breaks
peers unclaim wa-b5f        # let go of a task: back to the status it came from
peers status                # your dirty files, peers hidden
peers diff
peers diff --who [file...]  # every hunk, headed by whose it is
peers commit -m "add thing" # your files, your hunks only, trailer Ticket: wa-b5f
peers commit -m "x" -- a.ts # only that path: your files and dirty files no session holds; an own edit over a day old goes only when named
peers commit -m "x" --whole -- src  # every dirty file under src, untracked too
peers take map/new.c4       # claim a file peers missed: its diff lines go to your ledger
git diff --name-only | peers take -   # a file list may be - (stdin); a done peer's files too
peers drop map/new.c4       # take's reverse: a peer's file your command took leaves your ledger
peers files                 # your uncommitted files, for a formatter
peers check [gate args]     # gate (or config `check`) on your files only, in place (PEERS_FILES)
peers check full            # the whole `gates` script, where `check` would run the fast check
peers slot -- <command>     # run it in a checks slot (--all: every slot; --status: the pool; slotRunner: another program decides)
peers close -r "shipped"   # Done, summary carries the sha
peers log [n]               # this session's last actions and board writes (default 20)
peers recall <words...>     # moved to self-compact (its Recall tool); this runs that copy, same JSON
peers ls                    # every live session in this repo
peers doctor                # node, git, shim, PATH, server version, supervisor, board
peers view                  # live page of every session's edits
peers view --office         # the same sessions as a 3D office: a room per repo, a desk per session, the task board
peers tui                   # the same view, full screen in a terminal
peers tui wren ./lander     # only those repos (view and /peers-view take the same words)
```

Output is short. `take` and `commit` print a summary line, like `git log --oneline`: `took 107 files (+40300 -1920 lines)`. `status` lists up to 20 files. `-v` (or `--verbose`) lists all. `--json` prints JSON for a script (`status`, `take`, `drop`, `queue`, `next`, `waiting`, `send`, `inbox`, `notes`, `notice`, `coord`, `slot --status`).

A filter word is a path or a name. A path (`.`, `../lander`, `~/x`) shows the repo it is, the repos under it, or the repo that holds it. A name shows, by the first tier that matches: the repo of that name, a repo whose name holds it, a folder of that name in the repo's path, a folder whose name holds it. Case does not matter. So `wren` is the wren repo, `auto` is autobrowse and `Documents` is every repo in that folder. Several words add up. In the pane and `peers tui` the top row shows the words and the repos they matched. When nothing matches, they list the live repos, and so does the office. `?only=wren` in the address filters the page and the office; repeat it for more words. There is no config file: the repos come from the live ledgers (see Where the state lives).

`peers view` opens http://127.0.0.1:6421 (`PEERS_VIEW_PORT` changes it for the server, the TUI and pi; the Claude Code pane and band always use 6421, and `--install` does not keep it). `--no-open` prints the address and opens no browser. It shows the uncommitted edits in every repo with a live session, each line in its author's color; grey is a line no ledger holds.

- Legend: one chip per session, with its task, its latest change title and its age. The age reads `now` in green while the session writes. Click a chip to show only that session.
- Titles: before a group of edits the agent says in one line what they do. peers keeps that line as the title of each edit, and shows it on the change, the file and the session. An edit with no such line takes the heading or function above it.
- Folds: sessions start open, files start shut. A click folds or opens one; the page keeps that per viewer.
- Tree: every file git lists, with +/− rolled up to folders. Each repo heads its tree as a folder (`wren/`). `⌘K`, Ctrl+K or `/` finds a file or a Markdown heading. `?` lists keys; Escape goes back to the overview.
- Markdown opens as a GitHub-style document, folded by heading: added words marked, removed words struck, each changed block tinted in the author's color. Code opens as a diff with syntax color.
- Activity: edits and commits (with their subjects), newest first.
- Live: a changed file and its new lines pulse in place; scroll and folds stay. The server starts on the first call. It stops after 15 minutes with no page, mod or request. An installed server stays up.

`/peers-view` in Claude Code (`/peers` is a built-in name) opens the same view in a pane, also mid-turn; Escape or `/peers-view` again closes it. `/peers-view wren` opens it on the repos those words match, or sets that filter on the open pane. It shows three parts. Sessions: one row per session, newest first, with its open files over all repos as `repo/path`, then its commits. Shared: each file that two or more sessions changed, with their names. Activity: the newest changes, live. Sessions start open; a press on a session's name folds it. `k` lists the keys. Each file shows its kind: a green `A` added, `M` edited, a red `D` deleted (struck). Each change title heads its files, first and in bold (`▼ Fix login  2 files`); a file sits under its newest title. Groups start open; a press folds one. Enter on a file opens it; `d` and `f` switch document and diff, `b` goes back. The diff is Claude Code's own (its highlighter and colors), headed by the owner's change title. A `⋯ lines 1–9 not shown` row marks each run of lines the diff leaves out; on the web a click shows the next 120 of them. `ctrl+x ←` widens the pane. The band above the prompt opens it too. A press on one peer in the band opens the pane on that session. ▶ and ▼ fold a group. Each session lists its open files, then its last 5 commits (sha, subject, file count): a session that committed all its work still shows. A press on `▶ 65 older` opens the older ones in place (up to 100); `▼ fewer` folds them back. Activity does the same past its newest 6. The band counts open files only. Color says who: a session's name, task, commit hashes and the paths of its files. A file with no owner is blue, and so is each file under Shared. White says what: titles and commit subjects. Bold marks what to read first: the session name, a title, a file name, the section heads. Gray marks ids, times, open-file counts and hints.

Up and down walk the rows with this in `~/.claude/keybindings.json` (by default they scroll, and Tab walks):

```json
{ "context": "AbovePrompt", "bindings": { "down": "abovePrompt:next", "up": "abovePrompt:previous" } }
``` The pane reads the same server and starts it when it is down.

`peers tui` shows the pane full screen in any terminal, with no agent session: a split beside Claude Code, Codex or Cursor. It draws the same rows as the pane (`lib/rows.mjs`) with Ink, reads the same server and starts it when it is down. Keys: `?` lists them, ↑↓ (or `j` `k`) move, Enter opens a file or folds a group, `d` document, `f` diff, `b` back, PgUp/PgDn page (space pages down), ← → fold, `v` boxes, `q` quits. In a file, `g` `G` go to the top and end. Escape goes back, or quits from the list. The diff has syntax color, line numbers and a bar in the author's color. `v` switches the list to boxes: one per session, in a grid of 1 to 3 columns by width. A box shows the name, id and task, its state (waits on you and for what, working, runs a command, idle), the title and what it does now; under them, all its open files, then its history of edits and commits. Every box has one height. The picked box scrolls: Shift+↑↓, or PgUp/PgDn (`u` and `n` on the focused box in the pane). The server keeps each session's last 50 events; set `{"boxScrollback": 200}` in `~/.claude/peers/config.json` to keep more. Sessions that wait on you come first, then working, then idle. Arrows (or `h` `j` `k` `l`) pick a box; Enter opens that session in the list. The window moves only when the pick would leave the screen. The pane has the same view: `v` there too, and a press on a box's name opens that session in the list. Both draw `boxes()` from `lib/rows.mjs`; only the drawing differs (Ink here, Claude Code's elements in the pane). The focused row inverts its own colors, the same as the pointer's hover. The state comes from Claude Code's `~/.claude/sessions/<pid>.json`. Ink and React are bundled in `lib/vendor/ink.mjs` (MIT; licenses in `ink.LICENSE`).

`peers view --office` opens http://127.0.0.1:6421/office/, the same data as a 3D office (0.25.0). Each repo with a live session is a room; each session is a desk and a figure in its color. A figure types while its session works, waves with a `!` when it needs you, and sits by the plaza when idle. A commit walks a parcel to the main box. Two sessions on one file draw a red arc, and the file's chip turns red in the list. The Work board is a window over the office (0.26.0). Its six columns are peers' own state, not the board's statuses (0.38.0): Queued (the work queue, in order, with its lane or pin; then each live session's other held tasks, pinned to the holder), Working, In testing (the board's `testing` tasks, held or not), Needs you (a holder waits, or the board's `waiting` tasks), Idle (held, holder idle or gone) and Done (closes this page saw). The server reads the waiting tasks through `peers waiting --write` once a minute while a page or a session is connected; the queue and waiting titles never go to the public host; a card slides when its column changes, pulses on an edit, pops a sha on a commit, shakes on a clash, and a wire runs to its holders on hover. Pin a session, task or file from the list (⧉) to keep it open as a window wired to its desk; hover a name tag to peek at the file it edits now. Office | List switches to the line-level list page. The office sits on a grass island with trees, drifting clouds, birds and butterflies (0.27.0). Each commit plants a flower in the committer's colour in the garden by the path: a seed flies from the main box to the bed. A room shows up to 6 desks; the list beside the scene has everyone. Click a desk, card or file to inspect it: a file shows its real diff (GitHub grid, syntax colour, author colour in the gutter). Drag to turn, right-drag or WASD (arrow keys too) to pan, Q and E to turn, R and F, `+` and `−`, or the wheel to zoom, Shift for speed, Esc resets; keys do nothing while you type in a field. The board folds to a pill with counts per column, expands to fill the scene, and pops out to its own always-on-top window (Document Picture-in-Picture; a plain window where that is missing); close that window to bring it back (0.28.0). With reduced motion there is no intro, no camera glide, and no parcels, planes or confetti in flight. Without WebGL the page is the list. three.js (MIT, `lib/vendor/three/`) and the Fredoka font (OFL, `lib/vendor/fonts/`) are vendored, so it works offline and on the public host. `#session=<id>`, `#task=<id>` or `#file=<repo>/<path>` after the address opens the office on it. `?demo`, `?demo=many` and `?demo=empty` play a seeded story instead of live data.

Live edits (0.29.0): every diff and file view shows edits as they come in, like a shared doc. The list page, the office dock, pins and the peek all do it. A new line sweeps in left to right, washed in its author's colour. A flag with the name and its counts (`birdwatch dev +7 −4`) pops on the first line of each arrival and fades after 6 s. Each author's newest line ends in a blinking caret with their name; after 2 min it dims and drops the name. The time comes from the ledger (each edit's `at`), so an old edit is not shown as new on reload. In an open file on the list page, Follow edits (on by default) scrolls to each new arrival; a scroll by hand pauses it for 4 s. A re-render resumes the motion where it was. With reduced motion, lines get a still tint and the flag only fades. The TUI marks a line that came in within the last 10 s in bold, and ends each author's newest line with `◂ name` in their colour.

Looks and daylight: the office has three looks (Office, Campus, Loft) and shifts between them with motion: colours tween, props sink out and grow in. Pick one, or Cycle, from the scene chip at the top. Sun, sky, stars, lamps and window light follow your clock. `?look=<name>`, `?t=HH:MM` and `?lat=<deg>` set them at load.

`peers view --install --host peers.example.com` keeps the server up under the OS supervisor: launchd on macOS (log `~/Library/Logs/peers-view.log`), systemd on Linux (log `~/.local/state/peers-view.log`), the Startup folder on Windows (log `~/.claude/peers-view.log`). `--uninstall` stops it. A plugin update needs no reinstall: the next client replaces the older server. Point a Cloudflare tunnel with Access at 127.0.0.1:6421 for that host. Requests for the public host see only repos that are public on GitHub; any other host gets 403. This Mac sees all repos.

Edit, then commit, in separate commands: the ledger records a Bash edit after that command ends, so `sed ... && peers commit` sees nothing to commit.

The band takes its colors from the server, so it matches the pane and the page. The server hands each session its color by start time over all repos. The mod listens on `/events?sig=1`, which sends one short line per change, and reads `/api/order` again on each line (204 when nothing moved). It also reads again after each of its own edits and Bash commands. A session the server has not seen yet takes the next color locally. With the server down, the band falls back to a local rule.

## Names and titles

A session's id is its agent and four characters of its session id (the first four; the last four for a time-based id, as pi's): `cc-b641` for Claude Code, `codex-…`, `cursor-…`. Its name is the name you gave it (`/rename`), else its id. The pane shows the id dim beside a given name, then the task id (`WA-879`) in the session's color. The band shows the name and the task; two peers with one name also show their ids. Under the name, the pane and `peers tui` show what the session is on: the task's title, else the title Claude Code made. The wide band shows the task's title beside the name, else the name you gave it or Claude Code's title. A folded session cuts its title and last change to 3 rows together; an open one shows them whole. Their wrapped lines use the full width. Its last change follows on the same line, after ` · `.  Task titles come from the claim (`peers claim` keeps the board's title), else from the board at `BACKLOG_CWD`. Session titles come from the transcript, read again every 20 seconds.

## Where the state lives

`~/.claude/peers/<encoded repo root>/<session id>.json`. One file per session. No locks. A Claude session file counts only while its session is in Claude Code's running list (`~/.claude/sessions`) and its process runs, however long it wrote nothing. Other agents' files count for 12 hours after their last write. A terminal that moved its work to a background job counts as gone; the job shows under its own id. Peers lists only what `git status` lists, so `.gitignore`, `.git/info/exclude` and your global git ignore hide files from it too. A Codex, Cursor or pi file, or any file with no such list, is ignored once marked ended. A `/resume` gives the process a new id there; the mod follows it before each action and merges the old id's ledgers into the new one (0.17.2). The band leaves out a peer with no open file and no task. Codex, Cursor and pi ids carry a `codex_`, `cursor_` or `pi_` prefix.

`<session id>.actions.jsonl` beside it is the action log: one line per claim, unclaim, reopen, commit, check, close, take (`fixed`: files that were not all this session's before), drop and sweep write, and per queued board write and each try of it. `peers log` prints it. A commit note or queue label that fails (Jira down) waits there; the next `peers ready`, `claim`, `commit`, `close` or `reopen` sends it again, up to 5 tries. Board writes from `queue` and `next` wait in `~/.claude/peers-claims/outbox/`.

Ledgers and logs stay on this machine. A ledger keeps at most 20 edits per file. A commit drops the line keys of the edits it took and keeps their times and titles, so the busiest ledger here dropped from 808 KB to 367 KB; an action is about 200 bytes. Heavy use (10 sessions a day) comes to about 1 GB a year.

`~/.claude/peers-claims/` holds the claims (`<session id>.json`), the work queue (`queue.json`), each serving session's lanes (`serve/<session id>.json`), the queue's board writes waiting to send (`outbox/<session id>.jsonl`) and the lock (`.lock`). It also holds notices (`notices.json`), close records (`closing/`, `closed/`), the status a claim found (`from/`) and the waiting and testing lists. The CLI writes them; on `/resume` the mod moves the claim and serve files to the new id.

`~/.claude/peers-run/` holds hook state for the other agents: `snap/` (a pre-tool snapshot until its post-tool event, swept after 1 hour) and `agents/<pid>.json` (agent process to session, swept 48 hours after its last write once the process is gone) and `acts/` (shell commands still running).

## Hunks

Each edit records the lines it added and removed (`lib/lines.mjs`). Only distinctive lines count: four or more characters with a letter or digit. A `}` could be anyone's: it, and a line the file has twice, also gets a mark from the lines above and below it. `peers commit` splits a shared file into `git diff -U0` hunks. A hunk with only your lines is yours. One with only their lines is theirs. One with both is committed whole. One with no clear owner stays out and the note gives its line (`peers take`, or `--whole`). The commit is built in a private index from HEAD: a peer's staged files never ride along. It lands with a compare-and-swap on HEAD, and builds again if a peer committed meanwhile. `--whole` takes the file as it is. A peer holds a file only while its lines still differ from HEAD: a commit by any route (`git commit`, a push script) frees it (0.17.3).

## Task boards

Set `board` in `~/.claude/peers/config.json`. Only the `peers` CLI talks to the board. `peers claim` keeps the task's title in the claim file, so the pane and the view need no board access and no token.

Status names (0.38.0): `"statuses": { "ready": "To Do", "doing": "In Progress", "done": "Done", "waiting": "Needs Human Input" }`, one map for every board. Left out, the first three take those defaults and `waiting` is off. Backlog.md and Jira: status names (`claim` moves to `doing`, `close` to `done`, the sweep and `unclaim` back to the status the claim found, else `ready`; on Backlog.md, `queue add` takes only `ready` tasks). GitHub: `doing`, `waiting` and `testing` are labels (`doing` defaults to `in progress`); ready and done are open and closed. `waiting` names the tasks that wait on a person: `peers waiting` lists them, and the view shows them under Needs you. `peers doctor` checks the names on Backlog.md and Jira REST, and the `waiting` and `testing` labels on GitHub; acli cannot list them. `jira.claim`, `jira.release`, `jira.close` and `github.label` are gone; doctor names them if they are still set.

Column rules: `"lint": [{ "status": "Parked", "needs": "Reopen when:" }]` makes `peers sweep` list each task in that column whose text lacks that line. With `"ends": true` the line starts with a UTC time (`Test ends: 2026-11-15 00:25Z`), and the sweep also lists each task whose time is past. The last such line counts, so a longer window is a new line. Backlog.md only.

Testing column: `"statuses": { "testing": "In Testing" }` names the board column for done work in a test or soak window. The Work view shows it as In testing, ahead of the holder's state; `peers waiting --write` keeps it for the view. Pair it with an `ends` lint rule.

- `"backlog"` (default): Backlog.md.
- `"jira"`: Jira, by one of two ways, set in `jira.via`:
  - `"acli"` (default): [Atlassian's CLI](https://developer.atlassian.com/cloud/acli/guides/install-acli/). Sign in once with `acli jira auth login`; peers uses that login and holds no token. The issue moves to the status `statuses.doing` or `statuses.done` names.

    ```json
    { "board": "jira", "jira": { "jql": "project = PROJ AND assignee = currentUser() AND statusCategory = \"To Do\"" }, "statuses": { "doing": "In Progress", "done": "Done", "waiting": "Blocked" } }
    ```

  - `"rest"`: REST v2, for Cloud or Data Center, with `url` (or `JIRA_URL`). The token comes only from env, never from the config. Cloud: `JIRA_EMAIL` and `JIRA_API_TOKEN` (an Atlassian API token). Data Center: `JIRA_API_TOKEN` (a personal access token), no `JIRA_EMAIL`. Here `doing`, `done` and `ready` may name a transition or a status; with no match, the first status of the right category.

    ```json
    { "board": "jira", "jira": { "via": "rest", "url": "https://acme.atlassian.net" } }
    ```

  `ready` runs the JQL (default: your To Do issues). `claim` takes the key in upper case, moves the issue to `doing` (default In Progress) and assigns it to you (`"assign": false` skips that); a move or assign that fails there only warns. Each commit adds a comment with its sha and message (co-author and session lines left out); one that fails waits in the action log and goes again. `close` moves the issue to `done` (default Done), then comments the reason. A move that fails there keeps the ticket bound, so you see it. The claim comments which session holds it, and a session that lets go comments that too. The sweep reads your In Progress issues (`heldJql`, default `assignee = currentUser() AND statusCategory = "In Progress"`) and moves a freed one to `ready` (default To Do) when no other machine's holder is left in the comments. `waiting` lists your issues in the `waiting` status (`waitingJql` overrides; `testingJql` does the same for the testing list). acli output peers cannot read fails loud, never as an empty list; an acli call that hangs (an expired login) stops after 30 s.
- `"github"`: GitHub Issues, through the [GitHub CLI](https://cli.github.com). Sign in once with `gh auth login`; peers uses that login and holds no token.

  ```json
  { "board": "github", "github": { "repo": "acme/tasks" } }
  ```

  Without `repo`, the issues of the repo you run in. `peers claim 12` (or `#12`) binds `acme/tasks#12`: the full id goes in the trailer, so GitHub lists the commit on the issue once you push, from any repo. The views show `#12`. `ready` lists the open issues without the `doing` label (default `in progress`); `waiting` lists the open issues with the `waiting` label; With `search` (GitHub search syntax, `"label:bug assignee:@me"`), `ready` lists its hits instead. `claim` adds the label (and makes it the first time) and assigns you (`"assign": false` skips that); either one that fails only warns. Each commit adds a comment with its sha and message. `close` refuses while a `- [ ]` box in the issue body is open, then closes the issue as completed with the reason as a comment, and takes the label off. The claim comments which session holds it, and a session that lets go comments that too; the sweep takes the label off an issue whose holders are all gone. Never write `Fixes #12` in a commit: GitHub closes the issue on push and skips those checks. `scripts/smoke-github.sh` checks all of it against a throwaway private repo. `scripts/smoke-claims.sh` checks claims, marks and the sweep on a throwaway Backlog.md board.
- A path to an `.mjs` file, relative to the config's folder: its default export takes the config and returns `{ ready, claim, note, open, close }`, plus `held`, `hold` and `release(id, queue)` for the sweep, and `others(id)` for `close`. A third argument holds the built-in adapters and helpers, `{ backlog, github, jira, jiraAcli, statusesOf }`, to wrap one (0.42.0). Run the board contract on it: `contract({ name, id, missing, make: who => adapter })` from `lib/board.contract.mjs`, with task `id` titled `One` open on the board. It gets `who` as a second argument: change only holders that start with `who/`. `release` returns false when another holder keeps the task. The contract is `Board` in `types/index.d.ts`: `ready`, `claim`, `note` and `close` are needed, and the sweep is all three or none. A board that breaks it fails at load, and `peers doctor` names what it lacks. `open`, `openHint`, `viewHint`, `others` and `on` take defaults. `viewHint(id)` tells a session how to read a task (0.41.0): the queue prompt and `peers next` print it; Backlog.md says `backlog task view <id> --plain`. `lib/board.mjs` has the built-in ones as examples; `lib/board.contract.test.mjs` runs each through the same cases.

Jira links commits, branches and PRs that name an issue key, once your Jira site has the GitHub (or GitLab, Bitbucket) app. Each `peers commit` carries a `Ticket: <key>` trailer, so its commits show on the issue with no setup in peers. Put the key in the PR title, so a squash merge commit names it too.

`check` in the config sets what `peers check` runs, as a shell line at the repo root (`"check": "npm test"`). Without it: `scripts/gates.sh changed` through bash. With no `gates.sh` but a `gates` script in package.json: a fast check (Biome on your files, `typecheck`, the tests that import your files) in one checks slot; `peers check full` runs `pnpm -s gates`, the whole repo. The command gets this session's files in `PEERS_FILES`, a line each; a gate that reads it checks only those files and their packages. A failure is matched to its file (`path:12:3`, `path(12,3)`): when every failing file is a peer's uncommitted file, the check passes and names them. The fast check runs every step, names those that did not pass, and judges each alone. A failure with no file, in your file or in committed code fails. A break that needs both sessions' work shows only in CI.

Checks on one machine queue on a few slots. `peers slot -- <command>` runs a command in one free slot; `--all` (a full gate) takes every slot. Jobs start in the order they came. `peers slot --status` shows the slots and who waits (`--json`). The slots come from the config: `checkSlots` as a list of lock files. Without a list, the count is env `PEERS_CHECK_SLOTS`, else `checkSlots` (a number), else (memory in GB − `checkReserveGB`, default 6) ÷ `checkSlotGB` (default 4), at most one per 4 cores, at least 1. `checkLock` names the first lock file (default `peers-checks.lock` in the temp folder). A command in a slot takes no second one. On Windows nothing is locked: it runs at once.

Another program can decide instead: `"slotRunner": ["my-balancer", "run"]` in the config (0.63.0). `peers slot` then becomes `my-balancer run [--mem 2G] [--fast] [--all] --label "<folder>: <command>" -- <command>`; `--mem` (its memory) and `--fast` (small and short) go to it as given. `peers check` runs every command it has through it, the `check` line, `gates.sh` and `full` too, with `--key "peers check"`, as its file list changes on each run. `peers slot --status [--json]` runs `my-balancer [--json]`. The program must take one argument after `--` as a shell line and more as words, pass stdin, stdout and stderr through, exit with the command's code, and set `PEERS_SLOT` for the command. When it is not found, peers warns once and uses the slots above. The slots ignore `--mem` and `--fast`. `PEERS_SLOT_RUNNER='["my-balancer","run"]' sh scripts/smoke-check.sh` tests one.

The coordination port (0.44.0, `CoordStore` in `types/index.d.ts`) holds who holds a task, their leases, the closing records, the queue and the fence gen. `lib/coord-files.mjs` is the file store; Aerie's Postgres store is the other. Each store runs `coordContract({ name, make: ns => store })` from `lib/coord.contract.mjs`; `make` with the same `ns` gives a second handle on the same backing. `lib/coord-files.test.mjs` runs it on the file store, plus eight processes racing for three queued items. Shadow (0.45.0): set `"coord"` in the config to `"files"` or a store module's path (default export `(config, who, { fileStore, statusesOf }) → CoordStore`). Peers still runs on its files. Each claim, take, unclaim, close, sweep release and queue change also writes an op file (`~/.claude/peers-run/coord-outbox/`); a detached `peers coord flush` applies them in order, renews this machine's live holders (the mod starts one every 60 s), expires the holders the files call dead, and compares the store with the files. A difference seen on two flushes at least a minute apart is logged to `coord-diff.jsonl` and fixed in the store. Store down: the ops wait up to an hour, and one warning per new error. `coordLeaseSec` sets the lease (default 2 h in through mode, 5 min in shadow), `coordTimeoutMs` the limit of a command's store call (2000) and `coordFlushTimeoutMs` that of flush and listen (5000). `peers coord` shows the health and the last diffs; `peers coord flush` applies the waiting ops now. Remove the line to turn it off. `scripts/smoke-coord-shadow.sh` runs the claims and queue smokes with it on (`PEERS_COORD`, default `files`). Through (0.46.0, aerie D23 B): add `"coordMode": "through"` and the store is the truth. Each command calls the store under the board lock (2 s at most), then the files follow; `next` takes what the store picks. Store down, or ops still wait: the op file path, replayed in order when it is back (an offline take the store would have given to someone else is put back, and the files' pick is claimed). The flush rewrites `queue.json` from the store and drops a holder the store let go (lapsed past the 2 h lease) after a minute; it diffs only under the board lock with no op waiting. `peers coord listen` (started by the mod's kick, one per machine) rewrites `queue.json` on each queue NOTIFY, where the store has one. `"coordMode": "shadow"` (or no line) rolls back. `scripts/smoke-coord-through.sh` covers it; `PEERS_COORD_MODE=through` runs the shadow smokes in this mode.

Why adapters in JS: the other choice was shell command lines in the config (no code, but fragile quoting, worst on Windows). Jira has two because work laptops differ: acli reuses the login you already have; REST needs nothing installed.

## Limits

- Edits on adjacent lines make one hunk. `peers commit` takes it whole and says so.
- A line both sessions added counts for neither.
- Binary files, new files, deleted files and files with no final newline commit whole. If a peer holds such a file and you have no recorded line in it, commit skips it. When a peer has no line data (an older mod), only hunks with your lines are yours.
- A formatter on your own shared file still rewrites the peer's lines there. Those changes count as yours.
- `peers commit` runs `pre-commit`, then `commit-msg`, on its private index (`GIT_INDEX_FILE`), so a hook sees the commit's files as staged (0.52.0). A hook that unsets `GIT_INDEX_FILE`, or opens `.git/index` itself, sees every session's staged files, as under `git commit -- <path>`. A failed hook commits nothing; `--no-verify` skips both (0.51.0). `post-commit` runs after.
- `peers view` colors a line by its text. A line the ledger does not hold (too short, or written by a person or a tool peers does not see) shows grey.
- A Bash command sees every file that changed while it ran. Lines a peer recorded in that time stay theirs (0.3.2), unless your command names the file. A peer's own Bash edit records only when its command ends. When two commands run at once, the one whose text names the file (its path, or its base name of 4 or more characters) takes it (0.17.1). When neither names it, the command working nearest the file (its folder, a `cd`, a path) takes it. Else the tighter time span wins. If a file still lands with the wrong session, `peers take <file>` claims it.
- Claude Code can unload the mod in one session (a crash in its hooks worker). That session then records no edits. From 0.55.0 the mod writes a heartbeat to `~/.claude/peers-mods/<pid>.json` every 30 s. A live session with no beat for 2 min counts as down. While a down session works in a repo, a peer's Bash command keeps only the files a tool or the command names, and lists the rest as unowned. `peers commit` keeps hunks with no recorded line of yours out of the commit. `peers status` and `peers doctor` name the down session. Its own `peers` calls and git shim tell it to run `/reload-plugins`, then `peers take` its files. A failed hook or timer is logged to `~/.claude/peers-run/errors-<session>.json`.
- peers runs its own git calls with `--no-optional-locks`: a `git status` from peers never takes `index.lock` from your `git commit`.

## License

PolyForm Strict 1.0.0: noncommercial use only; no changes, no redistribution. See LICENSE.md.
