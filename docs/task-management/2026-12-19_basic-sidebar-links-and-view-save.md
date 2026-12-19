# Basic sidebar links and the view save error (2026-12-19)

Found in the #1032 dev check (~/lingolinq-handoff/2026-12-19-dev-check-1032/RESULTS.md). Traci: fix both in one PR,
adversarially review the findings and the fixes.

## Learnings consulted

- `learnings-archive/2026-10.md:522`: sidebar tests must drive the real application template, not a stand-in.
- `learnings-archive/2026-12.md` ~750-770 and ~/lingolinq-handoff/2026-12-11-staging-checks/PROBLEMS.md (P2): a new
  user's starter job held a lock on the user row; fixed by #1542.

## Finding A: Basic sidebar items do nothing (since #625)

- `templates/application.hbs` sidebar loop: the board link calls `(this.ctrlAction "jump" "sidebar")` and the special
  item `(this.ctrlAction "special")`. Before #625 (9aa0007c0, 2026-07-17) they were `{{action "jump" board.key
  "sidebar" board}}` and `{{action "special" board}}`. CONFIRMED (`git show 9aa0007c0^:...`).
- `controllers/application.js:306` `ctrlAction` binds the given args and drops the trailing event, so `jump(path,
  source, board)` (:978) gets path 'sidebar', and `special(opts)` (:1188) gets nothing and returns (:1193). CONFIRMED.
- Dev, Basic view: a sidebar board tap in Speak Mode did not navigate. One tap went to /sidebar; the sidebar renders only in
  Speak Mode (`app-state.js` `sidebar_visible`), so the "outside Speak Mode" reading was wrong (review): most likely the
  first tap of the session. CONFIRMED that the path reaching `jump` is 'sidebar' (the /sidebar URL).

## Finding B: PUT /api/v1/users/<new user> 500 for minutes after sign-up (dev)

- Dev, account created 01:48:31 UTC: 8 PUTs 01:50:13-01:54:19 each 500 after ~15 s (Rack::Timeout, ActiveRecord
  14.9 s in 11 queries, `Processable#process` from `users_controller.rb:243`); 200 in 0.25 s from 01:55:50. CONFIRMED
  (Cloud Run logs, lingolinq-web-dev).
- The staging-image worker (dev has no worker of its own, docs/INFRASTRUCTURE.md:138-147) ran the new user's
  downstream-board job from 01:48:33. CONFIRMED (worker logs). That job holding the user row is P2, fixed by #1542
  (307712279), which is in develop but not in staging or main. CONFIRMED (merge-base). The lock holder itself:
  ASSUMED from timing and P2, pending review.

## Adversarial review of the findings and plan (2026-12-19)

- High, CONFIRMED in code (the reviewer's browser probe, not reproduced in the app): restoring the arguments is not
  enough. `{{action}}` prevented the link's default; the application controller's `ctrlAction` does not (it never has
  since #625; other files' copies do, `register.js:488`). A tap on `href="#"` then follows "#", and the popstate that
  follows can cancel the board transition. Plan: a preventing variant used only on the restored links.
- Medium, CONFIRMED (`application.hbs:520`; before #625 `{{action "set_locale" loc.locale}}`): the Basic header's
  language menu lost its argument the same way; `set_locale(undefined)` writes undefined languages. Same root cause, in
  scope. The reviewer's scan found exactly these three dropped arguments (jump, special, set_locale).
- Medium: 92 other `href="#"` links in `application.hbs` lack the preventDefault. Scope question for Traci.
- Finding B: lock CONFIRMED from Cloud SQL logs (8 lock-wait cancels on one `users` row, `UPDATE "users" SET
  "settings"`); holder is the worker's `Progress.perform_action` starter copy (01:48:36-01:54:36, 360 s, 94 boards),
  not `track_boards`. The worker runs `web:d7c121650` (staging), which lacks #1542 and #1544. Both are on develop.
  No new code; verify on dev after the next develop-to-staging release.

## Tests (red, `c2a73e226`)

- `tests/acceptance/basic-sidebar-links-test.js`, run on develop's code: the sidebar board test fails with the jump
  going to "sidebar"; the special item test fails with no item. Right reasons.
- The language menu test fails in setup, not on the defect: the Basic board header does not render in the acceptance
  harness (board-detail is the only board page that settles under Mirage; visiting `/tester/board/empty` timed out at
  60 s). Stopped there (Rule 0.13); how to test `set_locale` is a question for Traci.

## Traci's decisions (2026-12-19)

- The language menu: replace the acceptance test with a narrower one (the action with the menu's argument), and say
  plainly that the template binding itself is not exercised by it.
- The 92 other `href="#"` links: investigate before changing ("large fixes like this usually break things").

## 92-link investigation: stopped, not concluded (Rule 0.13)

- Goal: first prove or disprove on dev that following "#" cancels a page change (the review's High claim is from source
  and a scratch page, not the app); only then decide whether any of the 92 need the fix.
- Four dev probes (~/lingolinq-handoff/2026-12-19-dev-check-1032/step.js, mouse and touch) missed their targets: the
  logo (`a.nav-header__logo-link`) and Back (`#normal_mode a.btn`) are not shown on the Basic board page, and the
  Exit Boards selector did not match. No result either way. Next: list which of the 92 links render on which pages,
  then probe one that does render (with a popstate counter), before any code change.

## Fix (`35ed7a127`)

- `controllers/application.js`: `ctrlActionPrevent`, the controller's `ctrlAction` plus `preventDefault`, on the line
  that closes `ctrlAction` so the line-anchored lint rows do not move. The global `ctrlAction` is unchanged (152 uses).
- `templates/application.hbs`: the four links use it, with their arguments back: language menu `set_locale loc.locale`,
  sidebar alert, sidebar special `board`, sidebar board `jump board.key "sidebar" board`.
- Tests (`tests/acceptance/basic-sidebar-links-test.js`): red on develop for the right reasons (jump to "sidebar", no
  item, no handler); green with the fix. The language test calls the handler directly (Traci's OK): it does not check
  the template line. Lint warnings in the new file fixed by restructuring, no assertion removed.
- Runs: the new file 3/3, Speak Mode sidebar (Light/Dark) 2/2, `sidebar` 77/77, `Controller | application` 58/58,
  `locale` 49/49, `jump_to_board` 10/10. `lint:hbs` clean; `lint:js:ci` new=10, all in files this branch does not
  touch (main-checkout artifacts: copy-board, device-settings, import-from-json-bundle x8).
- Mutants: (1) the board dropped from jump and special, the language from the menu: tests 1 and 2 failed (home lock,
  item); test 3 passed, the known gap. (2) `preventDefault` removed from the helper: all three failed on "does not
  follow #". Tree clean after each.

## Adversarial review of the fix (`35ed7a127`)

- No Critical, High or Medium. Checked clean: argument and event forwarding, the restored arguments equal the pre-#625
  template, nothing relies on following "#", the language menu still closes (Bootstrap clearMenus), no double fire on
  mouse, the newly live paths are the ones the Modern sidebar already uses, board lock still warns.
- Low, known: the language menu's template line is not exercised (Traci accepted the narrower test).
- Low, CONFIRMED (`raw_events.js:68-69`, `:1801`): the tests click with a mouse, so the synthetic click that touch,
  dwell and gaze produce is never dispatched in them. Today it is cancelable (`:72`) and runs the same handler. A full
  touch test needs new harness work (existing touch tests check raw_events pieces only); listed as a follow-up.
- Lesson added to `learnings-archive/2026-12.md`.

## Plan

- A: restore the arguments; test through the real application template.
- B: no new code; verify on dev after #1542 reaches staging.
