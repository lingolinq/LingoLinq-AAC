# CLAUDE.md

Guidance for Claude Code in LingoLinq-AAC. This file holds the repo-wide rules only.
Everything else loads on demand:

| Where | Loads when | Holds |
|---|---|---|
| `app/frontend/CLAUDE.md` | you read files under `app/frontend/` | Ember commands, test-run discipline, 5.12 gotchas, frontend map |
| `.claude/rules/testing-frontend.md` | touching frontend tests, e2e, `ci.yml` or `app/frontend/app/**` | the frontend testing standards: which test, isolation, deferred-work guards, running, CI |
| `.claude/rules/compliance-docs.md` | every session (no `paths:`) | where the compliance records live (the private records repo at `LL_RECORDS_DIR`), the paired-PR rule, register governance |
| `.claude/rules/data-bearing-paths.md` | touching fixtures, factories, seeds, cassettes, migrations, `db/language/`, `lib/tasks/` | the Tier 1 data boundary |
| `.claude/rules/deploy.md` | touching the deploy workflow, Dockerfile, `config/environments/production.rb`, `config/initializers/resque.rb`, `scripts/gcp/` | Cloud Run facts |
| `.claude/rules/github-pr.md` | every session (no `paths:`) | PR consent and credential rules for any route; the `gh` and fallback API routes |
| `.claude/rules/testing.md` | touching `spec/**`, `.rspec`, `config/application.rb`, `.env.op.template` or `ci.yml` | no network in specs, test credentials, Redis state, clock-dependent examples |
| `/fix-proposal` skill | before a fix or behaviour change in its required scope (Rule #0 item 12) | fact sheet, red test first, proposal review, falsification |
| `/pr-preflight` skill | before opening or pushing to a PR | P1 to P6 checks and the PR body block |
| `AGENTS.md`, `.github/copilot-instructions.md` | Codex and Copilot | the same rules in short form; change them in the same PR |

**Adding process.** Add a gate, review round, attestation or consent step only when a law, a
signed contract or a real incident calls for it, and name which.

## Rule #0: check this first, every time, before touching code

Applies to every change: additions, refactors, fixes, deletions, styling. It overrides
everything else in this file.

1. **Diagnose before fixing; never guess.** Identify the root cause and verify it with
   evidence (read the real code paths end to end, inspect the real data, reproduce the
   behaviour). If you cannot verify the cause, say so and keep investigating.
2. **Trace the whole path.** Follow the bug through shared code, the
   working and broken variants, and the data. A fix that addresses a symptom without
   explaining the verified cause is not acceptable.
3. **Never break working functionality.** If a fix risks regressing anything, stop and
   flag it. Do not fix one thing by degrading another.
4. **If diagnosis is incomplete, do not apply a change.** Report what was verified, what
   was not, and the next step.
5. **If a correction did not fix the problem, suspect the attempt first.** Check whether
   it landed on the wrong element, component, route or layer; revert it before trying
   again. Never stack a second guess on an unreverted first guess.
6. **Keep the code modular.** Smallest sensible unit, one responsibility, reuse existing
   primitives, extract a shared unit when an idea appears twice. If a change would
   tangle responsibilities, propose the split first.
7. **When changing a styling rule, edit the original.** Find the selector that governs
   the element and change it in place; never add a higher-specificity override, an
   override block, or `!important` to win the cascade.
8. **Log researched work; distill durable lessons.** A task that needs research gets a
   log at `docs/task-management/YYYY-MM-DD_<slug>.md` (underscore after the date; the
   dash form is gitignored and never reaches a PR). Before starting, grep the curated
   `docs/task-management/LEARNINGS.md` and, recursively, `learnings-archive/` for your
   surface's keywords and read the matching entries. The log and the lessons ship in the PR
   where the work happened, never in a follow-up docs PR: the log is the branch's first
   commit and is updated with each push, and before the PR is called ready each durable
   lesson is written as its own new file,
   `learnings-archive/YYYY-MM/YYYY-MM-DD_<slug>.md` (underscore after the date, for the same
   gitignore reason). Never append a lesson to a shared learnings file: when every PR appended to one monthly
   file, each merge to develop made that file conflict in every other open PR (seven PRs on
   2026-12-19, most of them twice). Promotion into the curated file is the one exception: a
   reviewed edit that also rides in that PR when the reviewer agrees.
9. **Delegate only work that splits.** Use subagents, without asking first, for sizeable
   independent slices (a wide multi-file investigation, unrelated modules); do work you
   can finish in a handful of tool calls yourself, and do not use a subagent to re-check
   your own work, unless a review is required or the user asks for one. Brief each one
   once, in one message, with explicit file lists and the CONFIRMED versus PLAUSIBLE
   labelling rule. A subagent's report is evidence to verify, not a verified finding.
10. **Do not assert anything about a system you have not just checked.** "CI hits this
    too", "this is covered by specs", "that path is unused" are each cheap to verify;
    verify or say the claim is unverified. When a claim you made turns out wrong,
    correct the durable artifacts, not just the chat.
11. **A red test run is not a regression until the run COMPLETED and you have a
    baseline.** The mechanics for each suite are in `app/frontend/CLAUDE.md` (Ember) and
    the Testing section below (RSpec).
12. **For a bug fix or behaviour change in data handling, auth, sync and offline, or any
    area on the dual-review list in "Before a PR": establish the three facts, write the red
    test first, and (for auth, account isolation or billing) review the proposal before
    editing.** The full discipline is the
    `/fix-proposal` skill. In one line each: where is the value READ; what are ALL the
    shapes it can hold; is each cross-file claim TRUE. Label every fact CONFIRMED
    (`file:line`) or ASSUMED, and let nothing ASSUMED carry a fix. "This one is obvious" is
    the signal to write the sheet, not to skip it. Migrations count as data handling, and
    workflows, entrypoints and deploy config count as infra. For anything else (UI,
    styling, copy, docs, small isolated fixes, backend logic outside that list) the sheet and
    red-test-first are optional (a red test is still welcome); items 1 to 4 still apply.
13. **One coherent change per unit, and stop when the error rate rises.** Two
    self-inflicted errors close together, or a verification step re-run because the
    first attempt was botched, means commit what is verified, write down what remains,
    and stop.
14. **Never edit a test to make a check pass.** A failing test, lint rule or snapshot is
    the finding; report it, do not absorb it. Without explicit human approval, never
    delete, rename or weaken an existing test, add `skip`/`xit`/`pending`/`this.skip()`,
    loosen an assertion, narrow a `describe`/`context` so the failing case stops running,
    drop a file from a path filter, matrix or `--filter`, regenerate a lint baseline
    (`npm run lint:hbs:todo`, `npm run lint:js:todo`, `app/frontend/.lint-todo`,
    `app/frontend/.eslint-todo`), or change a lint or test CONFIG so the rule stops
    applying (`app/frontend/.template-lintrc.js`, `app/frontend/.eslintrc.js`, `.rspec`,
    `spec/spec_helper.rb`, or a `.gitignore` entry that drops the file from the run), or
    change how CI DECIDES to run the check (a workflow condition or classifier output such
    as the frontend-scope step in `.github/workflows/ci.yml`, a job dependency,
    `continue-on-error`, a retry or allowed-failure setting, an environment input, the
    command an npm script or rake task invokes, or required-check wiring).
    These are one act under different names, and the list above is examples, not a
    boundary: anything else whose effect is that a failing check now passes without the
    defect it detected being fixed is the same act. That includes changing the CODE UNDER
    TEST to satisfy the assertion rather than fixing the defect, re-running until a flake
    goes green, and merging with `--admin`. Stop, name the test and the verified reason it
    fails, and wait. Rewriting a test is legitimate only when the specification it
    encodes actually changed and the approval you were given says so.
15. **Agents never add the `synthetic-data` label.** That label is a person's
    statement that they looked at every changed data file and none of it is real. Agents
    run under a person's GitHub account, so the `data-bearing-paths` check cannot tell
    an agent from that person: never add the label (including `gh pr create --label` or
    `gh pr edit --add-label`), never post a `data-bearing-approval/*` status, and never
    ask for either to be done on your behalf. When a PR needs it, say so and let the
    reviewer add it after reading the data.
16. **Stay in scope.** Fix only what the task or issue asks. Fixing the verified root cause is in scope, including shared callers and other defects with that same root cause. Do not add unrelated
    hardening, compliance or privacy changes, refactors or cleanups to the PR, even in
    files you touch. Log anything else you notice as a follow-up issue draft (title and
    body) in the PR description. The one exception is a concrete, proven exposure of real
    people's personal data in code the PR touches, meeting the evidence bar in the
    `## Code Review Rules` section of `AGENTS.md`. A change should do one self-contained
    thing (Google's code review guide), so the fix ships without waiting on unrelated work.
    Before a fix grows beyond the problem the task names, stop, give the user an estimate,
    and ask (Traci, 2026-12-28).
17. **No "what if" fixes** (Scot, 2026-11-15). Fix only problems that are real today and
    shown by evidence. Never build a fix for a hypothetical case or open a low-priority
    "what if" issue. Extremely unlikely events count as "what if" (Traci, 2026-12-07): a fix
    names the steps a real user takes in normal use to hit the problem, and without them it
    is dropped. Where item 12 requires a red test, it fails today through those steps, not
    through a contrived path (Traci, 2026-12-28). Instead of user steps, a security hole
    names how someone could use it today (in this public repo, only the kind of weakness and
    the area; the steps go to Scot privately), and a server, deploy, CI or dependency fix
    names what fails now, what will fail on a known date or at the next deploy, or the
    published advisory (Scot, 2026-12-29; Traci, 2026-12-30).

## Keeping your own error rate down

Working habits that make Rule #0 items 10, 12 and 13 hold in practice. Each one answers a
real error, most of them in the #1212 sync-stall work (2026-12-19 to 2026-12-21; listed in
the learnings entry "an agent's own errors on a long sync task"). None adds a review round.

1. **Design from the code, not from memory.** Before proposing a change to a flow, trace it
   in the current code (every time limit, branch, and place state is recorded), write that
   map in the task log (item 8), and design from the map. After a context summary, re-read the code
   you are designing against: a summary keeps conclusions, not the constraints around
   them. On a long task, prefer a fresh session started from the task log over continuing
   on a summarised history; in an existing worktree, stop the old session and attach with
   the launcher's `--attach PATH` (Branching). (A design built from a summary missed a
   30 s limit the code still had.)
2. **A reviewer's suggested fix is a hypothesis.** Trace it through the code yourself
   before adopting it or passing it on, as you would any finding (item 9; `/fix-proposal`
   section 3: a review is evidence to verify). (A suggested
   fix was passed on untraced and could not work.)
3. **Label every claim you make to the user** as checked (`file:line`, or the command that
   showed it) or unchecked (item 10). An unchecked point goes into a plan only as an open
   question, never as a fact a fix rests on. For anything on GitHub (a PR, CI, a branch),
   fetch first; a local copy can be out of date. (A claim about two tests was half wrong; a
   PR was reported conflicted from a stale local ref, 2026-12-28.)
4. **Keep a reviewed plan honest, and redesign when gaps repeat.** When a plan changes
   after a review, write the change into the plan in the task log before writing code and
   say it is unreviewed (item 10); whether it gets another review follows item 12 and
   `/fix-proposal` section 3, not your own judgement. When reviews keep finding new,
   verified gaps (item 9) in one mechanism you already patched, redesign that step rather than patching the next gap.
   (Two reviews running found new gaps in the same added mechanism.)
5. **Shell commands: one purpose per command.** Check that a tool exists on the platform
   before relying on it (macOS has no GNU `timeout`), and treat empty or missing output as
   a failure until you know why. (Two commands failed silently.)
6. **Falsify every test you add or change** (required where `/fix-proposal` applies,
   welcome elsewhere). Keep your own copy of the file, break the rule the test guards,
   confirm it fails, and restore from that copy (the skill's step 4; commit first only when
   the check is destructive and the user allows commits). (A test kept passing with the guard it checked deleted.)

## Branching (mandatory before any code change)

- **Never edit on `main`, `staging`, or `develop`.** Branch from `develop` for all
  regular work, in your own worktree. Start new tasks with the isolated launcher, which
  takes the ownership lock; to continue a task in an existing worktree, stop its previous
  writer and use the launcher's `--attach PATH`. Only where the launcher is not installed,
  create the worktree by hand with
  `git fetch origin develop && git worktree add --no-track -b <new-branch> <path> origin/develop`
  and set the upstream on your first push (`git push -u origin <new-branch>`). Never
  `git checkout -b` or switch branches in a checkout another session shares.
- **Name:** a developer handle plus a `<type>` (`fix`, `feat`, `chore`, `docs`, `perf`,
  `refactor`, `test`, `compliance`, `security`). Scot's branches are always
  `<type>/scot-<kebab-slug>`, the launcher form; its 8-hex token is part of the name
  (`docs/scot-branch-naming-convention-f3117a76`). Teammates use that form or
  `<dev>/<type>/<slug>`; both are accepted. Never rename an existing branch.
- **Hotfixes are the one exception:** an urgent production fix branches from `main` with
  type `hotfix` (`hotfix/scot-<slug>`), opens a PR directly against `main` (any one senior
  dev approves; see `CONTRIBUTING.md` section 7), and is merged back to `develop` at once.
  Hotfix and release branches are made by hand, not by the launcher.
- **Stay on the active feature branch** when the request is part of work already in
  progress on it (CI failures, review feedback, follow-ups). Do not spawn a side branch
  and merge back unless asked.
- **Flow:** PRs target `develop`; `develop` promotes to `staging` from a freeze branch
  (`release/develop-into-staging-YYYY-MM-DD`), not from live `develop`; a release PR goes
  from `staging` to `main`, which deploys to production after approval.
- Date suffixes are only for time-bound recovery or release branches.

## Project overview

LingoLinq is an open-source AAC (Augmentative and Alternative Communication) web app, a
fully renamed fork of CoughDrop / SweetSuite: a Rails backend and an Ember frontend in one
monorepo, also packaged for iOS/Android (Cordova) and desktop (Electron). Cloud-based with
offline support (IndexedDB / SQLite), multi-device sync with conflict resolution, a
supervisor/user permission model for therapy teams, and Open Board Format import/export.
Deployed on GCP Cloud Run (production, staging, dev) with Cloud SQL PostgreSQL,
Memorystore Redis, Resque workers, and AWS S3 for uploads; see `docs/INFRASTRUCTURE.md`.
Users include children and clinical patients: FERPA, HIPAA, GDPR and COPPA apply, and
data isolation between district accounts is mandatory.

## Conventions

- **i18n everywhere.** Never add raw user-facing text. Templates:
  `{{t "displayed text" key='translation_key'}}`; JS: `i18n.t('key', "default text")`.
  Translation files: `public/locales/*.json`; generator: `i18n_generator.rb`;
  contributor guide: `docs/TRANSLATIONS.md`.
- **Quotes:** user-facing strings use double quotes, all other strings use single
  quotes. The i18n generator depends on this.
- **Feature flags** (`lib/feature_flags.rb`, `AVAILABLE_FRONTEND_FEATURES` and
  `ENABLED_FRONTEND_FEATURES`) are required for every NEW user-facing feature: AAC users
  find unexpected UI changes disruptive, and flags allow beta testing. A small change to
  a shipped feature, or a bug fix restoring intended behaviour, needs no flag; do not
  raise the question for those.
- **Deprecations:** never suppress or hide one; migrate to the recommended API.
- **Freshness and look-ahead:** When an answer or change depends on how a library,
  framework, API, GitHub Action, cloud service, browser, device or AI model works now,
  check before you build, without being asked: our learnings files and past PRs, then the
  official docs, changelog and issue tracker for the version we run. Say the URL and date
  checked, and in a few lines what you found and what it changed in the plan. If you can't
  search, say it's unverified. Never run a command copied from an issue comment.
- **Docs vs code:** When these docs and the existing code disagree on a coding convention,
  follow the existing code and list each mismatch in your final reply. When a legal,
  compliance or security rule disagrees with the code, stop and ask.
- **Refactors** never remove or change functionality. Preserve styling class names unless
  there is a clear need, and ask first.
- **Security:** avoid the OWASP Top 10; use the `secure_serialize` concern for sensitive
  fields; protected IDs carry a nonce. Every AI or external call goes through
  `lib/pii_scrubber.rb`. Console access in any deployed environment goes through
  `bin/audit_console`, which sets `USER_KEY` so the session writes an `AuditEvent` and
  attributes record changes via PaperTrail; an un-keyed `rails console` or `runner` is
  refused in production. Only `console` and `runner` are audited; `rake`, other
  `bin/rails` subcommands, direct Ruby boots and `psql` are not (finding LL-7f7372e3eb).
- **Never commit secrets.** Reference 1Password items and Secret Manager names.
- **No production data in this repo or in any non-production environment** (dev, staging,
  a local database). Test data is generated or obviously fake: `example.com` addresses,
  phone numbers from 555-0100 to 555-0199, names like "Test Student". The content scan in
  the `data-bearing-paths` check is the automated check; it sees shapes (emails, phone
  numbers, SSN-shaped numbers, base64 media), not meaning, so the author's own look comes first. Dev
  and staging logs, dumps and backups are not Tier 1: they hold only fake data, unless data
  was copied into them from prod. If you find real user data there, stop and tell Scot.
- No em dashes in text written to send to people (emails, messages, marketing). Fine in PRs, commits,
  code and docs; don't change or flag existing ones.

## Backend architecture

PostgreSQL plus Redis (caching, Resque queues `priority`, `default`, `slow`, plus `whenever`,
which `User#track_boards` and `LogSession#update_board_connections` target under Redis queue
pressure and `Uploader` targets for every batch upload; the Cloud Run worker entrypoint drains
all four by default with `whenever` last, see `docs/INFRASTRUCTURE.md`).

- **IDs:** custom `global_id` (`#shard#_#dbid#`) instead of raw ids. `find_by_global_id`,
  `find_by_path` (id, board key, or username), `find_all_by_global_id`.
- **JSON API:** every response is built in `lib/json_api/`, not Rails serializers.
- **Concerns** (`app/models/concerns/`): `global_id`, `extra_data` (large data in S3),
  `permissions` (`add_permissions`, `allowed?`), `processable`, `relinking` (board-set
  copying), `upstream_downstream`, `secure_serialize`, `subscription`, `supervising`,
  `board_caching`.
- **Libraries** (`lib/`): `worker.rb` / `slow_worker.rb`, `purchasing.rb` (Stripe),
  `stats.rb`, `exporter.rb` (OBF/OBL), `feature_flags.rb`, `converters/`, `uploader.rb`,
  `transcoder.rb`.
- **Large models:** `User`, `Board`, `ButtonSet` (BoardDownstreamButtonSet), `LogSession`
  (data in S3), `BoardContent` (copy-by-reference).
- **Hotspots:** `boards_controller#index` (needs indexes),
  `BoardDownstreamButtonSet.update_for`, `Board.process_buttons`,
  `models/concerns/relinking.rb`, `upstream_downstream.rb#track_downstream_boards!`
  (queue bottleneck risk), `Purchasing.purchase`.

The frontend map, hotspots, and Ember gotchas are in `app/frontend/CLAUDE.md`.

## Commands and environment

Setup, `foreman start`, scheduled rake tasks, and troubleshooting recipes are in `README.md`
and `docs/CODE_INVESTIGATION.md`. `bin/fresh_start` (kill everything, reset, start) and
`bin/kill_all` are documented only in their own headers.
Required: PostgreSQL, Redis, Ruby 3.4.13 (`.ruby-version`), Node 22 (`.nvmrc`, via nvm),
ImageMagick, Ghostscript. Copy `.env.example` to `.env`; dev DB `lingolinq-development`,
test DB `lingolinq-test`. Deploy prep: `bin/deploy_prep`, `rake extras:mobile`,
`rake extras:desktop`.

## Testing

- **Backend:** RSpec in `spec/` mirroring the tree. `bundle exec rspec`,
  `bundle exec rspec spec/models/user_spec.rb:42`. Local runs need the DB user in the
  environment (the `RAILS_ENV=test DB_USER=... PGPASSWORD=...` prefix in
  `docs/PRE_COMMIT_CHECKLIST.md`). `AuditEvent` writes on the same connection as the example
  and rolls back with it, but rows written outside an example (a `rails runner` or console
  against the test DB) persist, so the test DB can carry orphaned rows; scope any `delete_all`
  to the describe block.
- **Frontend:** QUnit via `cd app/frontend && ember test`; read the run-shape rules in
  `app/frontend/CLAUDE.md` before interpreting a failure.
- Reconcile totals against a known-good baseline before claiming a delta.
- **Standards** (which kind of test, isolation enforced by the leak check, e2e, CI gates):
  `.claude/rules/testing-frontend.md`; RSpec: `.claude/rules/testing.md`.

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

## Before a PR

Run `/pr-preflight`. Then review, sized to what the PR touches:

- **A normal PR gets one review.** The Codex GitHub connector's automatic review counts, or
  one `/review-pr` pass. A PR from an outside contributor (a fork) also needs a human review
  from the core team.
- **Dual review** (`/review-pr` senior-dev pass plus `/adversary-review` red team) only
  when the PR touches authentication or sessions, consent or account ownership, access to
  another user's or organization's data, billing, AI model routing or the AI client, infra
  or deploy config, the `data-bearing-paths` gate, data handling (migrations included),
  sync and offline, or core communication (boards, speech output, access methods) (Scot,
  2026-12-21 and 2026-12-22). A PR that changes only docs, tests, copy or styling
  gets one review whatever it touches. The red-team pass runs once per PR, when it is ready
  for review, alongside the senior-dev pass; a later push does not re-run it. It reviews
  the findings and the proposed fixes as well as the code: each finding is checked at its
  `path:line` before it is posted or acted on, and nitpicks are dropped (Traci, 2026-12-28).
- **Rounds.** Up to two review rounds by default. A second round runs only to confirm the fix
  of a Critical or High from the first; when the first found none, apply the accepted fixes
  and run one `/review-pr` pass on the final head (the Codex connector reviews a PR once, when
  it is marked ready, and does not re-review later pushes). The responsible senior developer
  may run additional rounds when needed, recording the reason in the PR; an agent never
  decides this itself and runs an extra round only when that developer asked. Additional reviews
  do not authorize merging; existing privacy checks, review requirements, Critical/High
  blockers, GitHub checks, and merge approvals still apply.
- A Critical or High finding from any review blocks the PR.
- **Every review sorts its findings into two buckets** using the `## Code Review Rules`
  section of `AGENTS.md`, which also holds the `Current stage:` line (the one place to
  change it). Only "fix before merge" findings (the app breaks, data is lost or mixed
  between accounts, a real security hole for current users, real personal-data exposure
  shown by a reachable code path, a save that keeps the users row locked by doing slow work
  or writing that row inside its transaction, or a change in the diff that breaks or
  bypasses one of the safeguards `AGENTS.md` lists, at any stage) may be Critical or High. Other compliance,
  privacy, shared-device and polish items are follow-ups: Medium or Low, listed one line
  each (a full issue draft only where `AGENTS.md` allows), and they do not block.
  Cosmetic findings that change no behaviour and that no app user sees are dropped, not
  listed (`AGENTS.md`, "Drop, don't list"). Every reviewer and audit agent also rates by
  likelihood: before rating anything Critical or High, read "How people really use it" and
  "How likely is it?" in that section.

The `/review-pr` pass ships the diff to an external model on an account with no BAA, so run
the PII pre-flight first and match the form to the argument: for a PR number,
`bash ~/ai-company-brain/scripts/review-preflight.sh pr <n> lingolinq/LingoLinq-AAC`;
for a branch, `bash ~/ai-company-brain/scripts/review-preflight.sh range <base> <head>`;
for the working tree, `bash ~/ai-company-brain/scripts/review-preflight.sh working <base>`.
Proceed only on exit 0. Any other exit, including 3 (nothing was checked), means stop. Report
the flagged paths rather than sending anything. On exit 0, review only the `DIFF_FILE` the
preflight prints (never fetch the diff again by another route) and record the full `REVIEWED=`
line verbatim with the verdict. The `range` or `working` form run against a PR number guards the
wrong diff and records a pass it did not earn. That guard lives at a
LingoLinq-internal path: if you cannot reach `~/ai-company-brain/`, you are not set up to
run this pass, so stop and hand it to someone who is rather than proceeding without it.
Codex-specific invocation detail lives in `AGENTS.md`. The Codex GitHub connector is set to review every PR automatically; that review skips the PII pre-flight. It is the one review a normal PR needs but neither dual-review pass, so confirm a PR actually got it rather than assuming. A `@codex review` comment requests one; it posts under your GitHub account, so ask before posting. No repository rule requests Copilot code review (an author's own Copilot settings may still request one).
When a PR adds or changes a data-bearing path (fixtures, factories, seeds, migrations, VCR
cassettes, data rake tasks, data files, `db/language/`), the `data-bearing-paths/<base>`
check scans the lines it adds there. A clean change passes with no label. The status fails
until a reviewer with write access confirms the data is synthetic and adds the
`synthetic-data` label (never an agent: rule 15) when the scan finds an email on a domain
not reserved for examples, a phone number outside 555-0100 to 555-0199, an SSN-shaped
number, or an image, audio or video file inlined as a base64 `data:` URI; when a binary
file is added under such a path; when `db/language/` or a VCR cassette changes (always);
when the check's own files change; or when a workflow file names the `data-bearing-status`
environment, `DATA_BEARING_APP_PRIVATE_KEY` or `DATA_BEARING_APP_CLIENT_ID`. Other workflow
files are not gated. The label records an approval as a commit status on the current head commit for
that base, and the label is removed; after a later push, add it again. `develop` is squash-only, so a PR to it is
judged by its net diff. PRs to `staging` and `main` are checked commit by commit for
changes that never went through `develop`; a merge commit counts only for what it adds
beyond its parents, so a release merge of `develop` does not trip again. The author may
approve their own PR, and anyone with write access can get past the check deliberately (it
guards against mistakes and fork PRs). This repo is public: never push real user data,
since a pushed branch is published whether or not it merges.

## Audit and compliance system

`/audit-run` (user-only skill) stamps the audited SHA, fans out six read-only finder
agents in parallel as unnamed subagents (`.claude/agents/*-auditor.md`, each preloading its
`.claude/skills/<domain>-audit` checklist and guarded by
`.claude/hooks/audit-readonly-guard.sh`), stops before merging unless
`scripts/audit-fanout-gate.rb` passes, reconciles into the findings register
(`audit-reports/FINDINGS.json`) via `scripts/audit-merge.rb`, runs the `adversary` agent as
verifier, and validates with `scripts/citation-check.rb`. `/ember-audit-run` does the same for
upgrade regressions into the separate `audit-reports/ember-upgrade/FINDINGS-EMBER.json`. The
registers, the merge and citation scripts, the run log and the private run records live in the private
`lingolinq/compliance-records` repo, checked out at `LL_RECORDS_DIR` and checked by
`scripts/records_root.rb`; the audit skills, agents and hooks that use the records refuse when it
is missing or wrong. This repo keeps no copy of the records (step A6 removed them). A change here
that alters a compliance claim needs a paired records PR. Headline is the count of open
Critical/High findings. Only Scot closes, downgrades, or accepts risk; restamping
`meta.auditedSha` is a governance act (see `.claude/rules/compliance-docs.md` and the records
repo's `audit-reports/README.md`). Findings never contain student or patient data.

An `/audit-run` may write "full" in `meta.auditedRef` only if, at one commit, every finder examined
every item in its own checklist and every read on the named live-read list in its skill succeeded.
Only three things a repo read cannot answer are disclosed standing limits: callers outside the repo,
vendor internals, and provider-side key revocation unless the provider console is opened.
Assistive-technology testing does not count toward full, and every full stamp says so. Open findings
do not affect coverage.

## Notes

- License AGPLv3; contributor agreement required; OpenAAC Slack for questions.
- Target Ember 5.12 APIs.
