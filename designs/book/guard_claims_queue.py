#!/usr/bin/env python3
# Devboard page "Architecture/Peers/Guard, claims, queue": how a harmful command is stopped, how a task gets one holder, and how a prompt and a message arrive once
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/guard_claims_queue.py "Architecture/Peers/Guard, claims, queue"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import arrow, box, choice, done, dot, edges, gate, head, mark, patterns, shape, table, text, top

here = 'Architecture/Peers/Guard, claims, queue'
top(here, 'peers: guard, claims, queue', 'Sessions do not talk to each other to agree. They read the same files. A black dot is a pattern, listed at the end.')

# 1. guard
Y = 150
head(Y, '1. The guard: may this command run?', 'git add -A, git stash or a formatter would stage, throw away or rewrite work that a peer has not finished.')
A = Y + 150
r1, b1 = box('sc', 0, A - 20, 'read the command', 'hits = scan(text)\neach: what it does, to which files\ncheckout of a branch: the whole tree\nan unknown $VAR: our git decides', width=430); dot(1, r1 - 30, A - 44)
gate('g', 640, A + 60, 'does it hurt?', '1. it stages, discards, switches\n   branch or formats. Or runs all\n   tests: open work would fail them\n2. a live peer edited a file it reaches\n3. that file is not committed\n4. the peer still holds it', 18); arrow('sc', 'g')
r2, b2 = box('run', 970, A - 20, 'no: it runs', 'then a warning, when it did\ntouch a peer\'s file', width=370); arrow('g', 'run')
r3, b3 = box('den', 970, A + 170, 'yes: nothing runs', 'the model reads which files,\nwhose they are, and what to\ndo in its place', width=370); arrow('g', 'den', via=[(870, A + 80), (900, A + 160)]); mark('A', -24, A - 44)
text(1430, A - 20, 'A second look, as git runs', 24)
shape('sh', 'terminal', 1440, A + 50, 'a git of ours'); shape('rg', 'repo', 1800, A + 40, 'the real git'); arrow('sh', 'rg', 'allowed')
text(1430, A + 200, 'A script can hide git from the parser. So a\nsmall git comes first on PATH: it sees the real\nwords and the real folder. 7 ms a call, 240 ms\nwhen it must check.', 18)
text(1430, A + 305, 'Not covered: sed -i or rm on a file of a peer. It\nruns, then warns (not for rm of a new file).\nmerge, rebase, pull: git itself does not write\nover an open file. An autostash would: stopped.', 18)
ya = choice('A', 2010, A - 20, 'Our check itself breaks. Then what?', 'the command runs', 'a bug in peers never stops all agents', 'for that time nothing guards the files of a peer', 'deny when unsure: one bad release and nobody can work (my view)', mine=True)

# 2. queue
Y = max(b1, b3, A + 400, ya) + 60
head(Y, '2. The queue: a task reaches one free session', 'The session takes the task itself. Nobody pushes: only the session knows if it is busy, or if a person is typing in it.')
B = Y + 150
shape('q', 'queue', 20, B + 30, 'queue.json'); text(0, B + 140, 'In order. Each has a\nlane ("main", or one\nyou name), or the name\nof a session.', 18)
gate('fr', 420, B + 60, 'am I free?', '1. I hold no task, or one not told\n2. idle for 60 s, no question open\n3. the prompt box is empty\n4. pinned to me, or in my lane', 18); arrow('q', 'fr')
r4, b4 = box('tk', 670, B - 20, 'peers next --auto', 'with the lock:\n  if I hold one not told: that one\n  item = the first I may take,\n         and nobody holds\n  write my claim: told = false\n  write the queue without it\nthen: Done on the board? the next one\nthe board says In Progress', width=440); dot(2, r4 - 30, B - 44); arrow('fr', 'tk')
r5, b5 = box('sub', 1210, B - 20, 'the plugin', 'if its id is in the chat: skip\nsubmit it as a prompt, with\n  its id in it\npeers next --told id', width=380); dot(3, r5 - 30, B - 44); arrow('tk', 'sub'); mark('B', 1186, B - 44)
shape('do', 'agent', 1740, B + 20, 'the work'); arrow('sub', 'do')
yb = choice('B', 2010, B - 20, 'Who gives a task to a session?', 'its own plugin pulls it, and enters it as a prompt', 'it comes only when the session is free. The chat itself is the receipt', 'an agent with no plugin runs peers next by hand', ['send it a message: the sender must know who is free', 'put it in the box: a person must press a key'], 'tasks must reach agents with no plugin (my view)')
Q = max(b4, B + 260) + 30
text(0, Q, 'It dies ...', 24)
end = table(0, Q + 46, [520, 840], [
 ('after the claim, before the queue is written', 'the task is in both. Next time anyone looks, a held task leaves the queue'),
 ('after the take, before the prompt', 'told is false: the next look enters it'),
 ('after the prompt, before told', 'the id is in the chat, so it is only marked'),
 ('with the task in hand', 'after 2 h, the next peers ready or sweep puts it first in the queue.\nIts prompt then says who had it, and the commits so far')], ('when', 'then'))

# 3. lock and outbox
Y = max(end, yb) + 60
head(Y, '3. One lock, and an outbox', 'A task board can be slow, or down. Work goes on.')
C = Y + 150
r6, b6 = box('lk', 0, C - 20, 'the lock', 'mkdir .lock: only one can make it\nwrite my process number in it\nstale if that process is dead,\n  or it is over 10 min old\nstale: rename it, take a new one\nbefore each write: is it still mine?', width=430); dot(4, r6 - 30, C - 44)
r7, b7 = box('ob', 530, C - 20, 'the outbox', 'log "send": the note, with an id\ncall the board\nlog "sent"\nno "sent": the next commit or\n  claim tries again, 5 in all', width=440); dot(5, r7 - 30, C - 44); mark('C', 506, C - 44)
text(1060, C - 20, 'Which way does a write go?', 24)
tb = table(1060, C + 26, [300, 520], [
 ('claim, close', 'to the board, with the lock held'),
 ('a commit note, next', 'by the outbox, after the lock'),
 ('sweep', 'reads the board and the claims, and\nwrites what differs')], ('what', 'how'))
yc = choice('C', 2010, C - 20, 'The board does not answer. What then?', 'claim and close fail without it. Notes go in an outbox', 'nobody claims by hand a task the board does not know', 'a slow board holds the lock for all. Each call stops after 30 s', 'all by the outbox: a claim can clash with another machine and nobody sees it (my view)', mine=True)

# 4. messages
Y = max(b6, b7, tb, yc) + 60
head(Y, '4. A message from one session to another')
D = Y + 110
S = [('m1', 'send', 'write a temp file, then\nrename it into new/ of B'), ('m2', 'B looks, every 2 s', 'idle: it is woken. Busy:\nafter its next tool call'), ('m3', 'tell the model', 'the text is added to the\nresult of that tool'), ('m4', 'told/', 'kept there for 30 days')]
for i, (k, t, d) in enumerate(S):
    x = i * 430; box(k, x, D, t, d, width=345, height=135)
    if i: arrow(S[i - 1][0], k)
text(0, D + 165, 'At least once. The file moves to told/ only when the model starts its next answer, which has the text in it. A crash before that: it is told again.', 20)

Y = D + 250
head(Y, '5. Patterns')
P = [('Two checks, one rule', 'The parser says "no" early. The one at git sees the real\nwords, and stops a reset past a peer\'s commit.', 'lib/guard.mjs, bin/git-guard.mjs'),
 ('Pull, not push', 'The worker takes when it is free. Nothing must know\nwho is alive.', 'lib/queue.mjs'),
 ('Delivery receipt', 'The prompt holds an id. Look for it in the chat before\nyou enter it again.', 'deliver, hooks/register.tsx'),
 ('Lock with a dead owner', 'A lock names its process, so a crash does not block\neveryone for ever.', 'withLock, bin/peers.mjs'),
 ('Outbox', 'Log the call before you make it. After a crash the\nnext command sends it again, 5 tries in all.', 'lib/actions.mjs')]
Y = patterns(Y + 80, P) + 20
head(Y, '6. Edge case breakdown')
edges(Y + 80, [
 ('The task board is down for an hour. What still works?',
  'Edits, the guard and commits work, and the queue still gives tasks out. A claim by hand fails, a close keeps the task. Notes wait in the outbox, but have only 5 tries.'),
 ('Can one queued task be done twice?',
  'Yes, one after the other. A session commits, and dies before the close: after 2 h its task is in the queue again. So the prompt says who had it and which commits it made, and the next one looks there first. Two at the same time: not by the queue, for the take is under one lock. By hand, yes: peers claim lets two sessions hold one task, and says so. Two machines with no shared store can too.'),
 ('Two waiters see the same stale lock. What can go wrong?',
  'Both see it is stale. If each removed what stands there, the second would remove the new lock of the first, and both are in. So a waiter renames the lock it judged, to a name made from its inode. The second rename finds that name taken and fails. One more hole: a holder that slept for 10 min wakes up beside a new one. So it looks before each write if the lock is still its own. That makes the hole small, not zero.'),
 ('I typed in a.js by hand and did not commit. A session runs "git checkout -- a.js". Does the guard stop it?',
  'No, and my typing is gone. The guard only knows files in the ledger of another live session, and no ledger has what a person types. "git stash", "git add -A" and "git reset --hard" run too, if no peer has an open file there. The session gets no warning. "peers status" counts such a file as one that "nobody claims", but the guard does not read that. A commit protects my typing.\nFix: Deny a discard that reaches a changed file which no ledger names.'),
 ('A session runs "npm test && git add -A". A peer edits a.js while the tests run. Is a.js staged?',
  'Not when my small git is first on PATH. The first check reads the command before it starts, and at that moment the peer has no open file. My small git looks again when "git add -A" really starts, and stops it. Without it a.js is staged, and no warning comes. A "peers commit" still leaves it out, because it has its own index. A plain "git commit" takes it. A small gap stays between my check and the real git.'),
 ('The Mac is so busy that "git status" needs more than 10 seconds. Does the guard still protect a peer\'s file?',
  'No. The guard asks "git status" which files are changed, and waits 10 seconds at most. With no answer it goes on with an empty list. An empty list looks like a repo where no peer has open work, so "git add -A" runs. My small git uses the same code, so it lets the command through too. Nobody gets a message. Many sessions at work make "git status" slow, and then the guard is needed most.\nFix: Tell a failed "git status" apart from an empty one, and deny a risky command or at least warn.'),
 ('The queue has 40 tasks, two sessions serve it, and I go to bed. What limits what they spend?',
  'Nothing in peers. There is no limit for tasks, money or hours. A session takes the next task when it has closed the last one and was idle for 60 seconds. The only brake is an open task: a session that did not close its task, or waits for my answer, gets no new one. "peers queue rm" takes tasks out. "peers serve --off" stops a session, but a task pinned to it still comes.\nFix: Add a setting for the most tasks a session may take from the queue without a word from a person.'),
 ('A task is pinned to session "billing". That session takes it and dies. Who gets the task next?',
  'Nobody, until a session with the name "billing" runs again. After 2 hours a sweep puts the task first in the queue, but the pin stays on it. A pin is the exact name that I gave a session, and other sessions skip that task, also those that serve every lane. The sweep does not say this. "peers queue" shows "for billing (not running: waits)". To free the task I add it again with no pin: "peers queue add T-1".'),
 ('I edit queue.json by hand and leave one comma too many. What happens to the tasks in it?',
  'They are lost at the next write. A file that does not parse counts as an empty queue, so "peers queue" says "the work queue is empty". The next "peers queue add" then writes a new file with only its own task. Until that moment I can still repair the comma. A ledger is safer: a damaged one is never replaced. The tasks themselves stay on the board. Only their order, lanes and pins must be made again.\nFix: Stop with a message when queue.json is there but does not parse, as the ledger does.')])
done()
