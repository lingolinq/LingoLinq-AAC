# F3: a picture picked by web address is lost when its upload fails

Branch `traci/fix/web-picture-upload-retry`, from develop `4aa38c486`. Mobile #3 F3; design by Traci on
2026-11-29 (11-30 handoff section 4.1).

## Learnings consulted

- `learnings-archive/2026-11.md`, "`upload_success` leaves `pending_url`": `pending_url` is load-bearing for web-address
  pictures; the confirm save copies it back and schedules `upload_to_remote`.
- `learnings-archive/2026-11.md`, F6 entry: an outside-address record carries its address in `url` before the server
  upload; key failure queries on the failure marker, not `url IS NULL`.

## Facts re-verified on develop 4aa38c486 (2026-12-11)

1. CONFIRMED `app/frontend/app/services/content-grabbers.js:208-211`: in the dedupe branch of `save_record`, a failed
   `upload_saved_record` is caught with `console.warn("image upload failed, left pending")` and the record resolves
   as if saved. Nothing retries it or tells the person.
2. CONFIRMED `lib/json_api/image.rb` `meta`: a GET by someone who can edit a pending image returns a fresh
   `meta.remote_upload` form. `build_json` never exposes `pending_url`.
3. CONFIRMED `app/models/concerns/uploadable.rb:102-123` `check_for_pending` (a `before_save`): on any save without
   `@remote_upload_possible` (set only by the create actions), a pending record with `pending_url` gets
   `url = pending_url`, `pending = false`, and `upload_to_remote` is scheduled server-side (`upload_after_save`).
4. CONFIRMED `app/controllers/api/images_controller.rb:42-61` `update`: an editor's PUT runs `image.process(...)`,
   which saves (`processable.rb:9-31`), so fact 3 applies. The response's `url` is then `best_url`, the web address.
5. CONFIRMED `uploadable.rb:250-300` `upload_to_remote`: fetches through `SafeHttp.get` with `Uploader.sanitize_url`,
   sanitizes, records failures; a failed server fetch leaves `errored_pending_url`, which `build_json` serves as `url`.

## Design decision (2026-12-11)

Facts 3 to 5 give a route the 11-29 design did not weigh: on a failed client upload, ask the server to fetch the
picture (one PUT of the image) instead of re-running the client upload from the device. Asked to choose, Traci said
"follow current industry best practices". Checked 2026-12-11:

- Upload-from-URL services fetch the remote picture server-side (Cloudinary fetch,
  https://cloudinary.com/documentation/fetch_remote_images; Payload's paste-URL,
  https://github.com/payloadcms/payload/commit/38a06e7). Our server path already does this with SafeHttp and sanitizing.
- Retries: capped exponential backoff with jitter, only for errors that can succeed later, only for idempotent calls
  (https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter,
  https://docs.aws.amazon.com/wellarchitected/latest/framework/rel05-bp03.md).

So: on a failed client upload, PUT the image so the server fetches it. Retry that PUT with capped backoff and full jitter, only after a 5xx (see "Browser check" below for why not after no
answer), never on a 4xx. Only when every
attempt fails: the "Picture not saved" notice with a secondary Try again in both views. This replaces the 11-29
device retry at 5 s, 30 s and 2 min, and needs no `pending_url` in `lib/json_api/image.rb`.

## Fact sheet (/fix-proposal)

- (a) Where the picture is READ. CONFIRMED `content-grabbers.js:1563` `save_image_preview` creates the record with the
  web address and resolves with whatever `save_record` resolves. CONFIRMED `images_controller.rb:11-18` + `image.rb`
  `build_json`: the create answers `url = best_url = Uploader.fronted_url(nil) = nil` (`uploader.rb:694-695`) for a
  pending picture, so the record the pick gets back has no url. After a reload the server serves the same nil.
- (b) Shapes of a web-address picture after create. (1) Stored already (`valid_remote_url?`): url set, no form.
  (2) Pending with its own form, client upload succeeds: url = S3. (3) Pending, client upload fails: url nil,
  `pending_url` on the server, nothing ever retries (THE BUG). (4) Pending, no form of its own: left pending
  (`content_grabbers-test.js:1240`). Writers: the create, `upload_success`, and any later save without
  `@remote_upload_possible` (`check_for_pending`).
- (c) Cross-file claims. CORRECTED: I first wrote that a second editor PUT is a no-op. The new controller spec showed
  otherwise: `pending_url` is cleared only when `upload_to_remote` runs (`uploadable.rb:256`), so a PUT before that
  schedules the fetch again, and `boy_band` `schedule_for` does not dedupe. The duplicate fetches the same address
  into the same `full_filename`; the answer's `url` is the same. Only a retry after a request that did land repeats. CONFIRMED the existing test `content_grabbers-test.js:1268` pins "left pending when the upload
  fails"; with the server fetch also failing that stays true, so it is not rewritten.

## Proposal

- **A (chosen): server fetch as the fallback.** When `upload_saved_record` fails in the URL branch, PUT
  `/api/v1/images/:id` with an empty image so the server takes over (`check_for_pending` + `upload_to_remote`), and
  take `url`/`pending` from its answer. Up to 3 attempts, full-jitter backoff (base 1 s, cap 4 s), retry only on no
  answer or 5xx, before the pick resolves. If all fail: the record is marked not saved, the button shows "Picture not
  saved" with a secondary Try again, which runs the same server fetch.
- **B: the 11-29 device retry** at 5 s, 30 s and 2 min. Re-runs the failed path from the same device and network;
  needs `pending_url` exposed for the after-reload notice. Rejected by the best-practice check above.
- **Simplest alternative rejected:** create every web-address picture with `remote_upload_possible: false` so the
  server always fetches. Changes every URL pick, not only failures, and drops whatever the client upload was for.
- **Risks:** the pick waits up to about 10 s longer when the upload fails; the server now fetches outside addresses
  that used to be fetched by the device (same SafeHttp path as imports).
- **Unresolved:** a picture stranded before this fix, or when every attempt fails and the app is closed, stays
  pending after a reload. Options: an editor-side heal on load, or a server sweep. Not in this PR unless Traci says.
- **Test and mutation:** red test "asks the server to fetch the picture when the upload fails": the record resolves
  with the web address and `pending` false after one PUT. Mutation: drop the fallback call, the test goes red.

## Build notes

- **Notice:** reused `AutoSymbolStatus`, the per-tile message with Try again already rendered in both views
  (`templates/board/index.hbs:132`, `components/board-detail-grid.hbs:131`). It reads `button.image.picture_not_saved`;
  every pick path sets `button.image` to the saved record (`components/button-settings.js:1497-1502`,
  `utils/edit_manager.js` lucky_symbols, `content-grabbers.js` content_dropped `change_button`). A successful fetch
  sets `url`, and `utils/button.js:670` `update_local_image_url` shows it.
- **Lint baseline:** `.eslint-todo` rows are line-anchored; the new methods sit in the trailing
  `contentGrabbers.reopen`, below the file's last row (2738), and the change in `save_record` keeps its line count.
  `setTimeout`, not `runLater` (`ember/no-runloop`). `lint:js:ci` showed new=1 in `device-settings.js`: the known
  worktree false report (the plugin reads the main checkout's templates); the worktree's own plugin reports nothing.
- **i18n:** `picture_not_saved` added by hand in the 13 locales (`***` placeholder outside English).
  `--generate` would also have rewritten 160 unrelated lines of develop's drifted `en.json`.

## Verification

- RSpec `spec/controllers/api/images_controller_spec.rb`: 33 examples, 0 failures. Falsified: with the
  `pending_url` branch of `check_for_pending` disabled, the new example fails (`url` nil). Restored from a copy.
- Ember, one build, string filters: "an image saved by URL" 8/8, "auto-symbol-status" 7/7. Combined mutant (the
  fallback call replaced by `return saved`, the notice getter forced false): exactly the 4 new tests fail (3 + 1).
  Restored from copies. The PUT fake first matched one record id, so test 5's second record reached the real
  network (2.2 s); it now matches any image PUT.
- `lint:js:ci`: no new findings from this branch; template lint clean; `i18n_generator.rb --dry-run` 0 dups.

## Browser check (Playwright, local stack, 2026-12-11)

`e2e/web-picture-fetch.spec.js` (project `web-picture-fetch`, save-waits' synthetic users): a web address dropped on
a button in Modern and in Basic, the bucket POST failed on purpose, the picture proxy answered by the test, the server
fetch sent to the real local Rails. 4 of 4 pass after two findings:

- **An SVG never takes the device upload.** The first address was an SVG; the server always fetches SVGs itself to
  sanitize them (`uploadable.rb` `requires_server_sanitized_upload?`), so no failure path ran. The spec uses a PNG.
- **Retries were stacked two layers deep.** The app's ajax layer already resends a POST or PUT with no answer once,
  after 500 ms (`utils/extras.js:361-376`), so 3 tries became 6 requests. Changed: the app retries only after a 5xx;
  no answer is left to the ajax layer (2 requests in all). Unit tests updated to match: a 500 then 503 is retried;
  offline, no answer and a 422 are not.

## Adversarial review of the fix (2026-12-11, at 6690bad20)

No Critical or High. Each finding checked against the code before acting:

- **Medium, CONFIRMED, fixed for the first attempt only (see the second review): no notice when the server cannot read the address.** The PUT answer always carries the
  address as `url` (`check_for_pending` copies it before any fetch), so a failed server fetch looked saved and kept the
  outside address. The device read goes through the server's proxy (`search_controller.rb` proxy: 400 for a non-image or
  a failed download, 504 for a timeout), so a proxy 4xx means the server cannot fetch it either. Now: the proxy failure
  is tagged (`from_proxy`, `upload_saved_record`), and `ask_server_to_fetch` marks the picture not saved without asking
  the server after a 4xx; after a 504 or no answer it still asks.
- **Medium, CONFIRMED, fixed for a Save pressed during the upload only (see the second review): Save while the fallback ran saved the board without the picture.** Both pick paths finish
  their token 'landed' (drop `content-grabbers.js:635`, Button Settings `:1763`), so `save_after_media` never called
  `failed()`. Now `land_media_in_snapshots` keeps the landing's image on the token, and `finish_pending_media` counts a
  'landed' picture with `picture_not_saved` as 'failed': Save says the picture did not upload and stays in edit mode.
- **Low, CONFIRMED, fixed: test gaps.** Asserted the PUT's URL and empty body; added a Try again that fails again (the
  button must be enabled). Not changed: the `err.offline` part of the retry check is never what decides (an offline
  answer has no status, so `status >= 500` is already false); it stays as a readable guard, untested on its own.

## Second adversarial review, of the review fixes (8bd0800a5)

No Critical or High. Four findings, each CONFIRMED in code; none fixed in code, by Traci's decision (2026-12-11): all are
unlikely, and in each but the fourth the PR is still better than develop, which loses the picture silently.

1. **Save pressed after the picture landed still saves** (`save_after_media.js:37` steps in only while an upload runs);
   the "Picture not saved" notice was on the tile before that Save. Blocking Save was weighed and not done: it could
   leave an AAC user unable to save a board over one picture.
2. **Try again after a proxy refusal clears the notice.** It sends the server request without the earlier error, and
   the answer puts the outside address in `url`. The end state equals having no shortcut. Belongs to F6 (is the
   picture stored by us or only pointing elsewhere).
3. **The proxy's 400 is not "permanent".** It answers 400 for nearly every failure, a brief outage included; only a
   timeout is 504 (`search_controller.rb:236,255`). So the shortcut can mark a passing failure not saved; Try again
   then usually works. Changing the proxy's codes was not done: `sync_board_fallback.js` reads 4xx as "give up".
   Belongs to F6. The code comment that called a 4xx "not an image, missing, too large" was corrected.
4. **Two picks racing on one button make Save fail once.** Saving again works; nothing is lost.

Removing the proxy shortcut (to drop findings 2 and 3) was weighed and rejected: it is the fix for the first review's
first Medium (a dropped link to a web page showing a broken picture with no notice).

# Part 2: F6 folded into this PR (Traci, 2026-12-12)

Traci asked for fewer PRs: the F6 work (retry without a stored copy, large pictures, "Picture too large") goes into
#1539. Design and measurements: `~/lingolinq-handoff/2026-12-12-f6-large-pictures/INVESTIGATION.md`. Decisions
(2026-12-12): migration column for the retry index; message "Picture too large. Use one under 10 MB."; GIFs that cannot
be stored keep loading from the outside site.

## Unit 1 fact sheet: retrying a failed upload that kept no copy

- (a) Where is the candidate READ? CONFIRMED `uploadable.rb` `retry_failed_uploads` selects
  `where.not(data: nil).where(updated_at > 2 weeks ago)`, then `retry_upload!` requires
  `resolve_upload_source(UPLOAD_FROM_STORED_DATA_URI)` (a `data:` copy). A record with no copy is never selected or
  scheduled. `settings` is encrypted (secure_serialize; the UPDATE in the 12-11 rails log is ciphertext), so the
  marker in `settings['upload_failed_at']` cannot be queried.
- (b) Shapes after a failed server upload (writers in `upload_to_remote`):
  1. S3 post fails, source `data:` ≤ 512 KB: `data` kept, `upload_failed_at` set. Retried today.
  2. S3 post fails, image downloaded ≤ 512 KB: `store_downloaded_file_fallback!` keeps a `data:` copy. Retried today.
  3. S3 post fails, image downloaded > 512 KB (not a symbol CDN): no copy, `errored_pending_url`, `upload_failed_at`
     set, `url` = the outside address (from `check_for_pending`). NOT retried.
  4. S3 post fails, sound downloaded: `url` = the source, `upload_failed_at` set, no copy. NOT retried.
  5. Download fails (`fetch_failed`, non-success or wrong type): `record_upload_rejection`, no `upload_failed_at`,
     `url` = the outside address. NOT retried, never marked.
  6. Permanent rejections (`too_large`, `invalid_data_uri`, SVG sanitizer errors, `missing_upload_source`): not retried
     (correct).
- (c) Claims checked:
  - CONFIRMED the existing specs age a record through `settings['upload_failed_at']` only (`uploadable_spec.rb`
    `age`). So the new column must be a candidate INDEX, not the timing; timing stays in `settings` (`retry_upload!`
    back-off).
  - CONFIRMED `UserVideo` also includes `Uploadable`; the column is added only to `button_images` and `button_sounds`,
    so writes are guarded.
  - CONFIRMED remote downloads are faked in specs by stubbing `Typhoeus.get`.

## Unit 1 design

- Migration: nullable `upload_retry_at` (datetime) on `button_images` and `button_sounds`, index built concurrently.
  It means "has a retriable failure since"; it is set by every retriable failure (shapes 1-5) and cleared by
  `clear_upload_failure` (success, new picture data, `drop_replaced_failed_copy`) and at the retry cap.
- `retry_failed_uploads` selects the old candidates OR `upload_retry_at` within 2 weeks.
- `retry_upload!` uploads from the stored copy when there is one, else from `settings['source_url']` (http only),
  keeping the existing guard that `url` is nil or still that address.
- Shape 5 split: a download that failed with no answer, a 5xx, 408 or 429 is retriable and marked; a wrong content type
  or another 4xx stays a permanent rejection.

## Unit 1 result

- Built as designed, with two corrections found by existing specs (no test changed):
  - The hourly query keeps the old two-week window on `updated_at` for the new column too ("leaves failures older than
    two weeks alone"). Not a production defect: the first query windowed on `upload_retry_at`, which is set at the
    failure and so moves with `updated_at`; the two differ only when the dates drift apart (that test moves
    `updated_at` alone, or a record edited long after its failure). The change follows the window the existing test
    specifies.
  - "No answer" is curl's own return code (could not connect, timed out, ...), not code 0 alone: SafeHttp's own
    refusals (blocked address, too many redirects; `SafeHttp.failed_response`) also have code 0 and must never be
    retried. Found through "never retries the replaced copy…", whose fake failure has no code. Probe: that record's
    replaced copy was already dropped (`data` nil), so the retry targets the new address, never the replaced copy.
- RSpec: `uploadable_spec.rb` 124/124; scheduler, repair_embedded_images, button_image, button_sound, user_video,
  images and sounds controllers 247 examples, 0 failures, 4 pending (existing).
- Falsified, one mutant at a time against the 13 new examples: no address source (7 red), query ignoring the column
  (7), no-answer never retriable (2), 5xx never retriable (2), success keeping the column (1), cap keeping the column
  (1), SafeHttp refusals retried (1). Restored from a copy.
- Migration run on the local test database only; `db/schema.rb` keeps only this change (an unrelated index line the
  local Postgres re-printed was restored).

## Unit 2: large pictures (design)

Facts (CONFIRMED): `upload_to_remote` rejects any download over `SvgSanitizer::MAX_BYTES` (5 MB) as `too_large`,
sounds included; SafeHttp passes options to `Typhoeus.get` (`safe_http.rb` `apply_typhoeus_request_opts`). Today a
web-address picture over 5 MB is uploaded by the device (proxy and upload form allow 200 MB), then the confirm save's
`check_for_pending` puts the outside address back and the server download rejects it: the stored copy is replaced by
the outside address. NOT verified: production's libcurl version (bookworm, believed 7.88), which enforces
`maxfilesize` only from a Content-Length header (mid-transfer abort needs libcurl 8.4).

- Download: images up to 20 MB (`maxfilesize` on the request, and the size check after); sounds and SVGs keep 5 MB.
  curl's `filesize_exceeded` is `too_large`.
- Only a raster image over 5 MB is touched (nothing changes at or under 5 MB). Its header is read with
  `identify -ping` before any decode:
  - JPEG: shrunk with a `jpeg:size` decode hint (any size up to 16K a side).
  - Other stills: shrunk only within 24 MP, else `too_large`.
  - GIF: shrunk (every frame kept) only within 12 MP over all frames.
  - Shrink: fit 1024×1024, metadata removed, JPEG quality 85, same format.
- After shrinking, a still still over 5 MB is `too_large`. A GIF over the budget or still over 5 MB keeps its outside
  address (Traci 2026-12-12): `url` is the address, not pending, no retry, no message.
- `too_large` is stored (`settings['upload_rejection_reason']`) and sent to editors as `upload_error` in the image
  JSON; cleared by a successful upload or a new address.

## Unit 2 result

- Built as designed. Test pictures are generated in the spec with ImageMagick (noise, tuned to the limits); CI installs
  ImageMagick and fails rather than skipping when it is missing (`ci.yml`, "Install ImageMagick").
- RSpec: the related set (uploadable, json_api image, images and sounds controllers, button_image, button_sound,
  scheduler, repair_embedded_images) 386 examples, 0 failures, 4 pending (existing).
- Falsified one mutant at a time: no shrink (3 red), no GIF budget (1), no still budget (1), reason not stored (4), no
  `maxfilesize` (1), curl's stop not `too_large` (1), a new address keeping the reason (1), JSON not editor-only (1),
  the 20 MB cap ignored (1). Two first passed for the wrong reason and the tests were tightened before relying on
  them: the over-budget GIF (700 px frames are never shrunk, so it reached "keep outside" another way; now 2600 px
  frames that would fit once shrunk) and the 20 MB test (garbage reached the header read and was also "too large";
  now it must refuse before ImageMagick runs).
- Not testable by output: the `jpeg:size` decode hint only lowers memory (measured in the investigation).

## Unit 3: "Picture too large. Use one under 10 MB." (tile)

- The image model takes `upload_error`; `AutoSymbolStatus` shows the message, with no Try again, ahead of "Picture
  not saved". New key `picture_too_large` in 13 locales (`***` placeholder outside English); generator dry run 0 dups.
- Not built: the message in Button Settings at pick time. The server learns "too large" in its background job, after
  the dialog has closed; the app could know at pick time only for files over the proxy's 200 MB. The tile shows it
  once the picture's data arrives (edit mode, after a reload or the board's next load).
- Ember: auto-symbol-status 9/9, "an image saved by URL" 12/12, pending media 13/13; lint clean. Mutant check: with
  unit 4, in one build.

## Unit 4: a shrunk stand-in when the upload of a large downloaded picture fails

- `store_downloaded_file_fallback!` now keeps, for a still picture over 512 KB, a copy shrunk to fit (1024, then 768,
  then 512 px; JPEG/WebP quality 75, other stills a 256-colour palette), within the same decode budgets. A GIF or a
  picture past the budgets keeps no copy (GIFs keep their outside address and retry from it).
  CORRECTED (third review, unit (c)): I first wrote that the retry uploads the stand-in, "the same 1024 px size every
  picture over 5 MB gets"; that was wrong for PNGs (palette) and the 768 and 512 px steps, and the original is better
  while it exists. I also told Traci the stand-in lets the picture "show from our own copy": wrong, since `url` keeps
  the outside address (set by `check_for_pending`) and the image JSON shows `data` only when `url` is nil
  (`json_api/image.rb`), as for today's copies under 512 KB. The stand-in serves the retry only.
- The header read, budgets and shrink arguments are shared with unit 2 (`picture_header`, `decode_affordable?`,
  `shrink_args`).
- Test replaced with Traci's approval (2026-12-12, Rule #0.14): "does not read large downloaded images when no CDN
  fallback is available" pinned "no copy over 512 KB", the specification this unit changes. Replaced by four tests:
  a copy shrunk to fit, the size stepping (measured: 1.3 MB at 1024, 0.7 MB at 768, 0.35 MB at 512), no copy past the
  decode budget (without decoding), no copy of a GIF. Plus an end-to-end: a failed upload of a large outside photo
  keeps the stand-in and retries from it.
- RSpec: related set 406 examples, 0 failures, 4 pending (existing). Falsified one at a time: no stand-in (3 red),
  budget ignored (1), GIF allowed (1), fit unchecked (1), one size only (1). Unit 3's tile message, falsified in its
  own build: with the check off, exactly its new test fails.

## Third adversarial review (units 1-4, at 317724ae4): verified before fixing

Each finding checked myself first (Traci asked, 2026-12-12). Production's ImageMagick limits are lower than the
investigation measured: `config/initializers/imagemagick_limits.rb` sets memory 64 MiB, map 128 MiB, 1 thread (my
investigation used 256/512 and missed this file).

| Finding | Verified | Reachable | Done |
|---|---|---|---|
| High: `identify -ping` reads every frame | Measured: 2.99 GB for a 1.5 MB GIF of 100,000 frames | Any signed-in user, a GIF over 5 MB | Fixed, unit (a) |
| High: progressive JPEG with the size hint | Measured (details recorded privately) | Any signed-in user | Closed for progressive files, unit (a) |
| Medium: GIF budget ignores the canvas; a failed run's partial file kept | By reading my code (run result unused; `-coalesce` draws at canvas size) | Crafted or heavily optimised GIFs | Fixed, unit (a) |
| Low: the stand-in becomes the permanent picture | By trace (`retry_upload_source` prefers the copy) | After a storage failure | Unit (c) |
| Low: "Use one under 10 MB" wrong for pixel and SVG cases | By trace | Uncommon | Unit (b); Traci chose two messages |
| Low: retries continue after too large / keep-outside | By trace (markers not cleared) | After a first retriable failure | Unit (b) |
| Low: migration lock timeout; invalid index skipped on re-run | Plausible only | Prod has no real users; no repo migration sets one | Not fixed (very unlikely) |

Also corrected: a second unrelated `db/schema.rb` line (the supervisor index) had been re-printed; restored.

## Unit (a): bounded header read, progressive JPEGs, canvas budget, failed runs

- `picture_header` reads `[0-300]` (`MAX_HEADER_FRAMES`); more frames are over budget. Measured: a bounded read of the
  100,000-frame GIF costs 12.9 MB.
- A progressive JPEG (`%[interlace]`) gets the 24 MP still budget. A GIF is budgeted on frames × full canvas.
- A shrink or stand-in counts only when `ImageMagickRunner.run` returned true.
- RSpec: related set 416 examples, 0 failures, 4 pending. Falsified one at a time: unbounded header read, no frame
  limit, canvas ignored, progressive not budgeted, failed run accepted, failed stand-in run accepted: each turns
  exactly its new test red.

## Unit (b): two "too large" messages; a permanent rejection ends the retries

- Reasons (Traci 2026-12-12, two messages): `too_large` for the 20 MB picture cap (and curl's stop), shown as "Picture
  too large. Use one under 10 MB."; `too_large_no_size` for the pixel budgets, a failed or oversize shrink, an SVG over
  5 MB and a `data:` payload over 5 MB, shown as "Picture too large. Use a smaller one." New key
  `picture_too_large_smaller` in 13 locales. My own unpushed tests from this session were updated for that decision
  (the pixel-budget, progressive, SVG and partial-run expectations); no develop test changed.
- `record_upload_rejection` now clears the failure markers and the retry index, unless this upload noted a failure that
  can pass (`@retriable_failure_noted`); `keep_outside_address!` clears them too.
- RSpec: related set 418 examples, 0 failures, 4 pending. Falsified one at a time: rejection keeping the markers (1
  red), keep-outside keeping them (1), the retriable flag ignored (2), the SVG saying "under 10 MB" (1), the JSON
  dropping the second reason (1). Frontend: lint clean; checked in the combined build.

## Unit (c): a stand-in retries the original address first

- A stand-in is flagged (`settings['stand_in']`); the first `STAND_IN_ADDRESS_RETRIES` (2) retries download the original
  address, later ones upload the stand-in. If the original fails for good (a 4xx or wrong type), the flag is dropped
  and the retries go on from the stand-in. A successful upload or new picture clears the flag (`UPLOAD_FAILURE_KEYS`).
- My unit 4 end-to-end test (unpushed, this session) expected the first retry to use the copy; updated for the plan
  Traci approved (original first).
- RSpec: related set 418 examples, 0 failures, 4 pending. Falsified one at a time: copy first, no switch when the
  original is gone, flag never set, the original forever: each turns the test red. (A first mutant loop reported
  nothing: its filter looked for "examples," and a single test prints "1 example,"; rerun with a fixed filter.)

## Fourth adversarial review (of units (a)-(c)), verified before deciding

- The third review's two Highs and the Medium are closed for the cases measured above (many-frame GIFs, progressive
  JPEGs, full GIF canvases, failed runs), not for every crafted file: the review found further hand-built layouts that
  pass the new budgets, and one older path with the same weakness. I measured each. Every one needs a deliberately
  crafted file from a signed-in user; none occurs with ordinary pictures. Not fixed, by Traci's rule (fix only what is
  likely to occur, 2026-12-12); details and a tested layer-wide fix are recorded privately, since the repo is public.
- Low: in rare cases a permanent rejection during another upload of the same record clears its retry state (needs the
  address to change within hours of a storage failure). Not fixed: very unlikely.
- Each new test was traced as failing when its fix is reverted; two reasons (the `data:` URI and unreadable-header
  cases) are not pinned, which affects only which of the two messages shows.
