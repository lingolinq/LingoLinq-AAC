# Remove the 15-minute Speak Mode limit

Scot's decision, 2026-12-29: nobody should be cut off from speaking because an account is unpaid.
On 2026-12-30 he chose the smaller scope: the limit only. The pop-up before Speak Mode stays as it is.

## Facts (develop at 1dde31a39)

- (a) READ, CONFIRMED: `speak_mode_started` is read only in the `auto_exit_speak_mode` observer
  (`app/frontend/app/services/app-state.js:3674-3714`). It is written at `:3163` (entering Speak Mode
  and each board load) and cleared at `:2172` (session reset) and in the observer itself.
- (b) SHAPES, CONFIRMED: the observer ends the session after 15 minutes in three cases: a limited
  supervisor speaking as themselves, anyone speaking or modeling with an expired communicator, and an
  expired communicator. Each has its own message (`limited_supervisor_timeout`,
  `expired_supervisee_timeout`, `really_expired_communicator_timeout`).
- (c) OTHER FILES, CONFIRMED by `git grep`: no other code reads the field or the three keys. The keys
  are in 19 files in `public/locales/`. The limit is described in `docs/premium_features.md` and
  `docs/FEATURES.md`. The mobile and desktop builds use this same bundle.

## Options

1. Delete the observer, the field and the messages (chosen). Nothing else depends on them.
2. Keep the observer with a very long limit, or behind a flag. Rejected: the decision is no limit for
   anyone, so this would only keep dead code.

Risk checked: paid features do not depend on this observer. They have their own gates
(`check_for_currently_premium`, `check_for_needing_purchase`), which this change leaves alone.

## Tests

`app/frontend/tests/utils/app_state-test.js`, `auto_exit_speak_mode`. Scot approved changing these
because the rule they encode changed: the four limit tests now check that Speak Mode stays open with no
message, and the test for clearing the timer is deleted with the timer.
Mutation that must turn them red: restore the observer.

## Follow-up, not in this change

`toggle_mode` and `home_in_speak_mode` open `premium-required` for expired and modeling-only accounts,
then call `this.` inside an unbound callback, so Speak Mode never opens from those paths.

## Results

- Red first: the four new tests failed (4 of 4) on the old code, with the observer in place.
- After the change: the full frontend suite in CI's two halves (`--query "pool=include|exclude&timingStrict=1"`):
  include 2350 tests, 2338 pass, 0 fail; exclude 4194 tests, 4164 pass, 0 fail.
- `npm run lint:js:ci` reports 39 "new" findings. All 39 pair one to one with baselined rows in the two
  edited files on rule, column, severity and message hash; only the line moved (up 1, 2 or 43 lines in
  `app-state.js`, 86 in `app_state-test.js`). Nothing new was added. Scot approved moving those
  rows (2026-12-30): 39 line numbers changed in `.eslint-todo`, nothing else. The gate then reports new=0.
- `flash-outlet` still supports the `redirect` notice option; the observer was its only caller. Left alone.
