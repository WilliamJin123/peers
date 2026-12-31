#!/usr/bin/env python3
# Devboard page "Architecture/Peers/Tables": states, commands, settings, failures, code, weak spots, answers. Look things up here
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/tables.py "Architecture/Peers/Tables"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import answers, choices, done, head, table, top

here = 'Architecture/Peers/Tables'
top(here, 'peers: tables', 'To look things up. The pictures are on the other pages.')

Y = 150
head(Y, 'States')
a = table(0, Y + 70, [230, 330, 640], [
 ('To Do', 'queued', 'peers queue add'),
 ('queued', 'claimed, not told', 'a free session took it'),
 ('not told', 'told', 'the prompt is in the chat'),
 ('To Do, queued', 'claimed', 'peers claim, by hand'),
 ('claimed', 'done in part', 'closed, but another session holds it too'),
 ('claimed', 'Done', 'the last holder closed it'),
 ('claimed', 'To Do or queued', 'the last holder lets go, or is dead for 2 h'),
 ('Done', 'claimed', 'peers reopen')], ('a task: from', 'to', 'when'))
table(1340, Y + 70, [250, 250, 760], [
 ('a file', 'held', 'I edited it, or peers take'),
 ('', 'free', 'my lines are in HEAD or undone, or peers drop'),
 ('a session', 'live', 'its process runs. pi, Codex: it wrote in the last 12 h'),
 ('', 'down', 'its plugin gave no beat for 2 min, but it runs'),
 ('', 'ended', 'it said so. A new write undoes that'),
 ('a message', 'new, told', 'only the receiver moves it'),
 ('a check', 'waits, runs', 'its ticket is first, and a slot is free'),
 ('a board call', 'send, sent', 'no "sent" after 5 tries: it stays in peers log')], ('what', 'state', 'when'))

Y = a + 60
head(Y, 'Commands, and code')
a = table(0, Y + 70, [430, 770], [
 ('peers status, diff', 'my files that are not committed, and whose each hunk is'),
 ('peers commit -m', 'only my hunks'),
 ('peers take, drop', 'fix an owner by hand'),
 ('peers check, slot --', 'the gate on my files, or any heavy command'),
 ('peers ready, claim, close', 'tasks'),
 ('peers queue, serve, next', 'the queue: add, join a lane, take one'),
 ('peers sweep', 'make the board match the live claims'),
 ('peers send, inbox, notice', 'to one session, mine, to all'),
 ('peers log, doctor', 'what I did, and is this Mac set up')], ('command', 'what it does'))
table(1340, Y + 70, [530, 720], [
 ('hooks/register.tsx, pi/', 'The plugins: Claude Code, and pi'),
 ('bin/peers.mjs', 'The commands: commit, tasks, lock, sweep'),
 ('lib/core.mjs', 'Ledger, snapshot, whose write, guard'),
 ('lib/lines.mjs', 'Line keys, who owns a hunk'),
 ('lib/guard.mjs', 'What a shell command would do'),
 ('bin/git-guard.mjs, lib/git-shim.sh', 'Our git before the real one'),
 ('lib/claims.mjs, queue.mjs, mail.mjs', 'Rules, with no files in them'),
 ('lib/board.mjs', 'Backlog, GitHub, Jira'),
 ('lib/view.mjs, lib/office/', 'The view server, the 3D office')], ('file', 'what it holds'))

Y = a + 60
head(Y, 'Settings', 'In ~/.claude/peers/config.json. The right side is fixed in the code.')
a = table(0, Y + 100, [330, 260, 620], [
 ('board', 'backlog', 'or github, jira, a file of your own'),
 ('queueQuietSec', '60', 'A session is idle this long before it gets work'),
 ('remoteTtlDays', '7', 'A task this long with no change leaves its machine'),
 ('check', 'none', 'What peers check runs'),
 ('slotRunner', 'none, membalance', 'Another program decides when checks run'),
 ('coord, coordMode', 'off', 'A shared store, for several machines'),
 ('statuses, lint', 'To Do, Done ...', 'The names of the columns, and rules for them')], ('name', 'default, here', 'what it does'))
table(1340, Y + 100, [430, 200, 640], [
 ('pi and Codex count as live', '12 h', 'After the last write. Claude Code: while it runs'),
 ('plugin beat, down', '30 s, 2 min', ''),
 ('an act is old after', '15 min', 'Then other commands stop leaving files to it'),
 ('a dead holder keeps a task', '2 h', 'After its last write. pi and Codex: 12 h'),
 ('lock is stale', '10 min', 'Or at once when its process is dead'),
 ('messages', '20 in 10 min', 'From one session to another'),
 ('commit tries', '5', 'When HEAD moved')], ('fixed', 'now', ''))

Y = a + 60
head(Y, 'When something fails')
a = table(0, Y + 70, [430, 780], [
 ('Our hook throws', 'The command runs, with no guard'),
 ('The plugin is unloaded', 'New edits have no owner. What it held, it holds'),
 ('A ledger is half written', '5 reads, then the last good one. A commit stops, and names the file'),
 ('A peer commits first', 'Build again on the new HEAD, 5 times'),
 ('The pre-commit hook says no', 'Nothing is committed')], ('what', 'then'))
b = table(1340, Y + 70, [430, 840], [
 ('The board is down: claim', 'The claim is undone, and the command fails'),
 ('The board is down: close', 'I still hold the task'),
 ('The board is down: a note', 'The commit stands, the note waits'),
 ('A session is silent all night', 'Claude Code: its files stay guarded. pi, Codex: 12 h, then free'),
 ('The view server dies', 'The page and the band of pi are gone. The band of Claude Code\nthen runs git itself, each 2 s'),
 ('A session dies with a task', 'Claude Code: files free at once, its task 2 h after its last write.\npi, Codex: both 12 h after it. A sweep then frees the task')], ('what', 'then'))

Y = max(a, b) + 60
head(Y, 'More choices')
a = choices(Y + 70, [
 ('Where is "who holds this task"?', 'one claim file for each session, under one lock', 'it works with no board. Only a /resume moves its own file without the lock', 'one machine only. The lock is held in a board call', ['in the ledgers: two writers lost updates', 'a log of claims: more parts, same result'], 'two machines take from one queue: the shared store'),
 ('How do several machines share a board?', 'each writes only its own holder marks', 'nothing new to run. A lost write heals at the next sweep', 'slow to agree. A dead machine keeps a task for 7 days', ['a push to git for each claim', 'leases on the board: constant writes', 'a hosted store: one more service'], 'two machines take the same task more than once a month (my view)'),
 ('How do I test only my work, in a shared folder?', 'run the gate in place, with the list of my files', 'no second checkout', 'I test the folder, not the commit. My code may need a line that a peer did not commit yet: it passes here, and CI fails', ['a worktree beside it: 3.2 GB, and installs', 'only CI: no check here'], 'CI finds such a break every week (my view)'),
 ('Many checks on one Mac?', 'a few slots and a line. A small check by default', 'the memory has a limit, and first come is first served', 'one slot for a small job and for a big one', ['one lock: one session blocks all', 'type checkers that stay up: 2 GB for each repo'], 'CI finds more than one missed break a week')])

Y = a
head(Y, 'Weak today', 'What I would work on next.')
a = table(0, Y + 100, [620, 1300], [
 ('A crash after the swap of HEAD', 'The shared index keeps the old text, so a plain git commit undoes the commit. Nothing checks for it'),
 ('Five note tries, no wait between', 'Five commands in one outage use them up, and the note never reaches the board'),
 ('One ledger, two writers', 'The plugin and the peers command share no lock, so an edit in the same few ms can be lost. Next: a lock for each'),
 ('Nobody knows how often an owner is wrong', '1,242 takes in 30 days, but many only to be sure. Since Dec 31 the log counts the ones that changed an owner'),
 ('Backlog.md 2 breaks claims', 'It wants a code before a held task changes its holder. This Mac has 1.55.3: do not upgrade yet'),
 ('Each command that writes runs git', 'git status before and after, and it reads the ledgers. The cost grows with sessions times commands'),
 ('The band in Claude Code runs its own git', 'One edit makes every open session run git status. The view server has the answer already')], ('what', 'why it matters'))

answers(a + 60,
 ('Whose line is it', [
  ('Two commits in one second', 'Both build on the HEAD they read. Git lets one swap through. The other fails, builds again on the new HEAD and tries again, 5 times. With a slow hook and many sessions the tries run out: that commit fails, and nothing is lost.'),
  ('Fifty sessions', 'Git. Each shell command that may write runs git status before and after, and the band of every Claude Code session runs it after each edit. Then the one lock, which is held in board calls.'),
  ('Text, not numbers', 'A peer who adds a line above moves every number below. The text stays. The price: short and repeated lines need a near mark.')]),
 ('Guard, claims, queue', [
  ('The board is down for an hour', 'Edits, the guard and commits work, and the queue still gives tasks out. A claim by hand fails, a close keeps the task. Notes wait in the outbox, but have only 5 tries.'),
  ('One task, done twice', 'Yes, one after the other. A session commits, and dies before the close: after 2 h its task is in the queue again. So the prompt says who had it and which commits it made, and the next one looks there first. Two at the same time: not by the queue, for the take is under one lock. By hand, yes: peers claim lets two sessions hold one task, and says so. Two machines with no shared store can too.'),
  ('Two waiters, one stale lock', 'Both see it is stale. If each removed what stands there, the second would remove the new lock of the first, and both are in. So a waiter renames the lock it judged, to a name made from its inode. The second rename finds that name taken and fails. One more hole: a holder that slept for 10 min wakes up beside a new one. So it looks before each write if the lock is still its own. That makes the hole small, not zero.')]))
done()
