# 2026-12-22: user picker "Error Loading Users" row never shows

Follow-up 1 of three from PR #1631's body (handoff `~/lingolinq-handoff/2026-12-22-three-followups/HANDOFF.md`).
Branch `traci/fix/user-select-error-row` from develop e072da93b.

## Facts

- CONFIRMED `app/frontend/app/components/user-select.hbs:67`: `{{else if this.exta_users.errors}}`, two typos.
  The component sets `extra_users` to `{ error: true }` on failure (`user-select.js:196`) and reads
  `extra_users.error` elsewhere (`:160`, `:210`). The branch can never be true. From CoughDrop (`0b07faf95`, 2022-09-12).
- CONFIRMED `user-select.hbs:68`: the Error row is `<a href="#">` with no handler; the Loading row got
  `{{on "click" this.stopHashLink}}` in #1631.
- CONFIRMED the key `error_loading_users` exists in `public/locales/en.json`; no new string.
- To confirm by the red test: on failure the menu shows "No users available" instead.

## Lessons read

- `learnings-archive/2026-12.md` "stop "#" in one shared check, and keep a test's events away from raw_events"
  (2026-12-21): fire only the click with a stand-in app-state.

## Plan

1. Red test in `tests/integration/components/user-select-hash-links-test.js` (new test, existing one untouched).
2. Fix `:67` to `this.extra_users.error`; add `{{on "click" this.stopHashLink}}` to the Error row.
3. Mutants: revert each change; each must turn a test red.

## Progress

- Red tests added (2 new tests; the existing Loading test untouched). Against develop's template both failed.
- CONFIRMED by probe (throwaway innerHTML dump, file restored): on develop a failed load renders only the
  "No users available" row. The handoff's ASSUMED claim holds.
- Fix: `{{else if this.extra_users.error}}`, plus `{{on "click" this.stopHashLink}}` on the Error row.
- After the fix: the 3 picker tests pass in both normal and `timingStrict=1` runs; `Integration | mut as an invoked
  @action` (another UserSelect test file) passes; `Unit | Utility | user_filter` 5/5.
- Mutants: reverting the condition fails both new tests; removing the handler fails only the click test.
- ESLint on the new test flagged a redundant `settled()` and `&&` in an assertion; a lint-only edit (Traci
  approved) fixed both, and the tests and mutants were re-run after it with the same results.
- Mistake: one run used an empty `--filter` and started the full suite; the timeout killed it, and its output was
  not used.
- Dev check: needs an org manager whose org user list fails to load, which is hard to set up on dev; the rendering
  tests are the evidence.
- Adversarial review (at 7811560b4): ship. F1 (Medium): no test loaded users successfully, so a too-broad
  `{{else if this.extra_users}}` would hide every org user with all tests green. Added a new success-load test;
  under that mutant the 3 earlier tests pass and the new one fails. F2 (Low): develop's #1639 closed `2026-12.md`;
  merged develop and moved the lesson to `learnings-archive/2026-12/2026-12-22_misspelled-template-path-and-testem-first-failure.md`.
  F3 (Low, out of scope): the status rows are `<a href="#">` that do nothing; follow-up draft in the PR body.
