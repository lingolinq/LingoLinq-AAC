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
- In between, `speak_mode_handlers` runs and opens the tip, and the tip marks itself seen.

## Options

1. **Guard the tip (chosen).** The handler skips the tip while the route being entered is the editor.
   `global_transition` records the destination (`current_route`, `services/app-state.js:783`) from `routeWillChange`
   (`routes/application.js:110-139`), which runs before any route hook. Leaving the editor turns speak mode on again
   (`edit.js` `resetController`) with the board page as the route, so the tip shows at the real first entry.
   Touches only the tip.
2. **Do not turn speak mode on when the destination is the editor.** Fixes every first-entry effect at once, but it
   changes the board page's mode lifecycle: the page would sit in default mode until the purchase check resolves, and
   a refused purchase would strand the person on the board page with speak mode off (the trap in the archived lesson
   "current_mode is the ONE source for speak/edit/default"). Not in scope for a tip fix.

## Tests

- `tests/utils/app_state-test.js`, in `speak_mode_handlers`: the tip does not open while the route being entered is
  `user.board-detail.edit`, and the account is not marked; the control test opens it on `user.board-detail.index`.
  With the check removed, the editor test fails and the control passes. The related filter
  (`app_state|speak-mode-intro|speak mode intro|modal opening|modal close button`): 194 tests, 193 pass, 1 skip, 0 fail.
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
