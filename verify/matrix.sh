#!/usr/bin/env bash
# Run every scenario, then compare. OLD_UI must list the pre-package extensions for the baseline run.
set -u
cd "$(dirname "$0")"
tmux -L pcu kill-server 2>/dev/null
mkdir -p "${OUT:-/tmp/pcu}"
run() { ./run.sh "$@" > "${OUT:-/tmp/pcu}/$1.run.log" 2>&1 && echo "ran  $1" || echo "FAIL $1 (see ${OUT:-/tmp/pcu}/$1.run.log)"; }
run native native
run baseline baseline
run git-all git '{"bash":true,"editWrite":true}'
run local-all local '{"bash":true,"editWrite":true}'
run local-defaults local
run header-only local '{"editor":false,"footer":false}'
run editor-only local '{"header":false,"footer":false}'
run footer-only local '{"header":false,"editor":false}'
run bash-only local '{"header":false,"editor":false,"footer":false,"bash":true}'
run editwrite-only local '{"header":false,"editor":false,"footer":false,"editWrite":true}'
run all-off local '{"header":false,"editor":false,"footer":false,"bash":false,"editWrite":false}'
./compare.sh
