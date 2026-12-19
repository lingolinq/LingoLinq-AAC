# P18: web out-of-memory, the app-side fixes (2026-12-18)

Source proposal: "Web memory crash fixes" (Claude artifact, 2026-12-13, staging problem P18). Steps 1, 2, 6 (settings),
7 (`config/puma.rb`) and 9 need Scot; this log covers only the app-code steps (3, 4, 5, 8), re-checked on develop
`970b5ae5c`.

## Still happening (read-only logs, 2026-12-18)

Out-of-memory events since 2026-12-13: staging 3 (last 2026-12-14 04:00, little traffic since); dev 10, six on
2026-12-15 during the two-device dev check. Dev runs develop with #1545 (gzip) and #1538 (sync pictures), so neither
fixed it.

## Facts (C = CONFIRMED by reading the code path; P = PLAUSIBLE)

Server, `Api::UsersController#boards` (`app/controllers/api/users_controller.rb:868-881`)
- F1 (C) Max 25 ids (400 above). Loads all 25 rows, builds 25 full `JsonApi::Board` hashes into one array, then
  `render json: res` makes one string. Peak = 25 hash trees + the ~20 MB string.
- F2 (C) Each board hash carries buttons, grid, translations, image_urls, sound_urls; `skip_subs` drops full
  images/sounds but `images_and_sounds_for` still builds and discards them (`board.rb:2620-2660`).
- F3 (C) `BoardContent.load_content` keeps raw content in `Thread.current` and returns a `deep_dup`
  (`board_content.rb:63-69`); cleared after the request (`application_controller.rb:11,25-29`).
- F4 (C) Rack::Deflater streams (rack 3.2.9 `GzipStream#each`); it is not the problem.

Client, `app/frontend/app/services/persistence.js` (the live copy; `utils/persistence.js` forwards to it)
- F5 (C) `next_batch()` runs once per SAVED BOARD (`:2975-2977`), not per chunk: the first chunk's saves start
  chunks 2, 3 and 4 at once, and the 4th save ends the batch step (`batch_resolve`, `:2987`) while those chunks are
  still downloading. The tree walk then fetches the same boards one by one (P: duplicate requests).
- F6 (C) Batching only when `0 < need_fresh_ids < 100` (`:2944`).
- F7 (C) The call sets no timeout, so `$.ajax` gives a GET 8 s on the first try, then retries a timed-out GET twice
  at 20 s (`utils/extras.js:186-190, 361-364`). The server keeps building each abandoned 20 MB answer.
- F8 (C) Supervisee syncs run in parallel, each with its own batches (`:2589-2640`); no limiter covers this request.
- F9 (C) Any failed chunk: stop batching, fall back to the per-board walk (`:2981-2985`); the walk already retries
  0/429/5xx with `utils/board_retry.js retry_delay` (10 s, 30 s, 90 s, +-20%).
- F10 (C) Installed phone apps get client changes only in an app release (`lib/tasks/extras.rake:655-690`), so the
  server fix must stand alone.

Other heavy paths
- F11 (C) Picture proxy `Api::SearchController#proxy` (`search_controller.rb:169-283`): 14 s total download timeout
  since #1517 (on staging 2026-12-11); cap `Uploader::CONTENT_LENGTH_RANGE` 200 MB; buffers with `body += chunk`
  (`:465`, a new String per chunk); answers a base64 data URI inside JSON (about 5x the body at peak). Button-set
  JSON can go through it (sync `store_url` fallback), so a lower cap needs the largest set size measured first.
- F12 (C) `/tree`: Rack::ETag hashes the built body; an early 304 would need a complete cheap validator. Not worth
  the stale-board risk without evidence of many 304s.
- F13 (C) No memory/GC logging exists; `application_controller.rb` `log_api_call` is the request hook.

## Plan (each its own PR into develop; red test first; adversarial review of the code before push)

PR A, server (step 3, first: it protects old phone apps too). `users#boards` builds and serializes ONE board at a
time into a single output string, loading rows in slices, so peak is one board's tree plus the output instead of 25
trees. Response bytes identical to today (spec compares old and new output for the same boards and order).
Measured locally before/after (peak allocated, GC heap) on a realistic 25-board set. Deferred, decide after A is
measured: a per-worker cap on concurrent builds (503 + Retry-After; old clients fall back to the walk, no storm).

PR B, client (step 5; sync = fix-proposal discipline). In `sync_boards`: (1) one chunk at a time, the next only after
every board of the current chunk is saved, and the batch step resolves only when all chunks are done; (2) an explicit
longer timeout for this call so a slow build is not abandoned and rebuilt (value to decide: 30-45 s, under Cloud
Run's request timeout); (3) one `boards?ids=` request in flight per device across supervisee syncs (small FIFO gate
in `utils/`, released on success, failure and cancel); (4) on 0/429/5xx keep today's fallback to the walk (it already
backs off) rather than adding a second retry layer.

PR C, proxy (step 8 part): `<<` buffering on an unfrozen String, reject on Content-Length before reading, and build
the JSON without the extra base64 copy. Cap unchanged unless the largest button-set JSON is measured under 20 MB.

Not doing: early 304 on `/tree` (F12); proxy streaming (changes 7 callers' contract); `config/puma.rb`, Dockerfile,
deploy workflow, jemalloc/`MALLOC_ARENA_MAX`, memory size, alerts (Scot). Step 4 (memory logging middleware, off by
default) optional; turning it on needs an env var in the deploy (Scot) or a `Setting` switch.

## Plan review (adversary, 2026-12-18): ship with conditions; key claims re-checked by me

- R1 High (C, `board_content.rb:63-68`): the per-request content cache keeps every board's parsed buttons/grid until
  the request ends, so one-at-a-time serialization alone saves maybe half. PR A must drop each board's cache entries
  (and its `board_content` association) after serializing it, in an `ensure`, and prove the saving by live heap after
  `GC.start`, measured through a request.
- R2 Medium (C): per-element `.to_json` joined gives today's bytes (reviewer's probe with the app's ActiveSupport +
  Oj); `JSON.generate` does not. `find_all_by_global_id` has no ORDER BY (`global_id.rb:140`), so keep one query (or
  dedupe + keep order); fixtures with `<&>` and U+2028; follow the `/tree` pattern (`boards_controller.rb:487-509`).
- R3 Medium (C): `boards#bulk` builds up to 200 board hashes in one array (`boards_controller.rb:538-547`); same
  helper should cover it. Two web paths build a whole button set inline (proxy regenerate-on-miss, a debug option on
  `generate`); count them in logs before calling P18 fixed.
- R4 Medium (C): Rack::Timeout ends requests at 16 s (`config/initializers/rack_timeout.rb`), so F7's real cost is two
  overlapping builds for 8-16 s builds. An explicit timeout is copied into the retries (`extras.js:181, 361-363`):
  use ~30 s with `attempt: 3` (no client retry; the walk is the retry layer).
- R5 Medium (C): advance to the next chunk when the response is pushed (saves are already tracked by
  `track_eventual_write`), not when every save finishes; check cancel and sync id at the top of each step. Tests:
  partial list, empty list, a save that never finishes, cancel mid-chunk.
- R6 Medium (P): a cross-supervisee gate needs a hold time limit, release in `finally`, cancel-aware wait and a
  give-up that sends that supervisee to the walk. Supervisor syncs get slower.
- R7 Medium (C): PR C must encode `content_type` (remote-controlled header) with `.to_json`, never interpolate.
- R8 Low (C): `utils/persistence.js:2973-3010` holds an older copy of the loop that runs only without
  `window.persistence`; change both or state why not.
- Reviewer: measure the per-worker build cap as part of PR A (old installed apps never get PR B).

## Approach review 2: what makes the answers 20 MB (2026-12-18, read-only)

- (C) dev/staging request logs since 2026-12-10: 211 `users/<id>/boards?ids=` answers, median 10.1 MB, p90 18.8 MB,
  max 26.9 MB; the 109 answers over 3 MB come from two account paths and still ran on 2026-12-15 (54 that day).
- (C) In those big answers the median is ~530 KB per board. The public starter set on dev, fetched board by board
  (95 boards), is 1.77 MB in all (2-35 KB a board) with no `data:image` in any of them.
- (P) The big boards are private copies (not readable without that account's token); the 2026-12-04 board-cache
  evaluation measured ~99% of a dev set as inline `data:` pictures in `image_urls`. So the 20 MB answers are most
  likely inline pictures from uploads that never completed, a data state of the shared dev/staging database (Scot,
  2026-12-04: production's set is 1.35 MB). `rake repair:embedded_images` (#1426) exists for exactly this; its dry
  run only counts; it has not been confirmed run on the nonprod database.
- Consequence: at production sizes a 25-board answer is ~0.5 MB, so PR A changes little in production; it is
  defense against boards that do carry inline pictures (possible in production too after a failed upload). PR B's
  burst and double-build fixes help everywhere. The production 96% peak is not explained by this path.

## Correction (2026-12-18): the inline pictures were already repaired

The section above said the repair had not been confirmed run. Wrong: the sync-plan memory note records the embedded
picture repair DONE on dev/staging on 2026-12-16 (35,655 queued; the last 41 retried that evening, 0 left; button
sets rebuilt). Today's fetch of the public starter set (1.77 MB, 0 inline pictures) matches: that same set held
3,013 inline pictures before the repair. Every oversized batch answer and every out-of-memory event in the logs
predates the repair (last batch request 2026-12-15 ~20:00 UTC; none since, so no after-repair sizes exist in logs
yet). So the main cause of the dev/staging kills is most likely already fixed by the data repair; PR A is a
safety net only, and PR B fixes real but smaller waste (bursts, double builds).

## Production memory (read-only monitoring and logs, lingolinq-prod, 2026-11-18 to 2026-12-18)

- (C) Hourly p99 memory of `lingolinq-web` climbs in STEPS and never falls back until the instance restarts: e.g.
  0.58 (12-01) -> 0.83 (12-02 01-02 UTC) -> flat 0.78-0.83 for five days -> 0.96 (12-07) -> restart 12-08. Steps of
  +0.20 in one hour on 11-19, 12-02, 12-08, 12-17. Flat between steps: heavy requests leave memory Ruby/glibc keeps.
- (C) In the step hours: `GET /api/v1/boards/lingolinq/jokes/tree?root_only=1` answered 5.73 MB (12-02 x4, 12-07,
  12-08); `search/proxy` relayed 2.5-5.1 MB board-set files from the uploads CDN (11-19: 1,917 proxy requests in one
  hour; 12-07); single private boards of 0.34-2.3 MB (12-17, 40 `users/:id/boards` that hour).
- (C) Production's public `lingolinq/jokes` (fetched 2026-12-18): 5.73 MB, 27 of 28 `image_urls` are inline
  `data:image` (5.4 MB). The embedded-picture repair (#1426) has not run on production. The large private boards
  could not be checked from outside.
- (P) So production has the same inline-picture data as dev/staging had, plus proxy traffic for board-set files
  (CORS failure on the uploads CDN, the "CDN fix" proposal). Each heavy request leaves memory behind (glibc keeps
  freed memory; jemalloc or `MALLOC_ARENA_MAX` would let it go: Scot, measurable locally first).

Candidate fixes for production, biggest first: (1) repair dry run on production, then the repair (operator, Scot's
OK); (2) PR C proxy memory fix (now worth more than PR B); (3) the CDN CORS fix (Scot, AWS) removes the proxy
relaying of board-set files; (4) jemalloc / `MALLOC_ARENA_MAX`, measured locally by replaying these requests
against a 2-worker server; (5) PR A as a guard against boards that still hold inline pictures.

## Production count (2026-12-18, read-only, audited runner on the `lingolinq-migrate` job, main image)

Execution `lingolinq-migrate-x2frn`, USER_KEY `traci-p18-picture-count-readonly`, SELECT-only counts. Pictures with
no url: 978; stuck (url nil, data set): 947, every one a `data:` URI, 27.1 MB in all, 3 over 512 KB; 946 belong to
one owner (the library account, P), 1 to another; none flagged public and none carry a `board_id`. The repair code
(#1426) is on staging, not on main, so applying it waits for the next staging to main release; then dry run, APPLY
(production's hourly sweep uploads them), then REFRESH.

## PR C design: picture proxy memory (branch `traci/perf/proxy-memory`)

Measured locally (Ruby 3.4.13, 16 KB chunks, fresh process each):
- (C) `body += chunk` (`search_controller.rb:466`) copies the whole body per chunk: a 5 MB download allocates
  ~804 MB (GC paused) against 8 MB with `<<`. With GC on, three 5 MB downloads raise peak by 79 MB and leave RSS at
  60 MB (`<<`: +15 MB, 27 MB) and take 0.67 s against 0.01 s.
- (C) Only the proxy has this pattern (`on_body` appears once in app/ and lib/).

Changes as built (after a design review and a code review, both adversarial):
1. `get_url_in_chunks`: `body = String.new(encoding: Encoding::BINARY)` and `body << chunk`. The body is now
   always binary (it was UTF-8 for an ASCII-only body); it is only base64-encoded, so no output changes.
2. A proxy-only limit, `PROXY_MAX_BYTES` = 32 MB, applied as `min(Uploader::CONTENT_LENGTH_RANGE, 32 MB)`. The
   design review found the per-chunk copying was quietly acting as a limit: files over roughly 35 to 40 MB ran past
   the 14 s download limit, so without a new limit a ~200 MB file would now finish and take ~0.6 GB. Largest picture
   the server downloads: 20 MB (a direct upload may be up to 200 MB); largest production proxy answer 2026-11-01 to 2026-12-18: 5.1 MB. Button-set files were
   estimated read-only on production on 2026-12-18 (audited runner, see below); the file store itself could not
   be listed, because the job has no storage access.
3. `proxy_answer_json`: the answer written into one exactly sized buffer with one `pack('m0', buffer:)`, the
   content type and the prefix JSON-encoded (the header is remote-controlled). Same bytes as
   `render json: {content_type:, data:}` (the spec's content type holds `"`, `<`, `&`, `\`; U+2028, U+2029, control characters and binary-tagged
   headers were checked byte for byte by the final review's probe, not by a committed spec). A content type with non-ASCII
   bytes is answered the old way, because `pack(buffer:)` marks the string 7-bit and its length and hash would be
   wrong. The body is not dropped before render (the request's callbacks still hold it); no such claim is made.

Measured (GC paused, per body byte): download `+=` 160x, `<<` 1.6x; answer old 5.6x, new 1.33x.
Peak per request is higher than the answer alone: Rack::Deflater compresses the one-piece answer into one more
buffer, so file + answer + gzip is about 3.4x the file (about 108 MB at the 32 MB limit), measured by the #1597
adversarial review's probe, not reproduced here. Older code was higher (5.6x plus the same gzip).

Tests (each written failing first, except the builder-wiring test, added after the code review and checked by
breaking the code; each change falsified by a mutant that the tests caught): per-chunk copy, the
proxy limit, the answer's bytes, the answer's allocation and exact buffer size, the proxy using the builder, the
non-ASCII content type. `search_controller_spec`, `safe_http_spec`, `response_compression_spec`: 144 examples,
0 failures.

## Open questions
- Q1 Timeout value for the batch call (PR B 2).
- Q2 Does the per-device gate (PR B 3) belong in this PR or after A+B are measured?
- Q3 Step 4 middleware: wanted now?

## Production board-set size estimate (2026-12-18, read-only, audited runner, main image)

Executions `lingolinq-migrate-nblpc` and `lingolinq-migrate-l47fv`, SELECT-only. A first attempt to list the
upload store (`lingolinq-migrate-chz65`) failed before reading anything: the job has no storage credentials.

- 6,332 board sets (5,042 with boards). Estimated size per set = stored board text plus shared board content:
  largest 2.27 MB, none over 20 MB.
- Corrected by the adversarial review of #1597: these are sizes of the board JSON. The stored button-set file the
  proxy relays is that JSON encrypted (AES-GCM) and base64-encoded (`app/models/external_nonce.rb:77`, via
  `concerns/extra_data.rb:168`), about 1.36x larger: the largest set is about 3.1 MB stored, and 32 MB of file is
  about 23.5 MB of JSON. The 947 stuck inline pictures do not enter a set at all: a set entry carries `image.url`
  (`board_downstream_button_set.rb:695`), which is nil for them. Compare the STORED file size with 32 MB when
  rechecking after the production picture repair.
- Uploaded picture sizes are not in the database and were not measured; the proxy limit applies to them only
  when a direct download fails. Recommendation: keep the 32 MB limit.

## PR #1597 reviews (2026-12-18)

- Senior-dev pass (`/review-pr`, REVIEWED=PR lingolinq/LingoLinq-AAC#1597 at aedb73807): Approve with comments, no
  Critical or High. Medium (acted on): U+2028, U+2029 and control characters were checked only by a probe, and they
  take the one-buffer path; added a committed example. Its falsification: `JSON.generate` for the head did not
  differ (the app's Oj mimic escapes them the same way), so it was not a valid mutant; `String#dump` (`\x01` for
  `\u0001`) failed the new example and the existing byte test. Lows (watch only): the GC-paused memory specs can
  only fail falsely, never pass falsely; recheck the largest button set after the production picture repair.
- Adversarial review (HEAD 1027fd1c6; remote head d989a329f, Traci's merge of develop, same controller): ship, no
  Critical/High/Medium. Two Lows, both docs, checked and corrected above: the encrypted, base64 stored file size
  (1.36x) and the gzip buffer in the per-request peak. Its real-transfer probe: a 31 MB file now succeeds in 0.05 s;
  at the merge base 31 MB already timed out at about 14 s on this machine, so no file that reliably worked before
  is newly refused. Follow-up if out-of-memory crashes continue: a lower proxy limit (for example 20 MB).

