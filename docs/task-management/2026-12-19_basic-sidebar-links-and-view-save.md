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
- Dev, Basic view: a sidebar board tap in Speak Mode did not navigate; outside Speak Mode it went to /sidebar. CONFIRMED.

## Finding B: PUT /api/v1/users/<new user> 500 for minutes after sign-up (dev)

- Dev, account created 01:48:31 UTC: 8 PUTs 01:50:13-01:54:19 each 500 after ~15 s (Rack::Timeout, ActiveRecord
  14.9 s in 11 queries, `Processable#process` from `users_controller.rb:243`); 200 in 0.25 s from 01:55:50. CONFIRMED
  (Cloud Run logs, lingolinq-web-dev).
- The staging-image worker (dev has no worker of its own, docs/INFRASTRUCTURE.md:138-147) ran the new user's
  downstream-board job from 01:48:33. CONFIRMED (worker logs). That job holding the user row is P2, fixed by #1542
  (307712279), which is in develop but not in staging or main. CONFIRMED (merge-base). The lock holder itself:
  ASSUMED from timing and P2, pending review.

## Plan (pending adversarial review)

- A: restore the arguments; test through the real application template.
- B: no new code; verify on dev after #1542 reaches staging.
