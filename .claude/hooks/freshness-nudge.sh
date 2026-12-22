#!/usr/bin/env bash
#
# freshness-nudge.sh - non-blocking PreToolUse hook (Edit|Write|MultiEdit).
#
# When an edit touches a version file (Gemfile, *.gemspec, package.json, .tool-versions,
# .nvmrc, .ruby-version, Dockerfile*), a GitHub Actions workflow (.github/workflows/*.yml or
# *.yaml), or its new text holds a model ID (claude-opus-/sonnet-/haiku-/fable-/mythos-,
# gpt-<digit>, gemini-<digit>), print hookSpecificOutput.additionalContext asking the agent
# to check the current version in official docs. Everything else: print nothing.
#
# It never blocks: no permissionDecision, always exit 0, and any parse error or missing Ruby
# means silence, so the normal permission flow is untouched.
# Hook output format: https://code.claude.com/docs/en/hooks (PreToolUse, checked 2026-12-06).
# Test: scripts/tests/freshness-nudge-test.sh

command -v ruby >/dev/null 2>&1 || exit 0

ruby -rjson -e '
  begin
    input = JSON.parse($stdin.read)
  rescue StandardError
    exit 0
  end
  exit 0 unless input.is_a?(Hash)

  tool = input["tool_name"].to_s
  exit 0 unless %w[Edit Write MultiEdit].include?(tool)
  ti = input["tool_input"].is_a?(Hash) ? input["tool_input"] : {}

  path = ti["file_path"].to_s
  base = File.basename(path)
  texts =
    case tool
    when "Write" then [ti["content"]]
    when "Edit" then [ti["new_string"]]
    else Array(ti["edits"]).map { |e| e.is_a?(Hash) ? e["new_string"] : nil }
    end
  text = texts.compact.map(&:to_s).join("\n")

  version_file = %w[Gemfile package.json .tool-versions .nvmrc .ruby-version].include?(base) ||
                 base.end_with?(".gemspec") ||
                 base.start_with?("Dockerfile")
  workflow = path.match?(%r{(\A|/)\.github/workflows/[^/]+\.ya?ml\z})
  model_id = text.match?(/claude-(opus|sonnet|haiku|fable|mythos)-|gpt-[0-9]|gemini-[0-9]/)

  exit 0 unless version_file || workflow || model_id

  puts JSON.generate(
    "hookSpecificOutput" => {
      "hookEventName" => "PreToolUse",
      "additionalContext" => "You are changing a version, action or model ID. If you have not " \
                             "checked the current one in official docs this session, search " \
                             "now and cite the URL and date."
    }
  )
' 2>/dev/null
exit 0
