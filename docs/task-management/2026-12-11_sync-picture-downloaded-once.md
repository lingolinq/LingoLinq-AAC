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

## Where this leaves 1.8 (waiting on Traci)

Any fix where the sync reuses the warm-up's copy needs every picture load in CORS mode (case G): grid and Speak Mode
included. Remaining choices: limit the sign-in warm-up to fewer boards' pictures; pause it while a sync runs (overlap
only); make it skip saved pictures (after a sync, not the first one); or park 1.8.
