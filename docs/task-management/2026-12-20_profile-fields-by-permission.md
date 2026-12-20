# Profile response: contact and registration fields follow the viewer's link to the account

Branch: `fix/scot-profile-fields-by-permission-da4e035a` (from `develop` at 3417d79).
Area: data handling (`lib/json_api/user.rb`), so `/fix-proposal` applies: fact sheet, red spec first.
Related: GitHub issue #1174 (details tracked privately).

## Goal

`JsonApi::User.build_json` sends `email` and the registration fields (`country`, `under_16`,
`eu_under_16`, `eu_ai_parental_consent_pending`, `eu_ai_parental_consent_active`,
`coppa_parental_consent_pending`, `coppa_parental_consent_revoked`) only to the account itself and
to people linked to it. A viewer who sees a public profile only because it is public still gets the
public fields (name, description, avatar, location, joined) and nothing more.
`app/frontend/app/templates/user/edit.hbs` tells the user their email stays private.

## Fact sheet

(a) Where the values are read

- CONFIRMED `lib/json_api/user.rb:526-529`: the `elsif user.settings['public'] || view_detailed`
  branch writes `json['email']`.
- CONFIRMED `lib/json_api/user.rb:559-574` (at 3417d79): the registration fields are written after the
  `if / elsif` with no check on the viewer.
- CONFIRMED `app/controllers/api/users_controller.rb:5,20,25`: `show` runs without a token and
  needs only `view_existence`, then builds the record with `permissions: @api_user` (nil when
  signed out).

(b) Every shape of the viewer's permissions on this branch

- CONFIRMED `app/models/user.rb:53-54`: everyone, signed out too, has `view_existence`.
- CONFIRMED `app/models/user.rb:58`: a public profile gives everyone `view_existence` and
  `view_detailed`, and nothing else. So a `view_detailed` check alone cannot separate a public
  viewer from a linked one.
- Every other grant of `view_detailed` comes with `model` in the same scope, or is the account
  itself:
  - CONFIRMED `user.rb:55` self, `*` scope (no `model` under a narrow token, so `own_record?` is needed);
  - CONFIRMED `user.rb:56` self, full; `user.rb:57` self in valet mode (`model`, not `supervise`);
  - CONFIRMED `user.rb:70-71` supervisor (not modeling-only): `model`, `supervise`;
  - CONFIRMED `user.rb:73-74` supervisor under `basic_supervision`: `model`, no `supervise`;
  - CONFIRMED `user.rb:87` organization manager (admin managers included,
    `organization.rb:964-972`): `model`, `supervise`.
- CONFIRMED `user.rb:69`: a modeling-only supporter has `model` but not `view_detailed`.
- Gate chosen: `own_record?(user, viewer) || model || supervise || edit`. Public grants none of
  these, and every non-public way to reach the branch has at least one, so linked viewers keep
  exactly what they get today.

(c) Cross-file claims

- CONFIRMED the frontend reads `email` of another user only on `user/edit.hbs:26` (needs `edit`),
  the admin subscription well on `user/index.hbs:682` (`admin_support_actions`; admin managers have
  `supervise` via `user.rb:87`), and the organization report export
  (`controllers/organization/reports.js:307`, built from a different endpoint).
- CONFIRMED the registration fields are read from `currentUser` or `sessionUser`
  (`utils/ai_feature_gate.js:113-133`, `controllers/user/preferences.js:303`,
  `routes/register.js:91`). In speak mode `currentUser` is loaded with
  `store.findRecord('user', id)` (`services/app-state.js:2374`), that is `users#show` with the
  signed-in person's permissions. A modeling-only supporter or a valet session has `model`, so
  the AI gate keeps working for them. No frontend code reads these fields from supervisee,
  supervisor or roster rows.
- CONFIRMED `users#create` builds with `permissions: @api_user || user`
  (`users_controller.rb:378`), so a new signup sees its own fields.
- CONFIRMED `meta_record.rb:26` builds without permissions but reads only name, description,
  avatar and link.
- CONFIRMED `lib/exporter.rb:88` builds with `permissions: user` (own record).

## Proposal

1. (chosen) One predicate, `linked_viewer?`, used for `email` in the public branch and for the
   registration fields. Keeps linked viewers exactly as today.
2. `supervise || edit` (the `school_handoff_ai_blocked` pattern, `user.rb:565`). Rejected: drops
   the fields for valet sessions, `basic_supervision` tokens and modeling-only supporters, and the
   speak-mode AI gate reads them from `currentUser`.
3. Drop `public` from the branch condition. Rejected: public profiles would lose avatar, joined,
   description and stats that the profile page shows.

Risk: a client that read these fields from a supervisee or roster row would lose them. Checked
above: none does.

Test: `spec/lib/json_api/user_spec.rb`, "contact and registration fields". The mutation that
must turn it red: restore the unconditional `json['email'] =` line or the unconditional
registration block.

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
  - A modeling-only supporter of a public account still receives `email`. That was already so on
    develop and this change does not widen it; whether it should is a separate decision.
  - No spec yet for a narrow-scope or valet self token, an org manager or an admin manager on this
    gate, and no request spec for `users#show` signed out.
  - A supervisor on a narrow-scope integration token no longer gets the registration fields; no
    in-repo reader.
- One reviewer saw `users_controller_spec.rb:2193` fail once in a full-file run while another spec
  run shared the test database; it passed alone on develop and on the branch, and passed in the
  full-file run logged above.

## Not checked

- No browser run of the profile page as a signed-out viewer or as a supervisor.
- No Ember test run: no frontend file changed.
