#!/bin/sh
# peers git shim (`peers shim --install` puts it first on PATH as `git`). A risky subcommand in an agent session
# asks peers first, with git's real cwd and expanded args; exit 3 = blocked. Anything else runs git at once.
GUARD='@GUARD@'
real=
IFS_OLD=$IFS; IFS=:
for d in $PATH; do
  [ -x "${d:-.}/git" ] || continue
  [ "${d:-.}/git" -ef "$0" ] && continue # this shim, by any spelling
  case ":$PEERS_SHIMS:" in *":${d:-.}/git:"*) continue ;; esac # a shim that already ran: two on PATH call each other forever
  real="${d:-.}/git"; break
done
IFS=$IFS_OLD
[ -n "$real" ] || { echo "peers git shim: no other git on PATH" >&2; exit 127; }
if [ -z "$PEERS_SHIM_OFF" ]; then
  sub=; skip=
  for a in "$@"; do
    if [ -n "$skip" ]; then skip=; continue; fi
    case $a in
      -C|-c|--git-dir|--work-tree|--namespace|--exec-path|--super-prefix|--config-env) skip=1 ;;
      -*) ;;
      *) sub=$a; break ;;
    esac
  done
  case $sub in
    add|commit|stash|reset|checkout|restore|clean|switch|rm)
      node "$GUARD" -- "$@"
      [ $? -eq 3 ] && exit 1 ;;
  esac
fi
# git's own children (hooks, editors) skip the shim: their git is part of this one
PEERS_SHIMS="$PEERS_SHIMS:$0" PEERS_SHIM_OFF=1 exec "$real" "$@"
