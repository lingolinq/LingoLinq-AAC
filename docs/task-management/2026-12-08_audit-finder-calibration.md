# 2026-12-08: calibrate the /audit-run finders to the current stage

Requested by Scot before the next `/audit-run` (ad hoc run on `develop`).

## Goal

The six `/audit-run` finders rated new findings without reading the `Current stage:` line in
`AGENTS.md`, so compliance paperwork, under-13 and school-account items came in as High during an
adults-only beta. The PR review rules already use the stage line; `AGENTS.md` said they did not
apply to `/audit-run`. This change makes the finders and the Step 4 verifier use the same rules for
NEW findings. Nothing already in `audit-reports/FINDINGS.json` changes: only Scot changes a recorded
finding's status or severity.

## What was checked (read-only, at develop 93cd07e)

- `.claude/agents/*-auditor.md` (six finders) and their checklist skills: none read the stage line;
  none assume developers handle real user data; none ask for LingoLinq-written DPAs or BAAs.
- `.claude/skills/gdpr-ferpa-audit/SKILL.md` severity mapping rated "no retention policy" High, and
  two FERPA items had no "only where law or a signed agreement puts this on LingoLinq" condition.
- `.claude/skills/audit-run/SKILL.md` Step 4 asked the verifier whether a finding is true, not
  whether its severity fits the stage.
- `scripts/audit-fanout-gate.rb` reads agent frontmatter and the skill's `checklistToken` line, and
  Step 2c counts `- [ ]` checklist lines. The rewording keeps both unchanged.

## Changes

1. A "What counts as a finding" block in each of the six finder agent bodies (agent bodies load in
   every spawn mode).
2. Privacy finder intro describes the stage by pointing at the stage line.
3. `gdpr-ferpa-audit` High severity limited to what current users can reach; retention moves to Medium.
4. Two FERPA checklist items reworded in place with the law-or-agreement condition (same line count).
5. `audit-run` Step 4 asks the verifier for a stage-fit severity as a recommendation; Step 6 reports it.
6. `AGENTS.md` Code Review Rules: the sentence excluding `/audit-run` now says the rules set how
   finders rate new findings and never change a recorded finding.

## Verification

See the PR body for the commands run (fan-out gate test, checklist count before and after, em-dash scan).
