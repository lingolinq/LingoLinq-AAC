# Quick Screen page 404s on a direct load or reload

Date: 2026-12-12. Found by the staging check pass after the 2026-12-11 promotion (#1536), problem P6.

## Symptom

`https://staging.lingolinq.com/eval/quick/<user>` returns 404 from the server by user name and by id (curl,
2026-12-12). The page works only when reached inside the app, so a reload, a bookmark or a shared link fails.
`quick_screen_eval` is in `ENABLED_FRONTEND_FEATURES` (`lib/feature_flags.rb:146`), so this is reachable by everyone.

## Fact sheet

- CONFIRMED `app/frontend/app/router.js:120-122`: Ember route `eval.quick` at `/eval/quick/:user_id`.
- CONFIRMED `config/routes.rb`: no server route for `/eval/...`; `eval` is reserved (`:16`), and the user fallbacks
  (`:id/...`) don't match a three-segment path starting with `eval`. Other app pages get an explicit
  `ember_handler` line (`setup`, `system-settings/*path`, `beta-feedback/admin/:feedback_id`, `:110-119`).
- CONFIRMED: the API routes for evaluations live under `api/v1` (`config/routes.rb:273-393`), so a top-level
  `eval/quick/:user_id` page route collides with none of them.

## Fix

Add `get 'eval/quick/:user_id' => ember_handler` (user id constrained like the other user routes), next to the other
app-page routes. Red test: `spec/routing/eval_routes_spec.rb` expects `/eval/quick/<name>` and `/eval/quick/1_53` to
route to `boards#index`. Mutation: remove the route line.

Not changed: a catch-all `eval/*path` was rejected so a future server route under `/eval` isn't swallowed.

## Result

- Red first: `spec/routing/eval_routes_spec.rb` failed ("No route matches") before the route existed.
- Green: `spec/routing` 16 examples, 0 failures.
- Falsified: removing the route line turned both examples red (2 of 2); restored from my own copy.
- After deploy: `curl -s -o /dev/null -w '%{http_code}' https://<env>/eval/quick/<user>` should be 200.

## Adversarial review (2026-12-12) and what changed

Verdict: ship, three Low findings (report `/tmp/claude-1000/s/909682524579/scratchpad/adversary-evalroute-fix.md`, may
be cleared). Re-checked and applied:
- **Wrong cause in the first lesson.** The router never reads `RESERVED_ROUTES` (only user-name generation and rename
  do); the 404 came from no Rails route having that three-segment shape. Lesson, route comment and this log corrected.
- **Open issue #1360 is this bug.** It asks for a request spec: added (`spec/requests/app_page_direct_load_spec.rb`,
  see round 2 below), next to the routing specs.
- **Same root cause, folded in (Rule #0.16): a board search for a word with a dot 404s on reload** (`/search/en/Dr.`,
  staging curl, 2026-12-11). `search/:query` and `search/:locale/:query` now allow dots (`:query => /[^\/]+/`;
  an extra `format: false` was dropped in round 2 as redundant). Red first against the old routes (1 failure), green after.
- Not changed (report only): `/modern-dashboard/boards/new` (no app link) and `/<user>/<board>/stats` (no route file,
  template or links; a dead Ember route) also 404 on reload.

Runs: `spec/routing` 4 new examples green. (The 9 `render_views` failures first seen in `boards_controller_spec` were
the missing asset placeholders in a fresh worktree; see round 2.)

## Review round 2 (2026-12-12)

Verdict: ship, one Low (report `/tmp/claude-1000/s/909682524579/scratchpad/adversary-evalroute-round2.md`, may be
cleared): my claim that a request spec can't run without a frontend build was wrong. CI runs
`bundle exec rails extras:assert_js` before RSpec (`.github/workflows/ci.yml:160-161`), which writes the asset
placeholders. Ran it here (gitignored files only); with it, `boards_controller_spec`'s 9 `render_views` examples pass.
Changes: added the request spec #1360 asked for (Quick Screen page and dotted searches return 200 with the app page;
red against develop's routes, 2 of 3; green after); corrected the lesson; dropped `format: false`, which the review
showed is redundant (the `:query` constraint is what fixes it), and the route comment now credits the constraint.
Runs: `spec/routing`, the request spec and `boards_controller_spec`: 59 examples, 0 failures, 1 pending (existing).
Two review rounds done (CLAUDE.md default).

## Review round 3 (2026-12-12, Traci asked for a pre-push review)

Verdict: ship (report `/tmp/claude-1000/s/909682524579/scratchpad/adversary-prepush.md`, may be cleared). The request
spec was confirmed from a clean copy with only the CI asset placeholders (head 3/3; develop's routes 2 fail with 404;
each route line removed fails only its own example); dropping `format: false` changes nothing on 13 paths. Note: a
search URL ending in a real file extension (`.json`, `.pdf`) still answers 406 in a browser, as on develop. One Low
applied: this log no longer credits `format: false`.
