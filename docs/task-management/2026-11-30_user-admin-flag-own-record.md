# User JSON: send the admin flag only on the user's own record (2026-11-30)

## Ask

Make the user JSON's `admin` flag follow the same rule as `site_admin`
(#1401): sent only on the user's own record.

## Lessons consulted

- `LEARNINGS.md` "admin versus site admin": pages that need to know read the flag from the user's
  own record; `site_admin` is sent only there (`lib/json_api/user.rb` `own_record?`).

## Fact sheet

- (a) Read: `lib/json_api/user.rb` `build_json`, the `args.key?(:permissions)` block. Frontend
  readers of a user's `admin` all read the session user or the current user (`routes/database.js`,
  `routes/system-settings.js`, `routes/beta-feedback-admin.js`, `controllers/application.js`,
  `controllers/organization/telemetry.js`, `services/telemetry.js`, `utils/admin_nav.js`
  `isSiteAdmin`, `components/dashboard/authenticated-view.js`). The session user is always the
  viewer's own record. The current user is too, except in speak-as or modeling, where
  `services/app-state.js` sets it to the person being spoken as, fetched with the supervisor as the
  viewer. Every other `admin` reader in the frontend is the organization's own field
  (`models/organization.js`). Correction after the proposal review: the first draft missed
  `admin_nav.js` and the speak-as case.
- (b) Shapes of the viewer passed as `:permissions`: the user itself (own record, sign-up, export),
  another signed-in user, or nil. Under masquerade the request's user is the person acted as, so
  their record is still their own.
- (c) Claims checked: lists built with `paginate` or `limited_identity` never pass `:permissions`,
  so they never carried `admin`.

## Progress

- Red tests committed first, then the proposal and its review, then the change.
- Both spec files with the change: 518 examples, 0 failures, 2 pending.
- Falsified: with the `own_record?` condition removed, the "admin" examples gave 6 failures (every
  "absent" case); restored from a copy, tree clean.
- PR review, `/review-pr` (range from develop `fc90ca3c6`): no Critical, High or Medium; one Low
  (this section was stale), fixed.
- PR review, `/adversary-review` (same range): ship with conditions, two Lows, both applied. Added
  a non-admin own-record example, so dropping `&& user.admin?` turns it red (checked: 1 failure
  with that mutation). Kept follow-up notes out of this public log.

## Red tests (committed before the change)

`spec/lib/json_api/user_spec.rb` "admin" (6) and `spec/controllers/api/users_controller_spec.rb`
show (3). Before the change: 5 failures, all the "absent" cases, and the two own-record cases
pass. The fifth json_api example, added after the proposal review, was red before the change too.

## Proposal

- **A (chosen): own record only.** `json['admin'] = true if user.admin? && own_record?(user, viewer)`,
  the same predicate `site_admin` uses. Every frontend reader reads the signed-in user's own record
  (fact sheet a), and masquerade makes the acted-as user the viewer (fact sheet b).
- **B: own record, or a viewer who is an admin.** Keeps the flag for admins looking at other
  accounts, but no frontend code reads it there, and it widens what the predicate must get right.
  Rejected as unneeded.
- **Simplest alternative considered: require sign-in for `show`.** Rejected: `show` serves
  registration confirmation and public profile lookups signed out, so that changes far more than
  this flag.
- **Kept as is:** the value stays `true`-or-absent (not `false`) to keep this change to who
  receives it.
- **Risks:** in speak-as, the admin nav slot, the "Admin" role label and forced-on telemetry used
  to follow the person being spoken as; they no longer do, which is the intended subject (the
  supervisor's own flag was never on that record). A client that cached another user's record keeps
  a stale `admin: true` for it until the record is replaced.
- **Mutation that must turn the tests red:** dropping the `own_record?` condition.

## Proposal review (adversary, on the red-test commit)

Verdict: proceed with A, with changes. Applied, each checked against the code:
- Medium: the red tests could not tell A from B or from gating on `permissions['model']`, because
  every "absent" viewer held only `view_existence`. Added an example whose viewer is an
  admin-organization manager with `model` on the account (`app/models/user.rb:87`); red before the
  change.
- Low: fact sheet (a) corrected above.
- Low: `own_record?` is checked before `user.admin?`, so reads of another account skip the
  admin-organization lookup (`Organization.admin`, `app/models/organization.rb:568`).
