#!/bin/sh
# peers git shim (`peers shim --install` puts it first on PATH as `git`). A risky subcommand in an agent session
# asks peers first, with git's real cwd and expanded args; exit 3 = blocked. Anything else runs git at once.
GUARD='@GUARD@'
# the next git on PATH after this shim; one before it may be a wrapper that calls us (a loop)
real=; first=; past=
IFS_OLD=$IFS; IFS=:
for d in $PATH; do
  [ -x "${d:-.}/git" ] || continue
  if [ "${d:-.}/git" -ef "$0" ]; then past=1; continue; fi # this shim, by any spelling
  case ":$PEERS_SHIMS:" in *":${d:-.}/git:"*) continue ;; esac # a shim that already ran
  [ -n "$past" ] && { real="${d:-.}/git"; break; }
  [ -n "$first" ] || first="${d:-.}/git"
done
IFS=$IFS_OLD
real=${real:-$first} # run by a path not on PATH
[ -n "$real" ] || { echo "peers git shim: no other git on PATH" >&2; exit 127; }
if [ -z "$PEERS_SHIM_OFF" ]; then
  sub=; skip=
  for a in "$@"; do
    if [ -n "$skip" ]; then skip=; continue; fi
    case $a in
      -C|-c|--git-dir|--work-tree|--namespace|--super-prefix|--config-env|--attr-source) skip=1 ;;
      -*) ;;
      *) sub=$a; break ;;
    esac
  done
  case $sub in
    add|commit|stash|reset|checkout|restore|clean|switch|rm|merge|rebase|pull)
      node "$GUARD" -- "$@"
      [ $? -eq 3 ] && exit 1 ;;
  esac
fi
# git's own children (hooks, editors) skip the shim: their git is part of this one
PEERS_SHIMS="$PEERS_SHIMS:$0" PEERS_SHIM_OFF=1 exec "$real" "$@"
