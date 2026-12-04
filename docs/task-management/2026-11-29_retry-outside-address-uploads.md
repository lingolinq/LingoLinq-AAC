# Failed uploads that kept an outside address are never retried (mobile #3 F6) (2026-11-29)

From lingolinq_mobile #3's follow-ups (the Codex review of #1255).

## Fact sheet (fix-proposal; read on origin/develop at the branch point)

**(a) Where the sweep decides.** `ButtonImage/ButtonSound.retry_failed_uploads`
(`app/models/concerns/uploadable.rb:646-663`) selects `url IS NULL AND data IS NOT NULL` in the last 2 weeks, then
in Ruby `record.url.nil? && settings['upload_failed_at']`, and schedules `upload_to_remote(UPLOAD_FROM_STORED_DATA_URI)`.
CONFIRMED.

**How an outside picture keeps its address.** `process_url` stores an address that is not ours in
`settings['pending_url']` (`:90-99`); `check_for_pending` then sets `url = pending_url` and schedules the upload
(`:110-114`). So `url` holds the outside address before the upload is tried. When the S3 post fails, every path
sets `upload_failed_at` (`:364`) and none clears `url`. For a download of 512 KB or less,
`store_downloaded_file_fallback!` keeps the downloaded bytes in `data` and `settings['data_uri']` (`:440-452`).
CONFIRMED.

**(b) Shapes.**
| Shape | url | data | Marked | Retried today |
|---|---|---|---|---|
| Library or CDN link (never uploaded) | ours or a symbol address | none | no | no, correctly |
| Device upload (client uploads) | nil | yes | no | no, correctly |
| Embedded data URI whose upload failed | nil | yes | yes | yes |
| **Outside picture, 512 KB or less, upload failed** | outside address | yes (downloaded copy) | yes | **no** |
| Outside picture over 512 KB, or a sound | outside address | none | yes | no |
| Outside fetch failed (rejection) | outside address | none | no | no (not an upload failure) |

**(c) What a retry does.** `upload_to_remote(UPLOAD_FROM_STORED_DATA_URI)` reads `data_uri`, then `data`
(`resolve_upload_source`, `:520-528`): no network. On success it sets the S3 address and clears the embedded copy
and the markers (`:333-343`). CONFIRMED.

## Candidates

- **A, chosen: retry marked rows that hold a stored copy.** Drop `url IS NULL` from the query (keep `data IS NOT
  NULL`); in Ruby keep marked records whose `url` is nil or that hold a stored copy. No network, no new SSRF surface.
  Left out: outside pictures over 512 KB and sounds, which have no stored copy (they need a re-download).
- B: A plus re-download the rest from `source_url` through `SafeHttp`. Covers every shape; outside requests from
  the worker and a wider scan. Not now.
- C: a queryable marker column (migration on a hot table). Not now.
- Rejected: only removing `url IS NULL`. Records with no stored copy would each end in a `missing_upload_source`
  rejection and still count as retried.

## Test

Red first in `spec/models/concerns/uploadable_spec.rb` "failed upload retries":
- an outside picture, created the way the app does, whose upload failed is retried from its stored copy
  (mutation: restore `where(url: nil)` / `record.url.nil?`);
- a library link is never scheduled (mutation: drop the marker check).

## Result

- **Fix:** `uploadable.rb:648-652`: the candidate query drops `url IS NULL` (keeps `data IS NOT NULL` and the 2-week
  window), and the Ruby filter keeps marked records that hold a stored copy
  (`resolve_upload_source(UPLOAD_FROM_STORED_DATA_URI)`) instead of requiring `url.nil?`. Same line count.
- **Red first:** "retries a failed outside picture from its stored copy" and "uploads a retried outside picture to
  S3 and clears the stored copy" failed on develop for the right reason: the setup checks passed (outside address
  kept in url, stored copy in data, failure marked), then 0 jobs were scheduled. "never schedules a library link"
  passed on develop, as it should (it guards against an over-wide fix).
- **Mutations:** restoring `record.url.nil?` turns both retry specs red; dropping the `upload_failed_at` check turns
  "never schedules a library link" and the existing "never schedules a record that has not failed" red. Both
  restored from a copy.
- **Green:** `uploadable_spec`, `button_image_spec`, `button_sound_spec`: 228 examples, 0 failures, 4 pending (none
  added here). `spec/lib/tasks/scheduler_spec.rb`: 12 examples, 0 failures.
- **Cost:** the candidate id list now includes rows with an outside url and data in the last 2 weeks. Rows are still
  loaded one at a time and the 500 limit is unchanged. Production counts were not measured.
- **Not covered:** outside pictures over 512 KB and outside sounds have no stored copy, so they are still not
  retried (candidate B).

## Merged with #1426 (2026-11-30)

#1426 (repair of embedded pictures, mobile #3 S6) moved the sweep's per-record check into
`Uploadable#retry_upload!`, which `repair:embedded_images` (`lib/embedded_image_repair.rb`) also calls, still
requiring `url.nil?`. The merge puts this PR's rule there: a record marked failed that still holds a stored copy
(`resolve_upload_source(UPLOAD_FROM_STORED_DATA_URI)`), with #1426's cap, back-off and counting unchanged, and keeps
this PR's wider candidate query. The repair task selects only `url IS NULL` records (`stuck_scope`,
`ineligible_reason`), which still hold their copy, so its behaviour is unchanged. Re-run on the merge:
`uploadable_spec`, `button_image_spec`, `button_sound_spec`, `scheduler_spec`: 240 examples, 0 failures, 4 pending
(existing); `repair_embedded_images_spec`, `user_video_spec`: 26 examples, 0 failures. Mutation: restoring
`self.url.nil?` in `retry_upload!` turns both outside-picture specs red.

## Full review (2026-11-30): the merged rule took any url

`REVIEWED=PR lingolinq/LingoLinq-AAC#1419 at 6d5bf726a040588d931cc25952fd4bd32bc7e6fb` (senior-dev: approve with
comments, one stale-state check; adversary: ship with conditions). Both found that the merge with #1426 left
`retry_upload!` with no check on `url`, while a successful upload replaces `url` (`upload_to_remote` success branch).

- Fact (a): the gate is read in `retry_upload!` (`uploadable.rb`), called by `retry_failed_uploads` and
  `lib/embedded_image_repair.rb` `queue!`. CONFIRMED.
- Fact (b): a marked record with a stored copy can have a url that is not the address the copy came from: a failed
  embedded picture later given a library link (`ButtonImage#process_params` handles `url` only while it is nil, so an
  outside-address picture cannot be changed in place; my first test assumed it could, and its setup failed in CI), and
  a protected-library cache row whose url is its `lingolinq://` lookup key (`assert_cached_copy`). CONFIRMED.
- Fact (c): `settings['source_url']` is set to the outside address by `upload_to_remote` before the download. The
  repair task loads only url-nil rows (`stuck_scope`), so its behaviour is unchanged. CONFIRMED. (Corrected below:
  source_url is the last address tried, not where the stored copy came from.)
- `errored_pending_url`: a failed post of a stored copy over 512 KB keeps the whole copy there, and the success branch
  never cleared it. Every reader ignores it once url is set (`json_api/image.rb` fallback, the repair report;
  `record_upload_rejection` writes it from both client and server uploads but does not read it, corrected after the
  review of the fix), and `assert_cached_copy` read a stale one after a successful upload as a
  failure. Clearing it on success fixes both and breaks nothing that reads it.

Fix: `retry_upload!` also requires `url.nil? || url == settings['source_url']`; the success branch clears
`errored_pending_url`. Red first in CI at `7037204d2` (shard 3, 3048 examples, 3 failures): the embedded picture
given a library link and the cache row were each scheduled, and the copy stayed in `errored_pending_url`. That run is
the fix reverted. Not changed here (follow-ups): the hourly candidate query no longer uses the url index, so measure
it on staging; the PR body's line references.

## Review of the fix (2026-11-30): url == source_url is not enough

`REVIEWED=range 26ef86f55 (26ef86f55e422f5b0619f42a57325d2a1bca3ed6) ... 325e94dc9 (325e94dc9394e43036c854f2fe74089815dd46cf)`.
Senior-dev: approve with comments (its High, that a retry rewrites source_url, does not hold: a stored-copy retry
takes the `data:` branch of `upload_to_remote`, and source_url is written only in the `else` branch). Adversary:
block, CONFIRMED by me in code: the image and sound update endpoints pass only the user
(`api/images_controller.rb` update), so a failed embedded record given a web address B goes through
`pending_url` and `upload_to_remote(B)`, which writes `source_url = B`; when that fetch fails
(`record_upload_rejection(url, 'fetch_failed')`), url and source_url are both B while data still holds the replaced
copy and the old marker, and the retry uploads it over B. My first in-place test passed `download: false`, which
no update caller passes, so it missed this.

Fix: `Uploadable#drop_replaced_failed_copy` drops a failed record's copy, `data_uri`, `errored_pending_url` and
markers when `process_params` gives it a web address (ButtonImage only when the same request sends no new data;
ButtonSound always, since its update takes no data). A record that is not marked failed is untouched. The url check
stays for the protected-library cache row. Red first in CI at `e0364b0c8` (shard 3, 3050 examples, 2 failures: the
picture and the sound were each scheduled with the old copy). Follow-ups: the hourly query loads records the gate
skips; the errored_pending_url spec sets the value by hand (a `stub_const` on DATA_URI_STORE_MAX_BYTES would drive
the real writer).
