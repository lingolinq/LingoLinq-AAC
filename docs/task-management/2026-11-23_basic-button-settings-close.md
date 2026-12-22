# Basic view: button settings would not close in a development build (2026-11-23)

Follow-up from #1354 (Save waits for uploads), where this skipped the Basic recording e2e test.

## Symptom

In Basic view (classic board page), closing a button's settings did nothing in a development build, even with
nothing uploading. The console showed:

> Assertion Failed: You attempted to update `color_key_id` on `<frontend@service:app-state>`, but it had already
> been used previously in the same computation. ... `color_key_id` was first used: While rendering: application,
> (result of a helper) this.swatch_style

followed by "Attempted to rerender, but the Ember application has had an unrecoverable error occur during render"
on every later render: the page stopped drawing. Modern view closes normally. Production builds strip the assertion.

## Lessons consulted

`LEARNINGS-2026-01_to_2026-09.md` has two entries on this assertion (lines 9838 and 11058). Both are a click
handler that runs at render (`(fn …)` against a handler factory). This is a different cause: a teardown hook that
writes tracked state.

## Diagnosis (verified)

- Reproduced with a Playwright run on develop (03a5dacf8): dialog still open, the assertion above.
- Wrapped `editManager.update_color_key_id` in the page to record a stack per call. Two calls on close:
  1. from the component's `close` action through `editManager.change_button`: outside render, fine;
  2. from `components/button-settings.js` `willDestroyElement` (`:309`), then `_runClosing` (`:256`), then
     `update_color_key_id` (`:306`). `willDestroyElement` runs inside the render that removes the dialog.
- Who read it in that render: `templates/application.hbs:841` `style={{this.swatch_style}}`, then
  `controllers/application.js:2132` `swatch_style`, then `:2138` `swatches`, then `services/app-state.js:2920`
  `extra_colored_keys`, which depends on `color_key_id`.
- Writes earlier in `_runClosing` (stashes, model inflections) did not trip the assertion; the color key write is
  the one that does.
- Modern's settings (`controllers/button-settings.js:149` `closing`) are called by `utils/modal.js` close, not from
  a render teardown, so Modern never hit it.

## Fix

`components/button-settings.js:306`: the color key update runs in a microtask
(`Promise.resolve().then(...)`), after the teardown render finishes. Same pattern as `utils/pending_media.js:54`.

Candidates considered:
- `scheduleOnce('afterRender', ...)`: also works (run 1 below), but `ember/no-runloop` flags it as a new lint error.
- `ember-lifeline` `scheduleTask`: cancels tasks when the component is destroyed, and this runs while it is being
  destroyed, so the update would be dropped.
- Moving `_runClosing` out of `willDestroyElement` into the close action: misses the other ways the dialog is torn
  down (route change, another modal replacing it). Larger change for the same result.

The one-line form keeps the file's line count, so the `.eslint-todo` entries for this file stay anchored (no
baseline edit).

## Tests

- New e2e, `e2e/save-waits.spec.js` "button settings close with nothing uploading, and the page keeps drawing", in
  both views. Red on develop first: Modern passed, Basic failed (dialog still open).
- The Basic recording test that #1354 skipped for this reason now runs (skip removed, not weakened).
- Run 1 (afterRender version): 12 passed, 0 skipped. Run 2 (final microtask version, confirmed served): 12 passed, 0 skipped.
- Lint: `lint:js:ci` new=5, identical to develop's own count in this worktree (the 5 are in other files).
- QUnit, targeted: `npx ember test --filter "button-settings"` with no dev server running: 10 tests, 10 pass, 0 fail.
  (A first attempt while `ember serve` was running reported one global failure and ran no tests: the contention
  `app/frontend/CLAUDE.md` warns about, not a result.)
- Run 3 (2026-11-29, after merging current develop, merge 1de8fc827): 12 passed, 0 skipped.
- Not run: the full Ember suite (CI runs it).
