# 2026-12-28: note in the setup route that the wizard steps are kept for reference only

Follow-up 2 of three from PR #1631's body (handoff `~/lingolinq-handoff/2026-12-22-three-followups/HANDOFF.md`).
Branch `traci/docs/setup-steps-reference-note` from develop 268bb0e1c. Comment-only change.

## Decision (Traci, 2026-12-28)
Option (a): leave the code, and record in `app/frontend/app/routes/setup.js` that the wizard steps are kept for
reference only; the wizard will not be revived in its original form.

## Facts (CONFIRMED at 268bb0e1c)
- `routes/setup.js` `beforeModel` sends every `/setup` visit home (`appState.return_to_index()`).
- The only remaining `transitionTo('setup', ...)` (`controllers/application.js`, `setup_go`) runs only when
  `setup_footer` is set, which only `routes/setup.js` `setupController` does, after the redirect.
- No template outside `templates/setup.hbs` renders a `setup/*` step component.
- Seven steps call `this.ctrlAction` in their templates while their JS is an empty `Component.extend({})`:
  `setup/access`, `board_category`, `voice`, `done`, `extra-done`, `logging`, `supervisors`. The setup page passes
  the controller in as `setup`, so the working name is `this.setup.ctrlAction`. Not rendered, so not tested.
- `2026-10-12_remove-setup-wizard.md` planned deleting the wizard; it was never carried out, and the route comment
  still says to check with Traci before deleting.

## Progress
- Edited the route comment in place: "so the flow can be revived or reworked later" is now "for REFERENCE ONLY ...
  see the note at the end of this file", in the same number of lines. The details went in a note at the end of the
  file. Reason: `.eslint-todo` pins the file's existing `ember/no-runloop` finding to line 73, and a first draft that
  added 9 lines above it moved it to line 82, which `npm run lint:js:ci` reported as new. Changing the baseline needs
  Traci's approval, so the edit was made line-neutral above line 73 instead.
- Same comment: `controllers/application.js:1794` was stale (the code is now at 1884), so it now names `setup_go`.
- `lint:js:ci` in the worktree: no finding in `routes/setup.js`; the 18 "new" findings are `no-orphaned-action`
  warnings in untouched files (the known worktree false positive).
- Claims checked: `templates/setup.hbs:67` passes `setup=this`; `controllers/setup.js:803` sets `this.ctrlAction`
  in init; `setup/board_category.hbs:40` already uses `this.setup.ctrlAction`.
