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
