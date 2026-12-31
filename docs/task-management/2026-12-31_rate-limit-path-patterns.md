# Rate limit: three path patterns that miss their route

Follow-up to #1673 and #1681. File: `config/initializers/throttling.rb`, `PROTECTED_PATHS`.

## Fact sheet

| Fact | Status |
|---|---|
| The list is joined into `PROTECTED_RE` and read in one place, the `protected` throttle block | CONFIRMED `config/initializers/throttling.rb` |
| rack-attack normalizes the path (trailing and double slashes) before the block runs | CONFIRMED rack-attack 6.8 `attack.rb:108` |
| The sign-up pattern did not cover every form of the path that Rails routes to sign-up | CONFIRMED `config/routes.rb` `resources :users`, and a local request test |
| The user part of the rename and replace_board patterns did not cover every valid user name | CONFIRMED `app/models/concerns/processable.rb` `clean_path` |
| Board import is a collection route, `POST /api/v1/boards/imports`; the pattern expected a board id before `/imports` | CONFIRMED `config/routes.rb` `resources :boards` |
| No route has `/imports` below a single board | CONFIRMED `config/routes.rb` |
| The app calls rename and replace_board once per user action, and import twice per file (upload form, then again after the upload). Progress checks use another path | CONFIRMED `controllers/user/index.js:1806`, `edit_manager.js:2785`, `content-grabbers.js:329` and `:3226`, `boards_controller.rb:1044` |

Impact: these requests had only the general limit (150 per 3 seconds) instead of the strict one (10). No new access.

## Proposal

1. `api/v1/users(\.json)?$` becomes `api/v1/users(\.[^/]+)?$`
2. `users/\w+/rename` and `users/\w+/replace_board` use `[^/]+` for the user
3. `api/v1/boards/.+/imports` becomes `api/v1/boards/imports`

Considered and not chosen:
- A narrower ending for sign-up: does not cover every form.
- Limiting the route to JSON in `config/routes.rb`: fixes sign-up only, and changes answers for existing callers.
- Matching on controller and action instead of path: rack-attack runs before routing, so it would need its own route lookup per request.

Risk: people behind one address share the strict counter. Import, rename and
replace_board now count toward it as the list always intended. The strict counter also counts sign-ins (`/token`, limit 50), so
more than 10 strict requests from one address in the same 3-second window can refuse an import, which then shows an upload error
and has to be started again.

Test: `spec/initializers/throttling_paths_spec.rb`, three new examples, red before the fix. Putting back any one old pattern must fail its example.

## Result

- Proposal reviewed before the edit: no bypass of the new patterns found, no blocking findings. Its three Low findings are applied
  (two rows above corrected, three test paths added).
- Each old pattern, put back alone, fails its example.
- Final code reviewed before the push: no blocking findings. This log is kept at claim level because the repo is public.
