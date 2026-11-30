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
  `url`, sets the server id and `incomplete = true`; it stays `isNew` and has no `content_type` or permissions.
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
