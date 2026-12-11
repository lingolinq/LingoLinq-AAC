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

## Open design question (for Traci)

Facts 3 to 5 give a second route the 11-29 design did not weigh: on a failed client upload, ask the server to fetch
the picture (one PUT of the image), instead of re-running the client upload from the device.
