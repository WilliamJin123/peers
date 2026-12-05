#!/bin/sh
# A session whose mod Claude Code unloaded (WA-1584), end to end: the real CLI on a throwaway HOME.
# One live session (this shell), one down (a sleep: live pid, beat 10 min old, cwd above the repo).
# Its edit is in no ledger: status and doctor must name it, commit must leave its hunk out, its own CLI must warn it.
set -e
peers="$(cd "$(dirname "$0")/.." && pwd)/bin/peers.mjs"
T=$(cd "$(mktemp -d)" && pwd -P)
sleep 600 &
DOWN=$!
trap 'kill $DOWN 2>/dev/null; rm -rf "$T"' EXIT
export HOME="$T/home" GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
unset CLAUDE_CODE_SESSION_ID
R="$T/repo"
mkdir -p "$HOME/.claude/sessions" "$HOME/.claude/peers-mods" "$R"
R=$(cd "$R" && pwd -P)
cd "$R" && git init -q
i=1
while [ $i -le 20 ]; do echo "line number $i of the base file" >>f; i=$((i + 1)); done
git add f && git commit -qm init
now=$(node -p 'Date.now()')
old=$((now - 600000))
echo "{\"pid\":$$,\"sessionId\":\"mmmm1111-0\",\"cwd\":\"$R\"}" >"$HOME/.claude/sessions/$$.json"
echo "{\"pid\":$DOWN,\"sessionId\":\"dddd2222-0\",\"cwd\":\"$T\",\"name\":\"app sys\",\"nameSource\":\"user\",\"startedAt\":$old}" >"$HOME/.claude/sessions/$DOWN.json"
beat() { echo "{\"pid\":$DOWN,\"session\":\"dddd2222-0\",\"version\":\"0.55.0\",\"at\":$old,\"beat\":$1}" >"$HOME/.claude/peers-mods/$DOWN.json"; }
beat $old
# Line 2 is ours (the ledger says so); line 18 the down session wrote (no ledger).
sed -i.bak -e 's/^line number 2 of.*/mine: a line the live session wrote/' -e 's/^line number 18 of.*/down: a line the unloaded session wrote/' f && rm f.bak
L="$HOME/.claude/peers/$(node -p "encodeURIComponent('$R')")"
mkdir -p "$L"
echo "{\"v\":1,\"session\":\"mmmm1111-0\",\"root\":\"$R\",\"started\":$now,\"updated\":$now,\"files\":{\"f\":{\"first\":$now,\"last\":$now,\"added\":[\"mine: a line the live session wrote\"],\"removed\":[\"line number 2 of the base file\"]}},\"commits\":[]}" >"$L/mmmm1111-0.json"

fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got [$2], want [$3]"; fails=$((fails + 1)); fi; }
M() { PEERS_SESSION=mmmm1111-0 node "$peers" "$@"; }

check 'status: names the down session' "$(M status 2>&1 | grep -c 'app sys has had no peers mod since')" '1'
check 'status --json: down' "$(M status --json | node -p 'JSON.parse(require("fs").readFileSync(0)).down.map(d => d.name).join()')" 'app sys'
check 'doctor: mods FAIL' "$(M doctor 2>&1 | grep -c '^FAIL mods: app sys')" '1'
check 'own CLI: the down session is told' "$(PEERS_SESSION=dddd2222-0 node "$peers" status 2>&1 | grep -c "this session's peers mod has been down")" '1'
check 'live session: not told' "$(M status 2>&1 | grep -c "this session's peers mod")" '0'
M commit -m 'mine only' >/dev/null 2>&1 || true
check 'commit: our line in' "$(git show HEAD:f | grep -c '^mine:')" '1'
check 'commit: the down hunk left out' "$(git show HEAD:f | grep -c '^down:')" '0'
check 'commit: the down hunk still in the tree' "$(grep -c '^down:' f)" '1'
beat "$(node -p 'Date.now()')"
check 'fresh beat: not down' "$(M status 2>&1 | grep -c 'has had no peers mod')" '0'
beat $old
kill $DOWN && wait $DOWN 2>/dev/null || true
check 'pid gone: not down' "$(M status 2>&1 | grep -c 'has had no peers mod')" '0'
exit $fails
