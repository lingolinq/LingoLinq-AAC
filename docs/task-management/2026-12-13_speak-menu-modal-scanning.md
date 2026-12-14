# 2026-12-13: switch scanning stops inside the speak-menu Big Button and GIF modals

Audit row: LL-a0ec88c9c7 (Q4 compliance audit, 2026-12-10; the row lives in the private
compliance-records repo, not in `audit-reports/FINDINGS.json`).

## Symptom

A switch-scanning user opens Speak Options, picks "Big Button" (or swipes south on Repeat,
or picks the GIF tile). The modal opens and the scanner stops. Nothing in the modal is
highlighted, so the user cannot select Speak, Flip, Wait, Close or a GIF, and is stuck
until someone else taps the screen.

## Diagnosis (verified)

- `utils/modal.js#open` (component path, about line 123) and `services/modal.js#open`
  (about line 114) both call `scanner.stop()` on every modal open, then restart the scanner
  only when `scannable_targets()` is non-empty AND `options.scannable` is truthy.
- Both modals' markup already passes the target half: `components/big-button.hbs` wraps its
  controls in `.modal_targets` with `.btn` classes, and `components/gif.hbs` puts
  `.modal_targets` on its wrap. So `scannable_targets()` finds targets.
- The open calls in `components/speak-menu.js` pass no `scannable` flag:
  `menu_repeat_button` swipe south and `menu_repeat_text` open `modals/big-button` with only
  `{ text, text_only }`; `menu_repeat_gif` opens `modals/gif` with no options at all.
- Every sibling the same menu opens (`share-utterance`, `modals/phrases`, `modals/inbox`,
  `modals/repairs`) passes `scannable: true`. LEARNINGS.md already records the rule: modal
  scanning needs both `.modal_targets .btn` markup AND `{ scannable: true }`.

Root cause: the three speak-menu call sites omit `scannable: true`.

## Same root cause elsewhere (in scope per Rule #0 item 16)

- `components/share-utterance.js` "Button" tile opens `modals/big-button` without
  `scannable`. Share Text is itself opened scannable from Speak Options, so a switch user
  reaches Big Button through it and hits the same dead stop.
- `utils/button.js` `:gif-search` and `:gif-lucky` board-button actions open `modals/gif`
  without `scannable`.
- `controllers/speak-menu.js` has the same calls but is an orphaned legacy controller
  (`speak-menu` is in `modal-container.js#convertedModals`, rendered by the component), so it
  is left alone per `app/frontend/CLAUDE.md`.

## Deliberately not changed

- `inactivity_timeout` is not added. The siblings pass it, but it auto-closes the modal,
  which is a behaviour change for Big Button (shown to a listener) and outside this row.

## Fix

Add `scannable: true` to the options at each live call site above. No markup change.

## Tests

`tests/unit/components/speak-menu-modal-scannable-test.js` drives `button_event` on the
speak-menu component and the share-utterance / button-action openers with `modalUtil.open`
stubbed, and asserts each open carries `scannable: true`. Written red before the fix.

## Status

- Red: 5 of 5 new tests failed before the fix (each "opened once" check passed, each
  `scannable` check failed). Green: 5 of 5 pass after it.
- Related filters (gif, big-button, share, speak-menu, scanner, modal) pass with no failures.
- ESLint todo gate: no new findings.
- Not done here: a real switch-scanning walkthrough on a device. Asked for in the PR.
