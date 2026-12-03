// node lib/guard.test.mjs
import { readOnly, scan } from './guard.mjs'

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
]
for (const [cmd, want] of cwds) {
  const h = scan(cmd)[0]
  const ok = h?.rule === 'stage' && h.cwd === want
  if (!ok) bad++
  console.log(ok ? 'ok ' : 'BAD', 'cwd', JSON.stringify(cmd).slice(0, 48), ok ? '' : JSON.stringify(h))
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
