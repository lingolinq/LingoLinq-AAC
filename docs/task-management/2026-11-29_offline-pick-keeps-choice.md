# A picture picked offline loses "keep my chosen picture" (mobile #3 F5) (2026-11-29)

Traci decided 2026-11-29: copy while offline (and fix the stale flag after a refused replay).

## Fact sheet (fix-proposal; read on origin/develop at the branch point)

**(a) What the person loses.** `preserve_source_image` (`button_image.rb:194-197`) keeps the picked picture when
the board's symbol library is swapped (`board.rb:2951-2953`), when label search enriches images
(`button_image.rb:284-294`), and for skin tones (`:335-344`). CONFIRMED.

**(b) Shapes.** `image_edit_state` (`services/content-grabbers.js:30-34`): `editable`, `not_editable` (permissions
sent), `unknown` (no permissions: images loaded with a board, `board.rb:2544`, and their offline copies).
- Online, unknown: the PUT answer carries permissions; a refused one is detected and copied (`:1612-1619`).
- **Offline, unknown: the bug.** `DSExtend.updateRecord` stores a local copy marked changed and resolves with it,
  still without permissions (`utils/persistence.js:4512-4519`), so the check at `:1612` cannot fire: the shared
  library record is returned, with the flag set in memory. CONFIRMED.
- Offline, no record for the URL: `save_new_image` already creates a `tmp_` record, synced later. CONFIRMED.

**(c) At sync.** `sync_changed` replays the queued image change as a PUT (`services/persistence.js:3557`). The server
answers a non-editor with the image unchanged and 200 (`images_controller.rb:50-53`), without
`preserve_source_image` (`json_api/image.rb:45`), so the choice is dropped silently and the record in memory keeps
the flag the server never stored. CONFIRMED (the in-memory part ASSUMED from Ember Data, as the comment at
`content-grabbers.js:1614` says).

## Change

1. `content-grabbers.js:1583`: offline, an `unknown` record is treated like `not_editable`: reuse it only if its
   flag is already set, otherwise `save_new_image()` (a record the person owns, created offline with a `tmp_` id and
   given a real one at sync, as offline uploads already are). Never set the flag on the shared record offline.
2. `utils/refused_preserve.js` `forget_refused_preserve`, called after each replayed save in `sync_changed`: an image
   replay that sent the flag and came back `not_editable` gets the flag cleared in memory, as the online pick does.

Rejected: the sync-makes-the-copy option (sync cannot tell which button the pick was for); sending permissions with
board images (board JSON is shared across viewers, permissions are per viewer).

## Test

Red first: `tests/utils/picture_grabber-test.js` "offline, a picture loaded with a board gets a copy the person
owns" (mutation: drop the offline clause); `tests/unit/utils/refused-preserve-test.js` for the helper.
