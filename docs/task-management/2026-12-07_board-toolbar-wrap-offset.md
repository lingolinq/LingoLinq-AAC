# 2026-12-07: board toolbar wraps and covers the top row (GitHub #1480, KAN-259)

On the Basic board page (`/:user/board/:key`, route `user.board-alt.index`), outside Speak Mode, the
toolbar wraps to two rows in narrower windows. The board does not move down, so the toolbar covers the
first row's labels, and the board runs a few pixels past the bottom of the window.

## Reproduced (local dev, before the fix)

Playwright, signed in as `example`, board `lingolinq/vocal-flair-60` (another user's board, so the
toolbar carries My Copy and Set as Home and is wide enough to wrap). The numbers match the issue's.

| Window | `#nav_header` bottom | `#content` padding-top | `.board` top | `.board` bottom |
|---|---|---|---|---|
| 1400 x 900 | 86 | 58px | 101 | 901 |
| 1150 x 700 | 86 | 64px | 107 | 707 |
| 1024 x 768 | 92 | 64px | 107 | 775 |
| 894 x 567 | **134** (wrapped) | 64px | **107** | **574** |
| 768 x 1024 | 86 | 64px | 107 | 1031 |
| 390 x 844 | 81 | 64px | 107 | 851 |

The Modern board page (`board-detail`) has its own layout and does not overlap. The older `/:key` route
redirects to `board-detail`, so the Basic page is the only one affected.

## Diagnosis

- CONFIRMED: the toolbar's wrapping container is `#normal_mode` (`display: flex; flex-wrap: wrap`). At
  894px its height goes from 42 to 90 (one 42px row plus a 6px gap); `#nav_header` grows by the same 48px.
- CONFIRMED: outside Speak Mode nothing measures the toolbar. The `#inner_header` ResizeObserver
  (`controllers/board/index.js` `_setupSpeakBarObserver` / `_updateFromSpeakBarResize`) runs only in
  Speak Mode, and `_watchSpeakMode` zeroes `extra_header_height` and removes `--speak-bar-extra` when
  Speak Mode ends.
- CONFIRMED: the Basic page reserves a fixed top in both places that place the board. CSS:
  `#within_ember.board-alt-view #content` pads `58px + --safe-top + --speak-bar-extra` (`app.scss`,
  ~9202), 64px at 1200px and below. JS: `computeHeight` reserves `header_height (70) + 5 + safe_top +
  extra_header_height` (`controllers/board/index.js`, ~566-578). Both already add the extra term; outside
  Speak Mode it is always 0.
- CONFIRMED: the 1200px rule is an earlier fixed-size attempt at this same problem (its comment: "so the
  board grid doesn't sit under the header action buttons that wrap/stack on smaller screens"). It moves
  the board down 6px in CSS but the JS height does not follow, which is the 6 of the 7px that run past the
  bottom of the window at 1200px and below (the other 1px is the same at every width and is left alone).
- CONFIRMED: `#sidebar` and `#sidebar_tease` add `--speak-bar-extra` to their top margin, and
  `computeHeight` sizes the sidebar from the same `topHeight`, so publishing the extra moves them with
  the board.

## Fix

- Measure the wrap outside Speak Mode on the Basic page and feed it into the existing `extra_header_height`
  / `--speak-bar-extra` path that CSS and `computeHeight` already read. The wrap is `#normal_mode`'s height
  minus its tallest child (`utils/toolbar_wrap.js`), so it is 0 for one row whatever the button size.
- The same `#inner_header` ResizeObserver runs in both modes; a mode change re-creates it. Leaving the
  Basic page clears the measurement (`resetController`), since the controller outlives the route and the
  variable is on `:root`.
- Remove the 1200px fixed bump; the measurement replaces it.
- Speak Mode's measurement is unchanged.

## Verification

(filled in below as it runs)
