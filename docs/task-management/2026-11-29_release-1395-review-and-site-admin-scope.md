# Release #1395 review, production flags, and the System Settings site-admin scope (2026-11-29)

## Ask

Review release PR #1395 (staging into main at `eb12f867a`) and approve it, then keep
`updates_pill` and `supervising_context_banner` on in production.

## What was done

1. **#1395 reviewed and approved at `eb12f867a`.** Checked: head equals the staging tip; trial
   merge into `main` clean; the six main-only commits are the listed hotfixes; both migrations
   match their descriptions; `AI_CONSENT_HARD_GATE=false` is a real rollback
   (`lib/feature_flags.rb:322`); admin 2FA fails closed (`app/models/concerns/passwords.rb:14-18`,
   production deploy requires `SENTRY_ENVIRONMENT=production`). Product decisions: `eval_single_library`
   off in production is fine; `updates_pill` and `supervising_context_banner` stay on.
2. **Production flags.** From 1395, signed-in users get the stored System Settings list
   (`SystemFeatureSettings.effective_enabled_for`), and an organization's own list replaces the
   default rather than adding to it. Saving the default scope needs `settings['admin']`
   (`require_site_admin!`); `lingolinq_admin` is an admin-organization manager only, so production
   returned `{"error":"Site admin required"}`. The default list is being set from the audited
   console by Scot. The three organizations were reset to the site default.
3. **PR #1401.** The System Settings picker never showed "Default (LingoLinq)" because
   `canEditSiteWide` read `settings.admin` and the user JSON never sends `settings`. The user JSON
   now sends `site_admin` (true or false) on the user's own record, and the page reads it,
   preferring the user its route loaded. Flag comments corrected; the TEMPORARY inventory spec
   updated with Traci's approval (Rule #14) and an inverted tripwire added.
4. **Red-team review (round 1)** returned request changes; all confirmed findings fixed in
   `53d297223`. A pre-existing finding (signed-out callers can list admin accounts) is in the
   private draft advisory GHSA-mp98-5vjq-c6j3.

5. **#1401 merged** as `6c18160eb` (head `53d297223`) before the Codex connector review posted and
   before this log was pushed, so this log follows in its own docs PR. A `/review-pr` pass was run
   after the merge (`REVIEWED=PR lingolinq/LingoLinq-AAC#1401 at
   53d297223897a47fe7ea9d50f8c0ecebc3fc28ec`): Approve with comments, no Critical, High or Medium,
   three Low notes, none needing a change. No revert.
6. **Process fix.** The task log was written at the end of the session, after the PR was ready, which
   is why it missed the merge. From now on the log is the branch's first commit, updated with each
   push, and the lesson is added before a PR is called ready.

## Left open

- After #1395 deploys: check the two flags, the admin 2FA prompt and AI consent behaviour.
- Whether `lingolinq_admin` gets `settings['admin']` (Scot).
- The advisory's fix, in its own PR with dual review.

## Lessons

Distilled into `learnings-archive/2026-11.md` under "Admin versus site admin, and the flag
tripwires (2026-11-29)".
