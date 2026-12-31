#!/usr/bin/env python3
# Devboard page "Architecture/Peers/Main diagram": each part shows only what it promises. The hard parts are on the other pages
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/main.py "Architecture/Peers/Main diagram"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import arrow, choices, done, mark, promises, shape, text, top

here = 'Architecture/Peers/Main diagram'
T = top(here, 'peers: many agents edit one git checkout at the same time', 'No worktrees and no merges. For one developer who runs several agents. Each part shows only what it promises.',
 ('It must', '1. know which session wrote which lines\n2. commit my hunks of a shared file\n3. stop a command that reaches a peer\'s work\n4. give a queued task to one session\n5. show every edit live, and carry messages'),
 ('It must hold', '- a commit lands only on the HEAD it was built on\n- a hunk with only a peer\'s lines stays out\n- a peer\'s staged files never ride along\n- a damaged ledger is never replaced\n- a task a live session holds is not requeued'),
 ('Entities', 'Session   a running agent chat\nLedger    what one session edited in one repo\nLine key  the text of a line: it names the owner\nAct       a shell command that runs now\nClaim     the tasks a session holds\nMessage   from one session to another'),
 ('Load', '17 sessions in the last week, 23 repos\nin one repo, in one hour: 7 at most\ntwo or more in one: 26 of the last 30 days\n3,673 commits by sessions since Oct 25\nmost ledgers are 4 KB, the largest 4 MB\nan edit costs about 10 ms')) + 60

shape('mac', 'zone', 0, T, 'This Mac', width=2560, height=1130)
shape('out', 'zone', 2700, T, 'Outside', width=440, height=1130)
W = T + 60
shape('cc', 'agent', 90, W + 40, 'Claude Code'); shape('pi', 'agent', 90, W + 210, 'pi'); shape('cx', 'agent', 90, W + 380, 'Codex, Cursor')
shape('hook', 'webhook', 370, W + 200, 'hooks'); arrow('cc', 'hook'); arrow('pi', 'hook'); arrow('cx', 'hook')
text(330, W + 20, 'Before and after each\ntool call. In the agent\'s\nown process, or a new\none for each event.', 18)
end = promises('work', 640, W, 'What a session does', 'No service in the middle: files, and git.', [
 ('edit', 'an edit', 'a full write drops no line of a peer', 'those lines are in my ledger'),
 ('may', 'a command', 'no add, stash or format of a peer\'s file', 'it runs. Else: denied, and by whom'),
 ('aft', 'after it', 'some files changed', 'its new lines have one owner, or none'),
 ('com', 'a commit', 'HEAD is the one I built on', 'my hunks. Else build it again'),
 ('claim', 'a claim', 'I have the board lock', 'I hold it, and the board says so'),
 ('chk', 'a check', 'a small one waits for a free slot', 'the gate (tests, lint) got my files')], w=1080, a=230, b=660)
arrow('hook', 'work'); mark('C', 616, W + 120)
shape('led', 'files', 1920, W + 30, 'ledgers', width=150); arrow('edit', 'led'); text(1880, W + 185, 'One file for each session\nand repo. Anyone reads it,\none session writes it.', 18); mark('B', 2070, W + 10)
shape('git', 'repo', 2300, W + 230, 'the checkout'); arrow('com', 'git'); mark('A', 2400, W + 200)
shape('cl', 'folder', 1930, W + 390, 'claims, queue'); arrow('claim', 'cl')
text(1880, W + 520, 'One file for each session,\none lock for all of them.', 18)
shape('board', 'table', 2840, W + 390, 'task board', width=170); arrow('cl', 'board', 'status, notes')
text(2740, W + 520, 'Backlog.md files here, or\nGitHub, or Jira. Down: edits\nand commits go on.', 18)
shape('gh', 'cloud', 2830, W + 60, 'CI'); arrow('git', 'gh', 'push'); text(2740, W + 200, 'The full tests run here,\nnot on this Mac.', 18)

M = T + 720
text(50, M, 'What a person sees', 26); text(1530, M, 'One session tells another', 26)
shape('watch', 'event', 90, M + 110, 'a file changed'); shape('view', 'server', 420, M + 100, 'view server'); shape('sig', 'socket', 740, M + 100, 'state hash'); shape('ui', 'window', 1080, M + 90, 'the views', width=210, height=120)
arrow('watch', 'view'); arrow('view', 'sig'); arrow('sig', 'ui', 'then it reads'); mark('D', 500, M + 70)
text(50, M + 270, 'Or 60 s passed.', 18); text(340, M + 270, 'One for this Mac. Only the\nband in Claude Code still\nruns git itself.', 18); text(680, M + 270, 'Pushed over one open\nconnection. The page gets\nthe whole state.', 18); text(1040, M + 270, 'A status band in each chat,\na page with the list, a\nterminal, a 3D office.', 18)
shape('sa', 'agent', 1560, M + 100, 'session A'); shape('mb', 'message', 1870, M + 110, 'B\'s box'); shape('sb', 'agent', 2230, M + 100, 'session B'); arrow('sa', 'mb', 'send'); arrow('mb', 'sb', '2 s')
text(1530, M + 270, 'At most 20 in 10 min\nto one session.', 18); text(1830, M + 270, 'A folder: new/, then told/.\nIt waits there until B reads.', 18); text(2200, M + 270, 'After its next tool call.\nAn idle one is woken.', 18)

y = T + 1190
text(0, y, 'Choices', 32)
choices(y + 70, [
 ('How do many agents work in one repo?', 'one shared checkout. Each session notes its own lines', 'no merge, no install for each, and they see each other\'s work', 'every write needs an owner. A wrong guess puts a line in the wrong commit', 'a worktree for each session: its own install, 3.2 GB, and a merge at the end. A clash shows late', 'the command "peers take" fixes more than 5 wrong owners a week. Counted since Dec 31 (my view)'),
 ('Where is "who wrote what"?', 'one JSON file for each session and repo', 'no service, and no lock between sessions', 'the whole file is written at each edit', ['an event log: each reader must fold it', 'a broker: one more thing that must run'], 'an edit is lost between the plugin and the peers command: first a lock for each ledger, then an event log (my view)'),
 ('Warn, or block?', 'block, and only when the command reaches a peer\'s unfinished file', 'no work is lost to a warning nobody reads', 'a parser mistake stops a harmless command. And sed -i or rm on a peer\'s file still runs', 'warn: git add -A still takes the peer\'s files', 'it stops harmless commands more often than it saves work (my view)'),
 ('How do the views stay live?', 'one local server. It pushes a hash, and a view then reads what it needs. The page gets all of it', 'git runs once for the page, the terminal, the office and pi', 'when it is down those are gone. The band in Claude Code runs its own git', ['each chat runs git: the load average went to 500 to 900', 'a store fed by events: a second truth'])])
done()
