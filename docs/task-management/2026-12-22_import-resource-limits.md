# Board and sound import get resource limits (2026-12-22)

Branch `traci/security/import-resource-limits`, from `develop` at `f437e7750`. Follow-up from the
#1625 review. This repo is public, so this log stays at claim level: board and sound import lacked
resource limits, so one upload could use up the import worker's memory or time. The specifics,
including the review harness results, went to the maintainers privately.

## What changed

1. **Import URLs.** Board and sound import (`Api::BoardsController#import`,
   `Api::SoundsController#import`) accept only the importer's own upload, the URL the no-url branch
   of the same action hands out (`imports/{boards,sounds}/<gid>/upload-<nonce>.<ext>`), as the
   JSON-bundle import already did. `Uploader.valid_import_upload_url?` shares one host-stripping
   helper (`Uploader.uploads_remote_path`) with `import_bundle_remote_path`, whose behaviour is
   unchanged. The only in-repo callers are the upload flows in `services/content-grabbers.js`
   (sounds and boards), which send that URL back. An outside client that imported by URL now gets
   a 400 `invalid import URL`. Traci approved the spec change this needs: the board and sound
   controller specs "should schedule processing for url" pinned an outside `http://` URL.
2. **Work per import.** `lib/import_limits.rb`, applied by an always-on initializer
   (`config/initializers/import_limits.rb`, not inside the `OBF_LINGOLINQ_PATCH` export switch) and
   scoped to `Converters::Utils.remote_to_boards` and `Uploader.remote_zip` by
   `ImportLimits.during_import`, so PDF export of server-built OBZ files is untouched. Inside an
   import it limits how many entries a zip may declare (checked before it is opened, with rubyzip's
   own `Zip::File.count_entries`), how much one entry and the whole import may read (every read
   counts, at least 16 KB each), how much board JSON one entry and the whole import may hold, the
   size of a plain `.obf` download, and how many buttons, images and sounds one board may list. A
   breach raises `Progress::ProgressError`, so the import ends as an errored progress.

Caps: 20 MB per entry (`Uploadable::LARGE_IMAGE_MAX_BYTES`), 20,000 entries, 300 MB read per
import, 4 MB per board JSON, 32 MB of board JSON per import, 5,000 buttons, images or sounds per
board.

Rejected: keeping outside import URLs behind a download size and time limit (more code, weaker
guarantee, no in-repo caller needs it); a single cap on the archive's total declared size (does not
count repeated reads or parsed JSON).

## Real sets under the caps

Measured with plain Ruby (no Rails, no database) through `OBF::External.from_obz` inside the
import scope. The first four ship in `public/system-boards/`; the last four are public OpenAAC
example sets the adversarial review downloaded.

| Set | File | Entries | Charged | Board JSON |
|---|---|---|---|---|
| periodic-table | 0.2 MB | 190 | 10.7 MB | 0.4 MB |
| periodic-table-high-contrast | 0.2 MB | 190 | 10.7 MB | 0.4 MB |
| crisis-vocabulary | 0.6 MB | 50 | 0.9 MB | 0.1 MB |
| keyboard | 0.05 MB | 24 | 0.4 MB | 0.03 MB |
| quick-core-112 | 67.1 MB | 4,517 | 106.8 MB | 6.3 MB |
| vocal-flair-84-with-keyboard | 54.3 MB | 3,747 | 85.9 MB | 4.7 MB |
| sequoia-15 | 35.5 MB | 2,388 | 55.4 MB | 6.7 MB |
| quick-core-60 | 33.3 MB | 2,147 | 50.4 MB | 2.3 MB |

The read budget was first 400 MB, lowered to 200 MB after review, then set to 300 MB once the
minimum charge put quick-core-112 at 107 MB: about 2.8x headroom over the largest real set.

## Verification

- Red first: the two controller refusal specs failed on develop with the own-URL specs passing;
  `spec/lib/import_limits_spec.rb` could not load (`ImportLimits` did not exist).
- After the fix: `spec/lib/import_limits_spec.rb` (14 examples), the board and sound import
  controller specs, and the `Uploader.valid_import_upload_url?` table pass.
- Mutations, each turning `import_limits_spec.rb` red, files restored from copies: counting each
  entry once; the budget applied outside an import; no import scope in `remote_to_boards`; none in
  `Uploader.remote_zip`; no minimum charge; no board JSON caps; no per-board item check; no plain
  `.obf` size check.
- Regression (first round): `spec/lib/converters`, `exporter_spec`, `uploader_spec`, the boards and
  sounds controller specs, `button_sound_spec` and `spec/initializers`: 955 examples, 33 failures
  with the fix; 944 examples, 33 failures on `develop` (`f437e7750`) in a separate worktree; the
  failing examples are identical (local-environment failures, as in the 2026-12-21 rubyzip check).
- Regression (after the review fixes, same files): 961 examples, 33 failures; the failing examples
  are again identical to `develop`'s.
- Also trimmed to claim level here: the 2026-12-21 rubyzip task log and its lessons entry.

## Reviews

- Senior-dev pass on `c39e4e776`: approve with comments, no Critical, High or Medium. Acted on: a
  table spec for the URL check. Not acted on: the swallowed error in sound import's
  `MessageBank.json` read (`button_sound.rb`, pre-existing `rescue nil`; the import still fails), and
  a long WAV meeting the 20 MB entry cap (unlikely for browser recordings).
- Adversarial pass on `c39e4e776`: ship with conditions, no Critical or High. Acted on: board JSON
  caps, per-board item counts, a minimum charge per read with one entry lookup, the read budget, the
  "another user" spec ids, and this log (it now stays at claim level). Left as follow-ups: an
  over-limit import shows the generic "make sure you uploaded a valid file" message, and a sound
  import refused part-way keeps the sounds saved before the refusal (pre-existing for any
  mid-import failure).
