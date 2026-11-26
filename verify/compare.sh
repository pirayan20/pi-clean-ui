#!/usr/bin/env bash
# Check the captures written by verify/run.sh for the scenario matrix in verify/matrix.sh.
set -uo pipefail
cd "${OUT:?set OUT to the matrix output directory}"
fail=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; fail=1; fi; }

# Screen text with run-specific numbers and paths removed.
norm() { sed -E 's#[^ ]*/demo-project#X/demo-project#g; s#R[0-9.]+k W[0-9.]+k CH[0-9.]+%#R W CH#; s/Took [0-9.]+s/Took Ns/; s/↓[0-9]+/↓N/' "$1"; }
# The chat between the prompt and the final answer: the tool rows.
tools() { awk '/run the demo/{f=1} f; /Done: ran bash/{exit}' "$1" | sed -E 's/Took [0-9.]+s/Took Ns/'; }
has() { grep -q -- "$2" "$1"; }

for shot in startup collapsed expanded resumed; do
  check "all switches off looks exactly like native ($shot)" "diff -q <(norm native/$shot.txt) <(norm all-off/$shot.txt) >/dev/null"
done
for shot in collapsed expanded resumed; do
  check "git install tool rows match the old UI, colours included ($shot)" "diff -q <(tools baseline/$shot.ansi) <(tools git-all/$shot.ansi) >/dev/null"
  check "local and git installs draw the same tool rows ($shot)" "diff -q <(tools local-all/$shot.ansi) <(tools git-all/$shot.ansi) >/dev/null"
  check "default settings keep Pi's tool rows ($shot)" "diff -q <(tools native/$shot.ansi) <(tools local-defaults/$shot.ansi) >/dev/null"
done
for s in native local-defaults header-only editor-only footer-only all-off editwrite-only; do
  check "$s: Pi's Bash rows" "! has $s/collapsed.txt 'middle visual rows hidden'"
done
for s in bash-only local-all git-all; do
  for shot in collapsed resumed; do check "$s: folded Bash rows ($shot)" "has $s/$shot.txt 'middle visual rows hidden'"; done
done
for s in native local-defaults bash-only all-off; do check "$s: Pi's edit rows" "! has $s/collapsed.txt BEFORE"; done
for s in editwrite-only local-all git-all; do
  for shot in collapsed resumed; do check "$s: before/after edit panel ($shot)" "has $s/$shot.txt BEFORE"; done
  check "$s: numbered write rows" "has $s/collapsed.txt '23 │ + export const option23'"
  check "$s: expanded write shows all 30 rows" "has $s/expanded.txt '30 │ + export const option30'"
done
check "banner only where header is on" "has header-only/startup.txt 'pi v' && ! has editor-only/startup.txt 'pi v' && ! has native/startup.txt 'pi v'"
check "editor frame only where editor is on" "has editor-only/collapsed.txt 'demo-model──Scripted' && ! has footer-only/collapsed.txt 'demo-model──Scripted'"
branch=$(printf '\xef\x90\x98') # Nerd Font branch icon used by the custom footer
check "custom footer only where footer is on" "has footer-only/collapsed.txt \"$branch main\" && ! has editor-only/collapsed.txt \"$branch\" && ! has header-only/collapsed.txt \"$branch\""
check "footer alone still names the model" "tail -3 footer-only/collapsed.txt | grep -q 'demo-model'"
# The old banner's own text lines (everything right of the pixel mark) must not appear in any candidate screen.
grep -E '^ +█' baseline/startup.txt | sed -E 's/^[ █]+//' | grep . > baseline-banner.txt
check "old banner text absent from candidate screens" "[ -s baseline-banner.txt ] && ! cat \$(ls -d */ | grep -v -e baseline -e native | sed 's#/\$#/*.txt#') | grep -F -q -f baseline-banner.txt"
for s in local-all git-all bash-only editwrite-only; do
  check "$s: tools changed the files exactly as without the package" "diff -q native/effects.txt $s/effects.txt >/dev/null"
done
for s in footer-only git-all local-defaults; do
  check "$s: footer shows Git flags at startup without any input" "grep -q '\[!\] 1Δ' $s/startup.txt"
done
check "reload-on: before /reload it looks like native" "! has reload-on/resumed.txt 'pi v' && ! has reload-on/resumed.txt 'middle visual rows hidden'"
check "reload-on: after /reload banner, folded Bash, edit panel and custom footer are live" "has reload-on/reloaded.txt 'pi v' && has reload-on/reloaded.txt 'middle visual rows hidden' && has reload-on/reloaded.txt BEFORE && has reload-on/reloaded.txt \"$branch main\""
check "reload-on: footer Git polling runs after /reload (file added just before it is counted)" "grep -q '4Δ' reload-on/reloaded.txt"
check "reload-off: after /reload every part is Pi's own" "! has reload-off/reloaded.txt 'pi v' && ! has reload-off/reloaded.txt 'middle visual rows hidden' && ! has reload-off/reloaded.txt BEFORE && ! has reload-off/reloaded.txt \"$branch\""
check "reload-off: tool rows after /reload match native, colours included" "diff -q <(tools native/resumed.ansi) <(tools reload-off/reloaded.ansi) >/dev/null"
check "no stderr from Pi in any run" "! cat */stderr.log | grep -q ."
exit $fail
