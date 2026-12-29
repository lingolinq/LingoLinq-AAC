# Profile response: contact and registration fields follow the viewer's link to the account

Branch: `fix/scot-profile-fields-by-permission-da4e035a` (from `develop` at 3417d79).
Area: data handling (`lib/json_api/user.rb`), so `/fix-proposal` applies: fact sheet, red spec first.
Related: GitHub issue #1174 (details tracked privately).

## Goal

Profile contact details and registration fields go only to viewers who should have them. Someone who
sees a profile only because it is public still gets the public fields (name, description, avatar,
location, joined) and nothing more. `app/frontend/app/templates/user/edit.hbs` tells the user their
email stays private.

The fact sheet (where the values are read, the viewer cases, and the cross-file claims) is kept
privately in Jira KAN-210, because this repository is public.

## Proposal

1. (chosen) One predicate, `linked_viewer?`, for the registration fields. Linked viewers, including
   modeling-only supporters and valet sessions, keep the consent flags speak mode needs.
2. Require supervise or edit. Rejected: modeling-only supporters and valet sessions would lose flags
   that speak mode reads.
3. Stop showing public profiles in detail. Rejected: the profile page needs the avatar, joined date,
   description and stats.

Test: `spec/lib/json_api/user_spec.rb`, "contact and registration fields".

## Log

- 2026-12-20: fact sheet written; red spec added (`spec/lib/json_api/user_spec.rb`, "contact and
  registration fields"): 6 examples, 3 failures before the fix, all for the no-link cases.
- 2026-12-20: fix applied (`linked_viewer?` in `lib/json_api/user.rb`): 6 examples, 0 failures.
- Falsified: email unconditional -> 1 failure; registration fields unconditional -> 3 failures;
  gate narrowed to supervise-or-edit -> 1 failure (the modeling-only supporter example).
- Wider run (json_api user, users controller, EU consent, AI consent grant routes, session,
  supervisor relationships, school hand-back, EU consent model, converter, exporter): 1012 examples,
  1 failure, 6 pending. The failure (`session_controller_spec.rb:80`) passed on develop and passed on
  the branch once the worktree had the gitignored built assets (`app/assets/{javascripts,stylesheets}`
  `vendor.*`, `frontend.*`, `auto-import-app.js`) copied in: 196 examples, 0 failures. Not this change.

## Reviews

Dual review, because the change decides what one account can see of another (root `CLAUDE.md`,
"Before a PR"). Both passes reviewed `REVIEWED=range origin/develop (3417d79c4a2b99b5cd49a0176bdac0b94464a6ea)
... origin/fix/scot-profile-fields-by-permission-da4e035a (df0619aab58af795a3d5f3510b3f5b2f6c0faa34)`.

- `/review-pr` (senior dev): approve with follow-ups, nothing to fix before merge.
- `/adversary-review`: no finding to fix before merge.
- Follow-ups (Low, not changed here):
  - Contact access for modeling-only supporters is a separate decision (settled on 2026-12-26, see
    [profile contact permissions](2026-12-26_profile-contact-permissions.md)).
  - Specs for limited devices, valet sessions, managers and signed-out requests were missing here;
    added on 2026-12-26.
  - A supervisor on a narrow-scope integration token no longer gets the registration fields; no
    in-repo reader.
- One reviewer saw `users_controller_spec.rb:2193` fail once in a full-file run while another spec
  run shared the test database; it passed alone on develop and on the branch, and passed in the
  full-file run logged above.

- 2026-12-29, dual review of `REVIEWED=PR lingolinq/LingoLinq-AAC#1613 at
  3f6dbc37f44870167abeb9807eba8546cf9b6798`: Codex (`gpt-6.2-sol`, high) and `/adversary-review` both
  approve with follow-ups, no Critical or High. The only change after that is trimming these notes.

## Not checked

- No browser run of the profile page as a signed-out viewer or as a supervisor.
- No Ember test run: no frontend file changed.
