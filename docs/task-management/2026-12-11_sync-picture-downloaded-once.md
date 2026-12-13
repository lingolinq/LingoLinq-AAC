# Sync plan item 1.8: pictures downloaded twice on a first sign-in

Branch `traci/perf/sync-single-picture-download`, from develop 175936c19. Plan:
`docs/task-management/2026-11-15_offline-sync-research-proposal.md` item 1.8. Earlier measurements:
`2026-12-10_sync-batch-downloads.md`.

## Handoff claims checked against develop (2026-12-11)

- #1478, #1493, #1528, #1470 are merged to develop. CONFIRMED (git log origin/develop).
- `utils/picture_downloads.js` and both measurement logs exist on develop. CONFIRMED.
- `?cr=1` is still added to the sync's picture download: `services/persistence.js:1610`. A second copy of the same
  code is at `utils/persistence.js:1648`. #1528 changed only the service copy.
- The shared-queue branch is 20 commits behind develop (the handoff said 17; develop moved) and 3 ahead of its backup.

## Fact sheet

(a) Where the second download is made: `store_url_now`, `services/persistence.js:1580-1612`, an XHR to
`url + "?cr=1"` (or `&cr=1`), blob response. It runs for addresses `cors_match` accepts (`services/persistence.js:1546-1552`:
the library CDNs, the uploads bucket and CDN, protected pictures, `/api/v*/lang`). The first download is the Modern
board page's warm-up: `utils/board_detail_cache.js` `_warm_urls_batched` (`new Image()`, no `crossOrigin`, line 154-185)
via `warm_images` (line 618) and `warm_linked_images` / `prefetch_linked`.

(b) What the picture host sends (checked 2026-12-11 with curl on a public library symbol,
`d18vdu4p71yql0.cloudfront.net/libraries/arasaac/bed.png`): no `Cache-Control`, no `Expires`; `ETag` and
`Last-Modified` only. With an `Origin` header it adds `access-control-allow-origin: *` and `Vary: Origin, ...`;
without one it sends neither. So a copy stored from a plain image load carries no CORS header and no Vary.

(c) Real-browser test (throwaway, Playwright Chromium 1234 against the real CDN, page on http://localhost, each case
in a fresh context, Chrome's own `Network.responseReceived` events; script outside the repo):

| Case | Result |
|---|---|
| A. plain image load, then XHR with `?cr=1` (today) | 2 network downloads |
| B. image with `crossOrigin='anonymous'`, then XHR of the same address | 1 network download; XHR from disk cache |
| C. plain image load, then XHR of the same address | XHR FAILS (CORS error): a plain copy poisons a CORS read |
| D. as B, with any `page.route` active | 2 network downloads: request interception turns the browser cache off |
| E. CORS image, then XHR with `?cr=1` | 2 network downloads |
| F. CORS warm-up, then a plain image (the grid), then XHR | 3 network downloads |
| G. CORS warm-up, then a CORS image, then XHR | 1 network download |

Conclusions:
- The comment at `services/persistence.js:1604-1606` is right: without `?cr=1` a sync after a plain load fails (C).
- Warming in CORS mode and dropping `?cr=1` saves a download only if EVERY load of that picture is CORS mode (G).
  With the grid's plain `<img>` it makes things worse (F). That would mean changing how the grid and Speak Mode show
  pictures (Speak Mode stays untouched, decision 2026-11-16) and breaks display on hosts without CORS. Set aside.
- The measuring harness cannot show a fix that relies on the browser's cache, because it answers pictures through
  `page.route` (D). A cache-based fix would need a harness that does not intercept pictures.

(d) When the first sync starts (subagent trace, key lines re-read):
- A new browser device has auto-sync OFF: `models/user.js:786-805` (`ever_synced` false gives false),
  `lib/json_api/user.rb:158-159` (`ever_synced ||= false` for devices after `browser_no_autosync`),
  `services/app-state.js:2316-2318`. CONFIRMED. So in a browser the first sync starts when the person taps Sync;
  the installed apps sync on their own about 10 s after sign-in (`services/persistence.js:3914-3942`, 4864; PLAUSIBLE
  for the apps' download route, not traced).
- The whole-set warm-up starts at sign-in (`services/app-state.js:3103-3129` to `prefetch_for_user`,
  `utils/board_detail_cache.js:919-942`, `warm_images` at 408) and checks nothing about sync. So in a browser the
  warm-up has usually finished long before the person taps Sync; "hold the warm-up while a sync runs" would only
  help the overlap case (the 72.5 MB run).
- After a sync the grid shows the saved copy (`controllers/user/board-detail.js:2410-2435`,
  `components/board-detail-grid.hbs:152-154`). CONFIRMED. The board page's warm-up still loads the remote address
  (`utils/board_detail_cache.js` `_urls_to_warm` 107-136 never reads `url_cache`); `utils/board_preview_warmer.js:72`
  already skips saved pictures.

(e) Saved-copy list vs the warm-up: `url_cache` is filled by `prime_caches` (`services/persistence.js:1290`) only
where file storage exists (`utils/capabilities.js:1221-1250`: Cordova, Capacitor/Electron, or Chrome's
`webkitRequestFileSystem`), via `prepare_local_files` (`services/persistence.js:4799`). The sign-in warm-up starts
400 ms after the user change (`utils/board_detail_cache.js:919-942`) and does not wait for it: ASSUMED that priming
can finish after the warm-up starts (not measured).

(f) Revisit test (same throwaway setup, one browser profile, four library symbols, plain image loads): first visit 4
network downloads; a later visit 4 from DISK cache, none from the network. With no `Cache-Control`, Chrome treats the
pictures as fresh for a long time (heuristic freshness from a 2017 `Last-Modified`). So skipping saved pictures in
the warm-up saves network only when Chrome's cache has dropped them (unmeasured; more likely on phones with small
caches), plus the work of loading about 2,100 cached pictures. Traci picked "skip saved pictures" before (f) was
known; asked again.

(g) Which warm-up loads the whole set (Traci then picked "load fewer pictures early"):
- Existing harness rows (`~/offline-sync-handoff/batch-measure/before-after.jsonl`, `ctrl.jsonl`, builds after #1470):
  every first sync of `core` saw 4,208 picture requests for 2,104 pictures, split either 2,104 before the sync and
  2,104 in it, or 0 before and 4,208 during it (the warm-up still running).
- Sign-in's pipeline warms the home board only (`warm_root_images`, `root_only`, `utils/board_detail_cache.js:380-409`);
  the home-set load (`_load_home_sets` 1553, `_load_set` pages 1283-1303) stores board JSON and warms no pictures;
  `prefetch_all` (1079) has no callers. CONFIRMED.
- The core shape's home board links all 60 folders directly (`e2e/support/sync-measure.rb:63-69`, 119), like Quick
  Core 60. So the board page's `prefetch_linked` -> `warm_linked_images` (`routes/user/board-detail.js:110`,
  `utils/board_detail_cache.js:648-684`), which warms every direct folder's pictures, IS the whole set there.
  (ASSUMED that it is the only warmer in those runs: not separated by initiator.)
- So "preload only the home board and its folders" saves nothing for this shape. Saving anything means not warming
  folder pictures, which is what makes a folder open instantly online (`components/board-collection.js:217`).
  Stopped here under Rule 13 (two option descriptions corrected by checks in one session) and asked Traci.

## Decision (Traci 2026-12-11): "follow current best practice"

Current guidance (web.dev "Adaptive loading", checked 2026-12-11, https://web.dev/articles/adaptive-loading-cds-2019;
MDN NetworkInformation, https://developer.mozilla.org/en-US/docs/Web/API/NetworkInformation): build a core experience
that works everywhere and add speculative extras (prefetching) only when the network can carry them; limit
prefetching under Data Saver or a slow effective connection. `saveData` and `effectiveType` exist in Chromium (Chrome,
Edge, Android Chrome and WebView); Safari and Firefox have neither, so there the value is unknown.

(h) Throwaway checks before building:
- No network plugin in the installed apps (no `cordova-plugin-network-information` / `@capacitor/network` in any
  config): `navigator.connection` there is the WebView's own. CONFIRMED (grep).
- Chrome's DevTools throttling (`Network.emulateNetworkConditions`) does NOT change `navigator.connection`: it read
  `4g`, rtt 0, downlink ~10 at full speed, 4 Mbps, 0.8 Mbps, 0.4 Mbps and 0.8 Mbps/300 ms. So the harness can show
  the effect only by setting the reported value itself. Chrome's thresholds put `3g` at an HTTP round trip of 270 ms
  or more or under about 0.7 Mbps (ASSUMED from Chrome's network-quality estimator thresholds; not load-bearing:
  the rule reads whatever the browser reports).

## Proposal

Diagnosis (CONFIRMED above): on a home board that opens its folders directly, `prefetch_linked`
(`routes/user/board-detail.js:110`) -> `warm_linked_images` (`utils/board_detail_cache.js:648`, also via 699 and 725)
loads every folder's pictures; the Board Collection drawer's `prefetch_boards` (`components/board-collection.js:232`,
`utils/board_detail_cache.js:739-770`) does the same for the drawer's boards. Both are speculative: nothing on screen
needs those pictures yet. The sync then downloads every picture again with `?cr=1`.

Candidate A (chosen): a small module `utils/connection_quality.js`, `save_speculative_downloads()`, true when
`navigator.connection.saveData === true` or `effectiveType` is `slow-2g`, `2g` or `3g`; false when the API or the value
is missing (unchanged behaviour on Safari, Firefox, iPhone, iPad). `warm_linked_images` returns at its top when it is
true (before any `_warmed_urls` mark, so a later call on a better connection still warms), and `prefetch_boards` skips
its `warm_images` calls. Board JSON prefetching is unchanged (small, keeps folders' structure instant and offline).
The board on screen still warms its own pictures (`routes/user/board-detail.js:102`), and sign-in still warms the
home board's.
Candidate B: also pause speculative warms while a sync is downloading pictures (`sync_status === 'syncing'`). Helps
on any connection when Sync is tapped right after sign-in, but it is not the established pattern, and a sync is manual
in a browser. Left out of this change; can follow.
Rejected: removing the folder-picture warm-up everywhere (folders would open slower on every connection).

Risks: on a slow or Data Saver connection a folder's pictures appear as they load, not at once (they were already
slow there, and the warm-up competed with what is on screen). A fast but high-latency link (270 ms+, satellite)
reports `3g` and loses instant folder pictures. The 0.8 Mbps case measured before likely reports `4g`, so it keeps
today's double download.
Unresolved: what real phones report on real slow links (cannot be emulated here; needs the device round #1314).

Tests (new files, no existing test changed): `tests/unit/utils/connection-quality-test.js` for every shape (no
`connection`; saveData true/false/undefined; each effectiveType; missing effectiveType); a board_detail_cache test
that `warm_linked_images` creates no image on a slow connection and does on 4g and with no API, and that a call after
the connection improves still warms (the `_warmed_urls` ordering). Mutations that must go red: drop the guard in
`warm_linked_images`; move it below the `_warmed_urls` marking; return false for `3g`.
Measurement: the harness with `navigator.connection` reported as `3g` (init script): `core`, Android Chrome; expect
about 2,104 picture requests per first sync instead of 4,208.

## Proposal review (adversary, 2026-12-11) and what changed

Each finding re-checked in code:
- 3g dropped: GoogleChromeLabs Quicklink skips prefetch only on `saveData` or `/2g/` (`src/index.mjs` lines 60-65,
  checked 2026-12-11). A slow server answer can read as 3g on fast Wi-Fi. CONFIRMED; adopted.
- Lint rows: `.eslint-todo:856-859` pins `board_detail_cache.js` 175, 268, 328, 936. CONFIRMED. Every edit sits on an
  existing line; `capabilities` was already imported (line 1324); line count unchanged (1,683).
- Platform checks belong in `capabilities` (`app/frontend/CLAUDE.md:90-91`). CONFIRMED; the check is
  `capabilities.constrained_connection` (stubbable in tests).
- The sign-in pipeline's other roots (liked, owned, public; a supervisor's communicators) also warm pictures
  (`utils/board_detail_cache.js:380`, phases at 799, 821, 850, 894; caseload runs the same pipeline). CONFIRMED;
  covered: only the signed-in person's own home board (phase 1 with `home_set`) warms on a constrained connection.
- `prefetch_boards` needed its own tests and mutants. Added.
- Nothing awaits these warm-ups (route and drawer fire and forget). Re-read `routes/user/board-detail.js:97-111`.

## Built

`capabilities.constrained_connection()` (`utils/capabilities.js`, after `video_player_host`): `saveData === true` or
`effectiveType` matching `/2g/`; false when unknown or when reading throws. Guards in `utils/board_detail_cache.js`:
`warm_linked_images` first line (before any `_warmed_urls` mark), both `prefetch_boards` warms, and line 380
(`own_home` passed from phase 1 when `home_set`).

Tests (new files only): `tests/unit/utils/capabilities-constrained-connection-test.js` (4),
`tests/unit/utils/board-detail-cache-constrained-test.js` (7). One test build: 139 of 139 pass for
`/constrained|board-detail-cache|capabilities/i` (the new 11 plus existing cache and capabilities tests).
Falsified, one build per mutant: fix reverted, 8 red (the 3 good-connection tests stay green, as they should);
guard dropped, guard after the warmed mark, each `prefetch_boards` skip dropped, `own_home` dropped, 3g counted: each
turned exactly its own test red. `node scripts/eslint-todo-gate.js`: no new findings in these files (its one finding,
`device-settings.js:54`, is the main-checkout read).

## Measured (2026-12-11)

Production build, `rake extras:assert_js`, served script checked for `constrained_connection`. Harness `core`,
Android Chrome, full speed, 25 ms, run through a throwaway copy of `e2e/sync-measure.spec.js` outside the repo that
only adds a page script reporting `effectiveType: '2g'` (Chrome 147 ignores `--force-effective-connection-type`, and
DevTools throttling does not change the value). The tracked harness is unchanged.

| Run | Picture requests, first sync | Pictures saved | First sync | Repeat sync |
|---|---|---|---|---|
| Reports 2G | 2,168 (2,104 sync + 64 home board) | 2,104 | 47.1 s | 9.6 s, 0 requests |
| Control (4g) | 4,208 (2,104 sync + 2,104 warm-up) | 2,104 | 48.1 s | 9.5 s, 0 requests |

Same time at full speed, as expected: the change saves bytes, which matters on a slow link. The 64 are the home
board's own pictures, still warmed on purpose.

## Where this leaves 1.8 (decided above)

Any fix where the sync reuses the warm-up's copy needs every picture load in CORS mode (case G): grid and Speak Mode
included. Remaining choices: limit the sign-in warm-up to fewer boards' pictures; pause it while a sync runs (overlap
only); make it skip saved pictures (after a sync, not the first one); or park 1.8.

## Fix review (adversary, 2026-12-11, reviewed c0ff03970)

No blocking findings. Confirmed by the reviewer and re-read: `own_home` reaches only phase 1's home board
(`utils/board_prefetch_planner.js:31-37`, one call at `utils/board_detail_cache.js:799`); on a good connection behaviour
matches develop; no other speculative picture warm is reachable; lint pins unchanged. Acted on: the new test file now
pins `setMineListBusy(false)` (phase 4 waits on it, `board_detail_cache.js:869`) and `document.hidden`, and the
supervisee test checks the pipeline ran (139 of 139 pass after the change); lessons added to
`learnings-archive/2026-12.md`. For the PR body: on Data Saver or 2G, folder pictures in Speak Mode arrive after the tap
(`routes/user/board-detail.js:107-111`); a pipeline warm skipped at sign-in is not retried that session (performance
only; the board on screen still warms).

## Full fix: research (2026-12-11, after #1538 opened)

Guidance checked 2026-12-11: Chrome's Workbox docs (https://developer.chrome.com/docs/workbox/caching-resources-during-runtime)
recommend `crossorigin="anonymous"` where the provider sends CORS headers, so responses are readable and cacheable;
browser bug reports (WebKit 64813, Mozilla 1075297) and "CORS and Vary" (https://textslashplain.com/2018/08/02/cors-and-vary)
say: one CORS mode per picture address, set `crossOrigin` before `src`, and send `Vary: Origin` on every response
when the CORS header depends on the request (our CDN sends `Vary` only on CORS answers, fact (b)).

Real-Chrome test against the real CDN (same throwaway setup): a picture first shown the plain way (today), then shown
with `crossOrigin='anonymous'` at the SAME address: BROKEN, also on a new page in the same profile. The same picture
in CORS mode at a different address (`&cr=1`): shown. So switching the board grid to CORS mode at the same address
would show broken pictures to anyone whose browser already holds plain copies (fresh for months, fact (f)). A full
fix must give CORS-mode loads their own address (the sync's `?cr=1` address is the natural one) and fall back to a
plain load if a CORS load fails.

## Is the full fix needed? (adversary, 2026-12-11, reviewed f10cfbcf6; verdict: not now)

- The installed apps cannot benefit. `lingolinq_mobile` `capacitor.config.json:17-19` sets `CapacitorHttp.enabled: true`
  (CONFIRMED, shell repo at 90b04fd), and Capacitor's docs (https://capacitorjs.com/docs/apis/http, checked 2026-12-11)
  say that patches `fetch` and `XMLHttpRequest` to use native libraries. So the sync's `?cr=1` XHR runs outside the
  WebView and cannot reuse the WebView's copies, whatever mode the grid loads in. The apps are also where the double
  download always happens: auto-sync is on there (`models/user.js:795-796`) and starts about 10 s after sign-in, while
  the warm-up is running.
- Correction (Rule 10): earlier I told Traci server-side `Vary: Origin` on every answer was the cleanest long-term
  fix. Wrong: a plain image request sends no `Origin`, so `Vary: Origin` keeps plain and CORS copies apart, which
  prevents reuse. Reuse would need `Access-Control-Allow-Origin: *` sent always with no `Vary`, plus a new address for
  copies already cached. Who controls the symbol CDN (`d18vdu4p71yql0.cloudfront.net`) is unverified.
- Cheaper candidates that do not change how Speak Mode draws pictures: (1) installed apps: hold speculative folder
  and drawer warms until the device's first sync finishes; (2) browsers: pause them while a sync runs; (3) skip
  pictures already saved on the device.

## Measured: what one download per picture is worth on a first sign-in (2026-12-11)

Throwaway copy of `e2e/sync-measure.spec.js` outside the repo (tracked harness unchanged): the link is slow from
sign-in (100 ms each way), the app's code files (`/assets/`) bypass it because the local server sends them
uncompressed (~35 MB, development assets), sign-in waits for network idle (`e2e/support/local-session.js` `signIn`),
then Sync is tapped, and the session is timed to the sync's end. "One download" = the page reports 2g, so with #1538
no speculative picture preloads run: the same bytes a "hold preloads until the first sync is done" change would move.
Core shape, Android Chrome profile, production build of #1538 (identical to develop on a 4g report).

| Link | Case | Runs | Sign-in until quiet | Sync | Sign-in to offline-ready | Data | Pictures saved |
|---|---|---|---|---|---|---|---|
| 0.8 Mbps | today | 3 | 428-430 s | 377-382 s | 807-810 s (13.5 min) | 77.7 MB | 2,104 each |
| 0.8 Mbps | one download | 3 | 90-95 s | 379-382 s | 469-477 s (7.9 min) | 43.5-43.9 MB | 2,104 each |
| 4 Mbps | today | 2 | 86-89 s | 157-158 s | 243-246 s (4.1 min) | 76.9 MB | 2,104 each |
| 4 Mbps | one download | 3 | 41-42 s | 157-159 s | 198-201 s (3.3 min) | 43.2-43.3 MB | 2,104 each |

- The sync itself takes the same time; the saving is the duplicate preloading, about 34 MB here: 42% less time to
  offline-ready at 0.8 Mbps, 18% at 4 Mbps. On a link this slow the total is set by bytes, so tapping Sync earlier
  (overlap, as the installed apps do) should give a similar total. PLAUSIBLE, not measured.
- "Sign-in until quiet" includes the preloading itself (`signIn` waits for network idle); it is NOT a measure of when
  the app becomes usable, which was not measured.
- One 4 Mbps "today" run failed on a harness clash (parallel runs removed each other's output folder: ENOENT), no row.
- Limits: simulated phone (Chrome's Pixel 7 profile), not the installed app (native HTTP, `CapacitorHttp`); the harness
  answers pictures itself with a fixed delay; one set shape (60 folders on the home board, 2,104 pictures).

## Decision (Traci, 2026-12-12): fix our July preloading, keep Brian's safeguard; no need to wait on Scot

History (git): `?cr=1` and its comment ("I suspect that if a URL has already been retrieved by the browser, it's not
sending CORS headers on the follow-up request, maybe?") are in Brian Whitmer's first public commit, 2016-01-04
(`utils/persistence.js`; his 2021-11-25 "roll back image lookup changes" only touched `encodeURI`). Case C confirms his
suspicion. His `prefetch_linked_boards` (`models/board.js`, 2016) pushed folder board DATA only; its content lookup is
commented out. The folder PICTURE preloading (`utils/board_detail_cache.js`) is ours, July 2026 (PR #625).

## Proposal 2: no speculative picture preloads while a sync runs or a first sync is due; skip saved pictures

Facts:
- A device's last sync is device-local `last_sync_at`, read from the device database at start; a device with none
  gets 1 (`services/persistence.js:243-276`); set after a sync, also after a failed one (`2417`, `2444-2448`). CONFIRMED.
  Before it loads it is undefined. ASSUMED short (a local read at start); a synced device would hold preloads that long.
- `auto_sync` on the persistence service (`services/app-state.js:2311-2322`); a first sync starts on its own only when
  it is true (`services/persistence.js:3970`, 4066). True in the installed apps, false on a new browser device. CONFIRMED.
- `syncing` is computed from `sync_status` (`services/persistence.js:1844-1853`), set at the start of a sync. CONFIRMED.
- A picture the sync saves to a file enters `url_cache` at once (`services/persistence.js:1775-1778`); the grid shows
  `url_cache` copies online too (`controllers/user/board-detail.js:2410-2435`). CONFIRMED. Chrome 151 still opens
  `webkitRequestFileSystem` (throwaway check), so Chrome browsers and the apps have file storage. Without file storage
  (Safari, Firefox) the sync sets `url_uncache` and the grid shows the online address.
- Holding alone would only move the duplicate: preloading after the sync would download the whole set again. So part 2
  (skip saved pictures) is required, not optional.

Change: a small module `utils/speculative_pictures.js` (default-export object, stubbable):
- `held()`: `capabilities.constrained_connection()` (#1538) or `persistence.get('syncing')` or a first sync is due
  (`auto_sync` true and `last_sync_at` not above 1).
- `saved_on_device(url)`: `url_cache[url]` truthy and not `url_uncache[url]`, the rule `utils/board_preview_warmer.js:72`
  already uses. Not the controller's full resolver: moving it would shift line-pinned rows in
  `controllers/user/board-detail.js` (`.eslint-todo:520-529`). Misses (variant or s3/CloudFront twin addresses) only
  cost an extra preload, never a missing picture.
- `utils/board_detail_cache.js`: the three speculative guards from #1538 call `held()` instead of
  `constrained_connection()`; `_urls_to_warm` drops `saved_on_device` addresses (every warm, the on-screen board too:
  the grid shows the saved copy). All edits on existing lines; the import goes at the end of the file.

Not changed: Brian's `?cr=1`; how Speak Mode draws pictures; the on-screen board and own home board still preload
unless saved; board data prefetch.

Effect for a person: on a new installed-app device, folder taps during the first sync show pictures as they load;
after it, from the device. In a browser, preloads stop when Sync is tapped (those already loaded stay doubled).

Risks: a held pipeline phase is not retried that session (performance only; after a sync those pictures are saved
anyway). A synced device holds preloads briefly at start until `last_sync_at` loads.

Tests (new file `tests/unit/utils/speculative-pictures-test.js`, plus new cases in a new cache test file; no existing
test changed; the #1538 test file stubs `constrained_connection`, which `held()` still reads, so it stays valid):
every shape of `held()` (constrained; syncing; auto_sync with last_sync_at undefined, 1, a time; auto_sync false) and
`saved_on_device()` (cached string; false; null; uncached; missing caches); folder, drawer and pipeline warms skip on
`held()`; `_urls_to_warm` drops a saved address and keeps an uncached one. Mutants: drop each `held()` clause; drop the
saved filter; treat `url_uncache` as saved.
Measurement: whole-session harness copy with `auto_sync` on (the installed-app case) vs today; expect about 2,168
pictures and ~44 MB vs 4,208 and ~78 MB.

### Proposal 2 review (adversary, 2026-12-12, reviewed 3052780c4) and the revised design

Re-checked in code:
- The hold must release after a first sync that fails or is cancelled: `last_sync_at` can stay 1 (it advances on
  failure only when the previous sync also failed, `services/persistence.js:2444-2449`; cancel `2442`). CONFIRMED.
  Revised: the "first sync due" clause also needs that no sync has started this app session: `last_sync_event_at`, set
  at every sync start (`2040`) and on cancel (`5131`), memory only, cleared at sign-out (`utils/persistence.js:1982`).
  `sync_status` cannot serve: cancel resets it to null (`2442`, `5126`).
- A warm already running ignores a later hold: `_warm_urls_batched` (`utils/board_detail_cache.js:154-185`) checks
  nothing between batches. CONFIRMED. Revised: speculative warms re-check `held()` before each batch; on a stop the
  unsent addresses are un-marked and the board is not marked warmed, so a later warm can still run.
- Reuse `persistence.has_local_copy` (`services/persistence.js:1461`: `url_cache` truthy and not `url_uncache`); it reaches
  the running service through the Proxy (`utils/persistence.js:4593-4599`). `board_preview_warmer.js:72` checks only
  `url_cache`, so my earlier "same rule" was wrong.
- My claim to Traci that the sync saves the home board's folders first (#1493) was WRONG: #1493 (717c1f499) changed
  only `/tree` on the server; the sync walks its own queue (home, sidebar and liked boards, then their folders in
  button-list order, `models/board.js:842-855`). Corrected in chat.
- Owned and public boards held at sign-in are not sync seeds, so no saved copy replaces their preload that session
  (performance only; accepted, PR body).
- SPA sign-in (`auth_spa_transition`, off) nulls `last_sync_at` and the sync is blocked, so the hold could last the
  session there; flag off by default; noted for the PR body.

## Proposal 2 built (2026-12-12)

`utils/speculative_pictures.js` (`held()`, `saved()`), and in `utils/board_detail_cache.js` (all edits on existing
lines plus one import at the end; pinned rows 175, 268, 328, 936 unchanged): speculative warms call `held()`, stop
between batches (`_warm_urls_batched(urls, should_stop)` un-marks unsent addresses and resolves false; callers then do
not mark the board warmed), non-own sign-in roots and drawer warms pass `speculative`, and `_urls_to_warm` drops
`saved()` addresses. Tests (new files): `speculative-pictures-test.js` (6), `board-detail-cache-hold-test.js` (8).
443 of 443 pass for `/speculative|constrained|board-detail-cache|capabilities|board-preview|board-detail/i`.
Falsified one build per mutant: reverting the cache file turns the 7 cache tests red; dropping each `held()` clause,
the `url_uncache` check, the saved filter, the batch check, the un-mark, the "not warmed when stopped" check,
`speculative_root`, and the drawer's `speculative` each turned its own test red. The up-front guard in
`warm_linked_images` is an equivalent mutant (the batch check stops it before the first batch). Lint gate: nothing new.

## Trade-off measurement: NOT done; stopped under Rule 13 (2026-12-12)

Goal: on a first sign-in with the sync started 10 s after sign-in (as the installed app does), folder taps during and
after the sync: time to open, to the first and the last picture, and how many came from the device; today (develop
build, temporary worktree `~/LingoLinq-AAC-1.8-baseline`, server on 5078) vs this branch (server on 5077).
Scripts (throwaway, outside the repo): `~/offline-sync-handoff/batch-measure/1.8-taps/` (`sync-measure.spec.js` with
`E2E_TAPS`, `taps.sh <out> <server-port> <rate> <link-port>`, config). No valid row yet. Four setup errors of mine:
1. `pkill -f` matched its own shell. Stop processes by PID from `ps`, excluding the listing itself.
2. Going home with `page.goto` reloads the app and stops the in-page sync: go back inside the app (`page.goBack()`).
3. Opening a folder starts `POST /api/v1/buttonsets/:id/generate`, a Resque job: without a worker its progress never
   finishes and the page waits. A measurement that opens boards needs a worker:
   `QUEUES=priority,default,slow,whenever INTERVAL=0.1 TERM_CHILD=1 bundle exec rake environment resque:work` with the
   server's env (same DATABASE_URL and REDIS_URL).
4. Killing `taps.sh` left its Playwright test running to the 1 h limit, and the rerun wrote to the same log names, so
   neither smoke result is attributable. Use a fresh output name per attempt and stop the node test processes too.
Next: start both servers and a worker, run ONE smoke pair with fresh names, read `error-context.md` if it fails, then
the full set (4 Mbps and 0.8 Mbps, 3 runs each). Servers and worker are stopped; the baseline worktree is kept for it.

## Trade-off measurement, second attempt (2026-12-12 evening)

Setup as recorded above (branch server 5077, develop build 5078, one worker on both). Two more findings:
1. **The phone profile shows "Larger screen recommended" over the board** (`portrait_overlay_active`,
   `controllers/user/board-detail.js:5326`), which caught every tap; clicks have no timeout, so both smoke runs waited
   20 minutes on the first tap. The throwaway spec now taps "Continue Anyway" once after sign-in (it hides the notice
   for the session, `:9128-9132`) and gives each tap 30 s.
2. **The harness cannot measure the trade-off.** Smoke pair 2 (4 Mbps, one run each) completed:

| Build | Sign-in to offline-ready | Link data | Picture requests | Taps during sync: open / last picture |
|---|---|---|---|---|
| develop (today) | 248.9 s | 82.3 MB | 4,515 | 0.07-0.08 s / 1.23-1.34 s |
| branch | 202.2 s | 51.8 MB | 2,658 | 0.08-0.10 s / 1.24-1.35 s |

   Today's taps are as slow as the branch's although today's build had preloaded those folders. The reason is
   CONFIRMED: the harness answers pictures with `context.route` (`e2e/support/sync.js:90-95`), and any route turns
   Chrome's HTTP cache off (tested earlier, "Lessons" above), so a preloaded picture is never reused by the grid. The
   branch column is valid (no preload to reuse); the develop column understates today's folder speed. Measuring
   today's side needs pictures served WITHOUT routes (for example a local picture server behind the throttled link,
   reached through `--host-resolver-rules`, sending the CDN's headers: CORS only when asked, no `Cache-Control`).
   Stopped here to ask Traci whether that harness work is worth it.

Adversarial review of the finished part-2 code (reviewed 20465be25): nothing Critical or High; verified in code:
- CONFIRMED, Low: a sign-in root skipped while held is not preloaded later in the session (`board_detail_cache.js:380`,
  phase marked done at `:209-210`, fresh roots skipped at `:356-358`). Already on the disclosure list.
- CONFIRMED, Low, new: a board whose pictures were already claimed by another preload is marked warmed (`:631`,
  `:639`); if that other preload then stops on a hold, it un-marks only its own unsent addresses (`:159`), so the
  first board's skipped pictures are not preloaded later. Speed only; the board on screen loads its own images.
- CONFIRMED, Low: sign-out keeps `auto_sync` (`utils/persistence.js:1966`) and clears the sync times (`:1980-1982`);
  after a web sign-in that skips the reload no sync starts (`services/persistence.js:4844`), so on such a device the
  hold lasts until the app restarts. Speed only.
- PLAUSIBLE, Low: folder pictures opened offline during a first sync may show placeholders (no preload into the HTTP
  cache any more). Disclosure.
- Test notes: the drawer and sign-in-root "between batches" tests stop before the first batch (WARM_BATCH is 20); the
  folder test covers a real between-batch stop. PLAUSIBLE: `board-detail-cache-constrained-test.js:35` passes
  `auto_sync` and the sync times through to the real service, so a test that leaves `auto_sync` on could turn the
  good-connection cases red by order. Not changed: changing a committed test needs Traci's OK.

## Trade-off measured with the browser cache on (2026-12-12 night)

Harness (throwaway, `~/offline-sync-handoff/batch-measure/1.8-taps/cache/`): no Playwright routes. The picture host
resolves to a local HTTPS server (`--host-resolver-rules`, certificate pinned with `--ignore-certificate-errors-spki-list`)
whose answers use the sync link's shared bandwidth and carry the CDN's headers (CORS only when asked, Last-Modified,
ETag, no Cache-Control). Probe first: one load, a new page, the same load again: 1 server hit without a route, 2 with
any route registered (the old lesson, reproduced). Run: Pixel 7 profile, core shape, 100 ms each way, link slowed once
the sign-in page has loaded, sync started by hand 10 s after the home board appears, folders tapped at 15, 45, 90 and
150 s and once after. One pair at a time (develop build on 5078, branch on 5077, one worker). A browser starts with
auto-sync off, so BOTH builds preload during those first 10 s (the installed app's held-from-sign-in case is not
modelled; see below).

4 Mbps, 3 runs each, every sync "Finished ... without errors", 2,104 of 2,104 pictures saved in every run:

| | Today (develop) | Branch |
|---|---|---|
| Sign-in to offline-ready | 175, 175, 175 s | 172, 171, 172 s |
| Data over the link | 73.5-74.2 MB | 43.3-43.9 MB |
| Plain picture downloads (preloads, grid) | 2,114-2,155 | 280-315 |
| Folder 3 at 15 s: last picture | 0.08-0.48 s, 0 downloaded | 0.14-0.34 s, 0 downloaded (preloaded in the first 10 s) |
| Folders 20 and 40 at 45 and 90 s: last picture | 0.08-0.12 s, 0 downloaded | 1.69-1.78 s, 34 downloaded on the tap |
| Folder 58 at 150 s | 0.12-0.16 s | 0.20-0.79 s (14-34 of 34 already saved by the sync) |
| Folder 30 after the sync | 0.10-0.14 s, from the device | 0.09-0.10 s, from the device |
| Opening a folder (any tap) | 0.07-0.41 s | 0.07-0.22 s |

So at 4 Mbps the fix costs about 1.7 s to the last picture in a folder the sync has not reached yet, during the first
sync only; folders open as fast; the sync takes the same time; 30 MB less data. The earlier whole-session numbers (18%
faster at 4 Mbps) were measured with the cache off and the sync started on a quiet link, so they are a different case
and are kept separate, not merged.

0.8 Mbps, 3 runs each: EVERY sync failed on BOTH builds after about 41 s, "Error syncing self: failed to retrieve
user details", nothing saved. CONFIRMED where: the sync's first step reloads the user with a 20 s limit
(`services/persistence.js:2108`, `USER_RELOAD_MS` in `utils/sync_board_fallback.js:18`). Why the reply took longer:
NOT confirmed. Correction (same night): I first wrote that the reply waited behind the preloads; the run's own numbers
contradict it. Each failed run moved 7 MB over the link, of which pictures were about 2.6 MB (158 x 16.5 KB) and
preloads before the sync only 28 pictures (about 0.5 MB); the rest, about 4.4 MB, was the app's own requests (sign-in,
home board, button sets, the 15 s folder tap). The link was full with that at the sync's start, the same on both
builds, which is why both fail; the fix changes only picture preloading. Which request the reload waited behind is
unmeasured (the test does not log per-request timing). Also unchecked: the test link is one first-in-first-out queue,
where real connections share bandwidth, so this may be an artifact of the harness. The whole-session runs did not hit
it because their sign-in waits for the network to go quiet. 12 requests reached the server's picture fallback
(`/api/v1/search/proxy`) across these runs; which runs and why is unchecked.
No 0.8 Mbps trade-off row yet; the options are in the chat with Traci.

## Why the 0.8 Mbps first syncs fail (logged run, develop build, 2026-12-12 night)

One run with every request's browser timing (Playwright `request.timing()`, no routes; `rl1-develop-requests.json` in
the throwaway folder). Sync started 32.1 s after the page opened; it failed at about 73.0 s, as before.
- CONFIRMED: the first attempt of every GET times out after 8 s; only a retry gets 20 s (`utils/extras.js:186-190`,
  Brian's auto-retry, 95d4cf4cd, 2017). At 0.8 Mbps (about 100 KB/s) the home board's full data (933 KB) and its
  button set (795 KB) cannot arrive in 8 s: the home tree was cut off at exactly 8.0 s twice (3.74-11.74 s,
  13.87-21.87 s) and the button set once (21.97-29.97 s), about 2.7 MB sent for nothing before the sync even began.
- CONFIRMED: the browser's six-connections-per-host limit queues the sync's requests behind those big answers: the
  user request at 40.63 s waited 10.3 s before it was sent (six board requests held every connection until about 50 s).
- NOT confirmed: which user reload the sync's 20 s limit (`services/persistence.js:2108`) cut off. The logged user
  request finished at 52.3 s, 11.6 s after it started; the failure at 73.0 s fits a reload started at about 53 s
  that the log does not show (requests still open when the page closed are not logged).
- Both builds: the 8 s limit and the big home-board answer are today's code, untouched by 1.8.

## Where this leaves 1.8 (2026-12-12, end)

- Done locally, not pushed: part 2, its tests, the test pin (Traci's OK), the trade-off at 4 Mbps with the browser
  cache on, the 0.8 Mbps failure diagnosis, part 2's lessons (`learnings-archive/2026-12.md`). The PR body draft is
  outside the repo (`~/offline-sync-handoff/batch-measure/1.8-taps/pr1538-body-draft.md`) until Traci approves it.
- Correction: "Proposal 2 built" above says `board-detail-cache-hold-test.js` has 8 tests; it has 7 (24 new tests in
  all across the four files). The filtered run is now 444 of 444; the earlier 443 is not explained (no test was added
  since), unchecked.
- Next: Traci's OK to push and to update #1538; then confirm the Codex review of the new head. The 0.8 Mbps first-sync
  failure (8 s first-attempt GET limit, `utils/extras.js:186-190`) is a separate fix, drafted as a follow-up issue in
  the PR body. After merge: remove `~/LingoLinq-AAC-1.8-baseline` and drop `lingolinq-e2e-batches` (with Traci's OK).
