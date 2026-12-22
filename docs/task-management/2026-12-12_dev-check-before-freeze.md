# Check on dev before each develop-to-staging freeze

Date: 2026-12-12. Owner: Traci (decision), written by Claude.

## Why

After the 2026-12-11 freeze (#1536) reached staging, a check pass on staging found problems that were also present on
dev, which shares staging's database and background worker:

- A staging outage, 2026-12-12 03:01-03:10 UTC: reading a brand-new account's own record saves it
  (`User#registration_code`, `app/models/user.rb:403-409`). That save waited on the account's row while its starter
  copy ran, timed out after 15 s, and the device sign-in page retried until both web workers' threads were full.
- A board changed on another device not appearing without a reload (#1470), found only with two browsers and a wait
  past the 5-minute cache window.
- Starter copies of about 9 minutes each, so a burst of sign-ups backs up the single shared worker for hours.

None of these was found before staging because the merged PRs' own manual checks had not been run on any deployed
site (several PR descriptions say "Manual check (not run ...)" or "These run locally only"), and normal hand testing on
dev rarely uses a new account within a minute of sign-up or waits past the cache window on a second device.

## Decision

Traci, 2026-12-12: run a check pass on dev before cutting each develop-to-staging freeze, as a standing step.
Recorded in `CONTRIBUTING.md` section 5.

## The incident this step is added for

CLAUDE.md asks that a new process step name the incident behind it: the 2026-12-12 staging outage above. The problem
list from that pass (P1-P14) is kept outside the repo, since it names test accounts.
