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
2. **Production flags.** From #1395, signed-in users get the stored System Settings list
   (`SystemFeatureSettings.effective_enabled_for`), and an organization's own list replaces the
   default rather than adding to it. Saving the default scope needs `settings['admin']`
   (`require_site_admin!`); the shared production admin account is an admin-organization manager
   only, so production returned `{"error":"Site admin required"}`. The default list is being set from the audited
   console by Scot. The three organizations were reset to the site default.
3. **PR #1401.** The System Settings picker never showed "Default (LingoLinq)" because
   `canEditSiteWide` read `settings.admin` and the user JSON never sends `settings`. The user JSON
   now sends `site_admin` (true or false) on the user's own record, and the page reads it,
   preferring the user its route loaded. Flag comments corrected; the TEMPORARY inventory spec
   updated with Traci's approval (Rule #14) and an inverted tripwire added.
4. **Red-team review (round 1)** returned request changes; all confirmed findings fixed in
   `53d297223`. A pre-existing security finding it raised is tracked privately.
5. **#1401 merged** as `6c18160eb` (head `53d297223`) before the Codex connector review posted and
   before this log was pushed, so this log follows in its own docs PR. A `/review-pr` pass was run
   after the merge (`REVIEWED=PR lingolinq/LingoLinq-AAC#1401 at
   53d297223897a47fe7ea9d50f8c0ecebc3fc28ec`): Approve with comments, no Critical, High or Medium,
   three Low notes, none needing a change. No revert.
6. **Process fix.** The task log was written at the end of the session, after the PR was ready, which
   is why it missed the merge. From now on the log is the branch's first commit, updated with each
   push, and the lesson is added before a PR is called ready.

7. **Production deploy (2026-11-29).** #1395 merged as `16993c122`, a tree identical to the reviewed
   head. Traci approved the waiting `production` deployment; "Build and deploy (production)"
   succeeded.
8. **Production checks after the deploy.**
   - Stored default flag list, read without signing in from `window.domain_settings` on
     `/login`: 52 flags before, 54 after the default list was saved, with `updates_pill` and
     `supervising_context_banner` on. Scot gave the shared production admin account
     `settings['admin']`, and its save of the default list succeeded.
   - Admin 2FA prompts for a code (Traci).
   - A non-admin test account (Playwright): both flags on, the Updates pill renders, `admin: false`,
     `ai_consent_required: true`. With the AI preference and word prediction turned on, but no
     consent, `POST /api/v1/word_suggestions` returned `403 ai_consent_required` before any AI work.
     The account's "Allow AI features" preference was left on at Traci's request (the API cannot
     return it to unset: the save skips null values); word prediction was set back to off.
9. **Sign-in "Still working…" hang (closed, not reproduced).** After the deploy Traci's sign-in
   stuck on the "Loading boards / Still working…" card; a browser refresh loaded the dashboard with
   real data, so it is not #1403's half-signed-in state. Ten production sign-ins as a non-admin
   account, through both "Trust this Device" and "This is a Shared Device", showed no hang; an
   admin account through the 2FA code screen was not tried. Closed by Traci; reopen if it happens
   again, and then capture the account, whether the 2FA code screen was used, and the Network
   status of `users/self`.

## Left open

- Whether #1407 should reach production as a hotfix, now that admin 2FA is mandatory there.
- Two old revisions of the #1401 description need deleting from its edit history (web UI only;
  the API has no operation for it).
- The privately tracked security finding, in its own PR with dual review.
- #1401 reaches production with next week's release; until then the System Settings picker does
  not offer "Default (LingoLinq)", and the default list is saved from the browser console.

## Lessons

Distilled into `learnings-archive/2026-11.md` under "Admin versus site admin, and the flag
tripwires (2026-11-29)".
