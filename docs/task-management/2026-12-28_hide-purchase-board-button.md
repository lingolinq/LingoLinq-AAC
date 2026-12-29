# 2026-12-28: hide the board header's "Purchase Board" button

Follow-up 3 of three from PR #1631's body (handoff `~/lingolinq-handoff/2026-12-22-three-followups/HANDOFF.md`).
Branch `traci/fix/hide-purchase-board-button` from develop df3e7fca6.

## Decision (Traci, 2026-12-28)
Hide the button. LingoLinq does not sell boards, so there is nothing for it to open.

## Facts (CONFIRMED at df3e7fca6)
- `templates/application.hbs:531-534` shows "Purchase Board" when the user cannot edit the board and
  `board.model.for_sale` (`models/board.js:1278`: protected, with a `cost` or `root_board` in `protected_settings`).
- No `purchase_board` action exists anywhere (git grep); it never had one since CoughDrop added it in 2016.
- Dev, 2026-12-28 (throwaway account, public `lingolinq/quick-core-60` marked for sale in the browser only): the
  button shows; a click logs `Uncaught Error: Nothing handled the action 'purchase_board'` and nothing else happens.
  Screenshot: `~/lingolinq-handoff/2026-12-28-purchase-board-shot/1-button.png`.
- A board for sale is treated as not copyable elsewhere: `controllers/application.js:660`
  (`can_edit_from_speak_mode`) and `controllers/user/board-detail.js:4762`, `:4774`, `:7489`. So hiding the button
  must not fall through to the `{{else}}` branch, which shows "Edit Board" (opens the copy flow).
- `.lint-todo` pins `application.hbs` rows to line numbers below the block (721, 849), so the edit is line-neutral.

## Plan
- Replace the button with a template comment in the same branch, so a for-sale board shows no button.
- Keep `templates/purchase-board.hbs` and the `purchase_board` translation (retiring = close the access point).
- Test: the classic board header does not render under Mirage (see `tests/acceptance/board-detail-global-header-test.js`
  and the 2026-12-19 lesson on the Basic header), so no automated test; check on dev after merge with the same
  browser-only for-sale marking: no "Purchase Board", no "Edit Board", and an editable board still shows "Edit Board".

## Progress
- `templates/application.hbs:531-534`: the button is replaced by a template comment in the same `for_sale` branch
  (3 lines out, 3 in, so the `.lint-todo` rows below stay put). `ember-template-lint` on the file: clean.
- Test build (`ember build --environment test`): passes; "Purchase Board" is left only in the kept, unrendered
  `templates/purchase-board.hbs`.
- No automated test (see Plan). Dev check after merge.
