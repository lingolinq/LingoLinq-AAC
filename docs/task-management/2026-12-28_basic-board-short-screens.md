# Basic board on a sideways phone: header, notch corners, picture-only buttons

Branch `traci/fix/basic-board-short-screens`, from `origin/develop` 23a440a3e. Found while testing
mobile issue #5 on an iPhone 18 Pro Max held sideways (956x440 CSS px, notch insets about 62px a side).

## What Traci saw

1. In Basic view (board-alt), normal mode, the header took three rows and about a third of the height.
2. White corners at the top left and right, beside the notch, above the dark page.
3. Buttons with a picture and no word showed the picture as a sliver at one edge.

## Causes (verified in Playwright WebKit at 956x440 with `--safe-left/right: 62px` injected)

1. **Header.** The width stages that turn Edit Board, Like, Share, More and Speak Mode icon-only
   (`app.scss`, 950/850/768px, 2026-09-22) are viewport-width media queries. The notch padding on
   `#within_ember.board-alt-view > header` takes 124px of that width, so at 956px nothing sheds and
   More wraps. Measured `#inner_header` 135px tall, two button rows plus the board name.
2. **Corners.** `header.new_index` (`_header_sizing.scss:1`) gives every page header a white fill and
   a #eee bottom rule. The Basic board pads that header for the notch, and the dark bar
   (`#inner_header`) sits inside the padding, so the header's own white showed beside it.
   The padding cannot move to `#inner_header`: `controllers/board/index.js` sizes the grid from
   `$("header").width()` on iOS, which is the header's content box.
3. **Picture-only buttons.** `--ll-symbol-band` reserves the label's height on every button. Only
   `.board.text_none` set it to 0, so a blank or hidden label still reserved it. On a ~35px button
   that left the picture a few pixels.

## Changes (styles only, `app/frontend/app/styles/app.scss`)

- Short screens (`max-height: 500px`) drop each header icon while its word shows: each icon rule
  pairs that query with its own word's width stage, so a button already icon-only keeps its icon and
  none goes blank. Exit Boards keeps its icon. The Like heart is kept too: it fills when liked, so it
  is state (Traci asked for icons off except Exit Boards; flagged to her).
- `#within_ember.board-alt-view > header` is transparent with a transparent bottom rule, so
  `#content` shows beside the notch.
- `--ll-symbol-band: 0` also for `a.button:has(span.button-label:empty)` and for a hidden label
  (`.hide-label`, same conditions as the rule that hides it).

## Verified

| Size (notch) | Before: header / rows / button / picture | After |
|---|---|---|
| 956x440 (62) | 135 / 2 / 65 / 40 | 87 / 1 / 77 / 47 |
| 874x402 (62) | 135 / 2 / 56 / 31 | 87 / 1 / 68 / 43 |
| 852x393 (59), "Set as Home" | not measured | 93 / 1 |
| 667x375, 1280x800, 390x844 | unchanged | unchanged |

- Blank-label buttons at 956x440: picture 73px of a 77px button (before 40 of 65).
- No button rendered with neither word nor icon at any size.
- `ember test --filter "/safe_area|side insets on the Basic board|board-alt|Basic/"`: 70 pass, 0 fail.

## Not verified

- On the phone itself: the test app loads packaged production assets, not this branch.
- Speak mode on a sideways phone (the header fix applies to it too; not measured).

## Seen, not changed

- A stray "om" shows left of the board name, from the hidden logo heading (`h1.with_board.sr-only`
  with `.nav-header__brand` at x=-10). Present on develop too.
- The keyboard add-on (`@capacitor/keyboard` 8.0.6, `Keyboard.m:188`) hides iOS's Done bar, so a
  multi-line box has no Done key. Tapping outside closes the keyboard; Traci chose to leave it.

## Review (2026-12-29)

Senior-dev pass (`/review-pr`, REVIEWED=range origin/develop (4ba1f103) ... db18e1ca) and a local
red-team pass. No Critical or High. Each finding was checked before acting:

- Fixed: the picture rule joined `.board.text_none a.button` with two `:has()` selectors in one list;
  a browser without `:has()` (iOS before 15.4) drops the whole list, labels-off case included. Split
  into two rules.
- Fixed, then corrected: the five icon rules' `!important` was dropped (Rule #0 item 7) where the
  icon's own `display: block` has none (Speak, Home, Edit Board). Share and More's own rules carry
  `!important`, so a plain `display: none` lost to them; theirs is kept. Measured at 956x440: Speak
  Mode, Edit Board, Share and More show the word only; Like keeps its heart.
- Refuted: "the transparent header shows through in speak or edit mode". `#inner_header` covers the
  header's full width and height in normal mode (956x70 inside 956x87) and speak mode (95/95), at
  956x440 and 1280x800; speak mode's header was already transparent.
- Not changed, pre-existing: a hide-label button in edit mode still reserves the label band (that
  template omits the span); a label of only spaces is not `:empty`; `:has()` style-recalc cost on
  large boards is unmeasured. The header's own faint drop shadow stays under the transparent corners
  (PLAUSIBLE, cosmetic).

## Second red-team round (2026-12-30, local substitute)

Local `/adversary-review-local` at head `aaf4823ac`. The canonical `/adversary-review` did not run here. No Critical, High or Medium. Both `aaf4823ac` fixes re-checked and hold; every icon rule wins its cascade and pairs with its word's width stage. Verified by hand:

- CONFIRMED, Low: the comment at app.scss:59664 says laptops never match `(max-height: 500px)`, but a short or zoomed desktop window does (each button keeps its word, so the result is acceptable). Fix the comment.
- CONFIRMED, process note: `#within_ember.board-alt-view > header` (app.scss:1294) is a scoped new rule over `header.new_index`; the shared rule cannot be edited without changing every page's header.
- PRE-EXISTING (not worsened): icon-only header buttons at 950/850/768px and narrower (Edit Board, Share, Speak Mode) have no accessible name. Worth its own fix.

### Fix for the second round (red-teamed first, 2026-12-30)

- The `$basic-short-screen` comment now says what matches: a sideways phone, a small tablet held sideways in a browser, a zoomed or devtools-docked desktop window, and an upright phone, where only Set as Home changes and keeps its word. No code change: a width or orientation guard would also drop the sideways phones this is for.
- Refuted: the header's `#eee` bottom line being visible before. Measured on the Basic board at 1280x800 and 956x440: the header's bottom border is 0px wide there and `#inner_header` covers the header box exactly (0 to 95px).
