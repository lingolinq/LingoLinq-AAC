#!/usr/bin/env bash
# Pins how the required `ember-full-serial` check is named in .github/workflows/ci.yml. GitHub evaluates a job's
# name when the job runs; a skipped job's check shows the raw expression text when the expression references a
# context (trial PR #1452). Staging requires `ember-full-serial`, and a skipped check under that name passes, so:
# - ember-full-serial and ember-full-serial-docs-only both use a name expression that references a context and
#   evaluates to `ember-full-serial` (never a plain name or a plain literal expression, which skipped jobs keep);
# - the real job runs only on staging PRs the scope classifier did not call docs-only, the docs-only job exactly on
#   the docs-only ones (so a docs-only staging PR still gets its required check), and the docs-only job runs no tests;
# - both `if:` conditions are pinned exactly (a substring pin let `|| <anything>` widen the no-test job);
# - no other job in any workflow file can report the check: none is keyed or named `ember-full-serial`, and only
#   the known jobs carry an expression name (an expression such as format(...) could build the required name).
# Run: bash scripts/tests/ci-full-serial-name-test.sh   (CI_YML=<file> to test another copy of ci.yml;
#      WORKFLOWS_DIR=<dir> for the other workflow files)
set -u
ci_yml=${CI_YML:-"$(dirname "$0")/../../.github/workflows/ci.yml"}
workflows_dir=${WORKFLOWS_DIR:-"$(dirname "$0")/../../.github/workflows"}
result=$(ruby -ryaml -rdate -e '
  jobs = YAML.load_file(ARGV[0]).fetch("jobs")
  problems = []
  full_if = "${{ !cancelled() && github.event_name == \x27pull_request\x27 && github.base_ref == \x27staging\x27 && needs.ember-shard-scope.outputs.run != \x27false\x27 }}"
  docs_if = "${{ !cancelled() && github.event_name == \x27pull_request\x27 && github.base_ref == \x27staging\x27 && needs.ember-shard-scope.outputs.run == \x27false\x27 }}"
  expected = "${{ github.event_name && \x27ember-full-serial\x27 }}"
  full = jobs["ember-full-serial"]
  docs = jobs["ember-full-serial-docs-only"]
  if full.nil? then problems << "no ember-full-serial job"
  else
    problems << "ember-full-serial name must be #{expected} (got #{full["name"].inspect})" unless full["name"] == expected
    problems << "ember-full-serial if: must be exactly #{full_if} (got #{full["if"].inspect})" unless full["if"] == full_if
    problems << "ember-full-serial must run the suite" unless full.fetch("steps").any? { |s| s["run"].to_s.include?("npx ember test") }
  end
  if docs.nil? then problems << "no ember-full-serial-docs-only job"
  else
    problems << "ember-full-serial-docs-only name must be #{expected} (got #{docs["name"].inspect})" unless docs["name"] == expected
    problems << "ember-full-serial-docs-only if: must be exactly #{docs_if} (got #{docs["if"].inspect})" unless docs["if"] == docs_if
    problems << "ember-full-serial-docs-only must run no tests" if docs.fetch("steps").any? { |s| s["run"].to_s.include?("ember test") }
  end
  # Jobs allowed an expression name, by file and job, with the exact name: the two above, and names whose literal
  # prefix means they can never evaluate to ember-full-serial. A new one is added here after checking that.
  allowed = { "ci.yml|ember-full-serial" => expected, "ci.yml|ember-full-serial-docs-only" => expected,
              "ci.yml|rspec-shard" => "rspec-${{ matrix.shard == \x27full\x27 && \x27full\x27 || format(\x27shard-{0}\x27, matrix.shard) }}",
              "ci.yml|ember-shard" => "ember-shard-${{ matrix.shard }}",
              "deploy-cloudrun.yml|deploy" => "Build and deploy (${{ needs.resolve.outputs.env_name || \x27skipped\x27 }})" }
  # ci.yml is read from ARGV[0] (CI_YML may point at a copy), so the directory scan skips its own ci.yml. Every
  # .yml/.yaml file, dotfiles and any letter case included; Dir.children, so the path is not read as a glob.
  others = Dir.children(ARGV[1]).select { |f| f.match?(/\.ya?ml\z/i) && f != "ci.yml" }.sort.map { |f| File.join(ARGV[1], f) }
  problems << "no other workflow files found in #{ARGV[1]}" if others.empty?
  ([ARGV[0]] + others).each do |file|
    # Aliases, dates and :symbol-looking scalars (`TAG: :latest`) are valid workflow YAML. A file that still cannot be
    # read or walked is named, not blamed on ci.yml.
    begin
      wf = YAML.load_file(file, aliases: true, permitted_classes: [Date, Time, Symbol])
      wf_jobs = (wf.is_a?(Hash) && wf["jobs"].is_a?(Hash)) ? wf["jobs"] : {}
      own = file == ARGV[0]
      wf_jobs.each do |key, job|
        next if own && %w[ember-full-serial ember-full-serial-docs-only].include?(key)
        name = job.is_a?(Hash) ? job["name"].to_s : ""
        where = "#{File.basename(file)}: job #{key}"
        # Case-insensitive: whether GitHub matches required check names regardless of case is not documented.
        if key.to_s.casecmp?("ember-full-serial") || name.downcase.include?("ember-full-serial")
          problems << "#{where} could report the required ember-full-serial check"
        end
        if name.include?("${{") && allowed["#{own ? "ci.yml" : File.basename(file)}|#{key}"] != name
          problems << "#{where} has an expression name that is not on the allowlist in this test (#{name})"
        end
      end
    rescue StandardError => e
      problems << "#{File.basename(file)}: could not read (#{e.class}: #{e.message.lines.first.to_s.strip})"
    end
  end
  print problems.empty? ? "ok" : problems.join("; ")
' "$ci_yml" "$workflows_dir") || { echo "FAIL: could not read $ci_yml"; exit 1; }
if [ "$result" != "ok" ]; then echo "FAIL: $result"; exit 1; fi
echo "ci-full-serial-name: all cases passed"
