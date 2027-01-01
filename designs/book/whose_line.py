#!/usr/bin/env python3
# Devboard page "Architecture/Peers/Whose line is it": how a changed line gets one owner, and how a commit takes only my lines
# redraw: ~/.agents/skills/excalidraw-skill/scripts/redraw.sh designs/book/whose_line.py "Architecture/Peers/Whose line is it"
import sys
from pathlib import Path
sys.path.insert(0, str(Path.home() / '.agents/skills/excalidraw-skill/scripts'))
from board import arrow, box, choice, done, dot, edges, entity, head, mark, patterns, table, text, top

here = 'Architecture/Peers/Whose line is it'
top(here, 'peers: whose line is it', 'Two sessions change one file at the same moment. Each line needs one owner, or a commit takes work that is not finished. A black dot is a pattern, listed at the end.')

# 1. the ledger
Y = 150
head(Y, '1. The ledger: lines, by their text', 'Not by line number: numbers move when a peer types above. The text of a line stays the same.')
A = Y + 150
entity('L', 0, A, 'Ledger', 'key: repo + session', 'agent, started, updated', 'files: path -> File entry', 'commits: mine', width=340)
entity('F', 0, A + 200, 'File entry', 'last: when I edited it', 'added: line keys', 'removed: line keys', 'near: marks', width=340); arrow('L', 'F')
r1, b1 = box('ed', 460, A - 20, 'an edit tool runs', 'before, after = the two texts\nadded   += keys(after) - keys(before)\nremoved += keys(before) - keys(after)\nwrite my ledger', width=500); dot(1, r1 - 30, A - 44); arrow('ed', 'F')
text(460, b1 + 30, 'A key is the line with its indent: 4 signs or more. A }\nhas none, and some lines repeat. Those get a near mark: a\nhash of the line and the first keyed line above or below.', 18)
text(1080, A - 20, 'A peer still holds a file when', 24)
text(1080, A + 26, '1. it edited the file, and did not commit it since\n2. one of its lines is still not in HEAD\n3. I do not claim that same line', 20)
text(1080, A + 126, 'No field says "held". Each reader works it out from\nthe ledger and HEAD. So a commit by any way, or an\nundo, lets go of the file, and nothing goes stale.', 18)
text(1720, A - 20, 'An example: app.ts now, against HEAD', 24)
table(1720, A + 26, [360, 140, 340], [
 ('+ const limit = 20', 'A', 'only A has the key'),
 ('+ if (n > limit) {', 'B', 'only B has the key'),
 ('+ }', 'B', 'near mark: under B\'s line'),
 ('- return n', 'both', 'counts for neither'),
 ('+ log(n)', 'nobody', 'a person typed it')], ('line', 'owner', 'why'))

# 2. shell
Y = max(b1 + 180, A + 460)
head(Y, '2. A shell command: which files did it write?', 'An edit tool names its file. "npm run build" names nothing, and three other commands run in the same folder.')
B = Y + 150
r2, b2 = box('bf', 0, B, 'before', 'snap = git status: the time and\n  text of each dirty file\nwrite my act: this command runs,\n  from now, in these places,\n  naming these files', width=430)
r3, b3 = box('rn', 530, B + 40, 'the command runs', 'minutes, maybe', width=250)
r4, b4 = box('af', 880, B, 'after', 'for f in files with a new time:\n  if mine(f):\n    lines = old text against new\n    not named by me? lines -= what\n      peers wrote in this time\n    into my ledger', width=430); arrow('bf', 'rn'); arrow('rn', 'af'); mark('A', r4 - 30, B - 24); dot(2, r2 - 30, B - 24)
text(0, max(b2, b4) + 40, 'mine(f): the first line that fits decides', 24)
C = max(b2, b4) + 90
end = table(0, C, [760, 560], [
 ('its time is from before my command (2 s of slack)', 'no: git moved it, not a write'),
 ('a peer\'s ledger says: I wrote it at that time', 'no. If I name it too: the shorter act wins'),
 ('my command names the file, or it is my tool\'s own file', 'yes, whatever else runs'),
 ('a peer\'s command runs too, and names the file', 'no'),
 ('a peer\'s command runs too, in a deeper folder', 'no: the deeper place wins'),
 ('the same depth', 'the one that started later wins'),
 ('no peer\'s command runs', 'yes')], ('about the file', 'is it mine?'))
yc = choice('A', 1430, B, 'How does a shell write get an owner?', 'a snapshot before and after, then name, place and time', 'no root rights, and the same on every system', 'a guess. A script that names nothing can be given to the wrong session', ['trace the writes of each process: root on a Mac', 'one command at a time in a repo: no parallel work'], 'the command "peers take" fixes more than 5 wrong owners a week (my view)', width=720)
text(1430, yc + 40, 'It dies in the middle', 24)
yt = table(1430, yc + 86, [330, 620], [
 ('after its act is written', 'for 15 min it still gets the files it names,\nand those in a deeper folder'),
 ('the plugin is gone, 2 min', 'new edits have no owner. What it held, it holds'),
 ('while the ledger is written', 'peers use the last good one. A commit stops')], ('when', 'then'))
text(1430, yt + 20, 'A wrong guess is fixed by hand: peers take <file>, or peers drop\n<file>. In 30 days: 1,242 takes, for 14,207 files. How many were\nneeded nobody knows: the log says it only since Dec 31.', 18)

# 3. commit
Y = max(end, yt + 60) + 80
head(Y, '3. A commit of only my hunks', 'Each session stages in its own index, so nobody sees another\'s half-staged files. HEAD is shared, and only one can move it at a time.')
D = Y + 150
S = [('s1', 'split', 'git diff against HEAD.\nThe owner of each hunk,\nby its line keys'), ('s2', 'my own index', 'HEAD, plus each hunk with\na line of mine. The rest\nstays in the work tree'), ('s3', 'the commit hooks', 'run on that index. A no:\nnothing is committed'), ('s4', 'swap HEAD', 'update-ref HEAD new old:\nonly if HEAD is still old'), ('s5', 'follow up', 'the shared index gets\nthese files. My ledger\nforgets their lines')]
for i, (k, t, d) in enumerate(S):
    x = i * 425; box(k, x, D, t, d, width=345, height=165)
    if i: arrow(S[i - 1][0], k)
dot(3, 740, D - 24); dot(4, 1590, D - 24); mark('B', 315, D - 24)
arrow('s4', 's1', 'HEAD moved: build again, 5 times at most', via=[(1447, D + 260), (172, D + 260)])
yb = choice('B', 2210, D - 20, 'How does one session commit its part?', 'keys for each line, my own index, and a swap of HEAD', 'what a peer staged, and the hunks that are only a peer\'s, stay out. No lock', 'a mixed hunk, a new file and a binary go in whole. A moved line can lose its owner', 'git apply with some hunks left out: later lines landed in the wrong place', 'two sessions often edit lines next to each other (my view)')
G = D + 330
text(0, G, 'Which files go in', 24)
text(0, G + 46, 'All three:\n1. it is dirty\n2. I hold it, or I name it and no live peer holds it\n3. my last edit is under 24 h old, or I name it\nAnd:\n4. a file no peer holds goes in whole, also the\n   lines a person typed\n5. one file in an open merge stops it all', 20)
text(760, G, 'It dies ...', 24)
table(760, G + 46, [390, 900], [
 ('before the swap', 'nothing happened. Loose objects stay in git'),
 ('after the swap, before the index', 'the commit is there. The shared index still has the old text, so a\nplain git commit would undo it'),
 ('before the ledger is saved', 'it heals: a line that is in HEAD is not held'),
 ('before the note is in the log', 'the commit stands, the task has no note. In the log: it is sent later')], ('when', 'then'))

Y = max(G + 330, yb) + 40
head(Y, '4. Patterns')
P = [('Single writer', 'One session writes a ledger, all may read it: no lock\nbetween sessions. Inside one session two programs write\nit, the plugin and the peers command: "Weak today".', 'lib/core.mjs'),
 ('Presence record', 'My act says "I am running here". Another session uses\nit to leave my files alone.', 'setAct, lib/core.mjs'),
 ('Private workspace', 'GIT_INDEX_FILE gives each commit its own index. The\nshared one is never read for a commit.', 'commit, bin/peers.mjs'),
 ('Compare and swap', 'Build on the HEAD you read, move it only if it is still\nthere, else build again. No lock is held.', 'bin/peers.mjs')]
Y = patterns(Y + 80, P) + 20
head(Y, '5. Edge case breakdown')
edges(Y + 80, [
 ('Two sessions commit in the same second. What happens?',
  'Both build on the HEAD they read. Git lets one swap through. The other fails, builds again on the new HEAD and tries again, 5 times. With a slow hook and many sessions the tries run out: that commit fails, and nothing is lost.'),
 ('Fifty sessions in one checkout: what gets slow first?',
  'Git. Each shell command that may write runs git status before and after, and the band of every Claude Code session runs it after each edit. Then the one lock, which is held in board calls.'),
 ('Why line text and not line numbers?',
  'A peer who adds a line above moves every number below. The text stays. The price: short and repeated lines need a near mark.'),
 ('A session renames src/old.js with "git mv" and runs "peers commit". What is in the commit?',
  'Only the deletion of src/old.js. A rename keeps the time of the file, so src/fresh.js looks older than the command, and my check "its time is from before my command" says that git moved it. The new file gets no owner and stays out of the commit. A clone then has neither file. "peers status" says "1 file(s) nobody claims". Naming the folder after -- in "peers commit" takes both halves.\nFix: When a command leaves a file deleted and a new file with the same content or a rename in git status, give the new path to the session that owns the deletion.'),
 ('I undo a session\'s last "peers commit" with "git reset --soft HEAD~1". Whose are those lines now?',
  'Nobody\'s. The ledger keeps the commit in its list and has dropped the keys of its lines. It does not ask if that commit is still in HEAD. So "peers commit" says "nothing of yours to commit". The guard, which protects files that a session holds, lets another session stage or discard that file. Nothing warns of this. "peers take a.js" gives the lines an owner again.\nFix: Keep the line keys with the commit entry, and count a commit only while HEAD holds it.'),
 ('A changes "limit = 10" to 20. Before A commits, B changes it to 30. Who commits what?',
  'The first one to commit takes the 30, also when that is A. A owns the removed line and B owns the added line, so the hunk (one block of changed lines) is mixed and goes in whole. A\'s commit then has a value that A never wrote, with the note "mix your lines". B has nothing left to commit. The 20 is gone. B\'s edit did get a warning that it removed a line of A.'),
 ('A session starts "npm run build" in the background. Two minutes later it writes gen.js. Who owns gen.js?',
  'Not the session that started it. A command in the background gives its answer at once, so my "after" look runs before the build has written anything. Later writes are seen by nobody. If another session then runs a command in the same repo, such as "npm test", that session gets gen.js. If not, the file has no owner, and the guard does not protect it. Nothing repairs this by itself: the right session must run "peers take gen.js".\nFix: Keep the act and the snapshot of a background command until it ends, and run the "after" look then.'),
 ('One script changes 5,000 separate lines in a file that a peer also edits. What does "peers commit" take?',
  'Only the last 2,000 changes. A ledger keeps at most 2,000 added and 2,000 removed line keys for each file, and the oldest go first. The other 3,000 hunks have no clear owner, so they stay out, and a note says so. The commit holds less than half of the change. With no peer in the file this cannot happen: the file goes in whole. "peers commit --whole" takes all of it, with the peer\'s lines too.\nFix: When a file passes 2,000 keys, mark the session as the writer of the whole file, or stop the commit in place of a note.'),
 ('A session writes an API key in .env, and git ignores that file. Does peers keep a copy of the key?',
  'Yes, in plain text. A line key is the text of the line, so the ledger in ~/.claude/peers holds "API_KEY=..." too. The ledger does not ask if git ignores the file. A commit removes keys only for files that git lists as changed, and .env is never one of them. So the copy stays when I change the key in .env, until that ledger passes 1 MB. Nothing deletes old ledgers. A backup of my home folder has the key as well.\nFix: For a file that git ignores, store a hash of each line in place of its text.')])
done()
