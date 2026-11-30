#!/usr/bin/env bash
set -euo pipefail
umask 077
root=$(git rev-parse --show-toplevel)
cd "$root"
test "$(git rev-parse --is-shallow-repository)" = false
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
archive="$work/gitleaks.tar.gz"
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 120 \
  https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz -o "$archive"
printf '%s  %s\n' '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb' "$archive" | sha256sum --check --status
tar -xzf "$archive" -C "$work" gitleaks
scanner="$work/gitleaks"
"$scanner" version
touch "$work/empty-ignore"
# Do not publish raw scanner output, matching source lines or reports.
opts=(--config "$root/.gitleaks.toml" --gitleaks-ignore-path "$work/empty-ignore" --ignore-gitleaks-allow --redact=100 --no-banner --exit-code 17)
mkdir "$work/selftest" "$work/tree"
# Construct a harmless synthetic sample at runtime (never committed as a token).
printf '%s%s\n' 'sb_' 'secret_Q7x4J2z6V8p3N5w9Y1k0H4c8' > "$work/selftest/sample.txt"
set +e
"$scanner" dir "$work/selftest" "${opts[@]}" > "$work/selftest.log" 2>&1
status=$?
set -e
if [ "$status" -ne 17 ]; then echo 'Gitleaks self-test failed; scan is not trustworthy.' >&2; exit 1; fi
git archive HEAD | tar -xf - -C "$work/tree"
failed=0
scan(){
  local label="$1"; shift
  local rc=0
  "$scanner" "$@" "${opts[@]}" > "$work/scan.log" 2>&1 || rc=$?
  case "$rc" in
    0) printf '%s: no findings detected\n' "$label" ;;
    17) printf '%s: potential secret detected; inspect privately and revoke confirmed secrets\n' "$label" >&2; failed=1 ;;
    *) printf '%s: scanner error; do not treat as a pass\n' "$label" >&2; failed=1 ;;
  esac
}
scan 'Candidate tree' dir "$work/tree"
scan 'Reachable Git history (fetched refs and candidate HEAD)' git --log-opts='--all HEAD' "$root"
exit "$failed"
