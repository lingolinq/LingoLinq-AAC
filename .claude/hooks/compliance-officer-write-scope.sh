#!/usr/bin/env bash
# compliance-officer-write-scope.sh
#
# PreToolUse write-scope guard for the LingoLinq `compliance-officer` agent.
# Wired into that agent via its `hooks:` frontmatter so it is scoped to that
# agent only and never affects normal editing in the main session.
#
# Why it exists: the compliance-officer is "read-mostly" (plan section 6). Unlike
# the read-only finders (privacy/infra/api/dependency-auditor, which get the
# stricter audit-readonly-guard.sh and NO write tools at all), the officer DOES
# draft artifacts: the compliance calendar, the Posture Report, the Accessibility
# ACR, the AI Governance Memo, register hygiene notes. It must be able to Write/Edit
# those, but ONLY on the explicit allowlist below - never application code, never
# git state, never infrastructure, and never the findings register truth
# (FINDINGS.json / FINDINGS.md). This hook is that backstop.
#
# Where it may write (step A5): the compliance records live in the private
# lingolinq/compliance-records checkout named by LL_RECORDS_DIR, checked by
# scripts/records_root.rb. Writes are allowed only there, on the allowlist below, and
# only while that checkout is on a branch other than main (the resolver's --branch rule;
# uncommitted drafts are fine). The copies under audit-reports/ and docs/legal/ in this
# repo are frozen, so a write to them is denied, and when LL_RECORDS_DIR is missing or
# fails a check every write is denied: there is no fallback to this repo.
#
# Contract (Claude Code PreToolUse): reads a JSON event on stdin carrying
# `tool_name` and `tool_input`; emits an allow (exit 0, no output) or a structured
# deny. Pure stdlib Ruby (the repo already requires Ruby 3.4); no gems, no network.
#
# Read-only by construction: this script itself never writes anything.

RECORDS_ROOT_RB="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/scripts/records_root.rb"

# Every failure below denies: a hook that exits non-zero is a non-blocking error in Claude Code,
# so a crash would let the call through.
exec ruby -rjson -rpathname -e '
  def deny(reason)
    out = {
      "hookSpecificOutput" => {
        "hookEventName" => "PreToolUse",
        "permissionDecision" => "deny",
        "permissionDecisionReason" => reason
      }
    }
    puts JSON.generate(out)
    exit 0
  end

  # The resolver loads here, not with -r, so a missing or broken file denies instead of crashing.
  resolver_error = nil
  begin
    require ARGV.fetch(0)
  rescue ScriptError, StandardError => e
    resolver_error = e
  end

  # Hook input is JSON, which is UTF-8 whatever the locale says. Read in a C locale without this,
  # a non-ASCII path failed to parse, and an unparsed event used to fall through as allowed.
  raw = $stdin.read.force_encoding(Encoding::UTF_8)
  event = (JSON.parse(raw) rescue nil)
  deny("compliance-officer hook could not read the tool call, so it is blocked.") unless event.is_a?(Hash)
  tool = event["tool_name"].to_s
  input = event["tool_input"].is_a?(Hash) ? event["tool_input"] : {}

  proj = ENV["CLAUDE_PROJECT_DIR"].to_s
  proj = Dir.pwd if proj.empty?
  proj = File.expand_path(proj)
  proj_real = (File.realpath(proj) rescue nil)

  # Explicit allowlist, relative to the records checkout. The officer drafts compliance artifacts only;
  # it must never mutate the findings register or other audit-report truth files.
  ALLOWED_RELATIVE_PATTERNS = [
    %r{\Aaudit-reports/compliance-calendar\.(json|md)\z},
    %r{\Aaudit-reports/compliance-[a-z0-9-]+\.md\z},
    %r{\Aaudit-reports/regulatory-watch-[0-9]{4}-[0-9]{2}-[0-9]{2}\.md\z},
    %r{\Aaudit-reports/self-findings-triage-[0-9]{4}-[0-9]{2}-[0-9]{2}\.md\z},
    %r{\Aaudit-reports/DOCUMENT-REGISTER\.(json|md)\z},
    %r{\Adocs/legal/[A-Za-z0-9_.-]+\.md\z},
  ].freeze

  FORBIDDEN_RELATIVE = %w[
    audit-reports/FINDINGS.json
    audit-reports/FINDINGS.md
  ].freeze

  # The real path a write would land on: symlinks resolved, or for a file not yet
  # created, its nearest existing parent resolved with every missing component after
  # it kept (so a new file in a new folder is checked at its real place). A missing
  # component that is a symlink (one that does not resolve yet) is not new: a write
  # through it lands wherever it points, so it gives nil. A relative path is taken
  # against the project dir, as the tools do. nil when it cannot be resolved.
  def resolve_real(raw_path, proj_real)
    return nil if raw_path.nil? || raw_path.strip.empty?
    return nil if raw_path.include?("\0")

    abs = File.expand_path(raw_path, proj_real)
    abs = Pathname.new(abs).cleanpath.to_s

    begin
      return File.realpath(abs) if File.exist?(abs)
      return nil if File.symlink?(abs)

      parent = File.dirname(abs)
      missing = [File.basename(abs)]
      while parent != File.dirname(parent)
        return File.join(File.realpath(parent), *missing) if File.exist?(parent)
        return nil if File.symlink?(parent)

        missing.unshift(File.basename(parent))
        parent = File.dirname(parent)
      end
      nil
    rescue Errno::ENOENT, Errno::ELOOP
      nil
    end
  rescue ArgumentError
    nil
  end

  # The path relative to the records checkout, or nil when it lands anywhere else.
  def relative_to_records(resolved, records_real)
    return nil unless resolved && records_real
    return nil unless resolved.start_with?(records_real + "/")

    Pathname.new(resolved).relative_path_from(Pathname.new(records_real)).to_s
  end

  def allowed_write_relative?(rel)
    return false if rel.nil? || rel.empty?
    return false if rel.include?("..")
    return false if FORBIDDEN_RELATIVE.include?(rel)

    ALLOWED_RELATIVE_PATTERNS.any? { |re| rel.match?(re) }
  end

  WRITE_TOOLS = %w[Edit Write NotebookEdit MultiEdit Update].freeze
  if WRITE_TOOLS.include?(tool)
    path = (input["file_path"] || input["notebook_path"] || input["path"]).to_s
    if path.empty?
      deny("compliance-officer write blocked: no file_path on #{tool}.")
    end
    if resolver_error
      deny("compliance-officer write blocked: the records checker scripts/records_root.rb did not " \
           "load (#{resolver_error.class}).")
    end

    begin
      deny("compliance-officer write blocked: the project directory #{proj} could not be resolved.") unless proj_real
      records_real, records_problem = RecordsRoot.resolve(forbid: [proj_real], branch: true)
      unless records_real
        deny("compliance-officer write blocked: the compliance records checkout is not " \
             "available (#{records_problem}) Writes never go to the frozen copies in this repo.")
      end

      rel = relative_to_records(resolve_real(path, proj_real), records_real)
      unless rel && allowed_write_relative?(rel)
        deny("compliance-officer is read-mostly: writes are allowed only on the " \
             "compliance artifact allowlist in the compliance records checkout " \
             "(#{records_real}): audit-reports/ calendar, dated hygiene/regulatory notes, " \
             "triage docs and the document register, and docs/legal/*.md - not #{path}. " \
             "The copies under audit-reports/ and docs/legal/ in this repo are frozen. " \
             "Never edit FINDINGS.json or FINDINGS.md. Record register issues as a dated " \
             "note or a DRAFT artifact instead.")
      end
    rescue StandardError => e
      deny("compliance-officer write blocked: the write scope could not be checked (#{e.class}).")
    end
    exit 0
  end

  exit 0 unless tool == "Bash"

  cmd = input["command"].to_s
  exit 0 if cmd.strip.empty?

  c = cmd.gsub(/\s+/, " ").strip
  c = c.sub(/\A(env\s+)?((?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+)/, "")

  git_pre = /(?:(?:-c\s+\S+|-C\s+\S+|--?[A-Za-z][\w-]*(?:=\S+|\s+[^-\s]\S*)?)\s+)*/
  # Command position: start of string, or right after a pipe / chain / subshell boundary,
  # then any run of shell wrappers that execute their argument (`command`, `builtin`,
  # `exec`, `nohup`, `time`, `nice -n 5`, `timeout 10`, `env -i`, `sudo -u x`, ...) and
  # VAR=value assignments, then an optional path or backslash. Patterns that name a
  # command (not a verb inside one) must be anchored here, otherwise the officer cannot
  # `cat` or `git log` a script it is only allowed to run in --check mode. Same
  # definition as audit-readonly-guard.sh; change both together.
  cmd_pos = /(?:\A|[|;&]|\|\||&&|`|\$\()\s*(?:(?:command|builtin|exec|nohup|time|nice|ionice|stdbuf|env|sudo|doas|timeout|chronic|caffeinate)(?:\s+(?:-\S+(?:\s+[^-\s]\S*)?|\d+[smhd]?))*\s+|[A-Za-z_]\w*=\S*\s+)*(?:\\|\S*\/)?/

  patterns = [
    # File output redirection (allow >/dev/null, >&2, 2>&1, &>/dev/null)
    [ %r{(^|[^0-9&>])>>?\s*(?!\s*(&\d|/dev/(null|stderr|stdout)))}, "output redirection writes a file" ],
    [ /\btee\b/, "tee writes files" ],
    [ /\bsed\b[^|]*\s-[a-z]*i(?:\b|\.)/, "sed -i edits in place" ],
    [ /(?<![\w\/-])(python3?|node|nodejs|ruby|perl|php|deno|bun|Rscript|osascript|gawk|awk)\b[^|]*\s(-(?:[A-Za-z]*[ecrniEW])\b|--(?:eval|exec|require|inplace|in-place|command)\b)/, "interpreter eval flag can write files" ],
    [ /(?<![\w\/-])(npx|bunx|pnpx|make|just|task|gulp|grunt|mvn|gradle)\b/, "task runner / npx can run arbitrary writes" ],
    # rake: deny every invocation except the exact read-only task listing, `rake -T [pattern]`
    # or `rake --tasks [pattern]`, followed by end of command or a `|`/`;`/`&` boundary.
    # `-T` anywhere is NOT enough: `rake -E "ruby code" -T` executes the code before listing.
    [ /\brake\b(?!\s+(?:-T|--tasks)(?:\s+[A-Za-z0-9_:*.\/][A-Za-z0-9_:*.\/-]*)?\s*(?:\z|[|;&]))/, "rake: only `rake -T [pattern]` is allowed; any other option or task can run code or mutate state" ],
    [ /(?<![\w-])(rm|mv|cp|mkdir|rmdir|touch|truncate|chmod|chown|ln)\b/, "filesystem mutation command" ],
    [ /\bgit\s+#{git_pre}(commit|push|merge|rebase|reset|checkout|switch|tag|am|apply|cherry-pick|stash|clean|rm|mv|add|restore|revert|worktree)\b/, "git state mutation" ],
    # gh: read subcommands (pr view/diff/checks/list, issue view, run view/list, workflow
    # view/list, release view/list, api GET) stay allowed. The mutating verb is matched in the
    # position gh puts it, `gh <noun> <verb>`, not anywhere later in the line: the earlier
    # `.*\b(verb)\b` form denied `gh run list --workflow codex-review.yml` because the
    # FILENAME contains "review", and allowed `gh workflow run deploy-cloudrun.yml` because
    # "run" was missing from the list. `run` (workflow dispatch), `upload`, `delete-asset`,
    # `clone`, `fork`, `ready`, `update-branch`, `transfer`, `pin`, `develop` are all writes.
    # Nouns cover account and machine state too (`gh auth token` prints the live GitHub token;
    # `gh ssh-key add`, `gh alias set`, `gh config set`, `gh extension install`, `gh codespace`
    # are account or host writes). Same list as audit-readonly-guard.sh.
    [ /\bgh\s+#{git_pre}(pr|issue|release|repo|gist|secret|variable|workflow|run|label|project|ruleset|cache|auth|ssh-key|gpg-key|alias|config|codespace|cs|extension|ext)\s+#{git_pre}(create|merge|close|edit|comment|delete|delete-asset|review|reopen|lock|unlock|rerun|cancel|watch|dispatch|run|upload|sync|set|add|remove|enable|disable|checkout|clone|fork|ready|update-branch|transfer|pin|unpin|develop|archive|unarchive|rename|deploy-key|link|unlink|mark-template|copy|item-\w+|field-\w+|token|login|logout|refresh|setup-git|switch|install|upgrade|exec|import|clear-cache|ssh|code|rebuild|stop|jupyter|ports)\b/, "mutating gh command (or one that prints a credential)" ],
    [ /\bgh\s+#{git_pre}api\b[^|;&]*-X\s*(POST|PUT|PATCH|DELETE)/i, "gh api non-GET write" ],
    # Body-carrying flags: -f/-F (short), --field/--raw-field (their long forms), --input;
    # --method in both `--method POST` and `--method=POST` spellings.
    [ /\bgh\s+#{git_pre}api\b[^|;&]*(?:\s-[fF]\b|--field\b|--raw-field\b|--input\b|--method[\s=]+(POST|PUT|PATCH|DELETE)\b)/i, "gh api with a write body" ],
    # Register artifacts: the Write-tool allowlist forbids FINDINGS.md, FINDINGS.json and the
    # rendered register files, and each script below rewrites one of them (File.write) in its
    # default mode. Only the verify-only forms are allowed: `--check` for the renderers, and
    # `--help`/`-h` for the two register writers that have no check mode (audit-merge.rb and
    # promote-finding.rb). citation-check.rb is read-only except with `--render`.
    # Anchored to command position (cmd_pos, optionally behind `ruby`/`bash` and a path) so
    # reading or grepping the script (`cat scripts/audit-merge.rb`, `git log -- scripts/...`)
    # stays allowed. The lookaheads stop at `;`/`&`/`|` so a chained `; ... --check` cannot
    # license the write in front of it.
    [ /#{cmd_pos}(?:(?:bundle\s+exec\s+)?ruby\s+)?(?:\S*\/)?citation-check\.rb\b[^|;&]*--render\b/, "citation-check.rb --render rewrites FINDINGS.md" ],
    [ /#{cmd_pos}(?:bash\s+|sh\s+)?(?:\S*\/)?regenerate-register\.sh\b(?![^|;&]*--check\b)/, "regenerate-register.sh without --check rewrites register artifacts" ],
    [ /#{cmd_pos}(?:(?:bundle\s+exec\s+)?ruby\s+)?(?:\S*\/)?(document-register-render|compliance-notion-publish|compliance-calendar-render|compliance-publication-status|capability-check)\.rb\b(?![^|;&]*--check\b)/, "register renderer without --check rewrites register artifacts" ],
    [ /#{cmd_pos}(?:(?:bundle\s+exec\s+)?ruby\s+)?(?:\S*\/)?(audit-merge|promote-finding)\.rb\b(?![^|;&]*\s(?:-h|--help)\b)/, "audit-merge.rb / promote-finding.rb rewrite FINDINGS.json" ],
    [ /\b(npm|pnpm|yarn|bundle|gem|pip|pip3|brew|apt|apt-get|cargo)\s+(i|install|add|update|upgrade|remove|uninstall|publish)\b/, "package mutation" ],
    [ /\b(rails|bin\/rails|bundle\s+exec\s+rails)\b[^|]*\b(db:|generate|g\b|destroy|d\b|runner|console|c\b|dbconsole)/, "rails mutation or live console" ],
    [ /\b(gcloud|aws|render|kubectl|docker|terraform)\b[^|]*\b(delete|rm|destroy|create|apply|deploy|update|put|set|stop|start|restart|scale|exec)\b/, "cloud/infra mutation" ],
    [ /\bcurl\b[^|]*\s(-X\s*(POST|PUT|PATCH|DELETE)|--data|-d\b|--upload-file|-T\b)/, "curl write/upload request" ],
  ]

  patterns.each do |re, why|
    if c =~ re
      deny("compliance-officer Bash blocked (#{why}). The officer is read-mostly " \
           "and drafts via the Write tool on the compliance artifact allowlist, not " \
           "via shell. Command: #{cmd[0, 160]}")
    end
  end

  exit 0
' "$RECORDS_ROOT_RB"
