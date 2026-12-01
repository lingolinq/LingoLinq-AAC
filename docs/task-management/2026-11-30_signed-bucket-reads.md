# Signed reads of the private uploads bucket (2026-11-30)

**Status:** PR #1437 open on `traci/fix/transcription-signed-download`; reviewed by Codex and one `/review-pr` pass.

## Why

The #1242 production smoke test on 2026-11-30 (synthetic `example` account) converted a sound and a
video, but the sound was never transcribed. The same `apple.wav` transcribed on staging on 11-29.

## Evidence (production, read-only)

- The worker ran `ButtonSound.schedule_transcription` three times within two seconds of the callback.
- Google's `serviceruntime.googleapis.com/api/request_count` for `lingolinq-prod` shows two
  `Speech.Recognize` calls at 14:35 UTC, both answered 200.
- An anonymous GET of the recording's `.wav` and `.mp3` at
  `https://lingolinq-prod-uploads.s3.amazonaws.com/<key>` returns 403 (243-byte XML). The same keys
  through the prod CloudFront host return 200 (`RIFF`, 109,794 bytes).
- The nonprod uploads bucket answers anonymous reads, which is why staging transcribes.
- Not observed: Google's response body (not logged). That it was empty is inferred from the two
  calls plus the stop after two attempts.

## Fact sheet

- CONFIRMED `app/models/button_sound.rb:141-145`: `secondary_url` is
  `remote_upload_params[:upload_url] + filename`, the bucket's S3 address.
- CONFIRMED `app/models/button_sound.rb:84`: `schedule_transcription(true)` downloads it with an
  unsigned `Typhoeus.get` and never checks the status, then base64-encodes whatever came back and
  posts it to Google (`:85`, `:99`).
- CONFIRMED `app/models/button_sound.rb:112-136`: no `results` in Google's answer counts as an error;
  after two errors the gate at `:45` stops scheduling.
- CONFIRMED `app/models/button_sound.rb:14`: `after_save :schedule_transcription`, so any later save
  re-enters the gate.
- CONFIRMED `lib/uploader.rb:710-740`: `Uploader.signed_internal_url` presigns uploads-bucket URLs
  (both address styles), passes CDN, external and `data:` URLs through, and never raises. Its comment
  states the bucket blocks all public access. Already used by `extra_data.rb:253`,
  `converters/utils.rb:117`, `converters/api_json_bundle.rb:47`, `Uploader.remote_zip` and
  `config/initializers/obf_save_image_hardening.rb:78`.

### Same root cause, other readers (CONFIRMED by grep of every `Typhoeus.get` and
`upload_url] +` in `app/` and `lib/`)

- `app/controllers/concerns/remote_uploader.rb:21-25` passes the unsigned bucket URL to
  `ButtonImage#verify_stored_s3_upload!`, whose `fetch_uploaded_object_range` and
  `fetch_uploaded_object_body` (`app/models/concerns/uploadable.rb:604-619`) GET it unsigned. On a 403
  both return nil and `verify_stored_s3_upload!` returns true (`uploadable.rb:587-588`), so on
  production a client-uploaded SVG is never sniffed or sanitized. Static trace; not reproduced on
  production.
- `Uploader.generate_zip` (`lib/uploader.rb:900-906`, the recordings zip from
  `ButtonSound.generate_zip_for`, `button_sound.rb:236`) fetches each `ref['url']` with
  `OBF::Utils.get_url`, unsigned (gem `obf-0.9.9.3/lib/obf/utils.rb:3-28`). Sound URLs and
  `secondary_url` are bucket addresses (`media_object.rb:63`, `button_sound.rb:144`). Static trace.
- The other `upload_url] +` sites only store a URL; they do not fetch it.

## Fix

- Download through `Uploader.signed_internal_url` at all three readers.
- Transcription: when the download does not succeed, do not call Google; take the existing error
  path (`transcription_errors += 1`, one more scheduled attempt). Not counting it would leave a
  persistent failure either never retried or retried on every save with no cap.

## SVG check failed open (added after the PR opened, approved by Traci)

- CONFIRMED `app/models/concerns/uploadable.rb` `verify_stored_s3_upload!` returned true when the full
  read failed or the body was over `SvgSanitizer::MAX_BYTES` (5 MB), while presigned uploads allow
  200 MB (`lib/uploader.rb:8`). So an SVG over 5 MB was stored unsanitized whatever the read did.
- CONFIRMED `upload_to_remote` (link and data-URI path, `uploadable.rb:271`, `:283`) rejects the same
  case as `too_large`.
- Fix: a declared or sniffed SVG with no sanitizable body is rejected
  (`svg_verification_failed:too_large` or `:unreadable_<code>`). Anything else with no readable body is
  accepted as before, so a brief S3 failure does not reject ordinary PNG or JPG uploads.
- Red first: three new specs failed (got true); the non-SVG guard spec passed before and after.
  Falsified by stashing the fix: 3 failures; restored. Upload-related specs: 609 examples, 0 failures.

## Production stuck-recording count (read-only, 2026-11-30)

`rails runner` through the `lingolinq-migrate` job with `USER_KEY` (execution lingolinq-migrate-npzrf):
53 recordings, none with a converted WAV, none at two transcription errors. No backfill is needed today.

## Verification

- Red first: the four new specs (`button_sound_spec.rb` "signed URL" and "failed download",
  `uploadable_spec.rb` "signed URL", `uploader_spec.rb` generate_zip "signed URL") failed before the fix.
- With the fix, 13 older transcription specs failed: their download fakes were `OpenStruct.new(body:)`
  with no `success?`, so the new status check read them as failed downloads. Baseline without the fix:
  they passed. Traci approved adding `success?: true, code: 200` to the six fakes (rule 14); no
  assertion changed.
- After that: `button_sound_spec.rb`, `concerns/uploadable_spec.rb`, `lib/uploader_spec.rb`:
  346 examples, 0 failures, 1 pending (the file's existing placeholder).
- Falsified: with the three source files reverted to the pre-fix commit and the tests kept, exactly
  the four new specs fail (346 examples, 4 failures); restored from the commit.

## Deviation from the #1242 comment

Comment 7282004403 said a failed download would not use up an attempt. It does: it takes the existing
error path (one retry, then stop at two). Transcription is started by `after_save`
(`button_sound.rb:14`), so an uncounted failure would either never retry or retry on every save with no cap.

## CI failure after the first push (2026-11-30)

Shard 1 failed three upload-confirmation specs (`images_controller_spec.rb:72`, `:92`,
`remote_uploader_spec.rb:34`): they expected the unsigned bucket address. Locally there are no AWS
credentials, so signing fell back to the raw URL and they passed. Reproduced with fake credentials
(584 upload examples, exactly these 3 failures). With Traci's approval (rule 14) they now stub
`Uploader.signed_internal_url` and expect the signed address: green with and without credentials,
and all 3 fail when the range read is switched back to unsigned.

## `/review-pr` pass (2026-11-30)

`REVIEWED=PR lingolinq/LingoLinq-AAC#1437 at 2fcf9f5ac1ca9200d48fd3cc4bb385f88e04d0b6`. Approve with comments;
no Critical or High. Self-review by the author model, so not independent.

- Medium, fixed: the stored-SVG full read downloaded the whole object inside `upload_success` before the
  5 MB check, while uploads may be 200 MB (`lib/uploader.rb:8`, default for pictures via
  `uploadable.rb:245`). Production web runs 2 GiB with concurrency 80. Signing made the read succeed on
  production. Now `Range: bytes=0-MAX_BYTES`. Three existing specs expect that range (Traci approved,
  rule 14); a new spec asserts the cap. Falsified: without the Range header, 9 uploadable specs fail.
  Not measured: actual memory of a 200 MB read.
- Low, PR text: a rejected SVG stays in the bucket at its address. The fix stops the app from using it,
  not someone opening that address. Deleting the object on rejection is a separate follow-up.
- Low, noted: rejection depends on signing; if `signed_internal_url` falls back to the raw URL on
  production, every SVG upload is rejected (visible, not silent).

## Independent `/review-pr` pass (2026-11-30)

`REVIEWED=PR lingolinq/LingoLinq-AAC#1437 at e3e003026144bbdda9361398eb3b13548479f70d`, a fresh agent that read
only the diff. Approve with comments; no Critical or High. Each finding checked against the code:

- Recordings zip, failed fetch: real (pre-existing). `OBF::Utils.get_url` (gem `lib/obf/utils.rb`) returns
  `data: nil` when the GET fails, and the zip writer stored an empty file. Fixed: the export raises
  "A recording file could not be downloaded" (no name or URL; `Progress` stores the message for the
  user). Red first; falsified (1 failure without the raise).
- Zip signature mangling: not real. `get_url` skips `URI.escape` when the URL has `%` (a presigned URL
  always does) and `sanitize_url` keeps the query string; a fake-credential run returned the signed URL
  unchanged.
- Google Speech now receiving real audio on production: intended; disclosed at
  `docs/legal/2026-08-09_compliance-program-overview_draft.md:351`; still behind the consent and AI gates
  (`button_sound.rb:45-60`).
- Declared SVG rejected on a brief S3 failure: intended (fail closed), already in the PR text.
- Empty object answering 416: not reachable; uploads need at least 1 byte (`content_length_range: 1..`).
- Uploadable specs depending on credentials: not real; `s3_url` is `https://bucket.s3.amazonaws.com/...`,
  not the uploads bucket, so signing passes it through.
- WAV left after the last failed transcription: not a leak. It is the file the recordings export uses
  (`button_sound.rb:202-204`) and is swept when the recording is deleted (`media_object.rb:238`).
- Retry-counter race: not shown. Production made exactly two Google calls, matching the two-attempt limit.
