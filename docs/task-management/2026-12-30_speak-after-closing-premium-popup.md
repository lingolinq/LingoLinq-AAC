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
