# 2026-12-06 Create-board preview: say when an image is being found

Branch `traci/fix/board-image-finding-indicator` from `develop` `b58bf1c12`. Found by Traci during the
lingolinq_mobile PR #11 device test (iPhone 18 Pro Max, staging): a word dictated with speech
recognition on Create a New Board showed a blank square until its image arrived, which reads as an image
that failed to load. Requested: a loading indicator such as "Finding best match image". Built here, not in
PR #11, because the create-board screen lives in this repo (lingolinq_mobile only packages it).

## Cause

- `create-board-new.js` looks up a symbol for each new label (`_request_label_images` debounce 700ms, then
  `_lookup_label_images`, one `/api/v1/search/symbols` request per word). Until a result is cached in
  `_label_images`, the tile shows the plain placeholder square. Only a dragged-in image had a spinner
  (`uploading`, `_set_label_uploading`).

## Change

- `create-board-new.js`: `_image_lookup_waiting` (set when the debounce is scheduled) and
  `_image_lookups_running` (counted up when a lookup starts, down in `finally` however it settles).
  `preview_grid` cells carry `finding` when the label has no `_label_images` entry and either is set.
  The old `_lookup_label_images` is renamed `_lookup_label_images_uncounted`; the counting wrapper keeps
  the old name at the end of the component, so every caller (debounce, Save, language switch) is counted.
  Placed so no `.eslint-todo` row shifts (lint gate: new=0).
- `create-board-new.hbs`: a `cell.finding` branch in the image slot with a small spinner and
  "Finding image..." (`finding_image`, added to `public/locales/en.json`). Plain text, no live region.
- `app.scss`: `.md-board-detail-symbol-card__image--finding` and its spinner and text, after the
  placeholder rule; the spinner stops under `prefers-reduced-motion`; at 640px and below the text is
  visually hidden (kept for screen readers) and the spinner shows alone.

## Verified

- New test in `tests/components/create-board-new-test.js` ("finding an image"): finding while the search
  waits and runs; cleared when the image is found and when the search fails. Red with the component change
  reverted, green with it.
- All create-board tests: 139 of 139 pass. `npm run lint:js:ci`: no new findings. Template lint clean.
- Browser (local dev server, searches held open): a 30-word preview at 375px shows a spinner on every
  imageless tile; at 820px and 1280px the spinner and "Finding image..." fit inside the tile.

## Not verified

- The tile clearing in the browser: the local dev proxy dropped every symbol search ("socket hang up" to
  Rails on 5093; Rails never received them), so no search finished locally. Clearing is covered by the test.
  Whether a search that never settles can occur on staging was not checked; there the image arrived.
- Not seen on a device; Basic mode not checked.
- No screen-reader test.

## Local adversarial review (2026-12-06)

Two read-only `adversary-local` reviewers (logic and test; template, styles and i18n). This is the local
substitute, not the canonical `/adversary-review`. Each finding checked before acting:

- Fixed, CONFIRMED: the 11px text in `$brand-blue-grey` (#7693B9) was about 3.2:1 on white and 2.9:1 on
  the yellow fill; now `$la-navy`, about 11.5:1 on the yellow fill.
- Fixed, CONFIRMED: `role="status"` on every tile. The tile loop (`{{#each row}}`, no key) rebuilds every
  tile on each `preview_grid` recompute, so a 24-word paste could repeat the line many times. Removed;
  the text is plain content.
- Fixed, CONFIRMED by screenshot: in a 6-column preview at 375px the first wording clipped to
  "indin best nage", and at 820px its third line was cut. Wording shortened to "Finding image...", the
  spacing tightened, and the text hidden visually at 640px and below.
- Fixed, CONFIRMED: the spinner ignored `prefers-reduced-motion`; now stops, as `md-board-detail-error__spinner` does.
- Recorded, not changed: up to two extra `preview_grid` recomputes per lookup (bounded; the grid
  already recomputes per batch result). Offline, tiles say "Finding image..." until each search times out
  (45s per batch), then show the square; that wording is accurate. A synchronous throw before the first
  promise would leave the count up; not reachable today (both calls return RSVP promises).
- The labels hidden under the delete buttons on narrow phone tiles look the same with and without this
  change; not caused by it.

## Codex review on #1491 (2026-12-07)

Both P2 findings checked against the code and fixed:

- CONFIRMED: with the Black symbol background, `.symbol_background_black .md-board-detail-symbol-card` forces
  the card to `#000`, so the navy spinner and text were nearly invisible. The finding text joins the existing
  black-mode label rule (white at 0.9), and the spinner gets white borders in a rule next to it. Seen in the
  browser at 820px: card `rgb(0,0,0)`, text and spinner `rgba(255,255,255,0.9)`.
- CONFIRMED: a search that failed once is retried on the next lookup (`create-board-new.js`
  `_lookup_label_images_with_english`, `tries < 2`), and its tile showed the square during the retry because
  `finding` required no `_label_images` entry. `finding` now also covers a failed entry with one try. New test
  "shows finding while a failed search is retried": red before, green after. A Save lookup (`skip_failed`)
  does not retry, so during a Save the once-failed tile says "Finding image..." until that lookup ends.
- Create-board tests: 140 of 140. Lint gate new=0; template lint clean.

## Canonical /adversary-review on #1491 at 821dd12d9 (2026-12-07)

`REVIEWED=PR lingolinq/LingoLinq-AAC#1491 at 821dd12d985e9d614d81d76c6a3ddc5a683b5fb6` (PII preflight exit 0).
Verdict: ship with follow-ups; none blocking. Each follow-up checked, then fixed:

- CONFIRMED: every label change set `_image_lookup_waiting` and later cleared it, and every lookup moved the
  running count, even with nothing to search, so removing or reordering a tile rebuilt the whole preview
  grid (no `{{#each}}` key) about 700ms later. One shared check, `_label_needs_image_search`, now decides
  whether a label still needs a search; the lookup, the `finding` predicate, and both flags use it, and neither
  flag moves when nothing needs a search. New test "does not set the finding flags when no label needs a
  search": red without the change, green with it.
- CONFIRMED: under `prefers-reduced-motion` the stopped spinner faded its arc to 20% navy, and on a phone
  (text hidden) the tile read as blank again. The arc now stays navy; only the animation stops.
- CONFIRMED in the browser: a 12-column preview at 820px clipped the text to "inding nage.". The text is now
  hidden by the tile's width (`container-type: inline-size` on the slot, `@container (max-width: 55px)`,
  `aac-sr-only`), not the screen's; the 640px rule stays only for browsers without container queries.
  Measured: hidden at 820px x 12 and 8 columns and at 375px x 6; shown unclipped at 820px x 6, 1024px x 7,
  1280px x 6 and 8; no vertical overflow with 10 to 12 rows.
- Create-board tests: 141 of 141. Lint gate new=0; template lint clean.

## Canonical /review-pr on #1491 at f5fde05d2 (2026-12-07)

`REVIEWED=PR lingolinq/LingoLinq-AAC#1491 at f5fde05d27a824227461b65ab0eaf519288c687f` (PII preflight exit 0).
Verdict: approve with follow-ups; none blocking. Each checked:

- Fixed, CONFIRMED by structure: the fallback for browsers without container queries sat inside the 640px
  block, so an older iPad above 640px would clip the text again. The fallback is now at every width: those
  browsers get the spinner alone. Not tested on an old Safari; Chromium measurements unchanged (hidden at
  820px x 12 and 375px x 6, shown at 820px x 6).
- Recorded, not changed: during Save (`skip_failed`) a once-failed tile says "Finding image..." though Save
  does not retry it (noted above; lasts one lookup).
- REFUTED: `_image_lookup_waiting` sticking after a cancel elsewhere. The only other cancel of
  `_label_images_debounce` is in `_ensure_label_images_before_save`, which always calls the wrapper.
- REFUTED: high contrast. No `.high_contrast` rule changes the card background (only folder placeholders),
  so the navy text holds; high contrast on the Black background is covered by the black-mode rules.
- REFUTED: `key="finding_image"` quoting. All 189 `key=` attributes in `create-board-new.hbs` use double quotes.
