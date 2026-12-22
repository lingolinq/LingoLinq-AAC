# Board and sound import get resource limits (2026-12-22)

Branch `traci/security/import-resource-limits`, from `develop` at `f437e7750`. Follow-up from the
#1625 review. This repo is public: this log stays at the level of the claim (board and sound import
lacked resource limits); the details went to the maintainers privately.

## Fact sheet

(a) Where the values are read

- The import URL: `Api::BoardsController#import` passes `params['url']` to
  `Progress.schedule(Board, :import, ...)` unchecked (`app/controllers/api/boards_controller.rb:1025-1031`);
  `Api::SoundsController#import` does the same for `ButtonSound.import_for`
  (`app/controllers/api/sounds_controller.rb:42-43`). The worker fetches it in
  `Converters::Utils.remote_to_boards` (`lib/converters/utils.rb:111-123`) and `Uploader.remote_zip`
  (`lib/uploader.rb:913-925`). CONFIRMED.
- Zip entries: obf's `OBF::Utils.load_zip` opens with `Zip::File.open`, which builds one entry per
  record the end-of-central-directory record declares (rubyzip 3.9.0 `central_directory.rb:206`).
  `Zipper#read` and `#read_as_data` read whole entries with no size check (obf 0.9.9.3
  `lib/obf/utils.rb:428-443`), and `OBF::External.from_obf` reads an entry once per item that
  references it (`lib/obf/external.rb:310-316`). CONFIRMED.

(b) Every shape the URL can hold

- The app's own upload flow: `https://<UPLOADS_S3_BUCKET>.s3.amazonaws.com/imports/boards/<gid>/upload-<nonce>.(obf|obz)`
  (`boards_controller.rb:1034-1039`) and `.../imports/sounds/<gid>/upload-<nonce>.zip`
  (`sounds_controller.rb:46-50`), sent back through `success_url` by
  `content-grabbers.js:2568` (sounds) and `:3166` (boards). CONFIRMED: the only in-repo callers.
- Anything else a client posts. No in-repo caller sends one; an outside API client might (ASSUMED,
  not checkable from the repo). The JSON-bundle import already accepts only its own upload path
  (`Uploader.valid_import_bundle_url?`, `lib/uploader.rb:1019`).

(c) Cross-file claims

- `Zip::File.count_entries(path)` reads the same EOCD records `Zip::File.open` uses, without the
  entries (rubyzip 3.9.0 `file.rb:171-181`, `central_directory.rb:59-63`). CONFIRMED.
- rubyzip 3.9.0 refuses to return more data than an entry's central-directory size
  (`input_stream.rb:270-279`), so the declared `entry.size` bounds what a read returns. CONFIRMED.
- The same `Zipper` serves PDF export of OBZ files the server builds (obf `pdf.rb:446-466`), so a
  read limit must apply only inside imports. CONFIRMED.

## Proposal

1. **Import URLs:** board and sound import accept only the importer's own upload path, checked at
   the API like the JSON-bundle import. Shared in `Uploader` (one host-stripping reader, one
   pattern per kind). Rejected: keeping outside URLs with a download size/timeout limit; more code,
   weaker guarantee, and no in-repo caller needs it. Traci approved the spec change this needs
   (`boards_controller_spec.rb` and `sounds_controller_spec.rb` "should schedule processing for
   url", which pin an outside `http://` URL).
2. **Zip reads:** `lib/import_limits.rb` holds an import-scoped budget. Inside
   `ImportLimits.during_import`, `load_zip` first checks the declared entry count, and every
   `Zipper#read` / `#read_as_data` is charged its declared size against a per-entry cap and a
   running total. Applied by an always-on initializer (not inside the `OBF_LINGOLINQ_PATCH` export
   kill switch), scoped to `remote_to_boards` and `Uploader.remote_zip`, so PDF export is
   untouched. A breach raises `Progress::ProgressError`, so the import ends as an errored progress.
   Rejected: one cap on the total declared size of the archive (does not count repeated reads).
3. Caps: per entry 20 MB (`Uploadable::LARGE_IMAGE_MAX_BYTES`), 20,000 entries, 400 MB read per
   import. Real board sets in the repo stay far below them (checked below).

Risks: an outside client that imports by URL stops working (it gets a 400 naming the reason).
A very large real board set could meet the read cap; the check below measures the repo's largest.

Tests (each must fail before the fix): an outside URL is refused for boards and sounds and an own
upload URL is scheduled; an entry over the per-entry cap, repeated reads over the budget, and an
entry count over the cap each end the import with no boards created; a real OBZ imports unchanged
under the real caps; reads outside an import are not limited. Mutation: counting each entry only
once must fail the repeated-reads test; a global (not import-scoped) budget must fail the
outside-an-import test.

## Verification

- Red first: the two controller refusal specs failed on develop with the own-URL specs passing;
  `spec/lib/import_limits_spec.rb` could not load (`ImportLimits` did not exist).
- After the fix: the 9 `ImportLimits` examples and 11 board/sound import controller examples pass.
- Mutations, each turning `import_limits_spec.rb` red: counting each entry once (3 failures,
  including the board-import case), the budget applied outside an import (3, including "does not
  limit reads outside an import"), no import scope in `remote_to_boards` (1) or in
  `Uploader.remote_zip` (1). Files restored from copies.
- Real sets under the real caps, measured with plain Ruby (no Rails, no database):

  | Set | File | Entries | Read in one import |
  |---|---|---|---|
  | periodic-table.obz | 224 KB | 190 | 1.72 MB |
  | periodic-table-high-contrast.obz | 223 KB | 190 | 1.72 MB |
  | crisis-vocabulary.obz | 615 KB | 50 | 0.67 MB |
  | keyboard.obz | 50 KB | 24 | 0.11 MB |

  The caps are 20 MB per entry, 20,000 entries and 400 MB read per import.
- Regression: `spec/lib/converters`, `exporter_spec`, `uploader_spec`, the boards and sounds
  controller specs, `button_sound_spec` and `spec/initializers`: 955 examples, 33 failures with the
  fix; 944 examples, 33 failures on `develop` (`f437e7750`) in a separate worktree; the failing
  examples are identical (local-environment failures, as in the 2026-12-21 rubyzip check). The 11
  extra examples are the new ones.
- Also trimmed to claim level here: the 2026-12-21 rubyzip task log and its lessons entry.
