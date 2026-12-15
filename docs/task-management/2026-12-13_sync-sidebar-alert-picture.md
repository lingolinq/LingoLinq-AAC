# The sidebar's Alert picture is saved for offline use

Date: 2026-12-13. Branch `traci/fix/sync-sidebar-alert-picture`.
Source: the #1328 session's dev check (2026-12-07, `sarah_chen_slp`, Android emulator): on a Shared Device sign-in,
offline, Crisis Vocabulary open, the sidebar's "Alert" button showed a broken-picture icon.

## Fact sheet

Where the value is read
- CONFIRMED `app/frontend/app/models/user.js:682-701` `sidebar_boards_with_fallbacks`: every shown sidebar entry
  (hidden ones skipped) swaps its `image` for `persistence.find_url(image)`, the device's saved copy, when there is one.
- CONFIRMED `app/frontend/app/templates/user/board-detail.hbs:2220-2232`: the sidebar `<img>` has
  `onerror="button_broken_image(this)"`.
- CONFIRMED `app/frontend/app/utils/button.js:1130-1200` `broken_image`: swaps in `templateHelpers.path('images/square.svg')`
  (`/images/square.svg` on the web); once that fails too, `find_fallback` looks up a saved copy of it
  (`persistence.find_url(fallback)`).

Every shape it can hold
- CONFIRMED `app/models/user.rb:4889-4897` `default_sidebar_boards`: five entries with a `key` (a board) and
  `{'name' => "Alert", 'special' => true, 'alert' => true, 'image' => '.../to%20sound.png'}` with NO key. Live account on
  dev (2026-12-13 read): Yes/No, Inflections, Keyboard, Crisis Vocabulary with keys; Alert without.
- Entries may be `hidden` (sidebar editor), and an image may be a `data:` URI or empty.

Where the sync saves sidebar pictures
- CONFIRMED `app/frontend/app/utils/offline_sync_seeds.js:46-50`: only entries with a `key` become seeds; the picture is
  saved while visiting that board (`services/persistence.js:3160-3168`, `next.image`). A keyless entry's picture is
  never saved. Nothing else saves it (grep of `store_url(` in `services/persistence.js`).
- CONFIRMED `app/frontend/app/utils/offline_shell.js:9-13`: a shared device keeps no offline app copy, so
  `/images/square.svg` is not on the device; a trusted one has it from the service worker. The 12-07 screenshots
  match: trusted offline = placeholder, shared offline = broken icon.

## Fix

`utils/sidebar_pictures.js` (new): the sync's "sync user data" step (`sync_user`) also saves the pictures of the shown
sidebar entries that open no board (kept, as board pictures are), each optional
(`utils/optional_picture.js`: never fails the sync; a full device still does). `services/persistence.js` edits are
line-neutral (`.eslint-todo` pins).

Candidates weighed: (a) make keyless entries seeds: the board walk expects a board and would report a failed board;
(b) save in `sync_contacts`: that step is about people; (c, chosen) `sync_user`, where the person's own picture is saved.

## Tests

`tests/unit/services/persistence-sync-sidebar-pictures-test.js` (new; 7 at first, 8 now, see the reviews below). Red before the fix: 4 fail (saved and
kept; placeholder saved, since dropped; on-device still kept; full device fails), 3 pass (guards). Green after: 105/105 with
`/persistence sync|offline.?sync.?seeds|Unit \| Utils? \| button|sidebar/i`. ESLint gate: no new findings in these
files (the `device-settings.js:54` row is the known main-checkout report).

## Adversarial review of 6fe2950f6 (2026-12-14), each finding checked in the code

- Medium, CONFIRMED (`utils/button.js:1218` compares `image.src`, an absolute address, with the relative fallback):
  a saved placeholder would never be swapped in. Also Low, CONFIRMED: in the installed app the relative placeholder
  path goes to the image proxy and gets a 400 each sync. Done: the placeholder half is dropped. The Alert picture
  itself is the reported bug and is fixed; the shared-device placeholder (any failed picture) needs a change to
  `broken_image` and shared devices are out of scope until about 2027-01-01 (AGENTS.md stage line). Follow-up only.
- Low, CONFIRMED: a non-text sidebar `image` (only from a crafted request) made `LingoLinq.remote_url` throw and fail
  the sync. Done: `typeof` check, with a test row.
After: 105/105 on the same filter; ESLint clean on both new files.

## Adversarial review of 4363d47ca (2026-12-14)

- Low, CONFIRMED (`services/persistence.js:2269`: a timed step must call `store_url_now`, not the queued
  `store_url`): the sidebar pictures used `store_url`, so on a first sync (Android app: 1 download slot) the Alert
  picture could wait behind board pictures past its 15 s and log a timeout. Done: `store_url_now`, as the profile
  picture; the tests now fail if the queued `store_url` is used.
- Low, CONFIRMED: the added "profile picture alone fills the device" test duplicated the existing
  `persistence-sync-pictures-test.js:49` (a reviewer's mutant failed both). Removed; that path was already covered.

## Adversarial review of ffc5c904e (2026-12-14)

- Low, CONFIRMED (`utils/picture_downloads.js:39` `save_or_join`; `app/models/user.rb:4895`; `services/persistence.js`
  `sync_supervisees` syncs supervisees at once): calling `store_url_now` directly skipped the queue's join, and every
  account's Alert has the same address, so a supervisor's device could save one file several times at once and one
  write could fail. Done: `save_or_join` (direct, joined). Test: two `sync_user` at once download it once.
- Low, CONFIRMED: no test set `avatar_url`, so the first-sync branch (profile picture and sidebar together) was
  untested; dropping `sidebar` from that `RSVP.all` passed every test. Done: a test for a full device on that branch.
Mutants: plain `store_url_now` fails only the join test; dropping `sidebar` fails only the first-sync test.
After: 106/106 on the same filter; ESLint clean.

## Not done yet
- Browser check offline (shared device) after merge on dev.
