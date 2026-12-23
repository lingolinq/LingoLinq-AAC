# 2026-12-22: remove two unused frontend helpers

## Goal

Delete the frontend helpers nothing uses any more, with Traci's approval (2026-12-22), including
the two tests of `basic-try-home` and their two lines in `tests/parallel-pool.js`.

## Findings (on `develop` at 6c0403fad)

- `app/frontend/app/helpers/basic-try-home.js`: no template, component or route calls it. Its
  last template use, the board header's home buttons in `templates/application.hbs`, was removed
  by e97290245 ("one home button after a Try this Board"). Only its own tests call it:
  `tests/unit/helpers/basic-try-home-test.js` and
  `tests/integration/helpers/basic-try-home-test.js`, both listed in `tests/parallel-pool.js`.
  The util it reads, `utils/board_picker_landing.js#basic_try_target`, stays: `trial-bar.js` and
  the landing code still use the `basic_try_home` marker it reads.
- `app/frontend/app/helpers/cd-log.js`: a logging helper from CoughDrop. No template or JS uses
  it, and it has no tests.
- A scan of every file in `app/frontend/app/helpers/` (its name as a helper call, an import path
  or a quoted name in `app/` and `tests/`) found no other unused helper.
- Neither file is in `.lint-todo` or `.eslint-todo`. The test pool does not check its names
  against real modules (`tests/helpers/apply-parallel-pool.js`), so the two pool lines are
  removed to keep the list true, not to fix a failure.
- `scripts/basic-try-home-buttons-qa.mjs` is a local QA script that clicks the
  `.ll-basic-try-home` class; it does not use the helper and is left alone.

## Approval for the test changes (Rule 0.14)

Traci, 2026-12-22, in the session: yes to deleting the `basic-try-home` helper with its two tests
and their two pool lines, and the `cd-log` helper. The tests are deleted because the helper they
test is deleted, not to make a check pass.
