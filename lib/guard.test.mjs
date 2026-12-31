// node lib/guard.test.mjs
import { readOnly, resetTo, scan } from './guard.mjs'

const W = null // whole tree
const cases = [
  // the repo gate on the shared tree
  ['./scripts/gates.sh changed', 'gate', W],
  ['bash scripts/gates.sh ui', 'gate', W],
  ['pnpm gates', 'gate', W],
  ['pnpm -s gates:changed', 'gate', W],
  // staging
  ['git add -A', 'stage', W],
  ['git add -Av', 'stage', W],
  ['git add -u', 'stage', W],
  ['git add -A -- guides/a.md', 'stage', ['guides/a.md']],
  ['git add -A guides/a.md', 'stage', ['guides/a.md']],
  ['git add -u -- .', 'stage', ['.']],
  ['git add --pathspec-from-file=list.txt', 'stage', W],
  ['cd x && git add . && git commit -m x', 'stage', ['.']],
  ['git commit -am "x"', 'stage', W],
  ['git -C /r commit -a', 'stage', W],
  // global options that take the next word
  ...['--git-dir /r/.git', '--git-dir=/r/.git', '--work-tree /r', '--namespace n', '--super-prefix p/', '--config-env a.b=C', '--attr-source HEAD', '-c a.b=c', '--git-dir /r/.git --work-tree /r -c a=b'].map(o => [`git ${o} add -A`, 'stage', W]),
  ['git --exec-path=/x add -A', 'stage', W],
  ['git --git-dir add status', null],
  ['git add -- a.ts b.ts', 'stage', ['a.ts', 'b.ts']],
  ['git add src', 'stage', ['src']],
  ['git commit -m "msg"', null],
  ['git commit --only -m x -- a', 'stage', ['a']],
  // quoted literal paths (backlog file names have spaces)
  ['git add -- "backlog/tasks/wa-1 - A b.md" && git commit -m "x: y" -- "backlog/tasks/wa-1 - A b.md"', 'stage', ['backlog/tasks/wa-1 - A b.md']],
  ["git commit -m x -- 'a b.md' c.md", 'stage', ['a b.md', 'c.md']],
  ['git add -- "$F"', 'stage', W],
  ['cd "/r/x y" && git add -- a', 'stage', ['a']],
  ['git status; git add -A', 'stage', W],
  ['git add -n -A', null],
  ['git rm -rn src', null],
  ['git commit --dry-run -a', null],
  // stdin formatters write no file
  ['printf "x" | pnpm biome check --write --stdin-file-path=src/a.ts', null],
  ['prettier --write --stdin-filepath a.ts', null],
  ['eslint --fix --stdin < a.ts', null],
  // discards
  ['git stash', 'discard', W],
  ['git stash push -m "wip"', 'discard', W],
  ['git stash -u', 'discard', W],
  // an autostash takes every session's open files: only where one is asked for, and only where git starts one
  ...['merge main', 'rebase main', 'pull', 'pull --rebase'].map(c => [`git ${c}`, null]),
  ...['merge --autostash main', 'rebase --autostash main', 'pull --rebase --autostash', '-c rebase.autoStash=true rebase main', '-c REBASE.autostash pull --rebase', '-c merge.autoStash=1 merge main'].map(c => [`git ${c}`, 'autostash', W]),
  ...['rebase --autostash --no-autostash main', '-c rebase.autoStash=true rebase --no-autostash main', '-c rebase.autoStash=false rebase main', '-c rebase.autoStash=true rebase --continue', '-c rebase.autoStash=true status', 'rebase --autosquash main'].map(c => [`git ${c}`, null]),
  ['git stash list', null],
  ['git stash pop', null],
  ['git stash push -- a.ts', 'discard', ['a.ts']],
  ['git reset --hard', 'discard', W],
  ['git reset --hard origin/main', 'discard', W],
  ['git reset HEAD~1', null],
  ['git checkout -- .', 'discard', ['.']],
  ['git checkout .', 'discard', ['.']],
  ['git checkout -- src/a.ts', 'discard', ['src/a.ts']],
  ['git checkout main', 'discard', ['main']],
  ['git checkout -b feat', null],
  ['git checkout -f main', 'discard', W],
  ['git restore .', 'discard', ['.']],
  ['git restore --staged a.ts', null],
  ['git restore --source HEAD~2 a.ts', 'discard', ['a.ts']],
  ['git clean -fd', 'discard', W],
  ['git clean -n', null],
  ['git switch main', 'switch', W],
  ['git switch -c feat', null],
  ['git rm -r src/old', 'discard', ['src/old']],
  // formatters
  ['pnpm biome check --write .', 'format', ['.']],
  ['pnpm -s biome check --write', 'format', W],
  ['npx biome format --write src', 'format', ['src']],
  ['pnpm biome check --write src/a.ts', 'format', ['src/a.ts']],
  ['pnpm biome check --write $(peers files)', 'format', []],
  ['pnpm biome check .', null],
  ['pnpm lint:fix', 'format', W],
  ['pnpm -s run lint:fix', 'format', W],
  ['npm run format', 'format', W],
  ['pnpm lint', null],
  ['./node_modules/.bin/prettier -w "src/**/*.ts"', 'format', W],
  ['eslint --fix src/a.ts', 'format', ['src/a.ts']],
  ['ruff format', 'format', W],
  ['ruff format --check', null],
  ['cargo fmt', 'format', W],
  // prose
  ['echo "git reset --hard"', null],
  ["echo 'git stash'", null],
  ['python3 - <<EOF\ngit reset --hard\nEOF', null],
  ['peers commit -m "git add -A"', null],
  ['git log --oneline -5', null],
  ['grep -rn "git checkout" .', null],
  // redirects and comments are not paths
  ['git add -A 2>&1', 'stage', W],
  ['git add -u 2>&1 | tail -3', 'stage', W],
  ['git add -A &>/dev/null', 'stage', W],
  ['git add -A </dev/null', 'stage', W],
  ['2>/dev/null git add -A', 'stage', W],
  ['git add -A > "$LOG"', 'stage', W],
  ['git clean -fd 2>&1', 'discard', W],
  ['git stash>/dev/null', 'discard', W],
  ['git reset --hard>/dev/null 2>&1', 'discard', W],
  ['git add -A # note', 'stage', W],
  ['git add -- a.ts 2>&1 # mine', 'stage', ['a.ts']],
  ['git add -- a#b.ts', 'stage', ['a#b.ts']],
  ['git add -- "#a.ts" "b > c"', 'stage', ['#a.ts', 'b > c']],
  ['git status 2>&1 # then git stash', null],
  ['ls # old habit (git stash) was dropped', null],
  ['git add \\\n  -A', 'stage', W],
  ['black -q - < a.py', null],
  ['rustfmt < a.rs > b.rs', null],
  ['prettier --write . </dev/null', 'format', ['.']],
  // an apostrophe in a comment opens no quote
  ["# don't keep local edits\ngit reset --hard\necho 'done'", 'discard', W],
  ["ls # it's fine\ngit stash # isn't it", 'discard', W],
  ["echo don\\'t; git stash; echo \\'", 'discard', W],
  ["cat > f <<'EOF'\n# don't\nEOF\ngit stash", 'discard', W],
  ["cat <<'EOF' > f && git reset --hard\nhi\nEOF", 'discard', W],
  // commit paths with no `--`
  ['git commit mine.txt peer.txt -m wip', 'stage', ['mine.txt', 'peer.txt']],
  ['git commit . -m wip', 'stage', ['.']],
  ['git commit -m wip peer.txt', 'stage', ['peer.txt']],
  ['git commit -i peer.txt -m wip', 'stage', ['peer.txt']],
  ['git commit -m wip a.txt -- b.txt', 'stage', ['a.txt', 'b.txt']],
  ['git commit -qam "x"', 'stage', W],
  ['git commit -m x $(peers files)', 'stage', []],
  ['git commit -mdata', null],
  ['git commit -qm "a b"', null],
  ['git commit -sm msg -m "more" 2>&1 | tail -2', null],
  ['git commit -F msg.txt', null],
  ['git commit -F - <<EOF\nadd . and -a\nEOF', null],
  ['git commit --amend --no-edit', null],
  ['git commit --amend -C HEAD --date now --author "A <a@b.c>"', null],
  ['git commit --fixup HEAD~1 --trailer "Ticket: x"', null],
  ['git commit -S -uno --cleanup verbatim -t tpl -m x', null],
  ['git commit -m "$(cat <<\'EOF\'\nfix: don\'t\n\nCo-Authored-By: x <y@z>\nEOF\n)"', null],
  ['git commit --message="$(cat msg.txt)"', null],
  ['git commit --date="$(date)" -m x', null],
  ['git commit -m "in $(basename "$PWD" .) now"', null],
  ["git commit -m 'it'\"'\"'s '\"$(date)\"", null],
  ["git commit -m $'it\\'s . done'", null],
  ['git commit -m "a \\\nb" \\\n  --no-verify', null],
  ['git commit -m "say \\"git add .\\" twice"', null],
  // clean: the value of -e is not a path
  ['git clean -fde node_modules', 'discard', W],
  ['git clean -fd -e node_modules src', 'discard', ['src']],
  ['git clean -fd -- src', 'discard', ['src']],
  ['git clean -fdn', null],
  ['git clean -d', null],
  // shell words, timeout and `bash -c` before the command
  ['if true; then git reset --hard; fi', 'discard', W],
  ['if ! git stash; then echo no; fi', 'discard', W],
  ['{ git stash; }', 'discard', W],
  ['if true; then git commit -am "$(cat msg)"; fi', 'stage', W],
  ['for i in 1 2; do git add -A; done', 'stage', W],
  ['timeout 60 git reset --hard', 'discard', W],
  ['timeout -k 5 60 git stash list', null],
  ['bash -c "git reset --hard"', 'discard', W],
  ["sh -c 'git add -- a.ts'", 'stage', ['a.ts']],
  ['bash -c "echo git stash"', null],
  ['for f in a b; do git add "$f"; done', null],
  ['for f in a b; do biome check --write "$f"; done', null],
  ["bash -c 'cd \"$1\" && git add -A' _ /tmp/x", null],
  ['bash build.sh -c "git stash"', null],
]
let bad = 0
for (const [cmd, rule, targets] of cases) {
  const h = scan(cmd)[0] ?? null
  const ok = rule === null ? h === null : h?.rule === rule && JSON.stringify(h.targets) === JSON.stringify(targets)
  if (!ok) bad++
  console.log(ok ? 'ok ' : 'BAD', JSON.stringify(cmd).slice(0, 52).padEnd(52), ok ? '' : JSON.stringify(h))
}
// readOnly: true only when no program can write a work-tree file
const ro = [
  ['git fetch -q origin && git log --oneline -5 && git show origin/main:a.ts && git ls-tree HEAD && git status', true],
  ['gh run view 123 --log-failed | tail -50', true],
  ['cd wren && rg -n foo src | head 2>&1', true],
  ['peers diff --who a.ts', true],
  ['x=$(git rev-parse HEAD) && echo $x', true],
  ["sed -n '1,20p' a.ts", true],
  ['echo "a > b"', true],
  ['', false],
  ['ls > out.txt', false],
  ['git log >> log.txt', false],
  ['sed -i "" s/a/b/ a.ts', false],
  ['find . -name x -delete', false],
  ['gh run download 1', false],
  ['git checkout main', false],
  ['pnpm -s gates', false],
  ['peers commit -m x', false],
  ['cat a | tee b', false],
  ['echo `touch x`', false],
  ["ls # don't\nrm x\necho 'done'", false],
  ['cat <<EOF > out.txt\nhi\nEOF', false],
  ['ls # a > b', true],
]
for (const [cmd, want] of ro) {
  const ok = readOnly(cmd) === want
  if (!ok) bad++
  console.log(ok ? 'ok ' : 'BAD', 'ro', JSON.stringify(cmd).slice(0, 48))
}
// cwd after `cd`: names set in the command expand, `$(mktemp)` is a fresh dir, an unknown name stays blind ($).
const cwds = [
  ['cd /s/hooktest; git init; git add -A', '/s/hooktest'],
  ['SP=/s/pad; cd "$SP/hooktest" && git add -A', '/s/pad/hooktest'],
  ['export SP=/s/pad; cd ${SP}/x && git add -A', '/s/pad/x'],
  ['D=$(mktemp -d); cd $D && git init && git add -A', '/__peers_mktemp__'],
  ['cd "$(mktemp -d)/w" && git add -A', '/__peers_mktemp__/w'],
  ['cd $HOME/x && git add -A', '~/x'],
  ["SP=/a; cd '$SP' && git add -A", '$SP'],
  ['cd "$UNSET/x" && git add -A', '$UNSET/x'],
  ['D="$(pwd)"; cd $D && git add -A', '$D'],
  ['cd /s/x 2>/dev/null && git add -A', '/s/x'],
  ['bash -c "cd /s/x && git add -A"', '/s/x'],
  ["cd /s/x && bash -c 'git add -A'", '/s/x'],
]
for (const [cmd, want] of cwds) {
  const h = scan(cmd)[0]
  const ok = h?.rule === 'stage' && h.cwd === want
  if (!ok) bad++
  console.log(ok ? 'ok ' : 'BAD', 'cwd', JSON.stringify(cmd).slice(0, 48), ok ? '' : JSON.stringify(h))
}
// a reset's target, past the global options
for (const [cmd, want] of [['-c a=b reset HEAD~1', 'HEAD~1'], ['--git-dir /r/.git reset HEAD~1', 'HEAD~1'], ['-C reset status x', null], ['log reset', null]]) {
  const ok = resetTo(cmd.split(' ')) === want
  if (!ok) bad++
  console.log(ok ? 'ok ' : 'BAD', 'resetTo', cmd)
}
// blind git hits: left to the git shim when it is on
const blinds = [
  ['git add -A', false],
  ['git add -- "$F"', true],
  ['git -C "$R" add -A', true],
  ['git add -- src/*.ts', true],
  ['git checkout -- a.ts', false],
]
for (const [cmd, want] of blinds) {
  const ok = scan(cmd)[0]?.blind === want
  if (!ok) bad++
  console.log(ok ? 'ok ' : 'BAD', 'blind', JSON.stringify(cmd))
}
console.log(bad ? `${bad} failed` : `${cases.length + ro.length + cwds.length + blinds.length} passed`)
process.exit(bad ? 1 : 0)
