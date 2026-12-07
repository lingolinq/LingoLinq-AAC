# 2026-12-06: freshness rule, code-wins rule, freshness nudge hook, steward skill

## Goal

One small PR that:

1. Adds a freshness rule and a "code wins" rule to `CLAUDE.md`, `AGENTS.md` and
   `.github/copilot-instructions.md` (the three are kept in step by hand).
2. Adds a non-blocking PreToolUse hook (`.claude/hooks/freshness-nudge.sh`) that reminds
   the agent to check current docs when an edit touches a version file, a workflow file or a
   model ID.
3. Adds `.claude/skills/steward/SKILL.md`, which `/ship`, `/steward` and PR Steward read
   during a watch.

## Sources checked (2026-12-06)

- Watch instructions file: https://code.claude.com/docs/en/ship-command ("Save instructions
  for watches in a repository") and https://code.claude.com/docs/en/pr-steward-pull-requests
  ("Save PR Steward instructions for everyone in a repository"). Both name
  `.claude/skills/steward/SKILL.md`; PR Steward reads it from the default branch, `/ship` and
  `/steward` read the checkout's copy. The frontmatter follows the example on the PR Steward
  page. A watch already refuses to merge, approve or turn on auto-merge without a message
  from the user.
- Hook output: https://code.claude.com/docs/en/hooks. PreToolUse takes
  `hookSpecificOutput` with `hookEventName`; `additionalContext` adds text to Claude's context.
  Exit 0 with no decision leaves the normal permission flow in place. The page's only
  PreToolUse example with `additionalContext` also sets `permissionDecision`, so a
  context-only reply is inferred from the field table, not shown verbatim.
- Code-wins rule: arXiv 2610.30571 (2026-10-22).

## Decisions (Scot, 2026-12-06)

- Update `.github/copilot-instructions.md` too (AGENTS.md line 5 requires it).
- Model-ID match is narrowed to `claude-(opus|sonnet|haiku|fable|mythos)-`, `gpt-<digit>` and
  `gemini-<digit>`: a bare `claude-` / `gpt-` / `gemini-` prefix also matched names like
  `claude-code` and `gemini-baa-annual` in this repo.
- CI is unchanged here; wiring `scripts/tests/freshness-nudge-test.sh` into
  `.github/workflows/ci.yml` is a follow-up.

## Log

- Read-only checks: clean tree, branch even with `origin/develop` (a1880b1d1), no open PR
  touching the target files.
- Hook test written first: before the hook existed every case failed, exit 1 (that run
  printed "24 of 23" because the parse check was not counted in the total; fixed in the
  test before the hook was written). With
  the hook in place: `PASS: 24 cases`, exit 0. Two scratch mutants of the hook (adding
  `permissionDecision`, exiting 2) each made the test fail; the hook was restored.
- Checks on the staged diff: settings.json parses, no U+2014 on added lines,
  `git diff --check` clean, `bash -n` clean, `agent-hook-guards-test.sh` unchanged and OK.
- Exec bits follow the existing files: hooks `100644` (run via `bash`), tests `100755`.
