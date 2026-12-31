---
title: "Hunk attribution: line keys pick whose hunks go into a commit"
covers: [lib/lines.mjs, bin/peers.mjs]
verified: 4e5801a
---
## In one line

Each session records the line keys its edits added and removed. `peers commit` diffs each file against HEAD, scores every hunk by those keys, writes only its own hunks onto HEAD in a private index, and lands the commit with a compare-and-swap on HEAD.

## The pattern

Line-level provenance plus a partial commit (as `git add -p`, done by code). The commit is optimistic: build on a HEAD read, swap only if HEAD did not move (`git update-ref <ref> <new> <old>`). Reference: [git update-ref](https://git-scm.com/docs/git-update-ref), [git commit-tree](https://git-scm.com/docs/git-commit-tree).

## How it works here

1. **Line key.** `key()` in `lib/lines.mjs` trims the right side. A line under 4 characters, or with no letter or digit, has no key: a `}` or a blank line could be anyone's. Such a line, and one the file has twice, gets two marks (`nearOf()`, ledger field `near`): a hash with the keyed line above it, and one with the keyed line below. A line over 300 characters keys as its first 280 plus an FNV-1a hash of the whole.
2. **Record.** A tool edit records `editDelta()`: the whole lines the Edit changed (with `replace_all`, at every place), as keys added and removed. `merge()` keeps the last 2000 keys per list and file (`CAP`).
3. **Hold.** A peer holds a file while its recorded lines still differ from HEAD ([holding](../decisions/2026-10-29-held-while-lines-differ-from-head.md)). Only held files get split; while another session's mod is down, every file does.
4. **Split.** `split()` in `bin/peers.mjs` runs `git diff -U0 HEAD -- <file>` and scores each hunk with `owner()`. A plus line scores against added keys, a minus line against removed keys. A line no side or both sides hold by key goes by its marks; a mark at two places in the file, or on both sides, counts for neither.
5. **Verdict.** Any peer line: `theirs`, or `mixed` when ours are there too. Only our lines: `mine`. No recorded line: `none`. A hunk with none of our lines is never `mine`. A hunk ours by marks alone is `mine` only when every line of it is, else `none`.
6. **Build.** `buildTree()` reads HEAD into a private index (`GIT_INDEX_FILE=.git/peers-<session>.index`). `applyHunks()` lays the `mine` and `mixed` hunks onto HEAD's blob; the result goes in by `hash-object` and `update-index --cacheinfo`. A file no peer holds goes in whole by `git add -A`.
7. **Hook.** The repo's `pre-commit`, then `commit-msg`, runs on the private index. A hook that stages a fix changes the tree; a retry runs it again only for a new tree. A hook that fails while HEAD moved runs again on the new HEAD: `git diff --cached` had shown it the peer's commit.
8. **Swap.** `commit-tree` with HEAD as parent, then `update-ref HEAD <new> <old>`. HEAD moved: build again on the new HEAD, up to 5 retries.
9. **After.** `git reset -- <files>` syncs the shared index for those paths only. Committed keys leave the ledger; keys still in the diff stay.

## Edge cases

- **Mixed hunk.** It goes in whole, with a note. The peer's lines in it ride along.
- **No cut.** Binary, new, deleted or no final newline: the file goes whole, with a note naming the peer.
- **Blind peer.** A peer with no line data (an old mod, a mod that is down, or no distinctive line): every hunk without our lines is theirs.
- **None of ours.** A file we only brushed (a formatter) and a peer holds is skipped; `--whole` takes it.
- **Old edit.** An own edit over a day old (`STALE_MS`) stays out unless the command names the file. A long session forgets it across compactions.
- **Same key twice.** A diff counts copies, so one more `return null` is a change. Two sessions that add the same line both lose its key; its marks decide.
- **Merge in progress.** A file the merge brings in is refused: a commit on HEAD alone would lose the second parent. Other files go when named without it.
- **Unrecorded hunk.** A `none` hunk stays uncommitted and is named; `peers take <file>` or `--whole` takes it.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Hunk-scoped commits: private index, commit-tree, CAS on HEAD](../decisions/2026-10-26-hunk-scoped-commit-private-index.md)
- [Bash write attribution: mtime snapshots, then name, place, span](bash-write-attribution.md) (note)
<!-- /used-by -->
