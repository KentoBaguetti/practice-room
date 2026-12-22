#!/bin/sh
set -eu

IFS= read -r mode
case "$mode" in
  structured)
    # Reserve fd 3 for the return value before Node starts. Even raw writes to
    # stdout by the solution belong with the console logs on stderr.
    exec node "${0%/*}/javascript-bootstrap.mjs" 3>&1 1>&2
    ;;
  stdio)
    # Each line is base64, including empty inputs. Give the solution a real
    # stdin file and run it as the main CommonJS module on the disposable tmpfs.
    IFS= read -r source
    IFS= read -r input
    directory=$(mktemp -d "${TMPDIR:-/tmp}/practice-room-js-XXXXXXXX")
    printf '%s' "$source" | base64 -d > "$directory/solution.cjs"
    printf '%s' "$input" | base64 -d > "$directory/input"
    exec node "$directory/solution.cjs" < "$directory/input"
    ;;
  *) exit 1 ;;
esac
