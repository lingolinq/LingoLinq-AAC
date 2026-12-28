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
