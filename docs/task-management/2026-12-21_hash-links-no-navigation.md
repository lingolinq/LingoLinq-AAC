# 2026-12-21: `href="#"` links no longer follow "#"

Branch: `traci/fix/hash-links-no-navigation` (from develop a46037c7c).

## Problem

Since #625 (2026-07-17) replaced `{{action}}` with hand-rolled `ctrlAction` helpers, the
application controller's `ctrlAction` (`app/frontend/app/controllers/application.js`) pops the
event but never calls `preventDefault()`. On an `<a href="#">` the browser then follows "#".
After the first popstate of a page load, Ember's HistoryLocation answers each later one with
`router.handleURL(...)`, which aborts a page change the click started. Touch and dwell clicks are
synthetic MouseEvents and fire that popstate before the transition finishes, so they
hit it every time. Seen on dev: Exit Boards after two earlier `#` clicks stays on the board.
#1603 fixed four links with `ctrlActionPrevent`; 88 `ctrlAction` links in `application.hbs`
remain.

## Inventory (develop a46037c7c)

Investigation notes: `~/lingolinq-handoff/2026-12-19-hash-links/FINDINGS.md`.

| Group | Links | Already blocks "#" |
|---|---|---|
| `application.hbs` `ctrlAction` | 88 | no (this PR) |
| `components/page-footer` Support, Language | 4 | no (this PR) |
| `templates/index.hbs` `hide_login` | 1 | no (this PR) |
| `components/user-select` Loading row (no handler) | 1 | no (this PR) |
| `components/user-select` Error row | 1 | never renders: `this.exta_users.errors` typo (follow-up) |
| `copy-just-this-board` (delegates to `copy-board.js:53`) | 11 | yes (corrected: the 12-19 notes said no) |
| `recursive-board` (handler from `board-hierarchy.js:13`) | 1 | yes (corrected) |
| other components' own helpers, navbar, Bootstrap toggles | ~245 | yes |

## Proof on dev (simulated fix, 12-19)

Exit Boards after two `#` clicks: without the fix, touch, 3 of 3 aborted; blocking "#" on
`a[href="#"]`, touch 3 of 3 and mouse 2 of 2 reached home.

## Plan

One helper, `app/frontend/app/utils/hash-link.js` `stopHashLinkNavigation(evt)`: prevents the default only for a
`click` whose `currentTarget` is an `<a href="#">`. Called from the application controller's `ctrlAction` (same
line as `args.pop()`, so the `.eslint-todo` line anchors hold), the footer's Support and Language handlers, the
index `hide_login` handler, and the user picker's Loading row.

Rejected: a document-level capture listener on every `a[href="#"]` (broad and hidden; touches links that already
handle it); replacing the links with buttons (markup and styling churn across ~95 links).

Plan review (adversary, 12-21), all taken:
- Act on `click` only, with a test that a key press keeps its default (a future keydown on such a link would
  otherwise stop Tab and typing, the BoundSelect lesson).
- The footer's Support and Language links threw on `this.get` under `{{on}}` since #625, so they did nothing.
  Unreachable today: `app/styles/app.scss:611-617` hides `.page-footer` on every page that has a header (both
  header variants), so no user sees these links and a dev check cannot test them. With the fix they would work: Support changes page from the app shell (`controllers/application.js:286`) and opens the support
  dialog on the landing page (`components/landing-alt-page.js:19`); Language opens the locale picker in both.
- The installed app uses hash URLs, where following "#" sends the user to the index page. The dev proof covered
  browser URLs only.
- Scanning sends a CustomEvent click, which does not follow links: not part of this bug.
- Error row of the user picker never renders (typo), so it gets no handler.
- Follow-ups: `components/setup/voice.hbs:24` and `components/setup/access.hbs:9-17` call `this.ctrlAction`, but
  their components are empty; `purchase_board` (application.hbs) has no handler anywhere.

## Log

- Red run (before the fix): 6 of 8 failed for the expected reason; the footer test showed the `this.get` error.
  Two test setups were wrong (footer landing-page links need `index_or_landing_view`, picker rows need
  `@buttons`) and were corrected before the fix (d33ea1f51).
- Green run (ce5a571e2): all 12 new tests pass (4 util, 4 application controller, 1 index, 2 footer, 1 picker); existing filters pass (Controller | application 62, Controller |
  index 8, landing 109, Speak Mode sidebar 5). The `lint:js:ci` gate shows only the 10 known main-checkout
  artifacts (copy-board, device-settings, import-from-json-bundle), none in touched files.
- Test harness corrections on the way (no assertion changed): the footer and picker tests swapped in a stand-in
  app-state, and `click()`'s mousedown/mouseup reached raw_events, which needs the real one. A first attempt
  pointing `buttonTracker.appState` at the stand-in was wrong (raw_events then read `board_virtual_dom`) and was
  reverted (13e083602); the tests now fire only the click (ce5a571e2).
- Open: timing-strict (`--query timingStrict=1`) fails `Unit | Utility | hash-link: a key press ... keeps its
  default`: its keydown bubbles to a document listener that reads an earlier test's destroyed app-state
  (leak check). Proposed fix (corrected by the fix review): move the observer from `window` to the test's own container, where
  it records `defaultPrevented`, prevents a click's default (so the runner never follows `/about`) and stops
  propagation. Stopping the events before `window` while the observer stays there would leave `seen` null and
  let the runner navigate. Stopped here under
  Rule #0 item 13 (third test-harness slip) to check in. Still to do after that: mutant runs and a
  timing-strict re-run of all 12 new tests.
- Fix review (adversary, 12-21, at c18589e87): app code sound; conditions are the timing-strict fix above,
  timing-strict on all 12 tests, and the two log corrections (footer unreachable, test count), now made.
- Timing-strict fix (8f83c8566): all 12 new tests pass with `--query timingStrict=1` and without it, no
  `[late-read]` lines.
- Mutants (one build, undone with `git checkout HEAD -- app/frontend/app`, tree clean after): the four call
  sites reverted to develop and the util's click-only check removed. Red: application controller 2, index 1,
  footer 2, picker 1, util key press 1. Green as expected: the 4 tests that check what must NOT be prevented, and
  the util's click test (no mutant touched the util's prevent path; the call-site mutants cover it).
- Findings-and-fixes review (adversary, 12-21, at f0acd094c): handling of every earlier finding confirmed. Fixed:
  the stale "scanning" in a test comment, the mutant entry above, the lessons entry. For the PR body: in the
  installed app an empty hash routes to '/' (ember-source hash-location.js), so before this fix such a click away
  from the index page sent the app to the index page; not checked on a device. Footer: no visible change today.
  Follow-up: fixing the `exta_users` typo makes the Error row render, which then needs `this.stopHashLink` too.
