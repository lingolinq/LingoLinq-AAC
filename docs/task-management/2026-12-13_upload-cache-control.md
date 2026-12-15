# 2026-12-13: new picture uploads carry a one-year Cache-Control (fix 3, app side)

Branch `traci/perf/upload-cache-control`. Plan item "fix 3" from the board-load proposal: pictures from S3 come back
with no `Cache-Control`, so browsers revalidate or refetch them. The app side gives new uploads
`Cache-Control: public, max-age=31536000, immutable`. The CloudFront response-headers policy is the other half and is
Scot's area: not changed here.

LEARNINGS consulted: grepped `LEARNINGS.md` and `learnings-archive/` for cache-control, immutable, presigned. One hit
(2026-12 archive, the picture CDN sends no `Cache-Control`), which is the problem this fixes; nothing on upload forms.

## Facts (origin/develop 084d5d4ec)

1. **Where the upload form is built.** Media forms (pictures, sounds, videos) come from `Uploadable#remote_upload_params`
   (`app/models/concerns/uploadable.rb:261-266`), which calls `Uploader.remote_upload_params`
   (`lib/uploader.rb:790`). That one method also signs exports, `extras/` JSON, imports and private beta-feedback
   recordings (`lib/uploader.rb:158`, `beta_feedback_recording.rb:62`, `client_upload_params` `lib/uploader.rb:862`).
   CONFIRMED. So the header is opt-in, never the default.
2. **The form carries every field.** aws-sdk-s3 1.219.0 `PresignedPost` defines `cache_control` as a field plus a
   policy condition (`presigned_post.rb:376`, local gem source). The browser appends every `upload_params` field
   (`app/frontend/app/services/content-grabbers.js:297-300`), and the server posts (`uploadable.rb:372-377, 874-878`)
   send the whole hash. CONFIRMED. No frontend change.
3. **Which keys can be written again with different bytes.** A picture's key is
   `images/<id digits>/<global_id>-<sha512(global_id, created_at)>.<ext>` (`uploadable.rb:75-98`), stored once.
   Videos include `MediaObject`, whose `release_stored_file` deletes `full_filename` on replacement
   (`media_object.rb:99-111`); the next `full_filename` call rebuilds the SAME key from the same id, created_at and
   extension, so a replaced video with the same extension lands at its old address. CONFIRMED. (Corrected after the
   session's claim check: sounds do NOT reuse a key. `ButtonSound` calls `process_url` only while `url` is nil,
   `media_object.rb:97-98`, `button_sound.rb:315-318`. Sounds stay without the header anyway: they are played from
   their converted files, which are a follow-up.) `ButtonImage` includes only `Uploadable`
   (`button_image.rb:4`), and no other code deletes or resets `full_filename` (grep). CONFIRMED.
   **Correction after the adversarial review (Rule 0.10):** a picture picked by WEB ADDRESS is posted twice to the
   same key by design. The browser uploads its copy, then `upload_success` keeps the address as `pending_url`
   (`app/controllers/concerns/remote_uploader.rb:36` clears only `data:video`), and the save's `check_for_pending`
   (`uploadable.rb:128-133`) queues the server's own download, which posts to the same `full_filename`
   (`spec/controllers/api/images_controller_spec.rb:93-113` pins this). The server copy can differ: a 5 to 20 MB
   picture is shrunk to 1024 px, and the address may change before a delayed or retried fetch. CONFIRMED. So "a
   picture's key is never rewritten" was false for this path; the rule is "only a key's FINAL write gets the header".
   Other picture rewrites, all rated unlikely: the sanitized-SVG rewrite at the same key
   (`uploadable.rb:869-885`, only for bytes that sniff as SVG under a non-SVG type, and it posts with the same header),
   a second POST inside the form's 1 h life before `upload_success`, and the weekly raster re-run (same source bytes).

## Decision

Option A from the investigation: the long header on picture keys only (`file_type == 'images'`, covering the client
form, server posts, the raster copy and the sanitized rewrite). Sounds and videos are left out because of fact 3.
Their converted files (MediaConvert outputs, never reused) could get it later through a copy step: follow-up.
Existing objects keep their headers (S3 sets metadata at write time); a backfill is a separate decision.

Refined after review: the header goes only on a picture's final write. While a web-address `pending_url` is set,
the form is the browser's provisional copy and gets none; `upload_to_remote` clears `pending_url` before it posts
(`uploadable.rb:282` on the branch, `:275` on develop), so the server's copy, the raster copy and every device upload carry it.

Third writer to the same key, checked after the claim check: `replace_stored_upload_body!` (called from
`verify_stored_s3_upload!` inside `upload_success`) rewrites the browser's copy in place when the bytes sniff as SVG,
and now also gets the header. That rewrite is the key's final copy for a device upload and happens before the address
is published; for a web-address pick `pending_url` is still set, so it gets none. No change.

## Review (adversary, 2026-12-13, reviewed 1f26da73a): ship with changes, nothing Critical or High

- Medium, fixed here: the web-address double write above (red test first, then the `pending_url` condition).
- Comments that said a picture's key is "never written again" corrected (`lib/uploader.rb`, `uploadable.rb`,
  `spec/lib/uploader_spec.rb`).
- Low, documented: S3 keeps the header with the object, so reverting the code does not remove it, and an object
  written with it must never be rewritten in place (noted at `Uploader::IMMUTABLE_CACHE_CONTROL`).
- Low, follow-up: a deleted picture can stay on the CDN up to the cache policy's maximum TTL (`invalidate_cdn` has no
  live callers). The CloudFront TTLs are Scot's to confirm.
- Medium, follow-up, pre-existing and not caused here: an account deletion's sweep covers sounds and videos by user
  but not uploaded pictures. Issue draft for the PR body.
- Low, test gap: closed by the new example, which also asserts the server's `Typhoeus.post` body carries the header.

## Progress

- Red tests first: `spec/lib/uploader_spec.rb` (option on and off, policy condition) and
  `spec/models/concerns/uploadable_spec.rb` (picture form has it, sound and video forms do not).
- Red: 2 of 3 new examples failed before the fix (the option did not exist); the sound/video example passed, as it
  should.
- Fix: `Uploader::IMMUTABLE_CACHE_CONTROL` and an `immutable:` option on `Uploader.remote_upload_params`
  (`lib/uploader.rb`); `Uploadable#remote_upload_params` passes it only when `file_type == 'images'`, and passes no
  keyword at all otherwise, so sound and video calls keep their exact shape (a wrapper in
  `spec/models/user_video_spec.rb:180` takes `*rest`, which cannot forward keywords; the first draft passed
  `immutable: false` everywhere and failed it: the test was right to catch the call-shape change, and was not edited).
- Green: 651 examples, 0 failures, 4 pending (uploader, uploadable, button image/sound, user video, JSON API image/sound/
  video, beta-feedback recording, remote uploader, media object, images/sounds/videos controllers).
- Mutants, each caught: header always on (2 failures), header on all media (1), header on none (1). Restored, `cmp`
  clean.
- Round 2 change: red first (the browser-form example failed: header present), then the condition. 652 examples,
  0 failures, 4 pending on the same spec set. Mutant: dropping the `pending_url` condition fails the new example
  (1 of 3); restored, `cmp` clean.
