# Review tiers: widen the adversary pass, run it once per PR (2026-12-21)

Branch `docs/scot-review-tiers-adversary-pass-c5ed3b40`, from `develop` at
`e1bfca6ee`. Paired with the ai-company-brain PR that changes the canonical
tiers (`commands/dual-review.md`, "Review tiers" and "Round cap").

## Why

The 2026-11-07 tiers kept dual review (a senior-dev pass plus an adversarial
red-team pass) for a short list of areas and capped review at two rounds. They
followed review loops that kept running (one PR went 30 rounds in September).
Scot asked on 2026-12-21 whether to bring the adversarial pass back more widely,
because adversarial passes on Traci's PRs often found issues the Codex review
did not.

Evidence gathered on 2026-12-21:

- Published work on AI code review, read as search summaries: a second
  reviewer from a different model family found more planted errors than a
  repeat run of the same model (arXiv 2610.01471); repeated same-model rounds
  raised false positives; another comparison found models mostly catch the
  same bugs (arXiv 2606.15689). Vendors add a cross-check step that removes
  false positives rather than adding rounds (Anthropic Code Review), and large
  teams spend deep review by risk (Meta RADAR, arXiv 2605.30208). None of this
  is a controlled study of a setup like ours.
- On #1617 and #1620 the adversarial pass found real design gaps the Codex pass
  did not (a missing Gemfile floor convention; a hung outbound call still ending
  in a 500), and Codex found items the adversary did not. Neither found a
  Critical or High.
- A read-only audit of the 252 PRs merged into `develop` from 2026-11-07 to
  2026-12-21 classified 42 as dual-tier and 18 as borderline. Every one got the
  Codex connector's review. Five dual-tier PRs had no adversarial pass on
  record. On many PRs the connector's last review was of an earlier commit than
  the one merged: it reviews once, when the PR is marked ready, and did not
  re-review later pushes (seen on #1585 and #1617).

## What changes

- The dual-review list adds data handling (migrations included) and sync and
  offline, the `/fix-proposal` required scope.
- On 2026-12-22 Scot added core communication (boards, speech output, access methods):
  otherwise a complex Ember change there counts as ordinary UI and gets one review.
  Because `/fix-proposal` is required for every dual-review area, fixes there now need it
  too.
- `AGENTS.md` "Code Review Rules" and the brain's `agents/adversary.md` now tell reviewers
  to check everything else that uses what the diff changed (Scot, 2026-12-22). The incident:
  a change to the shared scanner code stopped switch scanning in highlight mode while its
  unit test passed (`2026-10-11_highlight-scanner-appstate.md`).
- A PR that changes only docs, tests, copy or styling gets one review, whatever
  area it touches.
- The adversarial pass runs once per PR, when it is ready for review, not on
  every push.
- A second round runs only to confirm the fix of a Critical or High from the
  first. When the first found none, the accepted fixes get one `/review-pr`
  pass on the final head, because the connector will not re-review that push.
- Scot revisits the change on 2027-01-21 (brain `config/deadlines.json`).

Files: `CLAUDE.md` ("Before a PR"), `AGENTS.md`, `.github/copilot-instructions.md`
and `.claude/skills/pr-preflight/SKILL.md` ("Then: review"), changed together
as `CLAUDE.md` requires.
