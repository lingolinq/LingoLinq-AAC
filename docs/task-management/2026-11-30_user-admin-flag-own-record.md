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
