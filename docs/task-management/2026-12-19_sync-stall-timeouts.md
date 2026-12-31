# Sync stall timeouts: #1212, sync plan item 1.2 (2026-12-19)

Branch `traci/fix/sync-stall-timeouts`. Started from PR #1608's branch, because the iOS-app rule reads
`capabilities.ios_app` from that PR; #1608 has since merged and the branch now sits on develop. Mobile App Readiness, Top 3 item 1 ("Fix sync timeouts").
Discipline: `/fix-proposal` (sync and offline is a required area).

## The problem (from #1212 and its 2026-11-20 comment)

At 0.4 Mbps on the Android emulator, `synth_big` (57 boards of about 0.75 MB) saved 39/57 boards on develop
9d96df96f and 36/57 with #1330 (one run each); at 0.8 Mbps all 57 saved. Each missing board's log row says
"failed retrieval for syncing" after its retries. One 0.76 MB board needs at least 15 s with the link to itself, the
same as the caller limit (`utils/board_download.js` `find_limits.caller_ms`, 15 s), while several downloads share
the link. All limits are total-time limits, so a slow link that is still delivering bytes runs past them.

Plan item 1.2 (`2026-11-15_offline-sync-research-proposal.md` 12.4, and section 5 phase 1 item 2): the no-bytes clock
starts at headers (readyState 2); a header deadline above `Rack::Timeout` (16 s); in the iOS app a total ceiling
only, since CapacitorHttp there was said to deliver nothing before the whole response. One transport module for every
sync request (`utils/sync_transport.js`, plan 12.3).

## Facts checked so far

- Mobile master enables CapacitorHttp: `capacitor.config.js:21-23` (`git show origin/master`, 2026-12-19). CONFIRMED.
  Master's lock resolves @capacitor/core, ios and android to 8.5.3; read from the npm tarballs (scratch, not
  committed; `native-bridge.js` is identical in the ios and android packages). Lines below re-read by me.
  - **GET/HEAD/OPTIONS/TRACE to an absolute URL** are rewritten to a local proxy URL and sent as a real web view XHR
    (`native-bridge.js:590-601`). CONFIRMED.
    - **iOS:** the scheme handler runs a completion-handler `URLSession.dataTask` and delivers the response headers,
      the whole body and finish together at the end (`ios WebViewAssetHandler.swift:153-193`). So in the iOS app the
      page sees nothing (no readyState 2, no progress) until the download is complete: a stall clock or a header
      deadline there is a whole-response deadline. The plan's iOS rule (total ceiling only) is right. CONFIRMED.
    - **iOS abort does not cancel the download:** WebKit's stop only marks the task stopped (`:114-116`, `:551-559`);
      the `URLSession` task is never cancelled (reported by the researcher; `:156` guard re-read). So every abort
      plus retry in the iOS app keeps the old download on the link. CONFIRMED (guard), cancel path PLAUSIBLE.
    - **Android:** the local server returns the live `InputStream` (`android WebViewLocalServer.java:347-362`), so
      headers arrive with the server's headers and Chromium reads the body as it streams. Stall rule works as designed.
      CONFIRMED (Capacitor side); Chromium's incremental progress events ASSUMED (standard), to check on the emulator.
  - **Every other method (POST, PUT, PATCH, DELETE)** goes through a plugin call: `send()` sets `readyState = 2`
    immediately, before any network work (`native-bridge.js:643`), never sets 3, and `abort()` is JS-only (no native
    cancel); `xhr.timeout` is ignored. CONFIRMED (`:643`; rest from the researcher's report). So a stall rule must
    NEVER apply to a non-GET in the app: the "headers" signal is fake and an abort leaves the write running on the
    server, so a retry could duplicate it.
- iPads already use mobile parallelism since #1268 (`capabilities.mobile` true), so #1212's "iPads send too many
  requests" item is done. CONFIRMED in `2026-12-18_ipad-detection.md`.

- **Measurement (CONFIRMED, 2026-12-19).** The 11-19 emulator probes (`~/offline-sync-handoff/`) and AVD `ll_trace` are
  not on this Mac, so 39/57 and 36/57 cannot be re-run as they were. The repo's harness can:
  `e2e/sync-measure.spec.js:6-27` (seed `e2e/support/sync-measure.rb`, production build, `bin/rails s -p 5077`, a local
  throttled TCP link `e2e/support/sync-link.js` on 5078). Its 2026-11-22 baseline on develop 4494d67ac
  (`2026-11-20_sync-proposal-implementation.md:145-177`): `big` (`sync_m_big`, 58 boards) at 0.4 Mbps saved 29/58 in
  desktop Chrome (1542.5 s, 77.1 MB) and 25/58 in the Android Chrome profile. Before and after for 1.2 is this
  desktop run: `E2E_MEASURE_SHAPES=big E2E_MEASURE_RATES=400 ... --project=measure-desktop-chrome`, about 30 min.
  The emulator project (`measure-android-emulator`) can run on `ll_api35_phone` (4 cores, not ll_trace's 2) as a
  second check.

## Fact sheet (request map by a read-only researcher; load-bearing lines re-read by me)

**(a) Where the time limits on a board are READ (CONFIRMED).**
- The sync runs in `services/persistence.js`; every board fetch goes through the adapter `findRecord` in
  `utils/persistence.js` `DSExtend` (`adapters/application.js:2,59`). The utils copy's own sync code is dead.
- Adapter: `runLater(... error({error: 'timeout'}), find_limits.caller_ms)` (15 s) answers the caller
  (`utils/persistence.js:4358-4364`); the board's download is `join_download(... _this.ajax(..., 'GET',
  board_transport_options()))` (`:4369`), one attempt with `timeout: board_transport_ms` (60 s,
  `utils/board_download.js:19-26`). An answer after the 15 s is stored by `store_late_board` (`:4373`).
- jQuery's timeout is a plain `setTimeout(() => jqXHR.abort('timeout'))` from send (jquery 3.7.1 `:9513-9516`):
  the 60 s cuts off a download that is still receiving bytes, and the bytes are lost; the next attempt starts at zero.
- Around it: each board step `time_promise(..., 'syncing board:' + id)` 30 s (`services/persistence.js:3100`, default
  at `:28-29`); a reload `time_promise(record.reload(), 'reload board', BOARD_RELOAD_MS)` 20 s (`:2782`). Both only
  stop waiting; neither cancels the download. Parked retries at 10, 30, 90 s (`utils/board_retry.js`), up to 3
  (`MAX_BOARD_RETRIES`); a retry joins a download still running under the same identity (`join_download`).
- 25-board batches (`services/persistence.js:2953-2957`) and `board_revisions` (`utils/board_revocation.js:153-180`)
  set no timeout, so the wrapper's 8 s first GET, then 20 s, 20 s (`utils/extras.js:184-196`) apply. A failed batch
  falls back to single boards. The proxy for pictures and button-set JSON: also 8/20/20 s. Direct pictures: a native
  XHR with `xhr.timeout = 45000` (`services/persistence.js:1611`).
- No limit is changed by platform today (`capabilities.ios_app` is read only by `no_linky`; `capacitor_container.js`
  computes its own local `ios_app` from `window.Capacitor`, REFUTED as a reader).

**(b) Shapes.** Per board GET the transport can be: headers then bytes steadily (slow link); headers then a stall
(dropped link); no headers for a long time (busy server; `Rack::Timeout` 16 s ends it server side); in the iOS app,
nothing until the whole response (Capacitor, above); a non-GET in the app reports headers at send (never in scope).

**(c) Cross-file claims checked.** The wrapper passes jQuery's `xhr` factory and `beforeSend` through unchanged
(`utils/extras.js:183-292`; jQuery calls `options.xhr()` and `beforeSend(jqXHR)`), so a no-bytes clock can watch the
native XHR's progress and abort through the jqXHR. CONFIRMED by the researcher from jQuery 3.7.1; to re-read in the
red test. Tests fake the transport by stubbing `$.realAjax` (`tests/unit/utils/adapter-board-find-test.js:39-41,
97-102`), which never creates an XHR: the red test needs a fake XHR with progress events instead.

**ASSUMED (not load-bearing until checked):** that a board stored late counts as saved in the measurement and in Sync
Details after its retries ran out (the harness counts boards on the device). To check in the first measurement run.

## Proposal (for review before any code)

Diagnosis: on a slow link the 60 s total limit on a board's download cuts off downloads that are still receiving
bytes; each restart begins at zero and the cut-off bytes were wasted link time for the other downloads (#1212's
#1330 run: 25.3 of 56.5 MB went to downloads that finished). The 15 s and 30 s limits only stop the sync waiting.

Scope of this unit: **board downloads only** (the measured failure). Batches, `board_revisions`, the proxy and
pictures follow as a second unit with the same module, measured separately (pacing: one change per unit).

- **Candidate 1 (recommended): a stall clock for the board GET.** New `utils/sync_transport.js` gives
  `board_transport_options()` an `xhr` factory and `beforeSend`: a header deadline H (30 s, above `Rack::Timeout`
  16 s), then a no-bytes window S (20 s) reset by every `progress` event, and a total ceiling C (10 min). jQuery's
  own `timeout` becomes C. In the iOS app (`capabilities.ios_app`) there is no header or progress signal, and abort
  does not cancel the native download, so only the ceiling applies there (C, not 60 s). GET only, by construction.
- **Candidate 2 (simplest): raise `board_transport_ms` from 60 s to, for example, 5 min.** No XHR hooks. A slow
  but working download finishes; a dead connection holds a download slot for 5 min before the retry, and on a
  dropped link the sync takes up to 5 min longer per stuck board. Rejected as the main fix because a stalled link is
  common on school Wi-Fi, but it is the fallback if the hook proves unreliable in a browser or the Android web view.
- Either way the 15 s caller answer, the late store and `join_download` stay as they are.

Risks: (1) a progress event gap longer than S on a healthy but very slow link (S must exceed the longest gap
between chunks at 0.4 Mbps shared 7 ways; to measure). (2) More downloads alive at once on a slow link, since none
is cut at 60 s: peak concurrency is still capped by the board threads (6 mobile, 10 desktop). (3) The iOS ceiling
lets a dead download hold a slot for up to C; abort would not free the link there anyway.

Open questions: the values of H, S and C (measure); whether to shrink board threads on a slow link (plan 1.1, not
here); whether Chromium in the Android web view fires `progress` incrementally for Capacitor's streamed responses
(emulator check).

Test: a unit test drives `board_transport_options()` with a fake XHR whose `progress` events keep coming past the
old 60 s (scaled limits): the download must not be aborted; a second case stops the events and must abort after S;
a third (`ios_app`) must not abort before C. Mutation that must make it fail: put back the plain `timeout:
board_transport_ms` (case 1 aborts), or reset the clock on `readystatechange` only (case 2 never aborts).
Measurement after: the desktop `big` run at 0.4 Mbps against the 29/58 baseline.

## Proposal review (2026-12-19, adversary-local on the proposal; each finding re-read by me)

Verdict: neither candidate as written. CONFIRMED findings:
1. **`beforeSend` never reaches jQuery from the adapter.** Ember Data's `ajaxOptions` overwrites it on every request
   (`@ember-data/adapter/dist/rest.js:1246`, from `:962`; `adapters/application.js:46`). Only the `xhr` factory
   survives, so the clock must live in the factory and abort the native XHR. A test that calls
   `board_transport_options()` directly would pass while production is inert: the red test goes through the adapter.
2. **The 60 s cut is the only bound on live board downloads.** The walk moves on when the caller is answered at 15 s
   and nothing aborts the download (no `.abort(` in the sync or adapter code). Lifting the cut (either candidate)
   leaves live downloads bounded only by the boards found: dozens share the slow link and few finish.
3. **A board still downloading when its third retry ends is reported failed** ("failed retrieval for syncing",
   `services/persistence.js:3380`), its folders are never walked, and the harness counts boards right at the end
   (`e2e/sync-measure.spec.js:168`). So the ASSUMED fact above is FALSE once retries run out: the retry horizon
   (about 165 to 220 s from the first request) is a second limit the fix has to address.
4. **The harness link is one FIFO for all connections with a 2 MB buffer** (`e2e/support/sync-link.js:13-39`), and
   HTTP/1.1 (Chrome's 6 sockets per host). A queued connection can see no headers or bytes for tens of seconds, so a
   header or no-bytes clock would misfire there; 29/58 is not a fair before/after for this change as it stands.
5. **`tests/unit/utils/adapter-board-find-test.js:113` asserts `timeout === 60000`.** Either candidate changes that
   specification; editing the assertion needs Traci's approval (Rule #0 item 14).
Also: stall aborts surface as `error` status 0, not `timeout`, in `utils/sync_counters.js:148` (Low); downloads
outlive a cancel or sign-out for up to the ceiling (Medium, bandwidth only: late answers are token-checked); the
iOS `URLSession` default request timeout already ends a dead download natively (PLAUSIBLE, Apple's documented default).

Revised direction (not yet reviewed): one unit with (a) the no-bytes clock in the `xhr` factory, started at
readyState 2, no header deadline from send (queue time is not server time; `Rack::Timeout` bounds the server),
a total ceiling, ceiling only in the iOS app; (b) a cap on live board downloads, so a slow link runs fewer at once;
(c) a board whose download is still receiving bytes is not counted as a failed retry, and its late arrival feeds the
walk. (b) and (c) overlap plan item 1.1. Measurement needs a fair-share link in `sync-link.js` (or a stated caveat).

## Decisions (Traci, 2026-12-19)

- Scope: "Research best practice for fixing this kind of thing and implement best practice work here that doesn't
  break our existing structure." Research is in progress; the revised proposal follows it and gets its own review.
- Test change approved: `tests/unit/utils/adapter-board-find-test.js:113` (`timeout === 60000`) may be rewritten to
  the new rule (no fixed 60 s total; a no-data limit plus an overall ceiling). The rest of that test stays as it is.
- Goal restated (Traci, 2026-12-19): the best-practice fix must also accomplish what we need: every board saved
  offline on a slow link. The 0.4 Mbps measurement (on a fair-share link) is the acceptance check.
- Resume (HTTP `Range`) is not practical today: the board endpoint renders JSON per request with no ETag
  (`app/controllers/api/boards_controller.rb:352-393`) and #1545 gzips text responses. CONFIRMED (render path);
  so the design avoids cutting off downloads that are still progressing rather than resuming them.

## Best-practice research (2026-12-19; web sources, read by a researcher; summary)

- Every native download stack separates a stall (idle) limit from total time, and most have no total cap: URLSession
  `timeoutIntervalForRequest` 60 s reset on each data arrival, resource 7 days; OkHttp read 10 s, call none; Android
  DownloadManager 20 s per read, no total; curl `--speed-time` 30 s. XHR `timeout` is total time (WHATWG XHR).
- Per-host concurrency defaults are 5 to 6 (Chromium sockets per group, URLSession, OkHttp). On a bandwidth-bound
  link more parallel transfers add no throughput, only stretch each one; adaptive limits (AIMD, Netflix
  concurrency-limits) raise the limit while throughput holds and cut it on timeouts.
- Retries: backoff with jitter, bounded attempts and a deadline (SRE book, AWS); DownloadManager does not count an
  attempt that made progress as a failure (`if (mMadeProgress) mNumFailed = 1`). Hedging doubles bytes on a
  saturated link: not for us.
- Range resume needs a stable body with a strong ETag and no on-the-fly gzip (RFC 9110): not available here.
- Arithmetic: 0.4 Mbps is about 50 KB/s; ten 1 MB downloads at once take about 200 s each, so a 60 s total limit
  cuts nearly every one; about 60 MB of boards needs about 20 min at best whatever the limits.

## Revised proposal (v2, for review)

Fits the existing pieces: `utils/board_download.js` (one download per board, `join_download`, late store), the
walk's parked retries (`utils/board_retry.js`, `claim_board_retry`), and the adapter's 15 s caller answer, all kept.

1. **Fewer downloads at once, adaptive (new, in `board_download.js`).** New board downloads wait for a slot. Start
   at 2, add 1 after a board finishes while the measured rate (bytes / time) holds, halve after a stall or ceiling
   abort; floor 1, cap 6 (the browsers' per-host limit). Joined requests never take a slot. Queued downloads wait
   in order of request, so the walk's order (home first) is kept.
2. **A stall limit instead of 60 s total (new `utils/sync_transport.js`, used by `board_transport_options()`).**
   Through jQuery's `xhr` factory only (Ember Data overwrites `beforeSend`): a no-bytes window of 30 s from headers,
   reset by each `progress` event, abort through the native XHR; a header limit of 60 s from send (above
   `Rack::Timeout` 16 s and the queue time a 6-slot cap leaves); jQuery's `timeout` becomes a 10 min ceiling. In
   the iOS app (`capabilities.ios_app`) there is no header or progress signal and abort does not stop the native
   transfer, so only the ceiling applies. GET only. Both limits stay above `caller_ms`, keeping the device-fallback
   ordering in the `board_download.js` header comment. A stall abort is counted as a timeout in
   `utils/sync_counters.js`.
3. **A board still downloading is not a failed attempt (walk, `services/persistence.js` failure path).** When a
   lookup fails with the caller's 15 s timeout and `board_download` reports that board's download is still live
   (queued or receiving), the walk parks it again without using one of its 3 retries. When the download lands,
   `store_late_board` stores it and the next resume finds it with `board_stored_this_sync` (the #1330 path), so its
   folders are walked. A dead download ends through item 2, then retries count as today.
4. **Measurement fairness (`e2e/support/sync-link.js`).** Serve queued chunks round-robin per connection instead of
   one FIFO, so one connection's queue does not starve the others. Re-run the develop baseline on the fair link
   first, then the change. Not a test check: the harness's measuring link.

Not in this unit: batches, `board_revisions`, the proxy and pictures on the same module (next unit); breadth-first
order changes; Sync Details wording.

Tests (red first, through the adapter and wrapper): (a) a fake XHR delivering `progress` past 60 s (scaled limits)
is not aborted; it is aborted after the no-bytes window once events stop; (b) `ios_app`: no abort before the
ceiling; (c) with the slot cap at 2, a third board's request is not sent until one finishes; (d) a board whose
download is still live after its caller timed out is re-parked without using a retry, and is counted downloaded
once stored. Mutations that must fail them: restore `timeout: board_transport_ms`; reset the clock on
`readystatechange` only; remove the slot wait; let the re-park claim a retry. Existing assertion
`adapter-board-find-test.js:113` rewritten per Traci's approval.

Risks: a long gap between chunks on a healthy link exceeding 30 s (measure); fewer parallel downloads slowing a fast
link (the limit grows while the rate holds; check at full speed and 4 Mbps that times do not regress); a download
that keeps trickling one byte every 29 s holds a slot up to the ceiling (bounded by 10 min).
Open questions: does the Android web view fire `progress` incrementally through Capacitor's proxy (emulator check);
the right start value for the slot limit on the installed apps.

## Review of v2 (2026-12-19, fresh adversary-local; findings re-read by me)

CONFIRMED: (1) High: item 3 re-parks at the 15 s caller answer, when the download is always still live, so on a
connected but silent link the sync never ends (nothing bounds a sync's time: `check_again` only logs,
`services/persistence.js:2330-2340`). (2) High: item 1's module-level queue holds back boards a person opens behind
the sync's downloads (every board `findRecord` goes through `join_download`). (3) The #1330 path needs a counted retry
(`stored_this_sync` returns null unless `retried_lookups[id]`, `utils/sync_board_fallback.js:121`) and only
`claim_board_retry` drops the cached failed lookup (`:134-137`). (4) Queued downloads outlive Cancel and would read
credentials when they start, not when they joined. (5) `tests/unit/utils/board-download-test.js:84-90` assumes
downloads start at once. (6) A request that joins a download which is then stall-aborted gets status 0 and the
device-fallback (old copy) path (`utils/persistence.js:4313-4315`); pre-existing with the 60 s cut, more likely with
longer downloads. Low: "rate holds" must be the total rate; a stall abort reaches the counters as `error`.

Two reviews found new gaps in the same mechanism (a separate download queue plus retry bookkeeping), so v3 redesigns
it so those gaps cannot arise, instead of patching each one.

## Revised proposal (v3, by construction)

The walk's own board threads are the cap: a thread that is waiting on its board's download keeps its slot.

1. **Stall limit instead of 60 s total** (as v2 item 2): `utils/sync_transport.js` gives `board_transport_options()`
   an `xhr` factory; no bytes for 30 s after headers, or no headers 60 s after send, aborts the native XHR; jQuery's
   `timeout` becomes a 10 min ceiling; in the iOS app the ceiling only. Applies to every board download, user opens
   included (they gain the same tolerance of slow links; their caller is still answered at 15 s, unchanged).
2. **The walk waits for a board that is still downloading before it counts a retry** (walk failure path,
   `services/persistence.js` near `:3364`). When a lookup fails as passing (`passing_failure`) and `board_download`
   reports a live download for that board (`'board_' + id` or `'board_' + key`, any identity), the thread waits for
   that download to settle, or for the sync to be cancelled, keeping its thread slot, and then takes the existing
   retry path at once (no backoff wait): `claim_board_retry` sets `retried_lookups` and drops the cached lookup, so the
   resume finds a late-stored board through `stored_this_sync` (the #1330 path) and walks its folders; if the download
   died, the retry starts a fresh one and the attempt counts. Finite by construction: every download ends (stall,
   header limit or ceiling), each wait ends in exactly one counted retry, and retries stay at most 3.
   - Live board downloads are bounded by the board threads (6 mobile, 10 desktop, as today; the browsers' own
     per-host limit is 6). Boards a person opens never wait behind the sync: they are not walk threads.
   - Nothing queues downloads, so credentials stay as they are (read when the download starts, which is when the
     caller asked), and cancel needs only to end the wait (the walk already stops starting boards on cancel).
   - Not needed now: an adaptive slot count. Throughput on a full link is the same at 6 or 10; it changes order and
     how much is half-done at a cancel. Measure first, then decide (a later unit).
3. **A request that joined a download which then fails with status 0 is answered `timeout`, not the device copy**
   (adapter error path), so a refresh never resolves with the old copy because a shared download was cut.
4. **Fair-share link in `e2e/support/sync-link.js`** (round-robin per connection); re-baseline develop on it first.
   Also changes the on-demand `e2e/sync.spec.js` link (not in CI); re-baseline that too.

Tests (red first, through the adapter): (a) progress past 60 s is not aborted; stopped progress aborts after the
window; no headers aborts at the header limit; (b) `ios_app`: ceiling only; (c) the walk with a board whose caller
timed out while its download continues: the thread waits, the board is counted downloaded and its folders walked,
using one retry; (d) a silent link (no headers ever): the sync ends with that board failed after its retries, within
4 x the header limit plus backoffs; (e) cancel during a wait ends the sync promptly; (f) a joined request whose
download is cut gets `timeout`. Existing tests unchanged except the approved `adapter-board-find-test.js:113`.
Mutations: restore `timeout: board_transport_ms`; skip the wait; wait without cancel; let the joined status-0 take the
fallback.

## Review of v3 (2026-12-19, fresh adversary-local; verdict "proceed with named changes"; re-read by me)

CONFIRMED: (1) High: a board with a device copy whose refresh times out takes `keep_stored_board`
(`utils/sync_board_fallback.js:44-57`), the walk's success path, so the v3 wait never runs and the download keeps
going while the thread moves on: P3 fails on re-syncs. (2) High: `store_late_board` writes through
`store_eventually`, which queues on a timer (100 ms, then one item each 200 ms, `services/persistence.js:652-661`;
direct under `sync_testing`, so tests would hide it): a retry run the moment the download settles reads the device
before the late copy is written and downloads the board again. (3) Medium: retrying at once after a failed download
drops the 10/30/90 s backoff (a 503 from `Rack::Timeout` at 16 s, or a 429). (4) Medium: on the last attempt
`claim_board_retry` returns 0 (`:137`), so a late-stored board is still reported failed. (5) PLAUSIBLE, Medium:
desktop runs 10 (+1, `add_thread` tests `>` at `services/persistence.js:3403`) board threads against Chrome's 6
sockets per host on HTTP/1.1, so queued requests can pass a 60 s header limit. Low: iOS worst case 4 x 10 min on a
trickling link; stall aborts counted as `error`; supervisee walks sharing one lookup both claim a retry (pre-existing).

## Proposal v4 (v3 with the named changes)

1. Stall limit (v3 item 1) unchanged; a stall or header abort is counted as a timeout (a flag on the request that
   `utils/sync_counters.js` reads).
2. **`board_download` owns the whole landing.** A download's entry stays known until its late store (if any) has been
   written to the device, not only until the answer arrives; `landed(id, key)` resolves then, with whether the board
   was stored. The walk waits on that, so a retry never reads the device before the late copy is there.
3. **The walk waits on both paths:** the failure path (v3) and the reload branch before `keep_stored_board`, so no
   sync download is left running while its thread moves on.
4. **After the wait:** if the board was stored, resume at once and count it downloaded (the retry is claimed as
   today; on the last attempt a lookup is made without claiming one, so a stored board is never reported failed); if
   the download failed, park with the normal backoff.
5. **Board threads at most 6, exactly** (desktop 10 to 6, the browsers' per-host limit; `add_thread` tests `>=`, so
   n threads, not n + 1). Measured at full speed and 4 Mbps for regressions against the 2026-11-22 table.
6. Joined status 0 answered `timeout` (v3 item 3); fair-share link (v3 item 4).
Tests add: the reload branch waits; a late store written on the production timer (sync_testing off for that case)
is found by the resume; a failed download keeps the backoff; the last attempt; an `ios_app` bound.
Accepted, written down: downloads outlive a cancel for up to their own limits (bandwidth only; late answers are
token-checked); supervisee walks sharing a lookup can both claim a retry (pre-existing, unchanged).

## Progress

**v4 item 1, the no-data clock: built and verified (2026-12-19), not committed.**
- `app/frontend/app/utils/sync_transport.js` `stall_xhr(limits)`: the jQuery `xhr` factory; header limit armed at
  `loadstart`, the no-data window from the first readyState 2 or 3 and on every `progress`, cleared at `loadend`; in
  the iOS app nothing is armed. Trace to the read: `board_transport_options()` (`utils/board_download.js:29-31`) is
  read by the adapter at `utils/persistence.js:4369` for every board download; Ember Data keeps the `xhr` key
  (only `beforeSend` is replaced) and jQuery calls `options.xhr()` before `open` (jquery 3.7.1 `:9826`).
- `find_limits` now `{caller_ms: 15000, header_ms: 60000, stall_ms: 30000, board_transport_ms: 600000}`; the header
  comment's ordering rule now covers all three limits above `caller_ms`.
- Tests: `tests/unit/utils/board-stall-transport-test.js` (4): stopped data and no headers were red before (no abort
  until the ceiling) and pass after; still-arriving data and the iOS case pass both ways and guard the clock.
  Mutations: removing the `progress` listener fails case 1; ignoring `ios_app` fails case 4 (copy and restore, `cmp`
  checked). `adapter-board-find-test.js:113` rewritten as approved (ceiling plus the factory), 10/10; board download
  9/9; lint gate `new=0`.

**Left, in order:** item 2 (`board_download` keeps a download known until its late store is written; `landed()`),
item 3 (the walk waits on both paths), item 4 (after the wait: stored resumes at once, failed keeps the backoff, last
attempt), item 5 (board threads at most 6, `>=`), item 6 (joined status 0 answered `timeout`), the stall counter flag
(a stall abort counted as a timeout in `utils/sync_counters.js`), the fair-share link, then the full suite and the
0.4 Mbps measurement (develop on the fair link first, then this branch).

**v4 item 2, the landing: built, two existing tests affected (2026-12-21), not committed.**
- `board_download.js`: `note_landing` / `landed(keys)`; `join_download` notes the download; `late_deps.store` now
  writes with `db.store` (tracked by `track_eventual_write`) instead of `store_eventually`; `utils/persistence.js`
  late branch notes the late store. `tests/unit/utils/board-download-landing-test.js` (4): red before, green after.
- `adapter-board-find-test.js` `stub_database` stubs only `store_eventually`, so: "a board that answers after the
  caller limit is stored" and "a late answer is stored when the request took its token from the session" fail
  (0 stored). Verified by mutation (deleting the `changed || revoked` guard in `store_late_board`): "a late answer
  never replaces a newer or changed copy" still PASSES, so with the direct write it checks nothing (CONFIRMED).
  The "in time after the session changed" check (line 256) tests the in-time path and is unaffected (my earlier
  claim REFUTED). The unstubbed direct write also reaches the real device database in that test.
- Gap named by Traci (2026-12-21): v4 itself, the direct-write choice and the proposed stub fix had not had an
  adversarial review; sent to a fresh reviewer before any further edit.

## Review of v4 and item 2 (2026-12-21, fresh adversary-local; each finding re-read by me)

- (1) High, CONFIRMED: waiting before `keep_stored_board` is not enough. It returns the in-memory (old) `record`
  (`utils/sync_board_fallback.js:44-57`), and the late store writes only the device, so the walk follows the old
  links. `board_stored_this_sync` is gated on `retried_lookups` (`:120-121`), which the reload branch never sets
  (`services/persistence.js:2779-2781`). Change: after the wait, a stored board is read back from the device and
  walked as downloaded.
- (2) Medium-High, CONFIRMED mechanism: `landed()` has no limit and does not see a cancel. `store()` waits on the
  device write (`utils/persistence.js:747-770`) with no time limit, unlike the drain's idle limit
  (`utils/sync_write_drain.js:83`). Change: race `landed()` against cancel and an idle limit.
- (3) Medium, CONFIRMED: `landed()` has more outcomes than "stored" and "failed": downloaded but refused
  (changed, revoked, newer, session changed, no board); `stored: true` after a failed write (`store()` resolves on
  failure, `:758-770`); nothing live. Change: decide by reading the device row, not the flag; a downloaded but
  refused board takes today's path, without a backoff.
- (4) Medium, CONFIRMED: the parked wake path also tests `> n_threads` (`services/persistence.js:3391`), not only
  `add_thread` (`:3403`). Change: both.
- (5) Low-Medium, PLAUSIBLE: the header clock starts at `loadstart`, before a connection exists; on HTTP/1.1 a 7th
  request can wait 60 s for a socket. To measure in the harness; production HTTP/2 not verified.
- (6) Low, CONFIRMED mechanism, rare: a direct late write can be overwritten by a queued in-time copy of the same
  board (`utils/eventual_store_queue.js:19-31`). Recorded.
- (7) Low, CONFIRMED by arithmetic: stall test case 2 cannot tell the stall clock from the header clock (abort about
  90 ms either way). Change: separate the two limits in that new test.
- (8) Low, PRE-EXISTING: a late-stored board is not counted as fetched (`utils/persistence.js:4377`).
- C: stubbing `store` beside `store_eventually` in `adapter-board-find-test.js` is the honest fix (no assertion
  changes; the in-time path uses the stubbed `store_eventually`; waiting on the queue instead has no per-entry
  promise and is bypassed under `sync_testing`). Needs Traci's approval (Rule #0 item 14).
- Process note: two self-inflicted command errors this session (a `timeout` wrapper that does not exist on macOS; a
  stray `cat` that waited on input). Paused here per Rule #0 item 13.

**Facts for v5 (2026-12-21, read by me; v5 not yet written or reviewed):**
- The whole board lookup runs inside a 30 s `time_promise` (`services/persistence.js:3100`, default `ms` at `:29`),
  and the reload inside it has its own 20 s limit (`:2782`). A wait placed inside `board_lookup` (the reload branch)
  is cut off by the 30 s step limit, so the "wait before `keep_stored_board`" fix in the review above cannot work as
  written. Any wait must sit in `nextBoard`'s failure handler (`:3364`), which runs after the step limit.
- A rejected step limit does not stop the inner lookup or the download.
- Downloads are keyed `'board_' + id_or_key`, as the adapter was asked (`utils/persistence.js:4369`, `:4373`); the walk
  may ask by id or by key, so a wait must use the same key the adapter used.
- `board_statuses` is read at the stop (`services/persistence.js:2378`, `:2439` via `confirmed_statuses`) and scanned
  from the end by `keep_stored_board`; a board re-walked after a wait would add a second entry.
- Reusable: `board_stored_this_sync` (`:5178`) already reads the device row, checks it was stored this sync
  (`copy_from_this_sync`) and puts it in the store; it is gated on `retried_lookups` (`utils/sync_board_fallback.js:121`).

## Board step map (2026-12-21, new session, read by me from the working tree; all CONFIRMED unless marked)

Paths are under `app/frontend/app/`. `sp` = `services/persistence.js`, `up` = `utils/persistence.js`.

**Limits, outermost first.**
- Step limit: `time_promise(board_lookup(...), 'syncing board:' + id)`, 30 s (`sp:3100`, default at `sp:29`). On expiry it
  rejects `{error: 'promise timed out:syncing board:<id>'}` and counts a `timeout` failure (`sp:41-42`); the lookup and
  any download go on.
- Reload limit: `time_promise(record.reload(), 'reload board', BOARD_RELOAD_MS)` 20 s (`sp:2782`). It starts only after
  `board_stored_this_sync`'s device read (`sp:2780`), so reload plus that read can pass the 30 s step limit (rare: a
  slow device read).
- Caller limit: the adapter answers `{error: 'timeout'}` at `find_limits.caller_ms` 15 s (`up:4358-4364`). After it,
  `error.skip` is set: a success goes to the late store (`up:4373`), a failure is dropped silently (`up:4398-4402`).
- Transport: one attempt, `join_download('board_' + id_or_key, token, ...)` (`up:4369`), header 60 s from `loadstart`,
  no data 30 s, ceiling 10 min (`utils/board_download.js:24-32`, `utils/sync_transport.js:20-37`). iOS app: ceiling only.
- Nothing bounds the walk as a whole.

**Download key.** `id_or_key` is the id `findRecord` was asked (`up:4365`), or the device copy's key when
`persistence.force_reload == 'board_' + id` (`up:4366-4368`). CORRECTED by the v5 review: every `record.reload()` sets
`persistence.force_reload` (`models/base.js:31-41`), so the sync's reload branch does key its download by the device
row's key; my first reading (grep for writers in the two persistence files only) missed the model. The walk asks by `id = next.id || next.key`
(`sp:3092`); `board_lookup` maps it through a resolved `key_lookups[id]` to the record's id (`sp:2751`); a reload asks
by `record.id`. So a board's download is under `'board_' + <walk id>`, `'board_' + <walk key>` or
`'board_' + <record id>`.

**`board_lookup` branches** (`sp:2731-2802`). Cancel or another sync: reject `{error: 'canceled'}` (`sp:2733-2735`).
A pending `key_lookups[id]` is joined (`sp:2760-2761`); otherwise `LingoLinq.store.findRecord` (`sp:2763`), then:
1. not fresh, or by key, or partial, and safely cached: push `cached`, return record (`sp:2770-2772`);
2. revisions list matches and `known_on_device`: push `cached` (`sp:2773-2775`);
3. `allow_any_cached` and known on device: push `cached` (`sp:2776-2778`);
4. else (reload branch): by id, `board_stored_this_sync` first (gated on `retried_lookups[id]`,
   `utils/sync_board_fallback.js:121`); a copy: push `downloaded`, return it (`sp:2780`). Otherwise push `re-downloaded`,
   then reload under 20 s; on failure `keep_stored_board` (`sp:2781-2782`): passing failure plus a usable device row
   rewrites the last entry for this id to `kept` and RESOLVES with the in-memory (old) record
   (`utils/sync_board_fallback.js:44-57`), so the walk takes its success path; otherwise rejects with the error.
5. fresh: push `downloaded`, return record (`sp:2784-2788`).
The lookup is cached in `key_lookups[id]` (`sp:2790-2792`; a rejection stays cached until `claim_board_retry` deletes
it, `utils/sync_board_fallback.js:139`) and replaced by the resolved board (`sp:2798`).

**Adapter with a device row** (`up:4246-4290`): `start_with_local` is true unless `force_reload`, so a lookup by id
after a late store resolves the device row with no request. Ember Data has no `shouldReloadRecord` overrides here
(grep of `adapters/`, `utils/`), so for a record already in memory `store.findRecord` returns it as it is (ASSUMED
Ember Data 5 default: cached record, background reload). A late-stored row has `retrieved` = its store time
(`utils/board_download.js:169`), so `fresh` (`models/base.js:44-53`, 5 min) is true right after it lands.

**`nextBoard`** (`sp:3076-3398`). Ends on cancel or another sync's progress (`sp:3077-3081`). Takes
`to_visit_boards.shift()` (`sp:3091`). Content retries first (`sp:3095`). A board not yet visited, depth < 20 and not
skipped: the step (`sp:3100`), then
- success (`sp:3102-3363`): `importantIds`, button set, `synced_boards`, `note_board_root`, `visited_boards.push(id)`
  (`sp:3132`), walks the links, settles content, then `nextBoard` after 50/75 ms;
- failure (`sp:3364-3386`): `claim_board_retry` (passing failure and fewer than 3 claimed): sets
  `retried_lookups[id]`, drops `key_lookups[id]`, marks `unreachable_boards`, parks with that attempt, walks on at once.
  Else: `link_disabled` plus unauthorized is skipped; otherwise `unreachable_boards`, `note_board_root`, a board error
  ("has been deleted" or "failed retrieval for syncing"), walk on.
- no next: `parking.wait` (`sp:3391`): one waiter per walk gives its slot back (`active_board_threads--`), and on
  resume takes one through `when_slot_free(active > n_threads)`; due boards come back at once with the slot kept.
- otherwise (visited, too deep, skipped): walk on after 50 ms.

**Threads.** `n_threads` 1 under `sync_testing`, else 6 mobile, 10 desktop (`sp:3400`). `active_board_threads` lives
on the service, so it is shared by every walk of one sync (root user and supervisees). `add_thread` tests
`active > n_threads` (`sp:3403`) and the parked wake path the same (`sp:3391`), so the cap is n + 1 once a second walk
starts or a parked thread wakes. The first walk's loop starts exactly n (`sp:3421-3423`).

**State written by the step.** `board_statuses`: pushed by `board_lookup` (above) and the batch (`sp:2930`, `:2971`),
rewritten only by `keep_stored_board`; read at the stop through `confirmed_statuses` (`utils/sync_rollup.js:209-218`:
`downloaded` and `re-downloaded` read `not_saved` unless `boards_done` or `device_boards` has the board). A device
write of a board through `store()` marks it done (`up:757`, `sp:769`, `note_board_written`), so a late store counts as
saved. `retried_lookups` and `key_lookups`: above. `answered`: `note_answered`.

**Late store and landing** (built, uncommitted). `join_download` notes the download in `landings` (resolves
`{downloaded}`); the adapter's late branch notes `store_late_board`'s promise (true or false) under the same key
(`up:4373`). `landed(keys)` loops until nothing is noted for those keys. It relies on the adapter's success callback
(which notes the late store) running before the landing check's next pass; the landing tests cover this (4 green), not
proven from RSVP's source.

**Cancel.** `cancel_sync` sets `sync_progress.canceled` and wakes parked waiters (`sp:1990-1992`); nothing else is
told. Nothing aborts a download.

**Counters.** `watch_jquery_request` classifies by jQuery's text status (`utils/sync_counters.js:146`). jQuery 3.7.1
sends a native abort to the `"error"` callback, so a stall abort completes as status 0 with the native status text
(`node_modules/jquery/dist/jquery.js:9863-9914`). The native XHR is a closure variable in the transport, never on the
jqXHR, so the `xhr.sync_stalled` flag set in `utils/sync_transport.js:28` cannot be read by the counters as built.

## Proposal v5 (2026-12-21, from the board step map above; for review before any code)

**Property.** A walk thread that asked for a board stays with that board until its download has landed or ended. A
thread keeps its slot while its step is unsettled, so live sync downloads are at most the thread cap, by construction,
and a board that lands late is walked (its folders reached) by the thread that asked for it. Everything below hangs
on one wrapper in one place. nextBoard's success and failure handlers stay as they are.

Item 1 (the no-data clock) and item 2 (`landed()`) are built. v5 changes them only where named.

**A. `with_landing(step, ctx)`, around the step, outside the 30 s step limit.** At `sp:3100`:
`find_board = with_landing(_sync.time_promise(board_lookup(...), 'syncing board:' + id), ctx)`. The step limit stays,
and so do nextBoard's two handlers. Because the wrapper sits outside the step limit, the 30 s does not cut its wait,
and the success and failure paths both pass through it, so the reload branch is covered with no wait inside
`board_lookup`.
1. *When it waits:* only when the step rejected with `passing_failure(err)`, or resolved with a record whose last
   `board_statuses` entry for `id` is `kept`. Anything else passes through untouched: no device read, no wait.
2. *Keys:* `'board_' +` each of the walk's `id` and `key`, and the record's `id` and `key` when there is a record (the
   map's "Download key"). A wait on a person's own open of the same board is harmless (the same board).
3. *Nothing live* (`landed(keys)` gives `live: false`): pass through.
4. *Live:* race `landed(keys)` against cancel and a limit. Cancel: a waker registered with `register_parking`'s
   list, since `cancel_sync` already calls every one (`sp:1992`, `utils/board_retry.js:121-129`), which ends the race
   at once. Limit: `find_limits.board_transport_ms + find_limits.landing_write_ms` (new, 30 s) from the wait's start,
   enough for any download to end by its own limits plus its device write. A stuck `store()` therefore cannot hold
   the thread forever.
5. *After the race, unless cancelled:* read the device row by the record's global id or the walk's id (not a key
   scan: the walk's id when it holds a `/` skips the read). Decide by the row, not by `landed()`'s flags (v4 review
   (3)). If `copy_from_this_sync(sync_progress, row, fresh_revisions[id])` holds, ADOPT it: push it into the store the
   way `board_stored_this_sync` does; set `key_lookups[id]` to it; set the last `board_statuses` entry for `id` that
   reads `kept` or `re-downloaded` to `downloaded`, or push one if there is none (no duplicate entry);
   `button_set_needs_reload` true; `note_answered`. Then resolve with the copy: the success handler walks it as
   downloaded. No retry is claimed, so the last-attempt case (v3 review (4)) cannot arise.
6. *Otherwise* (download failed; downloaded but refused: changed, revoked, newer, session changed; write failed; row
   not from this sync; cancelled; limit reached with nothing stored): pass through the original outcome. A rejection
   takes today's `claim_board_retry`, which keeps the backoff (v3 review (3)). `kept` walks the kept copy, as today.
7. *Shared code:* the adopt step is taken out of `board_stored_this_sync` (`sp:5178-5183`) into one function both
   call (Rule #0 item 6). `stored_this_sync`'s `retried_lookups` gate is unchanged.
8. *Module:* `utils/board_landing.js` (`with_landing`, the decision as a pure function of
   `{outcome, statuses, row, sync_progress}`), with the device read, the store push and the waker passed in as
   functions, so the unit tests need no device.

**B. Board threads at most 6, exactly.** `n_threads`: desktop 10 to 6 (mobile stays 6, `sync_testing` stays 1). Both
slot checks use `>=` (`sp:3391`, `sp:3403`). With `>` the cap is n + 1 once a second walk starts or a parked thread
wakes (map, "Threads"). Risk: under `sync_testing` (n = 1) a supervisee walk can no longer run beside the root's one
thread. Whether walks run concurrently and any test depends on that is UNCHECKED; the reviewer and the full suite
decide.

**C. Our own clock's abort is answered `timeout`, never the device copy.** `board_transport_options()` adds a
per-request marker `sync_stall: {stalled: false}`; the `xhr` factory closes over it and sets `stalled` when it aborts
(in place of `xhr.sync_stalled`). The marker reaches jQuery because Ember Data copies every option key
(`@ember-data/adapter/dist/rest.js:924-929`). The adapter's `start()` for a board (`up:4369`) turns a failure with
`stalled` set into `{error: 'timeout', stalled: true}`. Every request joined on that download then gets `timeout`,
which takes no device fallback (`up:4314-4356`) and is still a passing failure. A status 0 that our clock did not
cause (a real dropped connection) keeps today's fallback: unchanged, not a "what if" fix (Rule #0 item 17).
- Counters: `watch_jquery_request(raw, persistence, options)` counts `failure: 'timeout'` when
  `options.sync_stall.stalled` (`utils/sync_counters.js:146`; call at `utils/extras.js:292`). jQuery's own ceiling
  already counts as `timeout` there (text status `'timeout'`).
- UNCHECKED, not load-bearing for A or B: the wrapper's rejection shape for jQuery's own ceiling timeout. If it is
  status 0, a joined request could still fall back at the 10 min ceiling. To read in `utils/extras.js` before C is built.

**D. The two open problems with what is built.**
- `landed()` with no limit and no cancel: covered by A4. `landed()` itself stays a plain promise.
- Stall test case 2: set `header_ms` well above `stall_ms` in that test so the abort time names the clock (v4 review
  (7)). That test is new in this branch, so this is not an edit to an existing test.
- `adapter-board-find-test.js` `store` stub: WAITING on Traci (Rule #0 item 14), unchanged by v5.

**Recorded, not fixed (Rule #0 item 17).** Header clock from `loadstart` on HTTP/1.1 (v4 review (5)): measured in the
harness, at 6 threads on Chrome's 6 sockets. Queued in-time copy over a direct late write (v4 review (6)). Late
store not counted as fetched (v4 review (8), pre-existing). Key-only walk entries are not adopted (A5); their retry
reloads by key as today. iOS worst case: a dead download holds its thread up to the 10 min ceiling per attempt
(abort there does not stop the native transfer anyway).

**Tests, red first, each mutation-checked.**
- `with_landing` decisions (pure): every row of A3 to A6, including refused, write failed, cancelled, limit reached,
  and the status rewrite with no duplicate entry.
- Through `nextBoard` under `sync_testing`: (i) a board whose caller timed out while its download goes on is walked
  with its folders, `downloaded`, with no retry claimed; (ii) the same on the reload branch (`kept` then adopted);
  (iii) a download that then fails keeps the backoff (parked, retry claimed); (iv) cancel during the wait ends the
  sync promptly; (v) a late store written on the production path (`store()`, not the queue) is the row adopted.
- Threads: with n = 2 and two walks, never more than 2 active.
- C: a stall-aborted download answers every joined request `timeout` (no device copy); the counter records `timeout`.
- Mutations that must fail them: no wait (pass everything through); wait without the cancel waker; adopt by
  `landed().stored` instead of the row; push a second status entry; `>` instead of `>=`; drop the marker check.

**Then:** the fair-share link (`e2e/support/sync-link.js`, re-baseline develop on it first), the full Ember suite,
`npm run lint:js:ci`, the 0.4 Mbps measurement (develop, then the branch; full speed and 4 Mbps for B's regression
check), the learnings-archive entry, `/pr-preflight`, review.

## Review of v5 (2026-12-21, fresh adversary-local; verdict "proceed with named changes"; each finding re-read by me)

- (1) High, CONFIRMED: the device read after the race has no limit and no cancel (`sp:368-382`: `find` can wait on
  `advance.watch` with no limit). Today that read sits under the 30 s step limit; v5 moved it outside every limit.
- (2) Medium, CONFIRMED: Try now calls `wake_parked` (`components/sync-progress-drawer.js:55`), so a landing waker on
  `retry_wakers` ends the wait without a cancel, uses a retry, and starts a second download beside the live one.
- (3) Medium, CONFIRMED mechanism: a rejected lookup stays cached in `key_lookups[id]` (`sp:2760-2761`, `:2790-2792`);
  a second thread that reaches the board during the wait joins it, runs its own wait, and would push a second
  `downloaded` entry. The window grows from at most 30 s to about 630 s.
- (4) Medium, CONFIRMED: jQuery's own ceiling rejects through the wrapper with `fakeXHR` status 0 and message
  `'timeout'` (`utils/extras.js:148-150`, `:423-427`), which takes the device fallback (`up:4322`). This answers v5 C's
  UNCHECKED item: it matters for P4.
- (5) Medium, CONFIRMED by arithmetic: in the iOS app only the 10 min ceiling runs, so a hung server holds a thread
  about 630 s per attempt, about 42 min per board over 4 attempts. P2 (cap) and a timely end conflict there.
  TRACI'S DECISION.
- (6) Low-Medium, CONFIRMED: the map's download-key claim was wrong (corrected above). A renamed board's reload is keyed
  by the device row's key, which A2's list can miss. (6b) PRE-EXISTING: concurrent reloads overwrite the one global
  `force_reload`. Recorded.
- (7), (8) Low, PLAUSIBLE: background reloads and lookups that outlive the step limit leave downloads no thread
  owns; a late `keep_stored_board` can rewrite an adoption. To measure (count `join_download` starts against
  `active_board_threads` in the harness), not fix.
- (9) Low: store the adoption as `RSVP.resolve(copy)`; waker list grows per wait; late copies carry no image rows
  (pre-existing).
- Checked clean by the reviewer (not re-verified by me except where cited above): `>=` cannot deadlock and both slot
  tests trace green; `landed()` ordering; the marker reaches joiners; the adopted copy goes through the success
  handler like a fresh download; no other route into nextBoard.

## Proposal v5.1 (v5 with the named changes; to be reviewed again before code)

- A4/A5 (from 1): the device read and the store push run INSIDE the race; one limit and the cancel bound the whole
  wait, read included. If the race ends first, the original outcome passes through.
- A4 (from 2): the landing waker goes on its own list, `sync_progress.landing_wakers`, called only by `cancel_sync`
  (beside `wake_parked`, `sp:1992`); Try now does not touch it. The waker removes itself when its wait settles (9).
- A (from 3): when a wait starts on a rejected lookup, `key_lookups[id]` is set to the `with_landing` promise, so a
  thread that reaches the board meanwhile joins the one wait and its one adoption. A5 pushes a status entry only
  when there is no entry for `id` at all; otherwise it rewrites the last one. The adoption is stored as
  `RSVP.resolve(copy)`.
- C (from 4): the board `start()` turns a failure into `{error: 'timeout', stalled: true}` when the marker is set OR
  the wrapper's `message === 'timeout'` (jQuery's own ceiling).
- A2 (from 6a): by construction, the adapter also notes the landing under `'board_' + id` (the id it was asked) when
  it keyed the download by the device key, so the walk's id always matches.
- iOS (from 5): DECIDED (Traci, 2026-12-21: option b, "if it follows best practice"; it does with the rule below).
  In the iOS app the landing wait is limited to `find_limits.ios_landing_ms` (new, 3 min) instead of the ceiling plus
  write time; at the limit the original outcome passes through (a claimed retry with its backoff). Rule: the iOS
  waits across all attempts must cover the ceiling (4 x (3 min + 15 s caller) + backoffs 10/30/90 s is about 15 min,
  over the 10 min ceiling), so a download that lands within its ceiling is still caught by a later attempt's wait
  (the retry joins the running download: `join_download` keeps it until it settles) and walked. Worst case per board
  about 15 min, not about 42. Cost: while a board is parked between attempts its download runs beside a new one, so
  the cap of 6 is not exact in the iOS app. Facts: Capacitor iOS 8.5.3 sends the request through
  `URLSession.shared.dataTask` with the web view's request (`WebViewAssetHandler.swift:153-154`, read from the npm
  tarball); whether URLSession's 60 s idle default applies to it (WebKit's request timeout) is UNCHECKED, needs a
  device or simulator; the native per-host connection limit is UNCHECKED.

**Progress 2026-12-21 (new session).** Approved by Traci: the `store` stub in `adapter-board-find-test.js`
`stub_database` (records like `store_eventually`; no assertion changed). File 10/10. Falsified: deleting the
`changed || revoked` guard in `store_late_board` fails "a late answer never replaces a newer or changed copy" (9/10);
restored from a scratch copy, `cmp` clean. v5.1 sent to a fresh reviewer before any further code.

## Review of v5.1 (2026-12-21, fresh adversary-local; verdict "proceed with named changes"; re-read by me where marked)

- (1) High, CONFIRMED (follows from `sp:1990-1992`, `sp:2733`): a Cancel that lands while a step is running is never
  seen by the wait that step then opens; the cancelled sync can sit at "syncing" up to the wait limit.
- (2) Medium-High, CONFIRMED (`utils/sync_board_fallback.js:44-57`): iOS kept path: the old copy is walked at the
  3 min limit with no later attempt, so the iOS rule does not cover it.
- (3) Medium, CONFIRMED by arithmetic: iOS, a download started by a retry can land after the last wait.
- (4) Medium, CONFIRMED (`sp:2760`, `sp:3100`): a joiner of the shared wait is cut by its own 30 s step limit, opens a
  second wait, holds a second slot, adopts twice, and on failure claims a second retry.
- (5) Medium: work in a wait that lost its race is not fenced; a cut `board_lookup` keeps writing statuses and
  `key_lookups` (second half PLAUSIBLE).
- (6) Medium, pre-existing, made worse; CONFIRMED by me: sign-out never cancels the sync. `session.js:926`, `:958` call
  `persistence.clear_user_state` only if present; it exists only in `utils/persistence.js:1971`, not on the service.
  A wait can adopt the previous person's board into the store up to the wait limit after sign-out.
- (7) Low, PLAUSIBLE: waker list mutated during forEach. (8) Low, CONFIRMED by me: map wrong twice more: `sp:2751`
  never runs (every `key_lookups` value is a promise: `sp:2791`, `:2798`, `:2928-2929`, `:2972-2973`); the late store's
  landing must be noted under the walk's key too. (9) pre-existing `force_reload` race (recorded).

**Decision: redesign, not v5.2.** Two reviews running (v5, v5.1) found new gaps in the same mechanism: a second wait
beside the lookup that has to copy the lookup's sharing (`key_lookups`), its limits (30 s step), cancel, sign-out and
status writes, and each copy was incomplete. Per CLAUDE.md "Keeping your own error rate down" item 4 and Rule #0 item
13, stop patching. No code was written for v5 or v5.1.

**Direction for v6 (a sketch for Traci, not reviewed):** one owner, not two. For a sync's board lookup, the lookup
itself lasts as long as its download, bounded by the download's own clocks (header, no data, ceiling; iOS: the
ceiling), instead of being answered at 15 s and waited on again. Then joiners share it through `key_lookups` as they
do today, the thread holds its slot while it runs, and there is no landing, adoption or waker list. Cancel and
sign-out abort the sync's downloads (the native abort works outside the iOS app), which ends the step by
construction. Costs to weigh: it changes the sync's use of the 15 s caller limit and the 30 s step limit (the step
limit still has to bound the non-download parts: device reads); it likely retires the built item 2 (`landed()`,
`note_landing`) and the direct late write, keeping `store_late_board` for a person's own opens; the iOS app still
cannot abort natively, so cancel there ends the step but not the transfer.

## Proposal v6 (2026-12-21; Traci approved the redesign direction; for review before any code)

**Property, by construction.** The sync's board lookup is ONE promise that lasts as long as its download, bounded by
the download's own clocks. It is shared by every thread that reaches the board through `key_lookups`, as today, and
it holds its thread's slot while it runs. There is no second wait beside the lookup, so there is nothing that has to
copy the lookup's sharing, limits, cancel or status writes (the v5 and v5.1 gaps). nextBoard's handlers, parking,
`claim_board_retry` and the status writes are unchanged except where named.

**Facts this rests on (CONFIRMED unless marked).**
- Ember Data 5.3.13 passes `adapterOptions`: `Model.reload(options)` sends `options` with the `findRecord` request
  (`node_modules/@ember-data/model/dist/model-rk3atPqV.js:2707-2720`); the snapshot keeps `options.adapterOptions`
  (`node_modules/@ember-data/legacy-compat/dist/-private-Dlia0pw1.js:311`); the adapter is called
  `findRecord(store, klass, id, snapshot)` (`:1072`). The request-handler link between the two ends is ASSUMED
  (standard legacy path), to prove in the red test through the real adapter.
- `BaseModel.reload(ignore_local)` calls `this._super()` with no arguments (`models/base.js:31-41`), so options do not
  pass today.
- A lookup cut by its step limit keeps running (`sp:28-45`); the step limit and the reload limit are the only cuts on
  the sync's side (map).
- The in-time answer path already refuses an answer fetched under another session (`up:4374`), and the late path
  checks the session twice (`utils/board_download.js:155`, `:166`).

**1. The sync marks its board requests.** `board_lookup` passes `{adapterOptions: {sync_board: true}}` to
`store.findRecord` (`sp:2763`) and to `record.reload` (`sp:2782`). `BaseModel.reload(ignore_local, options)` passes
`options` to `_super`. Nothing else passes the flag, so a person's own open is unchanged.

**2. The adapter answers a sync board request when its download settles, not at 15 s.** In `DSExtend.findRecord`
(`up:4358-4364`), a board request with `snapshot.adapterOptions.sync_board` arms no caller limit. Its answer is the
download's own outcome (header 60 s, no data 30 s, ceiling 10 min; `utils/board_download.js:24-32`). A request without
the flag, a person's open, keeps the 15 s limit and the late store, and still joins the same download.
- iOS app: only the ceiling can end a download there, so a sync board request keeps a caller limit,
  `find_limits.ios_sync_caller_ms` (3 min, Traci's decision), and its answer `{error: 'timeout', still_downloading:
  true}`. The download goes on and is stored late (the built direct write). A retry joins it (`join_download` keeps it
  until it settles). The last attempt (the sync passes `adapterOptions.last_attempt` when `retried_lookups[id]` is
  `MAX_BOARD_RETRIES`) arms no caller limit, so a download that lands within its ceiling is never reported failed
  (closes v5.1 review (3)).

**3. The sync's own limits move above the download's.** The step limit for a board (`sp:3100`) and the reload limit
(`sp:2782`) become `find_limits.board_transport_ms + find_limits.board_step_margin_ms` (new, 60 s for the device reads
around the download). So neither cuts a running download, and a joiner's step has the same limit as the first one,
so it is never cut while it shares (closes v5.1 review (4)). A stuck device read still ends at that limit (P3).
- `keep_stored_board` therefore runs only when the download itself failed, so a kept copy is kept for the reason
  its comment gives (closes v4 review (1) by construction). iOS: a failure with `still_downloading` is not kept while
  a retry remains (`retried_lookups[id] < MAX_BOARD_RETRIES`); it is rejected, so the walk parks it and the retry joins
  the download. On the last attempt it is kept as today (closes v5.1 review (2)).

**4. Cancel ends the sync's downloads.** The `xhr` factory records the native XHR on the per-request marker (item 6).
`board_download` keeps the markers of downloads started by a sync request. `cancel_sync` (`sp:1990-1992`, beside
`wake_parked`) aborts those whose waiters are ALL sync requests, so a person's own open that joined is never cut. An
abort for cancel marks the marker `canceled` and the download rejects `{error: 'canceled'}`: not passing, no fallback.
nextBoard's failure handler, when the sync is cancelled, walks on (`nextBoard` then resolves, `sp:3077-3081`) instead of
recording "failed retrieval". In the iOS app the page's abort ends the request on the page but not the native
transfer (recorded).

**5. Board threads at most 6, exactly** (v5 B, unchanged): desktop 10 to 6; `>=` in both slot checks (`sp:3391`,
`sp:3403`).

**6. Our clock's cut is answered `timeout`, never the device copy** (v5 C plus v5.1's fix): per-request marker
`sync_stall`. The factory sets `stalled` on a stall or header abort. The board `start()` turns a failure with
`stalled`, or with the wrapper's `message === 'timeout'` (jQuery's ceiling, `utils/extras.js:423-427`), into
`{error: 'timeout', stalled: true}`. The counters read the marker (`utils/sync_counters.js:146`, call at
`utils/extras.js:292`).

**Removed or kept from what is built.** Kept: item 1 (the stall clock), the direct late write (iOS and a person's
opens still store late answers) and the approved `store` stub. Removed: `note_landing`, `landed()` and their test
(`board-download-landing-test.js`), which nothing would call. No wait, adoption or waker list is added.

**Out of scope, recorded:** sign-out does not cancel a sync (posted on #1212, 2026-12-21). v6 adds no adoption into
the store, and an answer fetched under another session is refused on both paths (facts above), so v6 does not widen
it. The `force_reload` race (pre-existing). Background reloads of in-memory records (PLAUSIBLE, measure).

**Tests, red first, each mutation-checked.**
- Through the real adapter: a request flagged `sync_board` is not answered at the caller limit while data arrives,
  and is answered with the download's outcome; an unflagged request for the same board is still answered `timeout`
  at the caller limit and joins the one download; the flag reaches the adapter through `record.reload`.
- iOS: a flagged request is answered `timeout` with `still_downloading` at the iOS limit; the last attempt is not.
- `keep_stored_board`: a `still_downloading` failure with retries left rejects; on the last attempt it keeps.
- Walk under `sync_testing`: a slow board's folders are walked with no retry claimed; a joiner from a second walk
  shares the one lookup (one status entry, one download); cancel during a slow download ends the sync promptly
  with no "failed retrieval" entry; a person's open joined to the download is not aborted by cancel.
- Threads and the marker as in v5.
- Mutations: arm the caller limit for flagged requests; drop the options in `BaseModel.reload`; leave the step limit
  at 30 s; abort on cancel when a person's request has joined; record the cancel as a board error; `>` for `>=`.

**Then:** as before (fair-share link and re-baseline, full suite, lint, the 0.4 Mbps measurement on develop and then
the branch, learnings entry, `/pr-preflight`, review).

## Review of v6 (2026-12-21, fresh adversary-local; verdict "proceed with named changes"; re-read by me where marked)

- (1) High, CONFIRMED by me (`up:4314-4364`; the guard test `tests/unit/utils/adapter-board-find-test.js:194-197` says
  it relies on the 15 s answer firing first): with no caller answer, a flagged reload that meets a Rack::Timeout 5xx
  (16 s) or a real drop takes the adapter's device fallback and resolves with the OLD copy, reported `re-downloaded`.
  v5 C's "a real drop keeps today's fallback" was wrong: today `error.skip` masks it after 15 s.
- (2) Medium, CONFIRMED mechanism: cancel is not prompt when a sync request shares a person's download (the abort is
  skipped and the sync request has no caller limit).
- (3) Medium (iOS), CONFIRMED by me (`utils/misc.js:45-62` keeps the first entry): the reload branch pushes
  `re-downloaded` on every attempt, so a retried board has several entries and the first wins. Also
  `(retried_lookups[id] || 0) < MAX`, not `retried_lookups[id] < MAX` (undefined on the first attempt).
- (4) Medium, CONFIRMED: a reload aborted by Cancel leaves `re-downloaded`, which `confirmed_statuses` passes as saved.
- (5) PLAUSIBLE: a dead link fails about 4 x slower (60 s header clock per attempt instead of 15 s). Measure.
- (6) PLAUSIBLE: options on `reload` stop Ember Data merging it with the background reload `store.findRecord` queued:
  two adapter calls per board. Options objects are mutated in place, so build a fresh one per call. Measure.
- (7) Low, CONFIRMED: "walk on when cancelled" must apply only to `{error: 'canceled'}`, or a refusal loses
  `real_denial` (`sp:3375`).
- (8) Low: a stuck device read holds a thread up to the 11 min step; equal step and reload limits can still let the
  step cut a live reload.
- (9) Low, PLAUSIBLE: a person's unflagged open in the same tick can merge into the sync's request.
- (f) Existing tests: `tests/utils/persistence-sync-test.js:6809-6811` asserts `15000 < BOARD_RELOAD_MS < 30000`
  (CONFIRMED by me): changing the reload limit changes that specification, which needs Traci's approval.
  `tests/unit/utils/sync-user-reload-limit-test.js:17-19` (`USER_RELOAD_MS <= BOARD_RELOAD_MS`) stays true and its
  premise still holds; no edit. Stub wrappers that drop extra arguments (`persistence-sync-test.js:6726-6728`) would
  drop the flag; new tests must not go through them.
- Checked clean by the reviewer: the flag reaches `DSExtend.findRecord` (which needs its 4th parameter); every
  `BaseModel.reload` caller passes a boolean or nothing; a joiner's step outlasts the download; the iOS last-attempt
  rule walked attempt by attempt holds; the batch path is untouched.

## Proposal v6.1 (v6 with the named changes; to be reviewed again before code)

- (from 1) A request flagged `sync_board` never takes the adapter's device fallback for a 5xx or a status 0: it
  rejects with the raw error, and the sync's own rules decide (`keep_stored_board` keeps the device copy as `kept` with
  no second request; `claim_board_retry` parks a board with no copy). The token cases (`allowInvalidTokenLocalFallback`,
  401) keep today's fallback. A new flagged twin of the guard test (5xx and status 0 after the old caller limit).
- (from 2) Cancel reaches each sync request through a promise, not a waker list: `sync_progress.cancel_signal`,
  created with the sync and resolved by `cancel_sync`. A promise already resolved still runs a later `.then`, so a
  request that starts after Cancel is ended too (the v5.1 (1) class cannot recur). Each flagged request races its own
  join against it and rejects `{error: 'canceled'}` for itself. `join_download` records each waiter's kind; the shared
  download is aborted only when every waiter is a sync request, and its entry is removed at the abort so nothing
  joins a dying download.
- (from 3) The reload branch writes one entry per board: it rewrites the last entry for `id` when one exists (an
  earlier attempt's), and pushes only when there is none. The iOS keep rule is `(retried_lookups[id] || 0) <
  MAX_BOARD_RETRIES`.
- (from 4) A reload that rejects `canceled` rewrites its `re-downloaded` entry to `kept` when the device holds a
  usable copy, else to `not_saved`, then rejects.
- (from 7) nextBoard walks on silently only for `err.error === 'canceled'` when the sync is cancelled.
- (from 6) The sync's `store.findRecord` passes `backgroundReload: false`; every call builds a fresh options object.
- (from 8) The reload limit is what remains of the step limit, from one deadline taken when the step starts.
- (f) `BOARD_RELOAD_MS` becomes the sync's reload limit under the new rule, and the assertion at
  `persistence-sync-test.js:6809-6811` is rewritten to it: longer than the download ceiling, within the step limit.
  WAITING ON TRACI'S APPROVAL (Rule #0 item 14).
- Measure before the PR (not fixed on speculation): (5) a blackholed API host with about 50 boards, develop then the
  branch; (6) `DSExtend.findRecord` calls per board in a sync; (9) recorded.

## Review of v6.1 (2026-12-21, fresh adversary-local; verdict "proceed with named changes"; no High)

- (1) Medium, CONFIRMED (`utils/sync_board_fallback.js:44-47` requires `permissions` and `image_urls` on the in-memory
  record): with the 5xx/status-0 fallback gone for sync requests, a partly loaded record (Modern view's /tree push)
  that meets a 503 is never kept, though the device holds a usable row; today the adapter's fallback walks it.
- (2) Medium, CONFIRMED by me: `sync_progress` is built twice (`sp:2049`, rebuilt at `sp:2197` copying only `canceled`),
  so a `cancel_signal` made at the first is lost; and `sync_progress` is replaced and nulled elsewhere.
- (3) Medium, CONFIRMED mechanism by me (`utils/extras.js:296-299`: an HTTP 200 error body with `invalid_token`,
  outside speak mode, calls `force_logout` and never settles the request; the server answers errors as 200 when
  `X-Has-AppCache` is sent, `utils/extras.js:264-265`, `app/controllers/application_controller.rb:365`); reach
  PLAUSIBLE (needs `window.ApplicationCache` on the web view). Today the 15 s answer masks it; a flagged request
  would wait the whole step.
- (4) Low-Medium, pre-existing: the global `force_reload` can be overwritten or cleared (`models/base.js:31-41`,
  `routes/board/index.js:31`), so a sync reload can answer from the device with no request.
- (5) PLAUSIBLE: on a key-only lookup the first download eats into the remaining-time reload limit. Measure.
- (6) Low, CONFIRMED: equal deadlines let the step timer fire first (registered first).
- (7) Low, CONFIRMED: one entry per board is still not guaranteed (the copy branch at `sp:2780` pushes `downloaded`;
  non-cancel rejections leave `re-downloaded`).
- (8) Low, CONFIRMED: Ember Data merges an unflagged request into a flagged pending one
  (`optionsSatisfies(undefined, x)`, `legacy-compat/dist/-private-Dlia0pw1.js:943-949`) before its setTimeout-0 flush.
  Recorded; cannot be prevented from the sync side.
- Clean: error shapes reaching `error()` are only `{fakeXHR, message, result}` or `{error: 'timeout'}` (key the rule
  on `fakeXHR.status`); the token carve-out is exact; 503 bursts, 429 and drops end as kept or parked; the cancel
  promise ordering holds; status rewrites never cross syncs; `backgroundReload: false` still refreshes stale boards.

## Proposal v6.2 (v6.1 with the named changes; NOT YET REVIEWED: review it before any code)

- (from 1) `keep_stored_board` judges the device row only (`find_row`), pushes that row into the store the way
  `board_stored_this_sync` does, and returns it; the in-memory record's completeness no longer decides.
- (from 2) The cancel signal is made once per sync and carried across the rebuild at `sp:2197` (the same promise), and
  each request gets it inside its own fresh `adapterOptions`; the adapter never re-reads `sync_progress`.
- (from 3) Flagged requests keep a backstop caller limit at `board_transport_ms + board_step_margin_ms`, so a request
  that never settles still ends. The `extras.js` force_logout branch is recorded (pre-existing).
- (from 4) The sync's reload passes `adapterOptions.sync_reload: true`, and the adapter treats that as the force reload
  for that request instead of reading the global.
- (from 6) Reload deadline = the step deadline minus a guard (5 s).
- (from 7) Every reload-branch status write goes through one helper (rewrite the last entry for `id`, else push), and
  any rejection, not only `canceled`, rewrites `re-downloaded` to `kept` (usable device row) or `not_saved`.
- Measure before the PR: (5); (3)'s reach (`window.ApplicationCache` on the oldest supported web views); v6 review (5)
  and (6).
- Still WAITING ON TRACI: the assertion at `tests/utils/persistence-sync-test.js:6809-6811`.

## Resume here (2026-12-21, end of session)

The severity of review findings fell from High (v5, v5.1, v6) to Medium/Low (v6.1), but v6.1's own fixes produced
three of them, so v6.2 must be reviewed before code. Per CLAUDE.md "Keeping your own error rate down" item 1, continue
in a fresh session from this log: re-read the code each v6.2 item touches, review v6.2 with a fresh adversary-local
reviewer, check every finding in the code, and build only after a clean review (item by item, red test first,
mutation-checked). Built and kept: the stall clock (`utils/sync_transport.js`, its test), the direct late write,
the approved `store` stub. To remove when v6 is built: `note_landing`, `landed()`, `board-download-landing-test.js`.

## Resume here (2026-12-29; supersedes the 2026-12-21 resume note above)

**State.** The branch was reset onto develop `f3eef48d2`: #1608 and the iPad switch #1696 are merged, so the iOS-app
rule's `capabilities.ios_app` is on develop. The uncommitted work came across cleanly: `utils/board_download.js`,
`utils/persistence.js`, `tests/unit/utils/adapter-board-find-test.js`, the new `utils/sync_transport.js`, and the
`board-download-landing` and `board-stall-transport` tests. A copy of all of it from before the reset is in the
session scratchpad (`sync-stall-backup/`); it may be gone after a reboot. No other PR works on #1212 (checked
2026-12-29). #1615 (Scot's school seats) changes 3 lines in each `persistence.js` at other places, so it may need a
small rebase but does not overlap.

**Decision (Traci, 2026-12-29).** The assertion at `tests/utils/persistence-sync-test.js:6809-6811`
(`15000 < BOARD_RELOAD_MS < 30000`) may be rewritten to the new rule (longer than the download ceiling, within the
sync's step limit) **only if the design that survives review still changes that limit.** If a simpler design leaves
it alone, the assertion stays.

**Develop changed the sync code under v6.2 since 2026-12-21.** Every `sp:` and `up:` line reference above is stale.
Re-map before reviewing:
- #1646 (38ca70a1e) "sign-out stops the running sync". v6 listed that as out of scope, and its cancel plan predates it.
- #1604 (731c7a4f6) "batch download one chunk at a time, one 30 s try, immediate Cancel (P18)". A new cancel mechanism
  v6's cancel signal may be able to reuse.
- #1623 (f437e7750): a supervisor's sync walks the whole caseload.
- #1609 (a46037c7c): saved pictures are found under their saved key.
- #1688 (4ba1f1033): iOS file links (persistence `find` and `prime_caches`).

**Next step, in a fresh session (Traci, 2026-12-29).**
1. Re-read the code each v6.2 item touches at the current head, starting with what #1646 and #1604 changed.
2. Give a fresh adversary-local reviewer v6.2 against that code, with two questions:
   - Is v6.2 sound?
   - Is there a simpler design, now that #1604 and #1646 exist? Cancel and status entries have been the source of new
     findings in each round (memory: stop and redesign when gaps repeat in one mechanism).
3. Check every finding in the code.
4. Build only after a clean review: item by item, red test first, mutation-checked.

The acceptance check is still every board saved offline at 0.4 Mbps on a fair-share link (Traci, 2026-12-19).

## Proposal v7 (2026-12-29, new session; an alternative to v6.2; for review before any code)

Line references are to the working tree on `f3eef48d2`. `sp` = `services/persistence.js`, `up` = `utils/persistence.js`.

**Idea.** No second wait (v5) and no longer lookup (v6). When a board's lookup is answered `timeout` and its download is
still running, the same thread looks the same board up again. The new request joins the running download
(`join_download`), so the answer reaches the walk in time, by the normal path. A board that is still downloading is
not a failed attempt, so no retry is claimed. This is v2 item 3 with the two faults its review found removed: the
thread keeps its slot (it does not park), and the re-asks are bounded.

**What #1604 and #1646 change.** #1604's cancel serves the batch step only: a waker that ends one promise. v7 needs no
waker: `nextBoard` checks `canceled` and the sync's id each time it runs (`sp:3077-3081`), which here is at least once
per caller limit (15 s), and sign-out (#1646) clears `sync_progress`, which the same check sees.

**Changes.**
1. Adapter: the caller's timeout answer (`up:4358-4364`) for a board carries the running download:
   `{error: 'timeout', downloading: <token>}`, the token naming that one download, absent when none is running. The
   adapter knows the key it used, so the walk never guesses it.
2. Walk, first lines of `nextBoard`'s failure handler (`sp:3364`): when `err.downloading` is set and
   `may_ask_again(sync_progress, id, err)` allows it, drop `key_lookups[id]`, mark `unreachable_boards` (as parking
   does, so linking boards do not queue it again), put `next` back at the front of `to_visit_boards`, and call
   `nextBoard(defer)` after 75 ms. Otherwise today's code runs unchanged.
3. `may_ask_again` (pure, in `utils/sync_board_fallback.js`): per board and per claimed attempt, only for the first
   download token seen, and at most N times. N covers the ceiling (10 min / 15 s, 40) in browsers and Android, and
   3 min (12) in the iOS app (Traci's decision, 2026-12-21). A replaced download (the first one died) claims a retry.
4. Reload branch (`sp:2782`): `keep_stored_board` rejects a failure that carries `downloading` while a re-ask or a
   retry remains, so the old copy is not walked while the new one is arriving. On the last attempt it keeps, as today.
5. Our clock's cut is answered `timeout` without a token, never the device copy, and is counted as a timeout
   (v6 item 6, unchanged).
6. Board threads at most 6, exactly (v5 B, unchanged).
7. Removed: `note_landing`, `landed()` and their test. Kept: the stall clock, the direct late write, the `store` stub.

**Unchanged:** `BOARD_RELOAD_MS` (so `persistence-sync-test.js:6809-6811` stays as it is), the 30 s step limit, the 15 s
caller limit, `BaseModel.reload`, cancel, sign-out, `key_lookups` sharing, `store_late_board`, the parking module.

**Questions I could not resolve.**
- (a) A download that settles in the gap between two asks (75 ms plus the device read): is its late copy found, or
  is the board downloaded twice? `stored_this_sync` needs `retried_lookups[id]`, which a re-ask does not set.
- (b) A joiner (a supervisee's walk, or a duplicate entry already queued) re-asks on its own and holds a second slot.
- (c) Each re-ask of a reload pushes another `re-downloaded` entry. Today's retries do too; `confirmed_statuses` readers
  keep the first. Does a later `kept` then go unseen?
- (d) A lookup by key downloads twice (find, then reload): does the 30 s step limit cut it and lose the token?
- (e) Repeated 15 s timeouts call `error()` each time: are there side effects (counters, `track_error`, online state)?

**Tests, red first, each mutation-checked.** Through `nextBoard` under `sync_testing`: a slow board is walked with its
folders and no retry claimed; the same on the reload branch, walking the new copy; a dead download claims a retry
with its backoff; a replaced download claims a retry; the N limit ends a download that never settles; cancel between
asks ends the sync with no board error. Pure tests for `may_ask_again`. Mutations: never re-ask; ignore the token;
ignore N; keep the old copy while downloading.

## Review of v6.2 and v7 (2026-12-29, fresh adversary-local; checked by me where marked)

Verdict: v6.2 rejected; v7 only with named changes; recommended shape: v7's re-ask moved into `board_lookup`.
- A High (v6.2): its cancel signal is not reached by sign-out (`stop_sync_for_sign_out` does not call `cancel_sync`).
  CONFIRMED by me (`sp:5198-5205`).
- B Medium (v6.2): a stuck device read holds a thread for the 11 min step. CONFIRMED by me (the caller limit is armed in
  `check_remote`, after the device read).
- C Medium (v6.2): returns a device row where existing tests expect the in-memory record. CONFIRMED by reading.
- D Low: a board being looked up is in neither `to_visit_boards` nor `unreachable_boards`, so a linking board queues it
  again; the duplicate holds a slot for as long as the lookup. CONFIRMED by me (`sp:3242-3251`).
- E High (v7): a 5xx or status 0 during a re-ask takes the adapter's device fallback, so the OLD copy resolves as
  `re-downloaded`. CONFIRMED by me (`up:4314-4350`).
- F High under v7, pre-existing: `persistence.force_reload` is one global read after a device read (`up:4263`), so
  concurrent reloads overwrite it and one answers from the device. Mechanism CONFIRMED by me; frequency not measured.
- G Medium (v7): joiners share the ask limit. H Medium (iOS, silent link): hours in the worst case; whether URLSession
  ends idle requests itself is unverified. Both read, not re-traced.
- I Low, pre-existing: an old walk's failure handler writes to the next sync's `sync_progress`. CONFIRMED by me (`sp:3364`).
- J PLAUSIBLE: the header clock runs while a request waits for a connection. To measure.

## Design v8 (2026-12-29; v7 reshaped by that review; this is what is built)

One loop inside `board_lookup`, shared by every walk through `key_lookups`.
1. **Ask again.** `utils/board_ask_again.js` `ask_while_downloading(ask, opts)`: `ask()` is repeated while it rejects with
   `downloading` set, the lookup's sync still runs, and the lookup's deadline has not passed. Any other outcome is the
   answer. When the sync stopped, the last timeout is passed on (as today: no new error shape). Deadline per lookup:
   the download ceiling; 3 min in the iOS app (Traci, 2026-12-21).
2. **Adapter.** The timeout answer for a board carries `downloading: true` while its download runs.
3. **A download that lands between two asks (question (a)).** `join_download` keeps a landed answer for
   `find_limits.landed_ms` (5 s), and hands it only to a request that asks for it (`landed: true`, the sync's requests).
   So the next ask gets the answer it just missed. A person's own open or refresh never gets one.
   `note_landing` / `landed()` and their test are removed.
4. **Sync requests are marked** through `adapterOptions` (`sync_board`; `sync_reload` on a reload), passed through
   `BaseModel.reload(ignore_local, options)`. `sync_reload` forces the server for that request (closes F).
5. **An old copy is reported as kept (closes E).** A reload that resolves with a `retrieved` stamp older than the
   sync's start (`sync_progress.started_at`) came from the device: its entry is rewritten to `kept`. This also covers our own clock's cut, so the
   v6 `stalled` marker is not needed.
6. **Limits.** Each ask keeps today's limit (find 30 s, reload `BOARD_RELOAD_MS`), as do the device reads around them;
   the walk's outer step limit rises above the deadline. `BOARD_RELOAD_MS` and its test do not change.
7. **Walk.** A board being looked up counts as already going to be visited (closes D). The failure handler of a walk
   whose sync ended walks on without writing (closes I). Board threads at most 6, exactly (`>=`).

Not changed: cancel, sign-out, parking, retries, `claim_board_retry`, `store_late_board`, a person's own opens.
Recorded: H; J (measure); a key lookup downloads twice (pre-existing); supervisees' walks waiting on one shared lookup
each hold a slot (no extra download).

## Built (2026-12-30): v8, items 1 to 7

`utils/board_ask_again.js` (new), `services/persistence.js` (line count unchanged, 5216), `utils/persistence.js` (4659,
unchanged), `utils/board_download.js`, `utils/sync_board_fallback.js` (`check_reloaded`), `models/base.js`.
Added while building:
- `same_board`: the walk's check takes two links with no key for the same board (`undefined == undefined`). It is left as
  it was for queued boards; boards being looked up are matched only on a real id or key.
- `LingoLinq.sync_testing_threads`: the walk runs one thread under test, so the "looked up twice" case could not be
  reached. Test only.
- `e2e/support/sync-link.js` takes turns between connections, 1,460 bytes each. Checked at 4 Mbps with a 1 MB answer in
  flight: a 20 KB answer asked for 0.2 s later arrives at 0.32 s (2.25 s on the old link); the 1 MB answer takes 2.25 s
  on a link of its size either way.

Tests: `tests/unit/utils/board-ask-again-test.js` (12, one moved from the removed landing test) and four walk tests in
`tests/utils/persistence-sync-test.js`. Ten mutations of the built code, one per behaviour, each fail at least one test:
no asking again, ignoring a stopped sync, ignoring the deadline, no landed answer, a landed answer for anyone, no
`sync_reload`, no `kept`, no "being looked up", the failure handler writing after its sync ended, slots one over.
`npm run lint:js:ci`: no new findings.

## Review of the built v8, and Design v9 (2026-12-30; v9 is what is built)

Fresh `adversary-local` pass on the built code. Each finding checked by me in the code:
- F1 High, CONFIRMED, new for waits over 15 s: an answer built before a save lands after it, and the in-time path stores
  it over the save (the late path already guards this). Fixed: `device_copy_to_keep`, sharing `newer_on_device` with
  `store_late_board`.
- F2 Medium-High, CONFIRMED in Ember Data (`scheduleFetch`, `isInitialLoad`): each ask that timed out unloaded the record,
  even one the person had opened since. Fixed by not asking again.
- F3 Medium, CONFIRMED: rows from the batch or a save carry no `retrieved`, so an old copy was still reported
  `re-downloaded`. Fixed: the adapter says when it answered from the device; no stamp is compared.
- F4 Low, CONFIRMED: the sync wrote the shared `force_reload` key. Fixed: it does not.
- F5 Low, CONFIRMED by reading, and F6 Low, PLAUSIBLE: both came from asking again, and are gone with it.

**v9:** the wait moves into the adapter. The sync's request carries an object (`adapterOptions.sync_board`,
`utils/sync_board_wait.js`); each time the 15 s caller limit passes, the adapter waits on while the download runs, the
sync is live and the deadline has not passed. One request to Ember Data covers one download. `ask_while_downloading`, the
5 s landed answer and `downloading` on the error are removed. The step limits (30 s, `BOARD_RELOAD_MS`) are unchanged and
cover the device reads, not the download (`time_promise`'s new `busy`). Items 4, 6 and 7 of v8 stand.
A person's own open during a first download still gets its own request and the 15 s limit (`_isEmpty` is checked first in
`fetchDataIfNeededForIdentifier`), unless it falls in the same tick as the sync's, when Ember Data merges them. Recorded.

Tests: `tests/unit/utils/board-wait-test.js` (replaces board-ask-again) and three walk tests. Eleven mutations each fail
at least one test.

**Second review (v9), each checked by me:** no Critical or High. Fixed: (1) a row stamped in the future was kept over every
refresh (also in `store_late_board` on develop); (2) `busy()` missed a download that ended before the first check; (3) a
copy kept for an unsent edit was reported `re-downloaded`, now `kept`. Recorded, not fixed: (4) a save landing in the
gap (about a second or less) between the newer-copy check and the queued write is overwritten. On develop already and
narrower now; writing directly would skip the pacing of `store_eventually`.

**Full suite on v9 before those three fixes (two CI shards, timing-strict):** 6,636 of 6,636 ran, 1 failure, the one
below. "should not assume a board is cached locally if an image's db entry missing" failed once on v8's run, passed alone
on v8 and on the base code, and passed here; its cause was not found.

**Resolved (Traci approved the helper change 2026-12-30).** One existing test fails with v9: "a sync downloads and saves a board that
was current in memory only" (2 requests, expected 1). The shared setup wraps `store.findRecord` as `function(type, id)`
(`persistence-sync-test.js:663`) and drops the third argument, so `backgroundReload: false` never reaches Ember Data and a
background reload goes out as well. In the app nothing wraps `findRecord`. With the wrapper passing its third argument on
(tried in a copied build only) it passes. The two "revoked boards" tests that failed under v8 for the same reason pass
under v9 with the wrapper as it is.

**Full suite on the final code (2026-12-30, two CI halves, timing-strict):** 6,638 of 6,638 ran, 0 failures, 37 skips, 5 `todo` (known, all in the pool half);
lint `new=0`. The helper now passes on all of its arguments; no assertion changed.

**Left:** `/pr-preflight`, then the canonical reviews once a PR exists.

## Measurement setup (2026-12-30)

Develop (`f3eef48d2`) and this branch, production builds in throwaway copies, one server and one fair link each
(5077/5078 and 5087/5088), the private database `lingolinq-e2e-syncstall` and a Redis of its own on 6390 (the app ignores
the database number in `REDIS_URL`, so a "separate" number shares data with other sessions).
The `big` seed had gone stale on macOS: `base64` ends with a newline, the server now decodes strictly and drops the
picture, and each board was 25 KB in place of 1.5 MB. A slow-link run on it proves nothing. Fixed with `.strip`, and the
seed now stops when a folder is under 1 MB (measured: 1,538,695 bytes).

**First run, 0.4 Mbps, folder list missing (see below):** develop 4 of 58 boards, 54 errors, 1,661 s, 83.0 MB, 382
timeouts; this branch 58 of 58, no errors, 683 s, 34.2 MB, 3 timeouts. At 4 Mbps and full speed the two are the same
(58 of 58; 66.7 s and 11.6 s).
Develop's repeat sync ended after 0.5 s with "unspecified sync error" and 7 boards on the device (cause not looked into).
The branch's repeat sync then downloaded 56 boards again. Not this change: develop does the same (checked by making the
boards stale at full speed on both). `board_revisions` listed only the home board and Crisis Vocabulary, since
`downstream_board_ids` is filled by a background job and no worker ran on the private Redis. After `Worker.process_queues`
a stale repeat makes one request on both builds. So **run the queued jobs after seeding**; without them the first sync
also skips the batch request, and the slow run was repeated with them done. (Some jobs then try an upload with a blank
bucket name, which S3 refuses; synthetic data only.)

**Second run, 0.4 Mbps, folder list present, empty device:** both builds 58 of 58, no errors, 709 s, 34.9 MB, 2 timeouts.
Develop passes here by accident (CONFIRMED in code and in the server log). The batch request fails at 30 s, then the walk
starts with the home board alone. A walk thread that finds nothing queued ends for good (`services/persistence.js`
nextBoard, `defer.resolve()`), so while the home board takes 14 s every other thread ends, and one thread fetches the 56
folders one after another. Each takes 11.9 s alone, under develop's 15 s limit. A bigger folder, a slower link or a second
download at the same time would pass that limit.

**Third run, 0.4 Mbps, a first sync cut short and started again** (left after 69 s with the home board and 2 folders
stored, page reopened, sync measured from there). The home board is current, so the walk queues its folders at once, the
threads stay alive and the folders share the link:

| | boards on the device | errors | time | over the link |
|---|---|---|---|---|
| develop `f3eef48d2` | 4 of 58 (none added) | 54 | 1,661 s | 83.0 MB |
| this branch | 58 of 58 | 0 | 970 s | 48.5 MB |

One counted run each. Earlier tries were thrown away because the restarted sync had already run at full speed before the
measurement began (three that finished, one develop and two branch, showed 58 boards in 9.6 s) and one branch try never
started a sync. The app counted 125 request timeouts in the branch's run (493 on develop); which requests they were was
not traced, and no board was lost to them. The steps for this run were a scratch-only edit of `sync-measure.spec.js`, not
committed. After a reopen the app usually starts a sync by itself, but once it did not within 180 s ( the code that decides is the same on both builds), so the branch's script was set to start it after 8 s. It was
not needed: the app started it.

**Acceptance (every board saved offline at 0.4 Mbps on a fair link): met in all three runs.** All of them are desktop
Chromium, the `big` account, one run per case. Android and iOS were not measured. The runs were made before the fixes from
the local adversary review below; those change what happens when a request fails or a board is only in memory, not how
long the sync waits.

Not changed here: the threads that end early. On a slow link the link is the limit, so more threads would not finish
sooner; on a fast link with a slow server it may cost time (not measured).

## Local adversary review of the built v9 (2026-12-30; three slices, `adversary-local`; each finding checked by me)

The local substitute, not the canonical `/review-pr` or `/adversary-review`. No Critical.

Fixed, each with a test that failed first:
- **High, regression. A refresh that failed after a long wait put the copy read before the download back in memory**, over
  a save made meanwhile. The wait had stretched that window from 15 s to as much as 10 minutes. The adapter now reads the
  device's copy again before falling back to it for a sync's request.
- **Medium, regression. A board fresh in memory but not on the device was reported downloaded and never saved.** Ember
  Data's background reload used to save it by accident; `backgroundReload: false` ended that. `board_lookup` now asks the
  device about a board that was in memory already, and downloads it when there is no copy that opens offline.
- **Low. An older answer that landed late beat a newer server version**, by its later `retrieved` stamp. The server's
  `updated` now decides first. `store_late_board` had this on develop too.
- **Low. The signed-in identity is checked again after the new device read**, as `store_late_board` does.

Also fixed: `sync_testing_threads` is reset by the shared test cleanup; the Cancel, sign-out and iOS tests now assert that
the lookup was waiting; the header and no-data tests can no longer pass on each other's limit; the seed's size check also
runs on a database that is already seeded; the queued jobs have their own script (`sync-measure-jobs.rb`), which refuses
the shared Redis port; errors in this log.

Recorded, not fixed:
- In the iOS app a download that dies silently is joined by anyone opening that board until the 10 minute ceiling (60 s on
  develop). PLAUSIBLE: iOS may end an idle transfer after 60 s by itself; needs a device test with the network dropped.
- A lookup that succeeds after its sync was replaced still notes that board in the next sync (on develop too).
- A board refused while looked up from a disabled link is not reported for an enabled link found meanwhile. Queued boards
  already behaved this way. No board that could be saved is lost.
- `sync-link.js` can reorder bytes when the delay is lowered during a transfer (on develop too; test tool only).

**Second look at those four fixes (fresh `adversary-local`, each finding checked by me).** No Critical or High. Fixed, test
first, and each part undone in a copied build makes a test fail (8 of 8):
- The new session check also rejected pictures, users and other models whose fetch crossed a sign-in. Now boards in a sync
  only.
- **A rolled-back board could stay un-rolled-back on a device**, because the server's `updated` goes back with it. For an answer
  the sync waited for, a device copy is now kept only when it changed since the download began (`copy_mark`); an unchanged
  one gives way. A request that joined a running download has only the dates, as before, and so has an answer that came
  after its caller gave up (`store_late_board`). The same rule keeps a save made in the same second as the answer.
- A board fresh in memory over an older revision on the device now counts as not saved, and is downloaded.

Recorded, not fixed: a board opened just before the walk reaches it can be downloaded once more while its first save is
still queued; a fresh, unsaved board that the server cannot give is now reported as failed (true, where it said saved);
a row deleted during a failed wait is reported kept (on develop too).

The first version of these fixes failed six existing tests in the full suite, which the smaller groups had not run. The
tests were right and are unchanged: the "unchanged copy gives way" rule had been applied to late answers too, and the
device check asked whether the copy opens offline (`usable_copy`) where it only needed to know that it is there and is
the same revision. Both narrowed.

**Final code (2026-12-30).** Full suite, two CI halves, timing-strict: 6,648 of 6,648 ran, 0 failures, 37 skips, 5 `todo`;
lint `new=0`; trial merge with develop is clean. Measured again at 0.4 Mbps, desktop Chromium, one run each:
- empty device: 58 of 58, no errors, 710 s, 34.9 MB; a repeat sync 9.6 s;
- interrupted and restarted from the same four boards: 58 of 58, no errors, 695 s, 34.7 MB, 12 timeouts. Here the app had
  not started a sync within 8 s, so the script did; in the 970 s run and in develop's 1,661 s run the app started it.
  The two times are therefore not a like-for-like comparison.
The case with no folder list was not measured again.

## Review after the rebase (2026-12-30; rebased onto develop c43da3c29; `adversary-local`; each finding checked by me)

Three fresh reviewers read the rebased branch, and two more read the fixes that followed. No Critical. One High, in a fix
of this round, removed the same day. Each app fix below has a test that failed first and fails again when the fix is undone.

Fixed:
- **A failed first download could unload an open board (Medium).** Ember Data unloads a record when its first download
  fails, and a sync's download can now fail minutes after it began, when a person may have the board open. The adapter
  now answers such a request with the id only, and hands the failure to `board_lookup` (`keep_opened_board`).
- **A person's forced reload joined the sync's older download (Medium),** so Swap Images could show the old pictures. It
  now starts its own (`join_download`, `asked_by`).
- **An older device copy counted as saved (Medium)** when a newer one was in memory only and had no recent fetch time.
  The list of device boards now holds revisions (`device_copy_note`, `known_on_device`).
- **A connection with nothing behind it (Medium).** By arithmetic, 57 boards took about 42 minutes to fail, against 8 on
  develop. After a download reaches the 60 s header limit with no reply at all, lookups wait only the caller limit, and any headers or bytes bring the
  long wait back (`server_replies`). The first version counted failed lookups; the fourth reviewer showed that it could
  start on a slow link that works and bring #1212 back (High), so it was replaced. A fifth reviewer found no sequence
  that leaves the new one stuck on a working link (see the last item under "Recorded").
- **An older copy waiting in the write queue overwrote a save (Medium, on develop too).** The queue writes one record
  per 200 ms, so this gap was up to about 15 s, not the "second or less" recorded above. The waiting entry now holds the
  saved board (`supersede_queued`), unless it is newer than the save's answer.
- Low: a device read that ran out of time counted as "not saved"; a download could start after Cancel; the device copy
  could be read into the next person's session; the measurement's job script checked the wrong Redis variable and
  accepted the ordinary development database.

Recorded, not fixed:
- A forced reload that lands before the sync's older download is queued for writing, and the older answer can still win
  if it lands within that gap. Develop gives the old answer in this case every time.
- Any plain `reload()` counts as forced, so the hover warmer can start one second download during a sync.
- Swap Images changes a board without moving its date, so a late answer from another request can keep the older copy
  until the next sync.
- A board deleted on the device while the sync downloads it comes back.
- Basic view's quiet update stamps a fetch time without saving, so such a copy can still count as saved.
- iOS app: a dead connection shows no sign, so its lookups still wait 3 minutes each. Needs a device test.
- A request still queued in the browser counts as "no reply" after 60 s, so on HTTP/1.1 a lookup can lose one try to the
  15 s limit on a working link, if its check falls before the next bytes of any board. Its download goes on.

**Final code after the rebase (2026-12-30).** Full suite, two CI halves, timing-strict: 6,753 of 6,753 ran, 0 failures, 37
skips, 5 `todo`; lint new=0. After it, one test, some assertions and a comment were added; the four affected test files
pass (68 tests). 0.4 Mbps, desktop Chromium, one run each: empty device 58 of 58, 0 errors, 709 s, 34.9 MB, repeat 9.6 s;
interrupted and restarted 58 of 58, 0 errors, 695 s, 34.7 MB, 12 timeouts (the script started the sync). The app code was
the rebased branch; the Rails server and database were those of the earlier measurements.
