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

## Open

- When the first sync starts on a browser and what code could know a sync is coming; whether the grid shows the
  device's saved copy after a sync (research running).
