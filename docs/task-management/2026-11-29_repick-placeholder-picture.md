# Picking a picture already shown on a loaded board fails with a 400 (mobile #3 F2) (2026-11-29)

From lingolinq_mobile #3's follow-ups (found in the #1255 click-test, `2026-10-30_upload-retry.md:636-640`).

## Symptom

Pick a picture (search or library) whose URL is already shown on a loaded board: the button keeps its old
picture and the server answers 400 "content type required for image creationg". Same before #1255.

## Fact sheet (fix-proposal; read on origin/develop at the branch point)

**(a) Where the picked record is chosen and saved.**
- `services/content-grabbers.js` `save_image_preview`: candidates for the picked URL come from every image in the
  store (`peekAll('image')`), ranked editable, then unknown and complete, then not editable, then
  `matching_images[0]` (`:1575-1578`). CONFIRMED.
- A board's pictures are first shown through placeholders: `utils/button.js:619-625` creates a record with only
  `url`, sets the server id and `incomplete = true`; it starts `isNew` and has no `content_type` or permissions.
  (Corrected 2026-11-30 after the adversary review: a later `findRecord`, e.g. `models/board.js:389`, loads it and
  clears `isNew` and adds permissions; nothing clears `incomplete`. The fix ranks by permissions first, so a
  loaded record is still reused.)
  CONFIRMED.
- A placeholder has no permissions, so `image_edit_state` calls it unknown; the second step skips it as
  incomplete; only the last-resort `matching_images[0]` can return it. CONFIRMED.
- That record is then `isNew`, so `:1592-1593` saves it with `save_record` before `content_type` is copied at
  `:1595`. CONFIRMED.

**(b) Every shape at pick time.**
| Case | Today |
|---|---|
| No record for the URL | `save_new_image` creates one with an inferred `content_type`. Works |
| A full record the person can edit | PUT in place. Works (test "updates the picture in place") |
| A full record they cannot edit | Copy-on-write to a new record. Works |
| A saved record and a placeholder | The saved record wins. Works (test "prefers a saved picture to a placeholder") |
| Only a placeholder | **The bug**: the placeholder itself is POSTed without `content_type`; 400 |
| Data and blob URLs | Separate branches, not affected |

**(c) Cross-file claims.**
- Server: `app/controllers/api/images_controller.rb:8-9` returns 400 when `content_type` is missing. CONFIRMED.
- The placeholder fallback was kept on purpose by #1255 (comment at `:1566-1568`), but the existing test already
  expects a placeholder to be "left alone, not saved as the user's choice". CONFIRMED.
- Both board pages use the same `save_image_preview`. CONFIRMED (no view branch).

## Candidates

1. **Chosen: never reuse a placeholder.** Drop `|| matching_images[0]`, so a placeholder-only match goes to
   `save_new_image()`. Cost: no dedupe against the placeholder (a new record, like copy-on-write);
   `save_record` still dedupes against saved records.
2. Load the real record first (`findRecord` when the match is incomplete), then rank it. Keeps dedupe, adds a
   round trip and fails offline.
3. Rejected: copy `content_type` onto the placeholder. It would POST a record that already carries a server id,
   and change a placeholder other buttons share.
4. Rejected: have the server infer the type. Hides the client bug; same id problem.

## Test

Red first: `tests/utils/picture_grabber-test.js` "creates a new record when only a placeholder matches".
Mutation that must turn it red: restore `|| matching_images[0]`.

## Result

- **Fix:** `services/content-grabbers.js:1575-1578` drops the last-resort `matching_images[0]`; a placeholder-only
  match falls through to `save_new_image()` (`:1631`), the same path as a picture nobody has loaded. Kept to the
  same line count so the file's `.eslint-todo` rows stay anchored.
- **Red first:** the new test failed on develop because the POSTed record was the placeholder itself
  (`posted.record === placeholder`), with Ember Data warning that a RecordIdentifier's id cannot change
  ("Attempted to set id ... to '1_9151'"). The other 13 matching tests passed.
- **Falsification:** the red run is the code with the fallback in place, i.e. the mutation; restoring it gives
  that failure.
- **Green:** `npx ember test --filter "/pending media|pending image|save after media|save-waiting|Save waits for
  uploads|soundGrabber|pictureGrabber|editManager|contentGrabbers/i"`: 332 tests, 329 pass, 3 skip (existing),
  0 fail.
- **Lint:** `lint:js:ci` new=0, the same as develop.
- **Not run:** a browser pick of a picture already on a board. A real pick goes through picture search, which
  the local stack's seed boards do not set up; the unit test drives the same `save_image_preview` with the
  store state a loaded board leaves. The full Ember suite (CI runs it).
