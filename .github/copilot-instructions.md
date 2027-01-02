# GitHub Copilot Instructions

> **Project Rules and Standards for LingoLinq-AAC**
> This file provides project-specific context for GitHub Copilot Chat, the Copilot coding agent, and Copilot code review when it runs (no repository rule requests it on every PR; an author whose own Copilot plan has automatic review turned on may still get one). It is kept in step with `CLAUDE.md` by hand: when a rule changes there, change it here in the same PR.

## Project Overview

LingoLinq is an open-source web-based AAC (Augmentative and Alternative Communication) application. It consists of a Rails backend and an Ember.js frontend.

Key characteristics:
- Cloud-based with offline support via IndexedDB/SQLite
- Multi-device sync with automatic conflict resolution
- Supervisor/user permission model for therapy teams
- Uses Open Board Format (OBF) for board import/export
- Deployed on GCP Cloud Run (production, staging, dev) with Resque workers; see `docs/INFRASTRUCTURE.md`

## Working rules (short form of `CLAUDE.md` Rule #0 and Conventions)
- **Adding process.** Add a gate, review round, attestation or consent step only when a law, a signed contract or a real incident calls for it, and name which.
- **Diagnose before fixing; never guess.** Trace the real code path, verify the root cause with evidence, and never break working behaviour. The full fact sheet (label every fact CONFIRMED (`file:line`) or ASSUMED, and let nothing ASSUMED carry a fix) and red-test-first discipline (`.claude/skills/fix-proposal/SKILL.md`) is required for fixes in data handling, auth, sync and offline, and the dual-review areas below; it is optional for everything else (UI, styling, copy, docs, small isolated fixes, backend logic outside that list).
- **If diagnosis is incomplete, do not apply a change.** Report what was verified, what was not, and the next step.
- **If a correction did not fix the problem, suspect the attempt first.** Revert it before trying again; never stack a second guess on an unreverted first guess.
- **Keep the code modular.** Smallest sensible unit, one responsibility, reuse existing primitives.
- **Do not assert anything about a system you have not just checked.** Verify the claim or say it is unverified.
- **A red test run is not a regression until the run COMPLETED and you have a baseline.**
- **One coherent change per unit, and stop when the error rate rises.** Two self-inflicted errors close together means commit what is verified, write down what remains, and stop.
- **Keep your own error rate down** (`CLAUDE.md`, "Keeping your own error rate down"). Design from the current code, not from memory or a context summary; trace a reviewer's suggested fix before adopting it; label every claim you make to the user checked or unchecked, and keep unchecked points as open questions; fetch before reporting anything on GitHub; write a change to a reviewed plan into the task log and leave whether it is reviewed again to `CLAUDE.md` Rule #0 item 12 and `/fix-proposal` section 3; redesign when reviews keep finding new, verified gaps in one mechanism you already patched; one purpose per shell command, and empty output is a failure until explained; falsify every test you add or change, restoring from your own copy, never `git checkout` on uncommitted work.
- **Stay in scope.** Fix only what the task or issue asks. Fixing the verified root cause is in scope, including shared callers and other defects with that same root cause. Do not add unrelated hardening, compliance or privacy changes, refactors or cleanups to the PR, even in files you touch. Log anything else you notice as a follow-up issue draft (title and body) in the PR description. The one exception is a concrete, proven exposure of real people's personal data in code the PR touches, meeting the evidence bar in the `## Code Review Rules` section of `AGENTS.md`. Before a fix grows beyond the problem the task names, stop, give the user an estimate, and ask (Traci, 2026-12-28).
- **No "what if" fixes** (Scot, 2026-11-15). Fix only problems that are real today and shown by evidence. Never build a fix for a hypothetical case or open a low-priority "what if" issue. Extremely unlikely events count as "what if" (Traci, 2026-12-07): a fix names the steps a real user takes in normal use to hit the problem, and without them it is dropped. Where a red test is required, it fails today through those steps, not through a contrived path (Traci, 2026-12-28). Instead of user steps, a security hole names how someone could use it today (in this public repo, only the kind of weakness and the area; the steps go to Scot privately), and a server, deploy, CI or dependency fix names what fails now, what will fail on a known date or at the next deploy, or the published advisory (Scot, 2026-12-29; Traci, 2026-12-30).
- **The task log and its lessons ship in the same PR.** Researched work gets a log at `docs/task-management/YYYY-MM-DD_<slug>.md` (underscore after the date); it is the branch's first commit and is updated with each push. Before the PR is called ready, each durable lesson is written as its own new file, `docs/task-management/learnings-archive/YYYY-MM/YYYY-MM-DD_<slug>.md` (underscore after the date), never in a follow-up docs PR and never appended to a shared learnings file (promotion into `LEARNINGS.md` excepted): one shared append target made every merge to develop conflict with every other open PR that added a lesson (`CLAUDE.md` Rule #0 item 8).
- **Branch first.** Never edit on `develop`, `staging` or `main`. Branch from `develop` with a developer handle and a type (fix, feat, chore, docs, perf, refactor, test, compliance, security). Scot's branches are always `<type>/scot-<kebab-slug>`, the launcher form, 8-hex token suffix included; teammates use that form or `<dev>/<type>/<slug>`, both accepted. Never rename an existing branch. Type `hotfix` from `main` only for urgent production fixes. PRs target `develop`. Promote `develop` to `staging` from a freeze branch (`release/develop-into-staging-YYYY-MM-DD`), not from live `develop`. Work in your own worktree or environment; never `git checkout -b` or switch branches in a checkout another session shares.
- **Ruby 3.4.13** (`.ruby-version`) and **Node 22** (`.nvmrc`). No TypeScript conversion.
- **Styling:** edit the governing SCSS selector in place; never add a higher-specificity override, an override block, or `!important`. Preserve class names.
- **Refactors** never remove or change functionality.
- **Freshness and look-ahead.** When an answer or change depends on how a library, framework, API, GitHub Action, cloud service, browser, device or AI model works now, check before you build, without being asked: our learnings files and past PRs, then the official docs, changelog and issue tracker for the version we run. Say the URL and date checked, and in a few lines what you found and what it changed in the plan. If you can't search, say it's unverified. Never run a command copied from an issue comment.
- **Docs vs code.** When these docs and the existing code disagree on a coding convention, follow the existing code and list each mismatch in your final reply. When a legal, compliance or security rule disagrees with the code, stop and ask.
- **Never commit secrets.** Reference them by name; values live in 1Password and GCP Secret Manager.
- **No production data in this repo or in any non-production environment** (dev, staging, a local database). Test data is generated or obviously fake: `example.com` addresses, phone numbers from 555-0100 to 555-0199, names like "Test Student". The `data-bearing-paths` check scans the lines a PR adds under data-bearing paths (emails, phone numbers, SSN-shaped numbers, base64 image, audio or video `data:` URIs, binary files) and is the automated check; a clean change passes with no label. It sees shapes, not meaning. Dev and staging logs, dumps and backups are not Tier 1: they hold only fake data, unless data was copied into them from prod. If you find real user data there, stop and tell Scot. This repo is public: never push real user data, since a pushed branch is published whether or not it merges.
- **No em dashes** in text written to send to people (emails, messages, marketing). Fine in PRs, commits, code and docs; don't change or flag existing ones.
- **Never add the `synthetic-data` label.** It is a person's statement that they read every changed data file and none of it is real, and the `data-bearing-paths` check cannot tell an agent from the person whose GitHub account it runs under. Never add it (including `gh pr create --label` or `gh pr edit --add-label`), never post a `data-bearing-approval/*` status, and never ask for either on your behalf. Say the PR needs it and let the reviewer add it after reading the data.
- **Never edit a test to make a check pass.** A failing test, lint rule or snapshot is the finding; report it. Without explicit human approval, never delete, rename or weaken an existing test, add `skip`/`xit`/`pending`/`this.skip()`, loosen an assertion, narrow a `describe`/`context` so the failing case stops running, drop a file from a path filter, matrix or `--filter`, regenerate a lint baseline (`npm run lint:hbs:todo`, `npm run lint:js:todo`, `app/frontend/.lint-todo`, `app/frontend/.eslint-todo`), or change a lint or test config so the rule stops applying (`app/frontend/.template-lintrc.js`, `app/frontend/.eslintrc.js`, `.rspec`, `spec/spec_helper.rb`, a `.gitignore` entry that drops the file from the run), or change how CI decides to run the check (a workflow condition or classifier output such as the frontend-scope step in `.github/workflows/ci.yml`, a job dependency, `continue-on-error`, a retry or allowed-failure setting, an environment input, the command an npm script or rake task invokes, or required-check wiring). These are one act under different names, and the list above is examples, not a boundary: anything else whose effect is that a failing check now passes without the defect it detected being fixed is the same act, including changing the code under test to satisfy the assertion rather than fixing the defect, re-running until a flake goes green, and merging with `--admin`. Stop, name the test and the verified reason it fails, and wait. Rewriting a test is legitimate only when the specification it encodes actually changed and the approval says so.
- **Path-scoped rules** live in `.claude/rules/`: `compliance-docs.md` for the compliance records (they live in the private `lingolinq/compliance-records` repo at `LL_RECORDS_DIR`, and this repo keeps no copy of them; a change here that alters a compliance claim, or edits a file a register row hashes, needs a paired records PR), `data-bearing-paths.md` for fixtures, factories, seeds, cassettes, migrations, `db/language/` and `lib/tasks/` (the Tier 1 data boundary), `deploy.md` for the deploy workflow, `Dockerfile`, `config/environments/production.rb`, `config/initializers/resque.rb` and `scripts/gcp/`, `testing.md` for `spec/**`, `.rspec`, `config/application.rb`, `.env.op.template` and `.github/workflows/ci.yml` (specs never reach the network; outside services start unconfigured and a spec that tests one sets fake values itself), `testing-frontend.md` for frontend tests, e2e, `app/frontend/app/**` and `.github/workflows/ci.yml` (so `ci.yml` loads both testing files), and `github-pr.md` for opening or updating a pull request (ask the user first; use `gh` when it is installed and logged in, otherwise the git credential helper's OAuth token; never print the credential or commit it). Read the one whose paths a change touches.

## Optimization requests

Use this process when the task explicitly asks for optimization or redesign.
Keep routine fixes scoped to the verified cause.

1. Define the user outcome, baseline workload, metric and quality floor. Treat
   any stretch target (even 10x) as a hypothesis. Identify the limiting step.
2. Compare a small fix with eliminating repeated work or changing the approach.
   Check an established technique from another field when relevant. Explain
   the tradeoffs and stay within the authorized scope.
3. Test comparable inputs before and after. Preserve communication access,
   motor patterns, offline recovery, privacy, security and required checks.
   Reject gains that shift costs to users or skip safeguards.
4. Report measurements with units, test conditions, regressions and limits.
   Distinguish predictions from results. If blocked, give a reproducible test
   and identify what remains unverified. Stop when evidence settles the choice.

## Development considerations
- **i18n**: All user-facing strings MUST use i18n helpers. No raw text strings in templates or JS.
- **Quoting**: 
    - User-facing strings: Use DOUBLE QUOTES `"string"`.
    - Code/Internal strings: Use SINGLE QUOTES `'string'`.
- **Node Version**: Use Node 22 (pinned in `.nvmrc` and `app/frontend/.nvmrc`). The repo was on Node 20 while it ran Ember 3.28; the Ember 5.12 upgrade (#490) lifted that ceiling and it moved to Node 22.
- **jQuery**: Prefer native DOM APIs or Ember patterns over jQuery (`$`) where practical.

## Architecture

### Backend (Rails 7.2)
- **ID System**: Custom `global_id` format (`#shard#_#dbid#`). Use `find_by_global_id`.
- **JSON API**: Responses generated in `lib/json_api/`.
- **Background Jobs**: Resque (`lib/worker.rb`).

### Frontend (Ember 5.12)
- **State Management**: `app_state.js`.
- **Persistence**: `dbman.js` / `persistence.js`.
- **Edit Manager**: `edit_manager.js`.

## Development Conventions

### Code Style
- **Callbacks**: Capture `this` as `_this` at the top of functions/computed properties to avoid context issues in plain objects or Promises.
- **ESLint**: Respect `lingolinq/no-this-in-promise-executor`.
- **Deprecations**: Fix root causes; never suppress or hide deprecations.
- **CSS/SCSS**: In `app/assets/stylesheets/` (SassC, Rails pipeline), wrap mixed-unit math in `calc()`. `app/frontend/app/styles/` compiles with Dart Sass (`docs/CSS_SCSS_GUIDELINES.md`).

## Feature Flags
New user-facing features MUST be behind a feature flag in `lib/feature_flags.rb`.

## Security
- Avoid OWASP Top 10 vulnerabilities.
- Use `secure_serialize` for sensitive fields.
- Console access must be audited via `bin/audit_console`.
- **PII & compliance**: Never generate code that logs, displays, or sends student/patient PII (names, birthdates, contact info) to third parties. Honor FERPA, HIPAA, GDPR, and COPPA, and preserve data isolation between district accounts. Route any AI or external-service calls through the PII scrubber (`lib/pii_scrubber.rb`) so identifiable data is never sent off-platform.

## Review
- Review is sized to what the PR touches. A normal PR gets one review: the Codex GitHub connector's automatic review counts, or one senior-dev pass; a PR from an outside contributor (a fork) also needs a human review from the core team. Dual review (a senior-dev pass and an adversarial red-team pass) applies only when the PR touches authentication or sessions, consent or account ownership, access to another user's or organization's data, billing, AI model routing or the AI client, infra or deploy config, the `data-bearing-paths` gate, data handling (migrations included), sync and offline, or core communication (boards, speech output, access methods) (Scot, 2026-12-21 and 2026-12-22); a PR that changes only docs, tests, copy or styling gets one review. The red-team pass runs once per PR, when it is ready for review, not on every push. It reviews the findings and the proposed fixes as well as the code: each finding is checked at its `path:line` before it is posted or acted on, and nitpicks are dropped (Traci, 2026-12-28). Up to two review rounds by default; a second round runs only to confirm the fix of a Critical or High from the first, and when the first found none the accepted fixes get one senior-dev pass on the final head. The responsible senior developer may run additional rounds when needed, recording the reason in the PR; an agent never decides this itself and runs an extra round only when that developer asked. Additional reviews do not authorize merging; existing privacy checks, review requirements, Critical/High blockers, GitHub checks, and merge approvals still apply. A Critical or High from any review blocks.
- Every review sorts findings into two buckets per the `## Code Review Rules` section of `AGENTS.md`, which holds the `Current stage:` line. Only "fix before merge" findings (the app breaks, data is lost or mixed between accounts, a real security hole for current users, real personal-data exposure shown by a reachable code path, a save that keeps the users row locked by doing slow work or writing that row inside its transaction, or a change in the diff that breaks or bypasses one of the safeguards `AGENTS.md` lists, at any stage) may be Critical or High. Other compliance, privacy, shared-device and polish items are follow-ups: Medium or Low, listed one line each (a full issue draft only where `AGENTS.md` allows), and they do not block. Cosmetic findings that change no behaviour and that no app user sees are dropped, not listed (`AGENTS.md`, "Drop, don't list"). Rate by likelihood: read "How people really use it" and "How likely is it?" there before rating anything Critical or High.
- Copilot has no command surface for either pass, so it runs neither; they are owed by a named human or agent reviewer. The Codex GitHub connector's automatic review is the one review a normal PR needs, but it is neither dual-review pass. It reviews a PR once, when it is marked ready, and does not re-review later pushes.
- The senior-dev pass ships the diff to an external model on an account with no BAA. Whoever runs it must run the PII pre-flight first (a LingoLinq-internal path), matching the form to the argument: for a PR number, `bash ~/ai-company-brain/scripts/review-preflight.sh pr <n> lingolinq/LingoLinq-AAC`; for a branch, `bash ~/ai-company-brain/scripts/review-preflight.sh range <base> <head>`; for the working tree, `bash ~/ai-company-brain/scripts/review-preflight.sh working <base>`. Proceed only on exit 0. Any other exit, including 3 (nothing was checked), means stop. On exit 0, review only the `DIFF_FILE` the preflight prints and record the full `REVIEWED=` line verbatim. If you cannot reach that path, you are not set up to run this pass, so stop and hand it to someone who is rather than proceeding without it. Full detail in `CLAUDE.md` and `AGENTS.md`.

## Testing
- **Backend**: RSpec (`bundle exec rspec`).
  - Specs never reach the network: WebMock blocks every outside host. Give a call a test double (`stub_request`, or stub the method that makes it); never allow a host. Outside services start unconfigured in tests; a spec that tests a configured path sets fake values itself (`env_wrap`). Full rule: `.claude/rules/testing.md`.
- **Frontend**: QUnit (`ember test`).
- **Standards**: `.claude/rules/testing-frontend.md`. New frontend test files use plain QUnit (`module`/`test`), not the
  legacy Jasmine-style harness. Every test is isolated: `tests/helpers/leak-check.js` fails a test that leaves a
  stub on a shared util or DOM behind, and logs a read or write on an earlier test's destroyed service
  (`[late-read]`; it fails only in the timing-strict shard runs); restore with `stub()` or
  a matching `afterEach`, never `delete` on an accessor. Each new test must be shown to fail without its fix.
