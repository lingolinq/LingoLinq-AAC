#!/usr/bin/env bash
#
# freshness-nudge-test.sh - proves .claude/hooks/freshness-nudge.sh nudges when it should,
# stays silent when it should, and never blocks.
#
# The hook is a non-blocking PreToolUse hook on Edit|Write|MultiEdit. When an edit touches a
# version file (Gemfile, *.gemspec, package.json, .tool-versions, .nvmrc, .ruby-version,
# Dockerfile*), a GitHub Actions workflow (.github/workflows/*.yml), or adds a model ID, it
# prints hookSpecificOutput.additionalContext asking the agent to check current docs. It must
# never print a permissionDecision and must always exit 0.
#
# Every case feeds the hook's real stdin contract. Nothing here edits a file.
#
# Usage: scripts/tests/freshness-nudge-test.sh
# Exit codes: 0 = every case behaved; 1 = a case mismatched.

set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOK="$REPO_ROOT/.claude/hooks/freshness-nudge.sh"
export CLAUDE_PROJECT_DIR="$REPO_ROOT"

fails=0
total=0

# run_case <NUDGE|SILENT> <label> <payload json>
run_case() {
  local expect="$1" label="$2" payload="$3" out code verdict
  total=$((total + 1))
  out=$(printf '%s' "$payload" | bash "$HOOK" 2>&1)
  code=$?
  if [ "$code" -ne 0 ]; then
    printf '  FAIL exit %s (hook must always exit 0) %s\n' "$code" "$label"
    fails=$((fails + 1))
    return
  fi
  if printf '%s' "$out" | grep -q 'permissionDecision'; then
    printf '  FAIL output carries permissionDecision %s\n' "$label"
    fails=$((fails + 1))
    return
  fi
  if [ -z "$out" ]; then
    verdict=SILENT
  elif printf '%s' "$out" | ruby -rjson -e '
      o = JSON.parse($stdin.read)
      h = o["hookSpecificOutput"] || {}
      ok = h["hookEventName"] == "PreToolUse" &&
           h["additionalContext"].to_s.include?("official docs") &&
           o.keys == ["hookSpecificOutput"] &&
           h.keys.sort == ["additionalContext", "hookEventName"]
      exit(ok ? 0 : 1)' 2>/dev/null; then
    verdict=NUDGE
  else
    verdict="BADOUTPUT"
  fi
  if [ "$verdict" = "$expect" ]; then
    printf '  ok   %-6s %s\n' "$verdict" "$label"
  else
    printf '  FAIL %-9s (expected %s) %s\n' "$verdict" "$expect" "$label"
    [ "$verdict" = "BADOUTPUT" ] && printf '       output: %s\n' "$out"
    fails=$((fails + 1))
  fi
}

edit() { printf '{"tool_name":"Edit","tool_input":{"file_path":"%s","old_string":"a","new_string":"%s"}}' "$1" "$2"; }
write() { printf '{"tool_name":"Write","tool_input":{"file_path":"%s","content":"%s"}}' "$1" "$2"; }

echo "== hook exists and parses =="
total=$((total + 1))
if [ -f "$HOOK" ] && bash -n "$HOOK"; then
  echo "  ok   bash -n .claude/hooks/freshness-nudge.sh"
else
  echo "  FAIL .claude/hooks/freshness-nudge.sh missing or does not parse"
  fails=$((fails + 1))
fi

echo "== version and workflow files nudge =="
run_case NUDGE  "Edit Gemfile"                      "$(edit "$REPO_ROOT/Gemfile" "gem 'rails', '7.2.3'")"
run_case NUDGE  "Edit app/frontend/package.json"    "$(edit "$REPO_ROOT/app/frontend/package.json" "1.0.0")"
run_case NUDGE  "Edit lingolinq.gemspec"            "$(edit "$REPO_ROOT/lingolinq.gemspec" "x")"
run_case NUDGE  "Write .nvmrc"                      "$(write "$REPO_ROOT/.nvmrc" "22")"
run_case NUDGE  "Write .ruby-version"               "$(write "$REPO_ROOT/.ruby-version" "3.4.13")"
run_case NUDGE  "Write .tool-versions"              "$(write "$REPO_ROOT/.tool-versions" "nodejs 22")"
run_case NUDGE  "Edit Dockerfile"                   "$(edit "$REPO_ROOT/Dockerfile" "FROM ruby")"
run_case NUDGE  "Edit Dockerfile.worker"            "$(edit "$REPO_ROOT/Dockerfile.worker" "FROM ruby")"
run_case NUDGE  "Edit .github/workflows/ci.yml"     "$(edit "$REPO_ROOT/.github/workflows/ci.yml" "uses: actions/checkout@v4")"
run_case NUDGE  "Edit relative workflow path"       "$(edit ".github/workflows/deploy.yml" "x")"

echo "== model IDs in new text nudge =="
run_case NUDGE  "Edit lib/ai_client.rb, claude-haiku-4-5"     "$(edit "$REPO_ROOT/lib/ai_client.rb" "us.anthropic.claude-haiku-4-5-20251001-v1:0")"
run_case NUDGE  "Write doc, claude-opus-4-7"                  "$(write "$REPO_ROOT/docs/x.md" "model claude-opus-4-7")"
run_case NUDGE  "Edit doc, gpt-6.1-sol"                       "$(edit "$REPO_ROOT/docs/x.md" "gpt-6.1-sol")"
run_case NUDGE  "Edit doc, gemini-2.5-flash"                  "$(edit "$REPO_ROOT/docs/x.md" "gemini-2.5-flash")"
run_case NUDGE  "MultiEdit, model ID in second edit"          '{"tool_name":"MultiEdit","tool_input":{"file_path":"docs/x.md","edits":[{"old_string":"a","new_string":"b"},{"old_string":"c","new_string":"claude-sonnet-4-6"}]}}'

echo "== everything else stays silent =="
run_case SILENT "Edit README.md"                              "$(edit "$REPO_ROOT/README.md" "Some prose.")"
run_case SILENT "Edit Gemfile.lock (not on the list)"         "$(edit "$REPO_ROOT/Gemfile.lock" "rails (7.2.3)")"
run_case SILENT "Edit non-workflow yml"                       "$(edit "$REPO_ROOT/config/locales/en.yml" "x")"
run_case SILENT "Edit doc naming claude-code"                 "$(edit "$REPO_ROOT/docs/x.md" "see claude-code and claude-senior-dev")"
run_case SILENT "Edit doc naming gemini-baa-annual"           "$(edit "$REPO_ROOT/docs/x.md" "gemini-baa-annual and gpt-codex-connector")"
run_case SILENT "Bash tool (not matched)"                     '{"tool_name":"Bash","tool_input":{"command":"cat Gemfile"}}'
run_case SILENT "Malformed JSON"                              'not json'
run_case SILENT "Empty stdin"                                 ''

echo
if [ "$fails" -eq 0 ]; then
  echo "PASS: $total cases"
  exit 0
fi
echo "FAIL: $fails of $total cases"
exit 1
