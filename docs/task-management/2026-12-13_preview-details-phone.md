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

- CONFIRMED: one test build (`ember build --environment test`); the compiled `.md-board-preview__info`
  rule carries `min-width: 0`.
- CONFIRMED (scripted Playwright page: compiled CSS from the build, the component's markup and the staging
  description with the long URL; Chromium and WebKit). Before (CSS from a develop build): info 1054 px at
  390 and 320, body scrollWidth 1067/1068. After: info 364 px at 390 and 294 at 320, body scrollWidth equals
  the viewport, `dd` values inside the screen; the description box scrolls the URL inside itself
  (scrollWidth 1022, clientWidth 332). At 768, 1024 and 1280 every measured box (info, canvas column,
  first `dd`, row) has the same left and width before and after.
- Not run: the real app at a phone width (needs a local Rails backend with this board). No QUnit rendering
  test added: the test browser is 1440 px wide, so `col-sm-4` has its 33.33% width there and the overflow
  cannot happen; a test would pass before the fix.
- Existing tests: `--filter "/board-preview/i"` 5/5 pass (unit tests of the component's logic).
- Lint: `npm run -s lint:js:ci` OK (new=0). No .hbs or .js changed; the repo's stylelint covers `*.css`
  only and CI does not run it on SCSS.

## Review (adversary, 2026-12-13, reviewed d3702a481): ship, nothing Critical, High or Medium

- A true A/B with the built CSS (one declaration removed), a real `<canvas width="800">`, 7 content cases, Chromium and
  WebKit at 390, 320, 195, 768, 1024, 1280: normal boards unchanged at every width; with the long URL the modal no longer
  scrolls sideways and the description box (`max-height: 190px; overflow: auto`) takes it; tablet and desktop identical.
- The class is used only in `components/board-preview.hbs:2`, always inside the flex row; no other rule on the element.
- REFUTED: the note above that the canvas column is content-sized on phones. That came from a placeholder div in the
  scripted page; with the real canvas the column is the full row width before and after.
- Follow-ups (Low): a long unbroken board name or owner (no break points, e.g. underscores) still makes the modal
  scroll sideways, now only the title (`.md-board-preview__title`, `__byline` have no `overflow-wrap`); the long URL is
  readable only by swiping inside the description box with no scroll cue (a phone-only `overflow-wrap: anywhere` on the
  description text is a design call); no test pins the rule (a one-assert `getComputedStyle` test would). The lesson's
  "QUnit cannot see this" was narrowed to the overflow itself.

