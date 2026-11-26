#!/usr/bin/env bash
# Drive a real Pi TUI in an isolated profile against a throwaway fixture project, run the scripted
# bash/write/edit session and save terminal captures plus PNG screenshots.
#
# Usage: verify/run.sh <scenario> <mode> [cleanUi-json]
#   RELOAD_TO=<cleanUi-json>: after the resumed screen, write this config, change a fixture file, run /reload,
#   and capture "reloaded" (after the Git poll had time to run).
#   mode: native     no UI extensions (Pi defaults)
#         baseline   the extensions listed in OLD_UI (space-separated paths) loaded with -e
#         local      pi install <this repo>
#         git        pi install git:git://localhost/... from a local git daemon serving committed HEAD
# Output goes to $OUT/<scenario>; without OUT a fresh /tmp/pcu.XXXXXX is made. Paths there are generic on
# purpose: the native footer and startup lines print the working directory. tmux runs on its own socket
# ($PCU_SOCKET, default pcu-<pid>), so other tmux servers are never touched.
set -euo pipefail

scenario=$1 mode=$2 clean_ui=${3:-}
repo=$(cd "$(dirname "$0")/.." && pwd)
OUT=${OUT:-$(mktemp -d /tmp/pcu.XXXXXX)}
out=$OUT/$scenario
pi_bin=${PI_BIN:-pi}
chrome=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
socket=${PCU_SOCKET:-pcu-$$}
tmux_cmd=(tmux -L "$socket" -f "$(dirname "$0")/tmux.conf")
session=pcu-$scenario

rm -rf "$out"
mkdir -p "$out/agent" "$out/demo-project/src"
export PI_CODING_AGENT_DIR=$out/agent

# Fixture project: one committed file, one uncommitted change, so the footer has Git state to show.
(
  cd "$out/demo-project"
  git init -q -b main
  printf 'export function greet(name: string): string {\n  return `Hello, ${name}!`;\n}\n' > src/greet.ts
  printf '# demo-project\n' > README.md
  git add . && git -c user.name=demo -c user.email=demo@example.invalid commit -qm init
  printf '# demo-project\n\nA fixture.\n' > README.md
)

settings='{"theme":"dark","quietStartup":true,"collapseChangelog":true'
[ -n "$clean_ui" ] && settings+=",\"cleanUi\":$clean_ui"
printf '%s}\n' "$settings" > "$out/agent/settings.json"

extensions=(-e "$repo/verify/scripted-provider.ts")
case $mode in
  native) ;;
  baseline) for path in ${OLD_UI:?set OLD_UI to the old extension paths}; do extensions+=(-e "$path"); done ;;
  local) "$pi_bin" install "$repo" > "$out/install.log" 2>&1 ;;
  git)
    # Pi installs git sources over http(s), ssh or git://, so serve a bare clone of HEAD from a local git daemon.
    git clone -q --bare "$repo" "$out/served/demo/pi-clean-ui.git"
    port=$((20000 + RANDOM % 20000))
    git daemon --base-path="$out/served" --export-all --listen=127.0.0.1 --port=$port --reuseaddr &
    daemon=$!
    sleep 1
    "$pi_bin" install "git:git://localhost:$port/demo/pi-clean-ui.git" > "$out/install.log" 2>&1 || { kill $daemon; exit 1; }
    kill $daemon
    ;;
  *) echo "unknown mode $mode" >&2; exit 2 ;;
esac
cp "$out/agent/settings.json" "$out/settings.effective.json"

"${tmux_cmd[@]}" kill-session -t "$session" 2>/dev/null || true
launch() {
  "${tmux_cmd[@]}" new-session -d -s "$session" -x 120 -y 110 -c "$out/demo-project" \
    "env PI_CODING_AGENT_DIR=$out/agent COLORTERM=truecolor PI_TRUE_COLOR=1 $pi_bin ${extensions[*]} \
     --model scripted/demo-model --offline --no-mcp -ns -np -nc $* 2>> $out/stderr.log; sleep 600"
}
launch
wait_for() {
  for _ in $(seq 1 60); do
    "${tmux_cmd[@]}" capture-pane -t "$session" -p | grep -q -- "$1" && return 0
    sleep 0.5
  done
  echo "timeout waiting for: $1" >&2
  return 1
}
shot() {
  "${tmux_cmd[@]}" capture-pane -t "$session" -e -N -p > "$out/$1.ansi"
  "${tmux_cmd[@]}" capture-pane -t "$session" -p > "$out/$1.txt"
  node "$repo/verify/ansi-to-html.mjs" "$out/$1.ansi" "$out/$1.html" "$scenario · $1"
  "$chrome" --headless=new --disable-gpu --hide-scrollbars --window-size=1060,1990 \
    --screenshot="$out/$1.png" "file://$out/$1.html" > /dev/null 2>&1
}

wait_for "demo-model"
sleep 1
shot startup
"${tmux_cmd[@]}" send-keys -t "$session" "run the demo" Enter
wait_for "Done: ran bash"
sleep 1
shot collapsed
"${tmux_cmd[@]}" send-keys -t "$session" C-o
sleep 1
shot expanded
"${tmux_cmd[@]}" kill-session -t "$session"

# Restored rows are drawn before session_start; they must get the same display.
launch --continue
wait_for "Done: ran bash"
sleep 1
shot resumed

if [ -n "${RELOAD_TO:-}" ]; then
  node -e 'const fs=require("fs"),[f,c]=process.argv.slice(1),s=JSON.parse(fs.readFileSync(f));s.cleanUi=JSON.parse(c);fs.writeFileSync(f,JSON.stringify(s,null,2))' \
    "$out/agent/settings.json" "$RELOAD_TO"
  printf 'notes\n' > "$out/demo-project/notes.txt"
  "${tmux_cmd[@]}" send-keys -t "$session" "/reload" Enter
  sleep 8
  shot reloaded
fi
"${tmux_cmd[@]}" kill-session -t "$session"
[ -n "${PCU_SOCKET:-}" ] || "${tmux_cmd[@]}" kill-server 2>/dev/null || true

# What the tools actually did, independent of how they were drawn.
{
  echo "config.ts lines: $(wc -l < "$out/demo-project/src/config.ts" | tr -d ' ')"
  echo "greet.ts: $(tr '\n' ' ' < "$out/demo-project/src/greet.ts")"
  git -C "$out/demo-project" status --short | sed 's/^/git: /'
} > "$out/effects.txt"
cat "$out/effects.txt"
