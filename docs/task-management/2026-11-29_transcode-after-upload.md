# 2026-11-29: queue media conversion only once the upload is in S3 (#1242)

Branch `traci/fix/transcode-after-upload`, from `origin/develop` at `fd48e5827`.

## Why

Found during the #1242 staging smoke test on 2026-11-29 (comment on #1242, "Video smoke test on
staging"). Two synthetic 6-second WebM videos, uploaded through the app's own flow:

| Video | Record created, job sent | Upload finished | Result |
|---|---|---|---|
| A | 21:45:47 | 21:45:49 | COMPLETE, `.mp4` and `.mp4.0000000.jpg` |
| B (upload held back 75 s) | 21:45:50 | 21:47:11 | ERROR 1404 "Unable to open input file ... HeadObject failed" |

The only retry is the daily `transcode_errored_records` (06:00 UTC, `lib/tasks/scheduler.rake:152`),
48 hours after the error at the earliest (`app/models/button_sound.rb:148-173`). Staging never runs it.

## Fact sheet (/fix-proposal step 1)

- (a) READ: `after_save :schedule_transcoding` (`app/models/concerns/media_object.rb:83-94`) queues
  once `settings['full_filename']` exists unless `transcoding_attempted`. The `full_filename` getter
  sets it and saves on first read (`app/models/concerns/uploadable.rb:58-66`). The create response
  reads it through `remote_upload_params` before the client uploads; `upload_to_remote` reads it before
  its own S3 POST. CONFIRMED (spot-checked; staging logs confirm the timing).
- (b) SHAPES: client remote upload; server fetch of an http `pending_url`; stored data URI; video
  `data:` URI kept as `pending_url`; url already stored. Writers of `pending`, `full_filename`,
  `transcoding_attempted`, `transcoding_in_progress`, `media_object_errors` listed in the proposal.
- (c) CROSS-FILE: `upload_success` does not re-queue (guard already set); videos are retried only by the
  daily task; `spec/models/concerns/uploadable_spec.rb:1399-1407` already documents the race and pins
  `transcoding_attempted == true` after a failed server upload.

## Proposal

Option A (chosen by Traci 2026-11-29): `schedule_transcoding` queues nothing while the file is not yet in
S3 (pending, or a server upload in flight); the save that confirms the upload queues it through the same
hook; the daily retry skips records still pending. B (check S3 before the job) and C (retry on 1404)
rejected as reactive or costlier.

### Adversary review (2026-11-29, origin/develop `fd48e5827`): proceed with changes

Each finding checked against the code before adopting it:

- **Medium, adopted:** `pending` is not "the file is in S3". A sound fetched from an http source whose S3
  post fails keeps `url` = source and `pending` false (`uploadable.rb:411-425`, verified), and the daily
  retry forces `schedule_transcoding(true)` on it. Guard instead on "url ends with full_filename", the test
  already used at `media_object.rb:163` (verified); extract one helper used in both places (Rule 0.6). The
  guard applies to the forced daily retry too. No new ivar, so no clash with `@uploading_to_remote`.
- **Medium, adopted:** drop the separate "daily retry skips pending" step. Pending rows have url NULL and
  `NULL NOT LIKE` already skips them, so that test could not go red. Test the reachable fallback state instead.
- **Low, to note in the PR:** two concurrent upload confirmations could each queue a job; the frontend sends
  one. Decide: lock the confirming save, or accept and record.
- **Low, to note in the PR:** today a record whose S3 post finished but whose confirmation never arrived still
  converts by accident; under the fix it stays pending (the frontend already treats that as failed).
- **Low, adopted:** if `uploadable_spec.rb:1407` changes (Rule 14, needs approval), invert it to expect no
  job after the failed post, keep the retried-upload assertion, fix the stale `media_object.rb:194` reference,
  and add a test that keeps the legacy reset at `uploadable.rb:341` covered.
- Pre-existing, outside scope: a video updated with a new http url overwrites the `.mp4` key and is never
  re-transcoded (`user_video.rb:58-60`).

## Staging results recorded elsewhere

- Narrow sweep (2026-11-29, audited run `lingolinq-scheduler-staging-mwrqv`, USER_KEY Traci): report-only,
  `unmatched=0` for the tone sound and video A. Their current outputs were already removed at destroy.
- Found: `Api::LessonsController#destroy` reads `params['lesson_id']` (route passes `id`) and never destroys.

## Learnings consulted

- `learnings-archive/2026-11.md` "upload_success leaves pending_url": the confirm save also schedules a
  server fetch for web-address pictures and sounds; pin the paths not being changed.
- `learnings-archive/LEARNINGS-2026-01_to_2026-09.md` clock-boundary pattern: read scheduled job args
  back instead of recomputing the prefix from `Time.now`.

## Open

- Rule 14: changing the expectation at `uploadable_spec.rb:1407` needs Traci's explicit approval.

## Result (2026-11-29)

- Fix: `MediaObject#stored_at_full_filename?` (url ends with full_filename), shared with
  `remove_derivative_remote_data`; `schedule_transcoding` returns before queueing until it is true, forced
  retries included. Stale comment above the legacy reset in `uploadable.rb` corrected.
- New tests (red on develop's code, green with the fix): `media_object_spec` "until the file is at its own
  S3 key" and "even when forced, while url points somewhere other than full_filename";
  `videos_controller_spec` "when the upload is confirmed, not when the record is created";
  `uploadable_spec` "left marked as attempted by an earlier failed upload" (keeps the legacy reset covered).
- Rule 14, approved by Traci 2026-11-29: `uploadable_spec` "transcodes a sound once a retried upload
  succeeds" now expects nothing queued after the failed post (was `transcoding_attempted == true`); seven
  tests that created a record with a file name but no address got an address ending in that file name
  (`media_object_spec` :131, :179 and the `transcoded_sound` helper used by four tombstone tests;
  `callbacks_controller_spec` "should handle transcoding"). Assertions unchanged. All seven passed on
  develop's code and failed with the fix before the setup change (baseline run).
- Runs: the 8 directly affected spec files, 335 examples, 0 failures, 1 pending (pending before); the 6
  other specs that mention transcoding or full_filename, 375 examples, 0 failures, 4 pending (files untouched).
