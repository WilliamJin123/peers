#!/bin/sh
# peers check end to end: the real CLI on a throwaway HOME. The gate runs in place with this session's files in
# PEERS_FILES; a failure only in a peer's file does not fail the check; one in yours, or with no file named, does.
# PEERS_SLOT_RUNNER='["my-balancer","run"]' runs all of it with that `slotRunner`, and leaves out what only the pool has.
set -e
peers="$(cd "$(dirname "$0")/.." && pwd)/bin/peers.mjs"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
export HOME="$T/home" GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
unset CLAUDE_CODE_SESSION_ID BACKLOG_CWD
mkdir -p "$HOME/.claude/sessions" "$HOME/.claude/peers" "$T/r/src"
echo "{\"pid\":$$,\"sessionId\":\"aaaa1111-0\"}" >"$HOME/.claude/sessions/1.json"
echo "{\"pid\":$$,\"sessionId\":\"bbbb2222-0\"}" >"$HOME/.claude/sessions/2.json"
# The gate: prints the files it got, then fails with whatever $T/fail holds (a file:line mark, or nothing).
cat >"$T/gate.sh" <<G
printf 'files: %s\n' "\$(printf '%s' "\$PEERS_FILES" | tr '\n' ' ')"
[ -s "$T/fail" ] || exit 0
cat "$T/fail"; exit 1
G
runner="${PEERS_SLOT_RUNNER:+,\"slotRunner\":$PEERS_SLOT_RUNNER}"
echo "{\"check\":\"sh $T/gate.sh\"$runner}" >"$HOME/.claude/peers/config.json"
cd "$T/r" && git init -q && echo 'const first = the original line of a' >src/a.ts && echo 'const second = the original line of b' >src/b.ts && git add . && git commit -qm init
fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got [$2], want [$3]"; fails=$((fails + 1)); fi; }
A() { PEERS_SESSION=aaaa1111-0 node "$peers" "$@"; }
B() { PEERS_SESSION=bbbb2222-0 node "$peers" "$@"; }
echo 'const first = a line session A wrote' >src/a.ts && A take src/a.ts >/dev/null
echo 'const second = a line session B wrote' >src/b.ts && B take src/b.ts >/dev/null
check 'check: the gate gets your files, not the peer'"'"'s' "$(A check | grep '^files:')" 'files: src/a.ts'
: >"$T/fail"; A check >/dev/null; check 'check: a green gate passes' "$?" '0'
echo 'src/b.ts:1:7 lint/style error' >"$T/fail"
set +e
out=$(A check); rc=$?
check 'check: a failure only in the peer'"'"'s file passes' "$rc" '0'
check 'check: and names the owner' "$(echo "$out" | grep -c 'src/b.ts (cc-bbbb)')" '1'
echo '@x/pkg:typecheck: src/a.ts(1,7): error TS2305' >"$T/fail"; A check >/dev/null; check 'check: a failure in your file fails (tsc form, package path)' "$?" '1'
printf 'src/b.ts:1:7 x\nsrc/a.ts:1:1 y\n' >"$T/fail"; A check >/dev/null; check 'check: yours plus theirs fails' "$?" '1'
echo 'something broke' >"$T/fail"; A check >/dev/null; check 'check: a failure with no file named fails' "$?" '1'
echo 'src/c.ts:3:1 committed code' >"$T/fail"; A check >/dev/null; check 'check: a failure in committed code fails' "$?" '1'
set -e
check 'check: no worktree' "$(ls "$HOME/worktrees" 2>/dev/null | wc -l | tr -d ' ')" '0'
# Fast check: no gates.sh, no config check, a `gates` script. It runs `typecheck` and the test that imports
# your file, in a slot (PEERS_SLOT set inside); `full` runs `gates`.
echo "{\"checkSlots\":[\"$T/s1.lock\",\"$T/s2.lock\"]$runner}" >"$HOME/.claude/peers/config.json"
mkdir -p node_modules/.bin test
printf '#!/bin/sh\necho "vitest $*"\n' >node_modules/.bin/vitest && chmod +x node_modules/.bin/vitest
printf '#!/bin/sh\necho "pnpm $*"\necho "slot: $PEERS_SLOT"\n[ "$2" = vitest ] && echo "ran: $*"\n[ -s "%s/fail-$2" ] || exit 0\ncat "%s/fail-$2" >&2; exit 2\n' "$T" "$T" >"$T/pnpm" && chmod +x "$T/pnpm"
echo '{"scripts":{"gates":"echo FULL","typecheck":"echo TC"}}' >package.json
echo 'import { a } from "../src/a.js"' >test/a.test.ts && echo 'import { b } from "../src/b.js"' >test/b.test.ts
git add package.json test && git commit -qm tests
out=$(PATH="$T:$PATH" A check)
check 'fast check: typecheck runs' "$(echo "$out" | grep -c '^pnpm -s typecheck')" '1'
check 'fast check: only the test that imports your file' "$(echo "$out" | grep '^ran:')" 'ran: -s vitest run test/a.test.ts'
check 'fast check: it ran in one slot' "$(echo "$out" | grep -m1 '^slot:')" 'slot: 1'
check 'fast check: inside a slot it takes no second one' "$(PEERS_SLOT=outer PATH="$T:$PATH" A check | grep '^slot:' | sort -u)" 'slot: outer'
# Each step runs, whatever the one before it did, and each failed step is judged alone.
set +e
fast() { out=$(PATH="$T:$PATH" A check 2>&1); rc=$?; }
echo 'src/b.ts(1,7): error TS2305' >"$T/fail-typecheck"; fast
check 'fast check: a typecheck that fails in a peer'"'"'s file does not stop the tests' "$(echo "$out" | grep '^ran:')" 'ran: -s vitest run test/a.test.ts'
check 'fast check: only the peer'"'"'s failure passes, and the step is named' "$rc $(echo "$out" | grep '^peers check: did not pass')" '0 peers check: did not pass: typecheck (exit 2)'
echo 'something broke' >"$T/fail-vitest"; fast
check 'fast check: tests that fail with no file named are not the peer'"'"'s failure' "$rc $(echo "$out" | grep '^peers check: did not pass')" '1 peers check: did not pass: typecheck (exit 2), tests that import your files (1) (exit 2)'
echo 'src/a.ts:1:1 y' >"$T/fail-vitest"; fast; check 'fast check: theirs, then yours, fails' "$rc" '1'
echo 'src/b.ts:1:1 y' >"$T/fail-vitest"; fast; check 'fast check: every step fails in the peer'"'"'s file: passes' "$rc" '0'
rm -f "$T/fail-vitest"; sed 's/^echo "pnpm/[ "$2" = vitest ] \&\& kill -9 $PPID; &/' "$T/pnpm" >"$T/pnpm2" && cp "$T/pnpm" "$T/pnpm1" && cat "$T/pnpm2" >"$T/pnpm"; fast
check 'fast check: a check killed in a step does not pass' "$([ "$rc" -ne 0 ] && echo red) $(echo "$out" | grep '^peers check: did not pass')" 'red peers check: did not pass: typecheck (exit 2), tests that import your files (1) (did not finish)'
cat "$T/pnpm1" >"$T/pnpm"; rm -f "$T/fail-typecheck"
set -e
check 'check full: the gates script' "$(PATH="$T:$PATH" A check full | grep -c '^pnpm -s gates')" '1'
# --status: the size, where it came from, and who holds a slot while a check runs
echo "{\"checkLock\":\"$T/p.lock\",\"checkSlots\":3$runner}" >"$HOME/.claude/peers/config.json"
if [ -z "$PEERS_SLOT_RUNNER" ]; then
check 'slot --status: size from config' "$(A slot --status --json | grep -o '"slots":3,"from":"config checkSlots"')" '"slots":3,"from":"config checkSlots"'
held=$(A slot -- "node $peers slot --status --json")
check 'slot --status: a running check holds one slot' "$(echo "$held" | grep -o '"held":1')" '"held":1'
check 'slot --status: the holder is named' "$(echo "$held" | grep -c '"by":"[0-9][0-9]:[0-9][0-9]:[0-9][0-9] [^"]*: node')" '1'
fi
mkdir -p sub; check 'slot: runs in the folder it was called from' "$(cd sub && A slot -- 'basename "$PWD"')" 'sub'
check 'slot: runs outside a git repo' "$(cd "$T" && A slot -- 'echo ran')" 'ran'
check 'slot: the note goes when the check ends' "$(ls "$T"/p*.who 2>/dev/null | wc -l | tr -d ' ')" '0'
[ "$fails" = 0 ] && echo "all ok" || { echo "$fails failed"; exit 1; }
