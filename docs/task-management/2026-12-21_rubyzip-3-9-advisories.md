# Bump rubyzip to 3.9.0 for three advisories published 2026-12-21

Branch `traci/security/rubyzip-3-9`, from `develop` at `e1bfca6ee`.

## What was wrong

`security-scan` failed on PR #1623 (head `88cecabad`, CI run 50930013905) at the
`bundle-audit check --update` step of `.github/workflows/ci.yml`. That PR changes no
gems. `develop`'s last CI run (`e1bfca6ee`, 2026-12-21 11:53 UTC) passed. A local
`bundle-audit check --update` (ruby-advisory-db commit `234f83b25`, updated
2026-12-21 17:12 -0500) reports rubyzip 3.6.0 against:

| Advisory | Criticality | Fixed in |
|---|---|---|
| GHSA-52ff-mjh2-chm5: AES-encrypted entries can be modified without detection (authentication code check skipped) | Medium | >= 3.7.1 |
| GHSA-8r6w-687c-6m4x: a crafted zip allocates memory far out of proportion to its size | Medium | >= 3.7.1 |
| GHSA-fmhr-2h97-2qjq: `Zip::File#read` and `Entry#get_input_stream` ignore `validate_entry_sizes` (zip bomb) | High | >= 3.9.0 |

So `develop` fails the same check from its next run, and every open PR does on its next push.

## Open PRs checked (2026-12-21)

No open PR bumps rubyzip. The only open PR touching `Gemfile` or `Gemfile.lock` is the
release PR #1624 (staging to main), and its diff has no rubyzip line. No Dependabot PR
for rubyzip is open.

## Why 3.9.0

rubygems.org (read 2026-12-21) lists 3.6.0 (2026-09-01), 3.7.0, 3.7.1, 3.8.0
(2026-12-20) and 3.9.0 (2026-12-21). 3.9.0 is the smallest version that clears the
High one, and the latest. The `Gemfile` floor moves from `>= 3.4` to `>= 3.9.0`, the
`bundler-audit minimum` pattern the other floors in the `Gemfile` use, so a later relock
cannot go back.

## Where rubyzip is used, against the 3.7 to 3.9 changes

Changelog read 2026-12-21:
https://raw.githubusercontent.com/rubyzip/rubyzip/master/Changelog.md

Callers (grep of `app/`, `lib/`, `config/` and the installed `obf-0.9.9.3`):

- `obf` `OBF::Utils.load_zip`: `Zip::File.open(path)`; the `Zipper` reads with
  `glob(path).first.get_input_stream.read`, `@zipfile.read(path)`, `entries`, `glob`.
  `validator.rb` reads `glob(path)[0].size`. Both rescue `Zip::Error`.
- `config/initializers/zip_kit_patch.rb`: `build_zip_rubyzip3` uses
  `Zip::File.open(dest_path, create: true)`; `build_zip` is aliased to it.

Changes that reach those calls:

- 3.9.0 checks entry sizes whenever an entry is read, not only on extract. This is the
  fix for GHSA-fmhr and is exactly the `get_input_stream.read` and `File#read` path.
  The expected size comes from the central directory (`rubyzip-3.9.0/lib/zip/input_stream.rb:270-276`),
  so data-descriptor and zip64 archives read as before. A file holding more data than its
  central directory says now raises `Zip::EntrySizeError` (a `Zip::Error`). The import path
  `OBF::External.from_obz` has no rescue, so that error reaches the generic `rescue => e` in
  `app/models/progress.rb:257` and the import fails like any corrupt file. (An earlier draft
  said `obf` rescues it; it only does in `identify_file` and the validator, which import
  does not call.)
- What 3.9.0 does NOT stop: an archive that states its true, huge size. obf's
  `Zipper#read` never checks `entry.size` before reading, so an honestly declared 50 MB
  entry in a ~49 KB OBZ still reads in full (adversarial review reproduced it on 3.9.0).
  Pre-existing; listed as a follow-up in the PR.
- 3.9.0 skips extracting entries with a NULL byte in their name. We do not call
  `extract`.
- 3.8.0 raises `Zip::Error` for a truncated or damaged end-of-central-directory record;
  `obf` already rescues `Zip::Error` there.
- 3.8.0 adds an option to allow duplicate entry names, off by default
  (`Zip.allow_duplicate_entry_names = false`, `rubyzip-3.9.0/lib/zip.rb:82`), and
  `File#get_output_stream` still replaces an existing entry (`file.rb:250-254`). So writing is
  unchanged. (An earlier draft read the changelog as "now keeps two entries"; the code says
  otherwise.) rubyzip writes only when `OBF_ZIPKIT_PATCH=0`; by default `build_zip` writes
  through zip_kit.
- 3.7.0 adds AES encryption; 3.7.1 bounds the central-directory read and Inflater
  memory. No caller change.

## Verification

- `bundle lock --conservative --update rubyzip`: the lockfile changes only `rubyzip (3.6.0)`
  to `(3.9.0)` and the `DEPENDENCIES` floor.
- `bundle-audit check --update` (advisory db `234f83b25`): "No vulnerabilities found".
- `Zip::VERSION` is 3.9.0 and `Zip::EntrySizeError < Zip::Error`, so the `rescue Zip::Error`
  in `obf` covers the new size check.
- `spec/lib/converters`, `spec/lib/exporter_spec.rb`, `spec/lib/uploader_spec.rb` locally:
  375 examples, 23 failures with 3.9.0, and 375 examples, 23 failures on `develop`
  (`e1bfca6ee`, rubyzip 3.6.0) in a separate worktree. 22 are the same examples (the
  `lingo_linq_spec` export/import, `open_board_import_spec:24`,
  `protected_board_import_spec:117`, `uploader_spec:263`): they fail locally without the
  bump, so they are local-environment failures, not this change. The 23rd differed
  (`uploader_spec:2634` with the bump, `:2661` on develop, both `remote_remove`/retry
  examples that never touch zip). Run alone twice with the bump, `:2661` failed once and
  passed once: order or Redis state, not rubyzip. `obz_spec` and
  `rubyzip_path_traversal_spec` passed in every run. CI's rspec is the full check.

## Release

`staging` and `main` both still lock rubyzip 3.6.0 (read 2026-12-21). `main` requires
`security-scan`, so the release PR (#1624) fails that check on its next run until this bump
reaches staging through the next freeze branch.

## Adversarial review (2026-12-21, head `cfc0b1e10`)

Ship with conditions; no Critical or High. Five findings, each checked against the code
before acting: the two wrong claims above (corrected), the honest-size zip bomb and the
release note (both in the PR body as follow-ups), and a missing lessons entry (added to
`learnings-archive/2026-12.md`). It built 13 archives (zip_kit, rubyzip 3.6 and 3.9, Python
with data descriptors, stored and zip64, Info-ZIP) and read every entry under 3.6.0 and
3.9.0 with identical results.
