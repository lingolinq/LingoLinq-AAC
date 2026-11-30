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
