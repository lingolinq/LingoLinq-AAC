# 2026-12-04: ship the Periodic Table board sets as built-in boards

Decision (Scot, 2026-12-04): the two Periodic Table sets ship as built-in board sets, not only as
files people import.

## What was checked

- `lib/system_board_sources.rb`: `ensure_crisis_vocabulary!` imports one committed OBZ into the
  system board account (`SYSTEM_BOARD_USER_NAME`, default `lingolinq`).
- `lib/curated_vocabulary_sources.rb`: a catalog of curated sets with an idempotent
  `import_entry!` (skips when `lingolinq/<root_slug>` exists) and the same post-processing for
  every set (root public and listed, children public and unlisted). Entries are fetched from the
  static S3 bucket, with a `tmp/seed-boards/` fallback.
- Neither import runs on deploy. `lingolinq:import_curated_vocabularies` is run by hand per
  environment, or by `db:seed` with `SEED_IMPORT_CURATED_VOCABULARIES=1` (`lib/beta_seed.rb`).
- `public/system-boards/` is not a data-bearing path (`.claude/rules/data-bearing-paths.md`).

## What changed

- Two catalog entries with a new `bundled_path` key pointing into `public/system-boards/`.
  `import_entry!` reads a bundled entry from that path and never fetches S3; `upload_all!` skips
  bundled entries.
- Packages moved from `output/periodic_table/` to `public/system-boards/`; the generator's
  review files moved to `scripts/periodic_table/build/`; `browser_import/` removed.

## Notes

- Re-running the generator in this container gave different zip bytes from the committed
  packages (sha256 7aff3f0a... before, e66e2207... after) with identical unzipped contents
  (`diff -rq` empty). The compressor output depends on the zlib build, so "byte-identical run to
  run" holds within one environment only.
- RSpec could not run here: the repo needs Ruby 3.4.4, the container has 3.3.6, and the
  ruby-build download was blocked. The new examples run in CI.
