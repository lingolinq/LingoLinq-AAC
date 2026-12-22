# 2026-11-30 Repair embedded pictures (lingolinq_mobile#3 S6) and the video re-upload key

Branch `traci/fix/repair-embedded-images` from `origin/develop` 4a22206fe. Opened as a PR to `develop`
on 2026-11-30. Nothing has been run against staging or production yet.

Learnings consulted first: `learnings-archive/2026-11.md` "A job keyed to 'the record has a file name'
ran before the file existed" (gate on `stored_at_full_filename?`, not on the name; anything that counts
queued work must use the same guard). Both points shaped the designs below.

Line numbers are at the branch head unless marked "develop".

## Part 1: pictures stored embedded

### Fact sheet

Where the value is read:
- CONFIRMED `lib/json_api/image.rb:49-51`: the API serves `image.data` as the url when `image.url` is nil.
- CONFIRMED `app/models/board.rb:2537-2544`: board JSON builds its images from live `ButtonImage` rows
  on each request; the cache write is commented out (`board.rb:2561`). Setting `url` fixes the API at once.
- CONFIRMED `app/models/board_downstream_button_set.rb:590`: a button set stores
  `'image' => Uploader.fronted_url(image.url)`, nil for a stuck picture. It only changes when the set is
  rebuilt.
- CONFIRMED `app/models/board.rb:1712-1718`: `BoardButtonImage.connect` is commented out, so the join
  table is not maintained; affected boards have to be found from each board's `grid_buttons` image_ids
  (the same source `known_button_images` and `update_for` read, `board.rb:2628-2633`).

Shapes a url-less picture can hold:
- url nil, data nil: nothing stored (client upload pending, or nothing ever). Counted, untouched.
- url `''`: separate odd shape. Counted, untouched.
- url nil, data a data: URI, no `upload_failed_at`: the import shape (S6). Eligible.
- the same with `upload_failed_at`: already owned by the sweep. Skipped; tries never reset.
- `errored_pending_url` set: written by `record_upload_rejection` (`uploadable.rb:642`) and also by the
  failed-post branch when the data URI is over 512 KB (`uploadable.rb:354-360`). The two cannot be told
  apart from the record (both store the data URI). Left alone; the dry run reports how many are over
  512 KB (see unresolved questions).
- data present but not a data: URI, or a data: URI that does not decode: `upload_to_remote` would reject
  it (`missing_upload_source` / `invalid_data_uri`). Skipped and counted.
- payload over `SvgSanitizer::MAX_BYTES` (5 MB, `lib/svg_sanitizer.rb:12`): rejected as `too_large`.
  Skipped and counted.

Cross-file claims:
- CONFIRMED `uploadable.rb:663-672` (develop 646-664): `retry_failed_uploads` selects
  `url IS NULL AND data IS NOT NULL AND updated_at > 2.weeks.ago`, then needs `upload_failed_at`,
  failures < 6 and the back-off; it counts the attempt, saves, then schedules
  `upload_to_remote(UPLOAD_FROM_STORED_DATA_URI)` on `:slow`; limit 500.
- CONFIRMED `uploadable.rb:119`: a save with `upload_failed_at` set schedules no upload (spec
  `uploadable_spec.rb` "does not reschedule a failed SVG upload when the record is saved").
- CONFIRMED `button_image.rb:19`: settings is `secure_serialize`, so marking goes through the model.
- CONFIRMED `uploadable.rb:104`: every save of a url-less PNG recomputes `settings['pending'] = true`.
  The repair's save is the same save the sweep already does, so this is existing behaviour.
- CONFIRMED `uploadable.rb:182`: once an SVG gets a url, its next save schedules `assert_raster` on the
  default queue (one raster job per SVG).
- CONFIRMED `config/initializers/resque.rb:206`: queue pressure starts at 20,000 slow jobs.

Does `update_for` rebuild when `full_set_revision` is unchanged? CONFIRMED yes:
- `board_downstream_button_set.rb:424-711` never compares the target set's own revision; it compares
  revisions only for the boards above (step 1, `:473-481`).
- The one skip is `:455`: the set changed more than 5 s after the job was queued (`last_scheduled_stamp`),
  and that newer build already read the urls.
- But a set for a board below another can take its buttons from the set above (`source_id`, `:486-492`),
  and a root's set holds its downstream boards' buttons. So the boards above must be rebuilt too. The task
  walks `immediately_upstream_board_ids` and schedules each board that already has a set.
- The private extra-data file is re-uploaded by `set.detach_extra_data(true)` (`:667`).
- No other method is needed to force a rebuild.

### Design chosen (A) and alternatives

`rake repair:embedded_images` (`lib/tasks/backfill_embedded_images.rake`), logic in `EmbeddedImageRepair`
(`lib/embedded_image_repair.rb`):
- **Dry run (default).** Counts by shape, the over-5 MB count, and the boards showing stuck pictures
  (lingolinq/* keys listed, others totalled). Saves and queues nothing.
- **`APPLY=1`.** For each eligible picture (ids plucked first, loaded 50 at a time, re-checked on load), sets
  `upload_failed_at` to 2 hours ago and `embedded_repair_at` to now, then saves. The marker survives
  `clear_upload_failure`, so a later REFRESH can find the pictures.
- **`QUEUE=1`** (needs APPLY). For every stuck picture carrying the marker, calls `Uploadable#retry_upload!`,
  the sweep's per-record body extracted so the sweep and the task share it (Rule #0.6). Runs in `BATCH`
  slices (default 500) and waits 60 s while `Resque.size('slow')` is over 5,000. The sweep's back-off
  stops a second run from queueing a picture twice within the hour.
- **`REFRESH=1`** (needs APPLY). Finds pictures with the marker that now have a url and no data (updated in
  the last `SINCE_DAYS`, default 30). Finds the boards showing them plus all boards above, and schedules
  `BoardDownstreamButtonSet.update_for` on `:slow`, one job per board that already has a set.

Alternatives:
- B: call `upload_to_remote` directly in batches from the task. Rejected: it bypasses the sweep's cap and
  counting, runs uploads in the task's process instead of on workers, and a failure would not be counted.
- Marking only, letting the hourly sweep do the rest. Rejected for staging: nonprod has no hourly
  scheduler trigger (issue S2), and at 500 per hour about 14k pictures would take more than a day even
  with one.

### Risks

- About 14k SVGs: once each has a url, `assert_raster` queues a raster job on the **default** queue
  (`uploadable.rb:182`). QUEUE paces only the slow queue; watch default too.
- The slow queue counts as under pressure at 20,000 (`resque.rb:206`), which turns off other work
  (`track_image_use_later` and others). The 5,000 pause keeps the repair well under that.
- Devices that already synced keep their embedded copies. Board revisions ignore image urls, so nothing
  tells a device to re-download a board whose pictures moved to S3. A full re-sync (or a revision bump)
  is needed for those devices (lingolinq_mobile#3 testing plan, last item).
- Per-user button-set files (`remote_paths`, `generate_for`) are reused until they expire when the
  revision matches (`:253`). `flush_caches` only removes expired entries (`:408`), so those files can keep
  `image: nil` for up to 5 months after the rebuild. Not addressed here.
- Two sweeps at once (the hourly sweep and a QUEUE run, or two QUEUE runs) can both load a record before
  either saves the attempt, and queue it twice. Same risk the issue notes for S2; run one at a time.
- Shallow-clone sets (`user_id` set) are not scheduled; they are rebuilt on demand.
- The dry run loads every board's content once to find the affected boards. Run it off-peak on a large
  database.

### Unresolved questions

- `errored_pending_url` pictures over 512 KB may be failed posts rather than rejections, and could succeed
  now. The dry run counts them; deciding whether to re-try them needs a look at real rows.
- Whether staging's pictures all sit in the stuck shape (no `upload_failed_at`) is unverified: the dry run
  on staging is the check (operator step, not run here).
- How many boards REFRESH will schedule on staging (root closure) is unknown until the dry run.

## Part 2: a new file for a converted video

### Fact sheet

- CONFIRMED `app/controllers/api/videos_controller.rb:30`: PUT runs `video.process(video_update)` with
  no `remote_upload_possible`.
- CONFIRMED `app/models/user_video.rb:58-60`: an http(s) url goes to `process_url`; a data: URI on update is
  dropped.
- CONFIRMED `uploadable.rb:91-99` (`process_url`): not already stored, so `pending_url` is set.
- CONFIRMED `uploadable.rb:111-115`: no remote upload, so `url = pending_url` and `upload_to_remote` is
  queued.
- CONFIRMED `uploadable.rb:238-242`, `:58-66`: the post goes to `full_filename`, which is returned as
  stored when set.
- CONFIRMED `media_object.rb:34` (`update_media_object`): after conversion, `full_filename` is the output
  key (`<prefix>v<ts>.mp4`).
- CONFIRMED `media_object.rb:114`: `schedule_transcoding` returns early on `transcoding_attempted`.
- Result before the fix (reproduced by the red test): the new file overwrote the output key and was never
  converted.

Shapes of a video when a new address arrives:
- never stored (url nil or an outside url): `stored_at_full_filename?` false, unchanged path.
- stored at its source key, conversion queued or running.
- converted (url ends with the output key).
- The fix applies when `stored_at_full_filename?` is true and the address differs.

ButtonSound:
- CONFIRMED `button_sound.rb:304`: `process_url` runs only while `url` is nil, and a stored or converted
  sound always has a url.
- So a sound cannot get a new file through this path, and the bug does not apply. The shared override is
  a no-op for sounds.

### Fix

`MediaObject#process_url` wraps Uploadable's. When the record's file is stored and a different address
leaves a `pending_url`, `release_stored_file` does three things:
- moves `full_filename` into `prior_full_filenames` (removed with the record by
  `remove_derivative_remote_data`, and listed for the transcode family sweep);
- clears `full_filename`, so the post derives a key for the new file with its fetched content type;
- clears `transcoding_attempted`, so the save that lands the upload queues conversion once.

Alternatives considered:
- A unique key per replacement (a stamp in the key). Rejected for now: it changes
  `Uploadable#full_filename` for every uploadable type. With the chosen fix, the derived key can equal the
  original source key when the types match. That key holds only the superseded source and is already in
  `prior_full_filenames`, so nothing live is overwritten.

### Open questions (video)

- A conversion still running for the old file, finishing after the new one, can set `full_filename` back
  to the old output (`update_media_object` accepts any key in `transcoding_keys`). Rare; not changed here.
- A PUT with an address already in our buckets (`valid_remote_url?`) sets url directly and does not
  convert. Not the reported path; unchanged.
- The derived key may equal the original source key, whose CDN copy may be cached briefly.

## Tests and falsification

New spec `spec/lib/tasks/repair_embedded_images_spec.rb` (10 examples) and two in
`spec/models/user_video_spec.rb`.

Red first:
- Before implementation, the repair specs failed with an uninitialized `EmbeddedImageRepair`.
- The video replacement spec failed on the real defect: the posted key equalled the output key.
- The "same address" video spec is a guard and passed before and after.

Each mutation was applied to the committed code, the named spec run, then the file restored with
`git checkout`:

| # | Test | Mutation | Result |
|---|---|---|---|
| 1 | dry run saves and queues nothing | `if @apply` -> `if true` | failed (killed) |
| 2 | APPLY marks an SVG, no upload on save | drop the `upload_failed_at` line | killed |
| 2b | same | `check_for_pending` ignores `upload_failed_at` (existing guard) | killed |
| 3 | sweep schedules a marked picture | mark at `Time.now` instead of 2 hours ago | killed |
| 4 | second APPLY keeps tries | drop the already-marked skip | killed |
| 5 | other shapes untouched | drop the `errored_pending_url` skip | killed |
| 5 | same | drop the over-5 MB skip | killed |
| 5 | same | drop the data: check | survived at first (no assertion); assertion added, then killed |
| 6 | QUEUE counts, batch at a time | wait once instead of per batch | killed |
| 6 | same (and 3) | `retry_upload!` does not count the attempt | killed (2 of 2) |
| 6 | no mark or queue without APPLY | queue without APPLY | survived at first (nothing marked); spec now marks first, then killed |
| 7 | REFRESH fixes set image and board JSON | refresh schedules nothing | killed |
| 7b | REFRESH includes the boards above | refresh only the boards themselves | killed |
| V1 | new file gets own key, converted once | drop the release call | killed |
| V1 | same | keep `transcoding_attempted` | killed |
| V1 | same | old key not kept in `prior_full_filenames` | killed |
| V2 | same address leaves the video alone | release even for the same address | killed |

The marking spec first used a 60 s tolerance against the clock. It now pins the clock
(`.claude/rules/testing.md`, Time) and was re-falsified.

## Results

Spec files:
- `spec/lib/tasks/repair_embedded_images_spec.rb`
- `spec/models/concerns/uploadable_spec.rb`
- `spec/models/concerns/media_object_spec.rb`
- `spec/models/button_image_spec.rb`
- `spec/models/user_video_spec.rb`
- `spec/models/button_sound_spec.rb`
- `spec/models/board_downstream_button_set_spec.rb`
- `spec/lib/tasks/scheduler_spec.rb`

Results:
- Baseline on develop code (same files minus the new spec): 371 examples, 0 failures, 6 pending.
- Branch: 383 examples, 0 failures, 6 pending (371 + 12 new). No existing spec failed or was edited.

## Operator steps (not run)

On staging, after this reaches staging, through the scheduler Job pattern (issue S2). Wait for each
step's jobs to drain before starting the next.
1. Dry run.
2. `APPLY=1 QUEUE=1`.
3. `APPLY=1 REFRESH=1`.
