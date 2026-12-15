# The Speak Mode tip opens over the editor on a link straight to it

Date: 2026-12-14. Owner: Traci (decision), written by Claude.

## Ask

Traci: the "Welcome to Speak Mode" tip should show only the very first time someone enters Speak Mode on either
board page, and never again once it has been seen.

## What was already true (code read on develop 3e23d44a8)

- The tip is marked seen as soon as it opens (`components/speak-mode-intro.js:62-68`, `didInsertElement`, the
  `opening` action and `close`), and the mark is saved on the account.
- The server never unsets the mark: `User#process_params` copies a progress key only when it has a value
  (`app/models/user.rb:3446`). So once seen, it does not come back on any device. Support's "Show Speak Mode intro
  again" opens it directly (`controllers/support.js:87-101`).
- It opens only from the speak-mode handler, and only when speak mode is on with a board loaded
  (`services/app-state.js:3263-3274`); board switches do not reopen it (the comment above that block).
- Basic edits on the board page itself after leaving Speak Mode, so the case below is Modern only.

## The bug (reproduced on dev 2026-12-14)

A fresh throwaway account whose first board visit was a direct link to `/<user>/board-detail/vocal-flair-60/edit`:
the tip opened 8.8 s after load over the editor (edit mode on), and the account was marked as having seen it. So the
person never sees it when they really enter Speak Mode. A 50 ms in-page sampler never saw speak mode on: the window is
shorter than that.

## Cause

- `routes/user/board-detail.js:570-574` turns speak mode on (`current_mode = 'speak'`) on every entry to the board
  page, including when the destination is its `edit` child.
- `routes/user/board-detail/edit.js:52-53` turns edit mode on only after `check_for_needing_purchase()` resolves.
- In between, `speak_mode_handlers` runs and opens the tip, and the tip marks itself seen. The modeling intro in the
  same handler (`else if`, shown 4 days after the tip to users with logging on) has the same cause and also marks
  itself seen on mount (`components/modeling-intro.js:33-41`), so it gets the same check (found by the adversarial
  review).

## Options

1. **Guard the tip (chosen).** The handler skips the tip while the route being entered is the editor.
   `global_transition` records the destination (`current_route`, `services/app-state.js:783`) from `routeWillChange`
   (`routes/application.js:110-139`), which runs before any route hook. Touches only the two intros.
   Why the tip then shows on leaving the editor (corrected after the adversarial review): the held-back run still
   records `last_speak_mode = true`, and an edit round-trip keeps it (`app-state.js` "Preserve last_speak_mode"), so
   `resetController` putting 'speak' back would NOT count as a new entry by itself. What makes it one is the step
   before: leaving edit runs `global_transition` -> `toggle_edit_mode` -> `toggle_mode('edit')`, which saves 'default'
   (or a saved `last_mode`); that ends the speak session and resets `last_speak_mode`, and the 'speak' that follows is
   a fresh entry with the board page as the route. Pinned by the round-trip unit test. An exit that skips the
   'default' step (for example a saved `last_mode` of 'speak') shows the tip at the next Speak Mode entry instead:
   late, never lost, because a held-back tip is never marked seen.
2. **Do not turn speak mode on when the destination is the editor.** Fixes every first-entry effect at once, but it
   changes the board page's mode lifecycle: the page would sit in default mode until the purchase check resolves, and
   a refused purchase would strand the person on the board page with speak mode off (the trap in the archived lesson
   "current_mode is the ONE source for speak/edit/default"). Not in scope for a tip fix.

## Tests

- `tests/utils/app_state-test.js`, in `speak_mode_handlers`: the tip does not open while the route being entered is
  `user.board-detail.edit`; the control test opens it on `user.board-detail.index`; the same pair for the modeling
  intro; and the round trip (speak on the editor route, edit, 'default', speak on the board page) opens the tip.
  With the tip check removed, the editor test fails and the control passes; with the modeling check removed, only the
  modeling editor test fails. (An earlier assertion that the account was not marked could not fail with the modal
  stubbed; removed after the review.) The related filter
  (`app_state|speak-mode-intro|speak mode intro|modal opening|modal close button|modeling.intro`): 198 tests, 197 pass,
  1 skip, 0 fail.
- Browser, local stack (Playwright probe, not committed; synthetic users with the tip unseen and no home board):
  1. Modern, link straight to `/<user>/board-detail/<board>/edit`: no tip for 10 s, not marked seen. Cancel: the tip
     shows on the board page; Got It marks it seen.
  2. Modern, a return visit to the board: no tip.
  3. Basic: no tip in browse view; the Speak Mode link shows it; Got It marks it seen; a second entry after a reload
     shows nothing.
  4. Modern, a normal board entry: the tip shows.
  With the check removed in the running build, case 1 fails ("no tip over the editor"); restored, it passes.

## Follow-ups (not in this PR)

- The other first-entry effects in the same handler (the goal notice, the sync reminders on the installed app) can also
  fire on a link straight to the editor. Not reported by anyone; listed only.

## Learnings consulted

- `learnings-archive/LEARNINGS-2026-01_to_2026-09.md`: "current_mode is the ONE source for speak/edit/default" and the
  `to_route != 'user.board-detail.edit'` guard entry. Option 2 was rejected because of the first.
