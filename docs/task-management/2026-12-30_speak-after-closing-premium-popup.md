# Speak Mode opens after the premium pop-up is closed

Follow-up to #1691. Scot, 2026-12-30: "Open small pr for popup fix". The pop-up stays; closing it has to
let the person speak.

## Facts (develop at 3b38c9284)

- (a) READ, CONFIRMED: `toggle_mode` (`app/frontend/app/services/app-state.js:1817-1820`) and
  `home_in_speak_mode` (`:1955-1958`) open `premium-required` and continue in a plain `function()`, where
  `this` is undefined. The callback throws, so Speak Mode never opens.
- (b) SHAPES, CONFIRMED: what the pop-up's promise settles with, by how it goes away:
  - X or Okay: `true` (`components/premium-required.js` `close`, `cancel_on_close` is unset here).
  - Backdrop and Escape: nothing, the dialog is `uncloseable` (`components/modal-dialog.js:108,207,219`).
  - Its links to the subscription page, or any other navigation: `undefined`
    (`global_transition`, `services/app-state.js:749`, calls `modal.close()`).
  - Another pop-up takes its place: `{replaced: true}` (`utils/modal.js:138`).
  Only `true` means the person chose to go on.
- (c) SECOND POP-UP, CONFIRMED: `home_in_speak_mode` ends by navigating and then calling
  `toggle_mode('speak', ...)` without `reminded` (`:2030`), so `toggle_mode` opens the same pop-up again.
  Fixing `this` alone would show it twice.

## Options

1. Continue only on `true`, through one shared method, and tell `toggle_mode` the reminder is done (chosen).
2. Arrow functions alone. Rejected: Speak Mode would also open when someone follows the pop-up's link to
   the subscription page, and the pop-up would appear twice from the home page.
3. Remove the pop-up. Rejected: Scot chose to keep it.

The shared method goes at the end of the service so the line-anchored lint baseline does not move.

## Tests

`app/frontend/tests/unit/services/app-state-premium-reminder-test.js`, using the real modal code.
Mutations that must turn it red: restore the old callbacks; accept any result; drop `reminded: true`.

## Follow-up, not in this change

The pop-up tells free supporters they have limited access to "this feature"
(`components/premium-required.hbs:23,25`), which is no longer true of Speak Mode. New wording needs Scot's
OK and 19 translations.

One effect of `reminded: true`: a free supporter who jumps to a communicator's board to model for them no longer
gets the pop-up from `toggle_mode`. `home_in_speak_mode` still shows it when that communicator is expired.

## Red-team review, round 1 (head a608defb8): one High, fixed

A free supporter on Basic view who chose "model for" a communicator without jumping got the pop-up from
`toggle_mode`, while `set_speak_mode_user` went on to store the communicator's home board. Okay then re-ran
`toggle_mode` and put the supporter's home board back. Before this branch the callback threw, so Speak Mode
never opened there at all.

Fix: that branch now passes `reminded: true` through `toggle_speak_mode`, as its two sibling branches already
do without a jump, so entry finishes before the communicator's home is stored. Test: `set_speak_mode_user for
a free supporter` in `tests/utils/app_state-test.js`; it goes red when `reminded` is dropped.

Follow-up, Low: if someone's copy of a trial board lands while the pop-up is open, that session's Home stays on
the original board (`utils/home_copy_follow.js:77-83`).

## Merge with #1720 (2027-01-02)

#1720 ("Speak as" and "Model for" end when Speak Mode ends) went into develop first. Both PRs add methods before
`open_visual_scene` in `app-state.js`; both sets are kept, with no other change. #1720 covers the wrong-person bug from
Traci's second review here, including leaving the pop-up by its link.
