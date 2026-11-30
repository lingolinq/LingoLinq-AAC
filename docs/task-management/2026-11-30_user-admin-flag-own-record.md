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
  `controllers/organization/telemetry.js`, `services/telemetry.js`,
  `components/dashboard/authenticated-view.js`). Every other `admin` reader in the frontend is the
  organization's own field (`models/organization.js`).
- (b) Shapes of the viewer passed as `:permissions`: the user itself (own record, sign-up, export),
  another signed-in user, or nil. Under masquerade the request's user is the person acted as, so
  their record is still their own.
- (c) Claims checked: lists built with `paginate` or `limited_identity` never pass `:permissions`,
  so they never carried `admin`.

## Progress

- Red tests first, then the proposal and its review, then the change.

## Red tests (committed before the change)

`spec/lib/json_api/user_spec.rb` "admin" (4) and `spec/controllers/api/users_controller_spec.rb`
show (3). Before the change: 5 failures, all the "absent" cases; the two own-record cases pass.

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
- **Risks:** a client that cached another user's record keeps a stale `admin: true` for that record
  until it is replaced; no frontend reader uses it (fact sheet a).
- **Mutation that must turn the tests red:** dropping the `own_record?` condition.
