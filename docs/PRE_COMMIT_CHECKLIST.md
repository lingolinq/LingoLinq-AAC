# Pre-Commit Checklist

Run these **before committing** so changes don't fail CI. The GitHub
workflow is `.github/workflows/ci.yml`.

## What CI gates on

The table lists the workflow's required jobs (others, such as the shard and coverage jobs, report
to these gates). Whether each job blocks a merge is controlled by
the target branch's GitHub ruleset, not by `.github/workflows/ci.yml` alone.
Check the PR's **Checks** section for the current required set.

| Job | What it runs |
|-----|--------------|
| `build-and-test` | A gate job. For application-relevant PRs and protected-branch pushes it passes only when `lint-and-build` (Ember lint and build) and the full Chrome Headless suite, run as the `ember-shard-main` and `ember-shard-pool` jobs plus `ember-shard-coverage`, all passed. For PRs whose every changed path (and every rename source) is under `docs/**` or `audit-reports/**`, or is one of `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` or `.github/copilot-instructions.md`, in any mix: reports success after classification without installing Node dependencies, linting, installing Chrome, building Ember, or running browser tests. |
| `rspec` | A gate job over `rspec-plan`, the RSpec jobs and `rspec-coverage`. Each RSpec job runs `rails db:create db:schema:load`, repository guards, then RSpec (Postgres 15 + Redis 7, `RAILS_ENV=test`). On a PR to `develop` the suite runs as three parallel `rspec-shard-N` jobs (`scripts/rspec-shard.rb`: contiguous slices of the full run's file order, cut by `scripts/rspec-timings.json`), and `rspec-coverage` checks they ran every spec file exactly once and each run reached its end. On every other event (PRs to `staging` and `main`, pushes to protected branches) one `rspec-full` job runs `bundle exec rspec` whole. |
| `audit-artifacts-integrity` | Compliance register, publication, naming, attestation, capability, and consumer-integrity guards |
| `codex-review-tests` | Named for the CI Codex review gate retired on 2026-10-27; kept because it is required. Runs the path-classifier tests (shell suite and real-repo Python suite) and the data-bearing path check tests (the classifier the `data-bearing-paths` gate reads), plus the frontend-scope classifier test, which pins the one `Classify frontend impact` step (in `ember-shard-scope`) and every job that reads its decision, and the `rspec` gate test (`scripts/tests/ci-rspec-gate-test.sh`), which pins every pass and fail case of `scripts/ci-rspec-gate.sh`, the Ember late-work summary test (`scripts/tests/ci-late-work-summary-test.sh`), which pins that any persistence-sync retry raises one warning annotation per job and that each retried attempt is listed in the job summary with the failures it discarded, the Ember retry gate test (`scripts/tests/ci-retry-gate-test.sh`), which pins that `scripts/ci-retry-gate.sh` exits 1 when a retry discarded a global failure and that both Ember test steps declare `shell: bash` with no step-level `if:` and no `continue-on-error`, and the Ember run-block test (`scripts/tests/ci-ember-run-blocks-test.sh`), which runs the real shard and full serial run blocks against canned logs in the shell each step declares: a failing test or a discarded global failure fails the job, a hang does not, and the timing banner fires only for a real timing finding, and the red-develop alert test (`scripts/tests/ci-red-develop-alert-test.sh`), which runs `scripts/ci-red-develop-alert.sh` against a fake `gh` and checks every call's exact arguments (open one issue assigned to the pusher, or comment on the open one; nothing when neither gate failed), and pins the `develop-red-alert` job's exact `if:`, its concurrency group, its permissions (`contents: read`, `issues: write`) and that its steps have no `if:` |
| `security-scan` | Brakeman and npm audit are advisory (`continue-on-error`); bundle-audit is blocking within this job |
| `secret-detection` | Blocking gitleaks scan of newly introduced commit content |

A green local `ember build`, `ember test`, and `rspec` covers the two full
application suites, but it does not replace the repository's compliance,
review-harness, security, or secret-detection jobs.

## Local commands

### 1. Frontend — `build-and-test`

```bash
cd app/frontend
npx ember build              # must succeed
npx ember test               # all pass / 0 fail (includes ESLint + hbs lint)
```

`ember test` already enforces `eslint .` and `ember-template-lint .`, so a
green `ember test` covers linting too. To lint in isolation:

```bash
cd app/frontend
npm run lint:js
npm run lint:hbs
```

### 2. Backend — `rspec`

Reproduce CI's database setup + suite locally. Use the documented local
credential prefix (no 1Password needed — `rspec` is a pure-DB operation):

```bash
# one-time / after a schema change — mirrors CI's "Setup database" step:
RAILS_ENV=test DB_USER=tracid PGPASSWORD=password \
  bundle exec rails db:create db:schema:load

# run the suite (or at minimum the specs covering your changed files):
RAILS_ENV=test DB_USER=tracid PGPASSWORD=password \
  bundle exec rspec
```

The full suite is large. At a **minimum**, run the specs that cover every
file you changed, e.g.:

```bash
RAILS_ENV=test DB_USER=tracid PGPASSWORD=password \
  bundle exec rspec spec/models/user_spec.rb \
                     spec/models/board_spec.rb \
                     spec/controllers/api/boards_controller_spec.rb \
                     spec/lib/json_api/board_spec.rb
```

Always re-run the whole `db:schema:load` step after a merge or any
`db/schema.rb` change — a broken schema fails **every** rspec example.

## Rules learned the hard way

- **Changed a default or constant? Update its specs.** Behavior changes
  (e.g. flipping a `preference_defaults` value) leave stale assertions
  that fail CI. Before committing such a change, grep the spec tree:

  ```bash
  grep -rn "<the_pref_or_constant>" spec/
  ```

  and update every assertion that encodes the old value.

- **After a merge**, re-run `db:schema:load` + the specs for every file
  with a conflict resolution, and a full `ember build` + `ember test`.

- Linting is not a separate gating job, but `ember test` will fail on any
  ESLint / ember-template-lint violation — treat lint as required.

- Within `security-scan`, Brakeman and npm audit are advisory (`continue-on-error`)
  and only `bundle-audit` can fail the job. It is a required check on `main` and `develop`
  (not on `staging`; branch protection read 2026-11-21), so a red `security-scan` blocks a
  merge to either. A new advisory turns every open PR red at once. The fix is one gem bump,
  landed on every blocked base: when only `develop` is blocked, a bump PR to `develop`; when
  `main` is blocked too, a bump hotfix to `main`, merged back into `develop` at once as every
  hotfix is. Each blocked branch then merges its own base in once the bump is there. A
  branch to `develop` merges `develop`. A hotfix branch to `main` must never merge `develop`
  (that would ship unreleased work); it merges `main`. Note that
  `bundle-audit check --update` fetches the advisory database at run time, so any PR
  can turn red overnight with no code change. `.bundler-audit.yml` ignores the
  Rails 7.2.3.2 advisories that have no 7.2.x fix, until the Rails 8.1 upgrade removes it; any
  advisory not listed there still fails the job.

- `secret-detection` is required on `main`, `develop` and `staging`. Investigate any
  hit; never weaken or bypass its gitleaks scan to merge.
