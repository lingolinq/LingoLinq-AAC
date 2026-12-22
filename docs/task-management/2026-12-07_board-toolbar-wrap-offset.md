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

- Outside Speak Mode on the Basic page, measure the toolbar's wrap and publish it through the existing
  `extra_header_height` / `--speak-bar-extra` path that the `#content` padding, `computeHeight` and the
  sidebar's top margin already read. The wrap is `#normal_mode`'s height minus its tallest child, so it is 0
  for one row whatever the button size (`_updateFromToolbarWrap`, `controllers/board/index.js`).
- The same `#inner_header` ResizeObserver runs in both modes (`_on_header_resize` picks the measurement). It
  starts from the `compute_height` action, which ButtonListener calls once the Basic board's template is in the
  page (and on every resize), and again when Speak Mode ends. Leaving the Basic page clears it
  (`routes/user/board-alt/index.js` `resetController`), since the controller outlives the route and the
  variable is on `:root`, where the generic `#within_ember #content` padding also reads it.
- The fixed 6px bump at 1200px and below is removed; the measurement replaces it.
- Speak Mode's measurement is unchanged. An observer that already exists now re-measures when set up again
  (cheap; the speak update returns early when nothing changed).
- Placement: `controllers/board/index.js` has line-anchored `.eslint-todo` rows. A first version added an
  import and net lines above them and the gate reported 13 "new" (shifted) findings. The final version keeps
  every row in place: the replaced blocks keep their line counts, the measurement is inlined (no import line),
  and the new methods sit below `actions`, as the file's existing note at `modern_view_active` does. The
  baseline was not regenerated.

## Verification

In-app, Playwright against `ember serve` from this worktree (port 8190, Rails 5001), `lingolinq/vocal-flair-60`:

| Window | toolbar bottom | `--speak-bar-extra` | `.board` top | `.board` bottom |
|---|---|---|---|---|
| 1400 x 900 | 86 | unset | 101 | 901 (unchanged) |
| 1150 x 700 | 86 | unset | 101 (was 107) | 701 (was 707) |
| 1024 x 768 | 92 | 6px | 107 | 769 (was 775) |
| 894 x 567 | 134 | 48px | **149** (was 107) | **568** (was 574) |
| 768 x 1024 | 86 | unset | 101 | 1025 (was 1031) |
| 390 x 844 | 81 | unset | 101 | 845 (was 851) |

The first row (questions, people, actions...) is fully visible at 894 x 567 (screenshot checked). The 1px past
the bottom is the same at every width before and after; left alone.

- Live resize 1400 -> 894 -> 1400: the extra goes 0 -> 48px -> 0px and the board follows each time.
- Arriving in-app from the dashboard and from the Modern board page at 894px: extra 48px, board top 149.
- Leaving for the dashboard: `--speak-bar-extra` unset, `#content` padding back to 26px (its pre-visit value).
- Speak Mode at 894 and 1400: identical to develop (header 95, board 161 -> 572 / 905, extra 27px). Back to
  normal mode at 894 the wrap is measured again (48px, board 149).
- Edit mode on the Basic board at 894px: no extra (the toolbar is replaced); board top 81, clear of the edit bar
  (bottom 74). Not measured on develop; the removed bump should put it 6px higher than before.
- QUnit, targeted: `board/index toolbar wrap` (7), `user/board-alt/index header reset` (2), plus the
  neighbouring `speak bar extra`, `side insets`, `sidebar width` and `safe_area` modules: 18 tests, 18 pass.
  Against develop's controller and route: 8 of 9 new tests fail (the 9th, "changing boards keeps it", holds on
  develop too). Mutant (wrap measured as 0): 3 of 7 controller tests fail.
- `npm run lint:js:ci`: OK, no new findings. No template changes. stylelint only covers `*.css` here.

## Not verified

- A real phone or tablet, and the installed app with a non-zero `--safe-top` (the fix adds to the existing
  offset, which already includes it).
- Speak Mode's own 5px overflow at the bottom (board bottom 572 in a 567 window) is the same on develop and
  out of scope.

## Adversary review (e38b54aa7): nothing blocking, two Low, both fixed

- Leaving the Basic page in Speak Mode (a Basic user opening an `obf/` board) cleared the speak bar's
  measurement and the next board jumped for about 200 ms. `resetController` now resets only outside Speak Mode.
- The tests did not cover the lines that turn the fix on. Added: the `compute_height` action followed by a real
  resize, ending Speak Mode, and leaving in Speak Mode.
