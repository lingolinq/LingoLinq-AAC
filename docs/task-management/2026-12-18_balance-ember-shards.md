# Balance the Ember CI shards

Branch `traci/perf/balance-ember-shards` (from develop 50199f868), worktree `../LingoLinq-AAC-shard-balance`.

## Why

On develop CI run 50433499374, ember-shard-main ran 4,524 tests (~750 s of test time) and
ember-shard-pool ran 1,844 (~233 s). Main sets the finish time of the whole CI run (~19 min on PR #1569).
`tests/parallel-pool.js` is opt-in, so every module added since 2026-10-06 landed in main.

## Change (uncommitted)

Appended 50 module names to `app/frontend/tests/parallel-pool.js` (460 tests, ~250 s of CI test time): the
main-shard `Unit |` / `Integration |` modules with the most test time, each under 15 s, excluding
Acceptance, the legacy bare-named suites (app_state, persistence, editManager, ...) and the modules the
file header lists as order-dependent. Picked from per-module `[N ms]` sums in the CI main-shard log.

`Unit | Utility | old_copy_gate` was dropped: another module is named `old_copy_gate: ...`, which the
guard test `parallel-pool-filter: every listed name is exactly one registered module` forbids.
`Unit | Route | board set entry` is two modules (`...: Modern`, `...: Basic`), listed by their real names.

## Verified (2026-12-19, local, macOS, Node 22, both shards timing-strict, full order)

| Shard | Selected | Pass | Skip | Fail | Test time |
|---|---|---|---|---|---|
| pool=include | 2304 | 2292 | 7 (CI baseline 7) | 0 | 468 s |
| pool=exclude | 4064 | 4034 | 30 (CI baseline 30) | 0 | 496 s |

2304 + 4064 = 6368 registered: every test runs once. Baseline main shard on develop's list: 4524, 0 fail.
`npx eslint tests/parallel-pool.js` clean; `.eslint-todo` has no rows for the file.

## Notes

- A first local main run hung once at test 516 (`Browser timeout exceeded: 120s`,
  `button-settings Tool row`). It passed alone and in the next two full runs: a one-off local browser stall.
- `npm run lint:js:ci` fails locally with `spawnSync eslint ENOBUFS` (output buffer), before linting.
  Not a lint finding; CI runs the gate.
- Local install: `npm ci` fails on macOS/Node 22 building transitive `sqlite3`; used
  `npm ci --ignore-scripts` + `npx puppeteer browsers install chrome`.
- Picking module names by splitting test names at the first `": "` is wrong for modules whose own name
  contains `": "`; check picks against registered modules (the guard test does this).
