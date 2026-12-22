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
