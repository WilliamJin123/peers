#!/bin/sh
# Claims end to end: the real CLI on a throwaway HOME, Backlog.md board and two repos. Needs `backlog` on PATH.
# Checks the claim paths and their races: a sweep during a slow claim, two claims at once, a crashed session, a failed claim,
# and two machines (two HOMEs, who m1 and m2) on one board.
set -e
peers="$(cd "$(dirname "$0")/.." && pwd)/bin/peers.mjs"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
# Backlog.md itself, never aerie's shim: the shim's pass-through would find this wrapper next on PATH and loop
real=${AERIE_REAL_BACKLOG:-}
if [ -z "$real" ]; then
  for b in $(which -a backlog); do
    case "$(realpath "$b")" in */aerie/dist/shim.js) continue ;; esac
    real=$b && break
  done
fi
[ -n "$real" ] || { echo "smoke-claims: no Backlog.md on PATH (set AERIE_REAL_BACKLOG)"; exit 1; }
# The board, slowed on demand: an edit lands, then 3 s pass (the push hook) before the command returns.
mkdir -p "$T/bin"
cat >"$T/bin/backlog" <<W
#!/bin/sh
"$real" "\$@"; s=\$?
case "\$*" in *"task edit"*) [ -f "$T/slow" ] && sleep 3;; esac
exit \$s
W
chmod +x "$T/bin/backlog"
export PATH="$T/bin:$PATH" HOME="$T/home" BACKLOG_CWD="$T/board" GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
unset CLAUDE_CODE_SESSION_ID
mkdir -p "$HOME/.claude/sessions" "$BACKLOG_CWD" "$T/r1" "$T/r2"
(cd "$BACKLOG_CWD" && git init -q && backlog init smoke --defaults </dev/null >/dev/null 2>&1)
for t in one two three four five six seven eight nine ten eleven; do backlog task create $t >/dev/null; done
for r in r1 r2; do (cd "$T/$r" && git init -q && echo "the first line of the file" >f && git add f && git commit -qm init); done
C="$HOME/.claude/peers-claims"
mkdir -p "$HOME/.claude/peers" && echo '{"who":"m1"}' >"$HOME/.claude/peers/config.json"
# A running session: its file in the running list, with a live pid (this shell).
up() { echo "{\"pid\":${3:-$$},\"sessionId\":\"$1\"}" >"$HOME/.claude/sessions/$2.json"; }
up aaaa1111-0 1
up bbbb2222-0 2
fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got [$2], want [$3]"; fails=$((fails + 1)); fi; }
who() { backlog task view "$1" --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const t=JSON.parse(s).task;console.log(t.status+"|"+t.assignees.join(","))})'; }
as() { s=$1 r=$2; shift 2; (cd "$T/$r" && PEERS_SESSION=$s node "$peers" "$@"); }
A() { as aaaa1111-0 "$@"; }
B() { as bbbb2222-0 "$@"; }
# A claim file's last write, n hours ago: past the 2 h grace for a session off the running list.
age() { node -e 'const fs=require("fs"),p=process.argv[1],c=JSON.parse(fs.readFileSync(p));c.updated=c.claimed=Date.now()-process.argv[2]*3600e3;fs.writeFileSync(p,JSON.stringify(c))' "$C/$1.json" "$2"; }

# 0.20 kept the claim in a ledger: the first command moves it to a claim file.
mkdir -p "$HOME/.claude/peers/old"
echo '{"v":1,"session":"dddd4444-0","root":"/old","ticket":"TASK-6","claimed":5,"updated":5,"files":{},"commits":[]}' >"$HOME/.claude/peers/old/dddd4444-0.json"
echo '{"v":1,"session":"aaaa1111-0","root":"/old","ticket":"TASK-9","updated":1,"files":{},"commits":[]}' >"$HOME/.claude/peers/old/aaaa1111-0.json"
A r1 claim TASK-1 >/dev/null
check 'migrate: a 0.20 claim becomes a file' "$(node -p "require('$C/dddd4444-0.json').ticket")" 'TASK-6'
check 'migrate: a ticket with no claimed time is not a claim' "$(cat "$C"/*.json | grep -c TASK-9)" '0'
check 'claim: In Progress, marked' "$(who TASK-1)" 'In Progress|@peers:m1/cc-aaaa'
echo "a changed line that is long enough" >"$T/r2/f"
A r2 take f >/dev/null
A r2 commit -m 'edit f' >/dev/null 2>&1
check 'a claim binds a commit in another repo' "$(git -C "$T/r2" log -1 --format='%(trailers:key=Ticket,valueonly)' | head -1)" 'TASK-1'
check 'second holder is told and joins the marks' "$(B r2 claim TASK-1)" 'claimed TASK-1 (also held by cc-aaaa)'
check 'second holder: marks' "$(who TASK-1)" 'In Progress|@peers:m1/cc-aaaa,@peers:m1/cc-bbbb'
# A close while a peer holds it: A's part is done, B keeps it; no refusal, so two holders never wait on each other.
check 'close hands off to the peer' "$(A r2 close -r part 2>&1 | grep -c 'cc-bbbb still on it')" '1'
check 'hand-off: only the peer is marked' "$(who TASK-1)" 'In Progress|@peers:m1/cc-bbbb'
check 'hand-off: held says who is done' "$(B r1 held | grep -c 'TASK-1  done: cc-aaaa')" '1'
check 'notes: the last holder is told' "$(B r1 notes | grep -c '^peers: cc-aaaa closed its part of TASK-1 (part .*You are the last holder: `peers close TASK-1`')" '1'
check 'notes: keyed for the told set' "$(B r1 notes --json | grep -c '"key":"TASK-1:aaaa1111-0:')" '1'
check 'notes: none for the closer' "$(A r1 notes)" 'no notes'
A r2 claim TASK-1 >/dev/null

# B's session ends; its claim is 3 h old. The sweep drops its mark and deletes the dead claim.
rm "$HOME/.claude/sessions/2.json"
age bbbb2222-0 3
A r1 sweep >/dev/null 2>&1
check 'sweep drops the gone holder' "$(who TASK-1)" 'In Progress|@peers:m1/cc-aaaa'
check 'sweep deletes the dead claim' "$(ls "$C" | grep -c bbbb)" '0'
check 'held lists one holder' "$(A r1 held | cut -d' ' -f1-3)" 'TASK-1  cc-aaaa'
A r2 close -r done >/dev/null
check 'close: Done, marks off' "$(who TASK-1)" 'Done|'
check 'close: claim file gone' "$(ls "$C" | grep -c aaaa)" '0'
check 'close: no holder left' "$(A r1 held)" 'no session holds a task'

# A gone holder's task goes back to To Do, once. A hand-set one stays, also when set again after the free.
up cccc3333-0 3
as cccc3333-0 r1 claim TASK-2 >/dev/null
rm "$HOME/.claude/sessions/3.json"
age cccc3333-0 3
backlog task edit TASK-3 -s 'In Progress' >/dev/null
check 'sweep reports the hand-set task' "$(A r1 sweep 2>/dev/null)" 'In Progress, no session holds it (set by hand? the sweep leaves it): TASK-3'
check 'sweep freed the gone holder' "$(who TASK-2)" 'To Do|'
check 'hand-set task stays' "$(who TASK-3)" 'In Progress|'
backlog task edit TASK-2 -s 'In Progress' >/dev/null
A r1 sweep >/dev/null 2>&1
check 'set again by hand after the free: stays' "$(who TASK-2)" 'In Progress|'

# A crash leaves the session file; its pid is gone. The claim does not hold forever.
up eeee5555-0 5 999999
as eeee5555-0 r1 claim TASK-4 >/dev/null
age eeee5555-0 3
A r1 sweep >/dev/null 2>&1
check 'crashed session (stale running list): freed' "$(who TASK-4)" 'To Do|'

# Race: C sweeps while A's claim is mid board write. The lock makes the sweep wait; it sees the claim.
up cccc3333-0 3
touch "$T/slow"
A r1 claim TASK-5 >/dev/null &
sleep 1.5
rm "$T/slow"
as cccc3333-0 r1 sweep >/dev/null 2>&1
wait
check 'sweep during a slow claim keeps the claim' "$(who TASK-5)" 'In Progress|@peers:m1/cc-aaaa'

# Race: two sessions claim one task at once. Both marks land.
up bbbb2222-0 2
A r1 claim TASK-4 >/dev/null &
B r1 claim TASK-4 >/dev/null &
wait
check 'two claims at once: both marked' "$(who TASK-4)" 'In Progress|@peers:m1/cc-aaaa,@peers:m1/cc-bbbb'

# A claim the board refuses: the claim before it stands.
check 'failed claim says why' "$(A r1 claim TASK-99 2>&1 | grep -c 'TASK-99 not claimed')" '1'
check 'failed claim keeps the old claim' "$(node -p "require('$C/aaaa1111-0.json').ticket")" 'TASK-4'
check 'no lock left behind' "$(ls -a "$C" | grep -c '^.lock$')" '0'
# A killed command left its lock: a dead pid frees it.
mkdir "$C/.lock" && echo 999999 >"$C/.lock/pid"
check 'a dead holder frees the lock' "$(A r1 claim TASK-6 | cut -d';' -f1)" 'claimed TASK-6'

# Two machines, one board. m2 is a second HOME with who m2; each machine writes only its own marks.
H2="$T/home2"
mkdir -p "$H2/.claude/sessions" "$H2/.claude/peers"
echo '{"who":"m2"}' >"$H2/.claude/peers/config.json"
echo "{\"pid\":$$,\"sessionId\":\"xxxx9999-0\"}" >"$H2/.claude/sessions/9.json"
X() { r=$1; shift; (cd "$T/$r" && HOME="$H2" PEERS_SESSION=xxxx9999-0 node "$peers" "$@"); }
up ffff6666-0 6
F() { as ffff6666-0 "$@"; }
F r1 claim TASK-7 >/dev/null
check 'm2 is told of m1' "$(X r1 claim TASK-7)" 'claimed TASK-7 (also held by m1/cc-ffff)'
check 'both machines marked' "$(who TASK-7)" 'In Progress|@peers:m1/cc-ffff,@peers:m2/cc-xxxx'
X r1 sweep >/dev/null 2>&1
check "m2's sweep leaves m1's mark" "$(who TASK-7)" 'In Progress|@peers:m1/cc-ffff,@peers:m2/cc-xxxx'
check 'm1 held shows m2' "$(F r1 held | grep -c 'TASK-7  m2/cc-xxxx  (another machine)')" '1'
# A lost board write: m1's mark is gone; m1's next sweep puts it back.
backlog task edit TASK-7 -a '@peers:m2/cc-xxxx' >/dev/null
F r1 sweep >/dev/null 2>&1
check 'a lost mark comes back' "$(who TASK-7)" 'In Progress|@peers:m2/cc-xxxx,@peers:m1/cc-ffff'
# m1's session ends. Its sweep drops its mark; m2 still holds, so the task and m1's dead claim stay.
rm "$HOME/.claude/sessions/6.json"
age ffff6666-0 3
F r1 sweep >/dev/null 2>&1 || true
A r1 sweep >/dev/null 2>&1
check 'm1 lets go, m2 holds: stays' "$(who TASK-7)" 'In Progress|@peers:m2/cc-xxxx'
check "m1's dead claim stays while m2 holds" "$(ls "$C" | grep -c ffff)" '1'
# m2's session ends too: the last machine out queues it; m1's next sweep deletes its dead claim.
rm "$H2/.claude/sessions/9.json"
node -e 'const fs=require("fs"),p=process.argv[1],c=JSON.parse(fs.readFileSync(p));c.updated=c.claimed=Date.now()-3*3600e3;fs.writeFileSync(p,JSON.stringify(c))' "$H2/.claude/peers-claims/xxxx9999-0.json"
# The sweeper is a running session of m2 (an empty running list reads as unknown).
echo "{\"pid\":$$,\"sessionId\":\"zzzz0000-0\"}" >"$H2/.claude/sessions/0.json"
(cd "$T/r1" && HOME="$H2" PEERS_SESSION=zzzz0000-0 node "$peers" sweep >/dev/null 2>&1)
check 'the last machine out queues it' "$(who TASK-7)" 'To Do|'
A r1 sweep >/dev/null 2>&1
check "m1's dead claim goes once the task is back" "$(ls "$C" | grep -c ffff)" '0'
# A mark from before 0.22 (no who): this machine's own, so its sweep frees it.
backlog task edit TASK-8 -s 'In Progress' -a '@peers:cc-old1' >/dev/null
A r1 sweep >/dev/null 2>&1
check 'a 0.21 mark is own: freed' "$(who TASK-8)" 'To Do|'

# Two holders both close: the first hands off, the second closes it Done.
up gggg7777-0 7
up hhhh8888-0 8
as gggg7777-0 r1 claim TASK-9 >/dev/null
as hhhh8888-0 r1 claim TASK-9 >/dev/null
as gggg7777-0 r1 close -r g >/dev/null 2>&1
check 'both close: the second closes it' "$(as hhhh8888-0 r1 close -r h 2>&1 | head -1)" 'closed TASK-9: h'
check 'both close: Done' "$(who TASK-9)" 'Done|'
check 'both close: no record left' "$(ls "$C/closing" | grep -c TASK-9)" '0'
# One hands off, the other ends without a close: the sweep closes it Done, never To Do.
as gggg7777-0 r1 claim TASK-10 >/dev/null
as hhhh8888-0 r1 claim TASK-10 >/dev/null
as gggg7777-0 r1 close -r g >/dev/null 2>&1
rm "$HOME/.claude/sessions/8.json"
age hhhh8888-0 3
A r1 sweep >/dev/null 2>&1
check 'the last holder gone: Done' "$(who TASK-10)" 'Done|'
check 'the last holder gone: record and claim gone' "$(ls "$C/closing" "$C" | grep -c -e TASK-10 -e hhhh)" '0'
# Another machine's holder never blocks a close: a line, then Done.
echo "{\"pid\":$$,\"sessionId\":\"xxxx9999-0\"}" >"$H2/.claude/sessions/9.json"
X r1 claim TASK-11 >/dev/null
as gggg7777-0 r1 claim TASK-11 >/dev/null
check 'close past another machine' "$(as gggg7777-0 r1 close -r g 2>&1 | grep -c 'm2/cc-xxxx also had it')" '1'
check 'close past another machine: Done' "$(who TASK-11)" 'Done|'
# A machine gone for good: its mark alone holds a task, and the board shows no change past remoteTtlDays (here 10 s).
# m1's sweep frees it; m2, back, is told and claims again.
echo '{"who":"m1","remoteTtlDays":0.0001}' >"$HOME/.claude/peers/config.json"
backlog task create twelve >/dev/null
X r1 claim TASK-12 >/dev/null
sleep 10
A r1 sweep >/dev/null 2>&1
check 'a quiet machine is freed' "$(who TASK-12)" 'To Do|'
check 'm2 is told it was freed' "$(X r1 sweep 2>&1 | grep -c 'freed as quiet.*TASK-12')" '1'
# One session, several tasks: a claim adds one, close moves to the next, unclaim lets one go.
backlog task create thirteen >/dev/null
backlog task create fourteen >/dev/null
up jjjj9999-0 18
N() { as jjjj9999-0 "$@"; }
N r1 claim TASK-13 >/dev/null
check 'second claim keeps the first' "$(N r1 claim TASK-14)" 'claimed TASK-14; this session also holds TASK-13'
check 'both are In Progress' "$(who TASK-13);$(who TASK-14)" 'In Progress|@peers:m1/cc-jjjj;In Progress|@peers:m1/cc-jjjj'
check 'held marks the one in line' "$(N r1 held | grep -c 'TASK-13  cc-jjjj (next)')" '1'
N r1 sweep >/dev/null 2>&1
check 'a sweep leaves both held' "$(who TASK-13)" 'In Progress|@peers:m1/cc-jjjj'
st() { who "$1" | cut -d'|' -f1; }
sum() { backlog task view "$1" --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).task.finalSummary ?? ""))'; }
# No id while several are held: the current one is a guess (WA-1551 closed for WA-1550).
check 'close with two held and no id: refused' "$(N r1 close -r done 2>&1 | grep -c 'holds TASK-14, TASK-13; name the one to close')" '1'
check 'refused: both stay In Progress' "$(st TASK-14);$(st TASK-13)" 'In Progress;In Progress'
check 'close moves to the next' "$(N r1 close TASK-14 -r done | grep 'now on')" 'now on TASK-13'
check 'the closed one is Done, the next stays' "$(who TASK-14);$(who TASK-13)" 'Done|;In Progress|@peers:m1/cc-jjjj'
# reopen (WA-1555): held again, the status it came from, the summary from before the close.
check 'reopen: told' "$(N r1 reopen TASK-14)" 'reopened TASK-14: In Progress, summary cleared; peers unclaim puts it back to To Do; this session also holds TASK-13'
check 'reopen: In Progress, marked' "$(who TASK-14)" 'In Progress|@peers:m1/cc-jjjj'
check 'reopen: summary cleared' "$(sum TASK-14)" ''
check 'reopen: from as before the close' "$(node -p "require('$C/from/TASK-14.json').status")" 'To Do'
check 'reopen: record gone' "$(ls "$C/closed" | grep -c TASK-14)" '0'
check 'reopen of a task never closed: refused' "$(N r1 reopen TASK-13 2>&1 | grep -c 'TASK-13 is In Progress, not Done')" '1'
N r1 close TASK-14 -r first >/dev/null
N r1 claim TASK-14 >/dev/null
N r1 close TASK-14 -r second >/dev/null
check 'reopen with no id: the last closed, summary as before' "$(N r1 reopen -r oops | cut -d';' -f1);$(sum TASK-14)" 'reopened TASK-14: In Progress, summary as before;first'
check 'reopen: the reason in the notes' "$(backlog task view TASK-14 --plain | grep -c 'reopened it: oops')" '1'
check 'reopen: unclaim puts back what the claim found' "$(N r1 unclaim TASK-14 >/dev/null 2>&1; st TASK-14)" 'Done'
check 'unclaim lets go' "$(N r1 unclaim 2>/dev/null)" 'let go of TASK-13'
check 'the task is back in the queue' "$(who TASK-13)" 'To Do|'
# close <id>: closes that held task, not the current one; an id the session does not hold closes nothing.
backlog task create fifteen >/dev/null
backlog task create sixteen >/dev/null
N r1 claim TASK-15 >/dev/null
N r1 claim TASK-16 >/dev/null
check 'close <id> names the task' "$(N r1 close task-15 -r done | head -1)" 'closed TASK-15: done'
check 'close <id>: that one is Done, the current stays' "$(who TASK-15);$(who TASK-16)" 'Done|;In Progress|@peers:m1/cc-jjjj'
check 'close <id> not held: refused' "$(N r1 close TASK-14 2>&1 | grep -c 'does not hold TASK-14')" '1'
check 'close <id> not held: current stays' "$(who TASK-16)" 'In Progress|@peers:m1/cc-jjjj'
# The status a claim found comes back on release (WA-1541): a Done task re-claimed to tag a commit, then let go, is Done.
check 're-claim of a Done task: told' "$(N r1 claim TASK-14 | tail -1)" 'TASK-14 was Done; it is In Progress now. peers close ends it; peers unclaim puts it back to Done.'
check 'unclaim: back to Done, not To Do' "$(N r1 unclaim TASK-14 2>/dev/null >/dev/null; st TASK-14)" 'Done'
check 'unclaim: from record gone' "$(ls "$C/from" 2>/dev/null | grep -c TASK-14)" '0'
# Two holders: the second finds In Progress; the last one out puts back what the first found.
N r1 claim TASK-15 >/dev/null
A r1 claim TASK-15 >/dev/null
N r1 unclaim TASK-15 >/dev/null 2>&1
check 'two holders: one lets go, still In Progress' "$(st TASK-15)" 'In Progress'
A r1 unclaim TASK-15 >/dev/null 2>&1
check 'two holders: the last out puts back Done' "$(st TASK-15)" 'Done'
# A dead holder: the sweep puts back what its claim found.
up kkkk1010-0 19
as kkkk1010-0 r1 claim TASK-15 >/dev/null
rm "$HOME/.claude/sessions/19.json"
age kkkk1010-0 3
N r1 sweep >/dev/null 2>&1
check 'dead holder: the sweep puts back Done' "$(st TASK-15)" 'Done'
# A task never claimed from elsewhere still goes back to To Do.
backlog task create seventeen >/dev/null
N r1 claim TASK-17 >/dev/null
check 'unclaim of a To Do task: To Do' "$(N r1 unclaim TASK-17 2>/dev/null >/dev/null; st TASK-17)" 'To Do'
# reopen after a part close (others still held it): back on it; a later let-go is not a close.
backlog task create eighteen >/dev/null
A r1 claim TASK-18 >/dev/null
N r1 claim TASK-18 >/dev/null
A r1 close TASK-18 -r part >/dev/null 2>&1
check 'reopen after a part close: told' "$(A r1 reopen TASK-18 | cut -d';' -f1)" 'reopened TASK-18: back on it'
check 'reopen after a part close: off the done list' "$(ls "$C/closing" | grep -c TASK-18)" '0'
N r1 unclaim TASK-18 >/dev/null 2>&1
A r1 unclaim TASK-18 >/dev/null 2>&1
check 'reopen after a part close: both let go, To Do' "$(st TASK-18)" 'To Do'
# --help never acts; close refuses an unknown flag or a bare -r.
check 'close --help: usage' "$(N r1 close --help 2>&1 | head -1 | cut -c1-12)" 'peers status'
check 'close --help: nothing closed' "$(st TASK-16)" 'In Progress'
check 'claim -h: nothing claimed' "$(N r1 claim -h >/dev/null 2>&1; N r1 held | grep -c 'TASK-17')" '0'
check 'close -x: refused' "$(N r1 close -x 2>&1 | grep -c 'unknown flag -x')" '1'
check 'close -r with no reason: refused' "$(N r1 close -r 2>&1 | grep -c 'needs a reason')" '1'
check 'close refused: still In Progress' "$(st TASK-16)" 'In Progress'
check 'commit -m --help is a message, not a flag' "$(N r1 commit -m --help 2>&1 | grep -c 'peers status |')" '0'
# A repo with no commit yet: the first peers commit is the root commit.
mkdir -p "$T/r0" && (cd "$T/r0" && git init -q && echo "a first line that is long enough to count" >a)
N r0 take a >/dev/null
check 'commit in an empty repo: the root commit' "$(N r0 commit -m first 2>&1 | grep -c ' first (1 file)')" '1'
check 'commit in an empty repo: no parent' "$(git -C "$T/r0" rev-list --parents -1 HEAD | wc -w | tr -d ' ')" '1'
# notice: a broadcast every session sees in its notes, outside a repo too, keyed once per notice.
check 'notice: sent' "$(cd "$T" && PEERS_SESSION=aaaa1111-0 node "$peers" notice the board moved to Aerie | grep -c '^notice n')" '1'
check 'notice: a session with no task sees it' "$(cd "$T" && PEERS_SESSION=cccc3333-0 node "$peers" notes | grep -c 'peers notice from .*: the board moved to Aerie')" '1'
id=$(cd "$T" && PEERS_SESSION=cccc3333-0 node "$peers" notice --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].id))')
check 'notice: keyed for the told set' "$(cd "$T" && PEERS_SESSION=cccc3333-0 node "$peers" notes --json | grep -c "\"key\":\"notice:$id\"")" '1'
check 'notice rm' "$(cd "$T" && PEERS_SESSION=cccc3333-0 node "$peers" notice rm "$id")" 'removed 1'
check 'notice: gone from notes' "$(cd "$T" && PEERS_SESSION=cccc3333-0 node "$peers" notes)" 'no notes'
# PEERS_COORD set (scripts/smoke-coord-shadow.sh): the shadow store ends level with the files, and its rules agreed.
if [ -n "${PEERS_COORD:-}" ]; then
  flushed() { for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do r=$(A r1 coord flush); [ "$r" != busy ] && break; sleep 0.5; done; echo "$r"; }
  flushed >/dev/null; flushed >/dev/null
  check 'coord shadow: level with the files' "$(flushed | sed 's/^ok: [0-9]* ops, //')" '0 diffs'
  check 'coord shadow: takes and releases agree' "$(cat "$HOME/.claude/peers-run/coord-diff.jsonl" 2>/dev/null | grep -c '"kind":"take"\|"kind":"release"\|"kind":"lost"')" '0'
  grep -h '"kind":"take"\|"kind":"release"\|"kind":"lost"\|fixed' "$HOME/.claude/peers-run/coord-diff.jsonl" 2>/dev/null | sed 's/^/  diff /'
  echo "info coord shadow: $(cat "$HOME/.claude/peers-run/coord-diff.jsonl" 2>/dev/null | grep -c fixed) diffs fixed on the way"
fi
exit $fails
