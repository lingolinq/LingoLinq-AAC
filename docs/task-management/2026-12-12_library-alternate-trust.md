# Keep users' data off shared library pictures, and LessonPix access within a team (2026-12-12)

Branch `traci/security/library-alternate-trust`. Mobile App Readiness item F1 and the
findings that followed it. This committed log stays at the level of the PR's claim, because
the repo is public; the working notes (fact sheet, proposals, review rounds) are kept locally
and are available to the core team on request.

## Problem

Library-cache pictures are unowned (`user_id` nil) and shared by every user of a library,
locale and word. Settings written onto one of them (`fallback`, `library_alternates`,
`preserve_source_image`, the skin lookup result) change what every user of that word sees.
Some paths could write one user's data, or one board's label choice, onto these pictures.
Separately, LessonPix pictures could load on the licence of whoever first found them.

## What changed

- **Symbol swap** (`ButtonImage#assert_fallback`): a user's own picture is no longer copied
  into a shared picture's fallback or alternates; the server fallback lookup is scheduled
  instead (`schedule_generate_fallback`). Library-to-library swaps still carry alternates,
  and a user's own copies are unchanged.
- **Board import** (`Converters::LingoLinq` reuse block): only pictures the importer can edit
  are marked `preserve_source_image`.
- **Skin lookup** (`ButtonImage#skin_lookup_source_for`, used by both
  `Board#enrich_button_images_for_skin_worker` and the scheduler in `JsonApi::Board`): a
  board's label chooses the stored result only for a picture its owner can edit; other
  pictures use their own word, and a board that cannot search a picture neither queues nor
  marks its lookup.
- **LessonPix** (`Api::UsersController#protected_image`, `protected_image_access_users`): the
  viewer's own access first; then the user in the picture address only when the viewer
  supervises that user, not counting admin-organization managers
  (`Supervising#supervisor_for?(user, include_admin_managers)`, default unchanged); then the
  viewer's supervisees, matching the board data's entitlement
  (`User#enabled_protected_sources(true)`). Anyone else gets the free picture.

## Verification

- Each fix has a test that failed before it and passes after, and each was falsified (fix
  removed, test red, fix restored). Keep-tests cover the behaviour that must not change:
  library-to-library swaps, the user's own copies, the owner's own board, a supervisor's
  access through the people they supervise.
- Affected spec files after rebasing on develop: 2,094 examples, 0 failures.
- Production, read-only count on 2026-12-13 (audited runner, read-only transaction, counts
  only): no user data found on shared pictures, so no cleanup is needed. LessonPix is not
  configured in production.
- Reviews: local red-team (`/adversary-review-local`, two slices; its three findings were
  reproduced and fixed), then the canonical `/review-pr` (approve with follow-ups) and
  `/adversary-review` (one follow-up fixed: LessonPix sharing now runs only from supervisor
  to supervised, never the reverse; reviewed again in a third round).

## Known behaviour changes (intended)

- A swap from a user's own copy of a library symbol onto shared pictures no longer carries
  that copy's alternates.
- An imported board that reuses a picture the importer cannot edit no longer protects that
  picture from the skin lookup.
- A picture with no word of its own is looked up only from a board whose owner can edit it.
- Organization managers (other than the admin organization's) can still use their members'
  LessonPix access, which is the app's existing supervision model. A supervised person never
  uses their supervisor's LessonPix access; the board data never offered it.

## Follow-ups (not blocking; nothing reaches them in production today)

- `protected_image` tries each supervisee in turn on a miss; filter to supervisees with
  LessonPix access and cap the list before LessonPix is configured in production.
- Repeated swaps can queue repeated `generate_fallback` jobs (no dedupe).
- `check_for_cached_copy` (pre-existing) can copy a fallback between pictures with the same
  protected address and label; review before LessonPix is configured.

## Housekeeping

The local test database had leftover `audit_events` rows written outside any example, which
failed user_spec's `AuditEvent.count` examples; they were cleared with `psql` (a
`rails runner` would have added another audited row).
