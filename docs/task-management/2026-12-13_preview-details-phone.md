# 2026-12-13: Board preview details run off the right edge on phones (staging P16)

Branch: `traci/fix/preview-details-phone` (local only). Source: staging checks 2026-12-11, PROBLEMS.md P16
(#1483 row: "PASS except preview details").

## Symptom (CONFIRMED on staging, WebKit and Chromium emulation, 390x664 and 320x568)

In the picker's Board Preview, `.col-sm-4.md-board-preview__info` is 1054 px wide inside the 364 px
`.row.md-board-preview` (display:flex). The description, the details values (`dd`) and the modal body
scroll sideways (body scrollWidth 1068 vs 390).

## Facts

1. CONFIRMED (staging DOM probe, iPhone 13 WebKit, board `lingolinq/quick-core-40`): the info column's
   only wide child is `.md-board-preview__description`, min-content 1024 px. The heading's min-content is
   60 px and the `dl`'s 135 px. The description text holds one unbreakable token, a Dropbox URL in
   parentheses, about 994 px wide; `white-space: pre-line` breaks only at spaces.
2. CONFIRMED `app/frontend/app/styles/app.scss:80628`: `.md-board-details-modal__body .md-board-preview`
   is `display:flex; flex-wrap:wrap`. CONFIRMED (computed style on staging): the info column is a flex
   item with `flex: 0 1 auto` and `min-width: auto`.
3. CONFIRMED (Bootstrap 3): `.col-sm-4` gets a width only at `min-width: 768px`. Below that the info
   column has `width: auto`, so its flex base size is its max-content width, and the flex item's
   automatic minimum (`min-width: auto`) is its min-content width. A flex item cannot shrink below that,
   so the column is as wide as the URL: 994 + 28 padding + 2 border + 30 column padding = 1054.
4. CONFIRMED (same probe): at 768 px and above the column has `width: 33.33%`; the automatic minimum is
   then the smaller of that width and the min-content, so it does not overflow there. The URL scrolls
   inside the description box (`overflow: auto`, `app.scss:80789`), as designed.
5. CONFIRMED (`git log -L` on `app.scss:80619-80633`): the flex row and `.md-board-preview__info` date
   from #625 (2026-07-17). #1483 changed the info column's class from `col-sm-8 col-sm-offset-2` (at
   `window.outerWidth <= 800`) to always `col-sm-4` and made the canvas render on phones; neither class
   has a width below 768 px. So the overflow is older than #1483 and depends on the board: only a
   description with a long unbreakable token triggers it. ASSUMED (not run at the old commit): the same
   board overflowed before #1483.
6. CONFIRMED (local harness, compiled CSS from a develop build, real template markup with the staging
   description): reproduces 1054 px at 390 and 320 in Chromium and WebKit; no overflow at 768, 1024, 1280.

## Fix

Edit the governing rule in place: `.md-board-preview__info` gets `min-width: 0`, so the flex item can
shrink to the row and the description box's own `overflow: auto` takes the long token, which is what the
desktop layout already does. Text sizes unchanged. Rejected: `overflow-wrap: anywhere` on the
description text (would also change desktop rendering, and the archive lesson on identifiers prefers not
to break at arbitrary characters).

## Verification

See the results section below, filled in after the build.
