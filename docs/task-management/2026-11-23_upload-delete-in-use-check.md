# A destroyed record deletes only its own unused media file (2026-11-23)

Branch `traci/security/upload-delete-in-use-check` (PR #1370). Register entry LL-c5fe781c55 (#1383). Details beyond this
log are kept out of the public repo, under the security disclosure policy.

## The rule

When a picture, sound or video record is destroyed, its file in the uploads bucket is deleted only when
`Uploader.removable_by_destroyed_row?` allows it:
- the key is in a media folder (`images/`, `sounds/`, `videos/`), with no dot segments, escapes or control characters,
  and is not a derived `.raster.png`;
- the record that uploaded it no longer exists;
- no picture, sound or video record still names the file, in any stored address form or by the exact address.

The decision runs once, in `after_destroy`, inside the destroy's transaction, and queues the existing
`Uploader.remote_remove` job. If the job cannot be queued, the destroy rolls back, as before; a job already queued is
not withdrawn if a later step rolls the destroy back (also as before). A file that is kept is logged by the record's
class and id only, never by its key.

## Decisions

- Decided once, in the transaction, with the existing job. An earlier version of this branch decided after commit and
  checked again in a new job; review found that it lost deletions when the job could not be queued, needed a new job
  name across deploys, and logged a key. That version is replaced.
- Specs written for that version were replaced (Traci approved, 2026-11-29). The two legacy specs that used the address
  `asdf` now use the record's own upload address, assertions unchanged (Traci approved, 2026-11-23).
- Existing issues found in the same code are tracked separately, not fixed here (AGENTS.md, an issue already in code a
  PR touches never blocks it).

## Tests

- `spec/models/concerns/uploadable_removal_spec.rb` (17) and the sounds controller example.
- Falsified: ten mutants (each gate removed, the in-use list narrowed, the exact-address match dropped, after-commit
  timing, a swallowed enqueue error, the kept-file log removed, the old same-kind check), each caught by its own spec.
- Affected suites (uploader, button image, button sound, user video, media object, uploadable, flusher, deleted board,
  and the sounds, images and videos controllers): 656 examples, 0 failures, 5 pending (pre-existing).

## Deploy

- The job name is unchanged, so old workers run new jobs and the reverse.
- Before deploy, check the queue for `Uploader.remote_remove` jobs queued by the old code, and do not requeue failed
  ones without checking them.
