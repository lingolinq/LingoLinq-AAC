# Short-form instruction drift: AGENTS.md and copilot-instructions vs CLAUDE.md (2026-12-20)

Scot asked for the drift found by a three-file comparison on `develop` 351f839 (after #1585) to be fixed,
with `CLAUDE.md` as the source, plus two queued additions: the NO "WHAT IF" FIXES rule (Scot, 2026-11-15)
and one Code Review Rules line for slow work inside a save (#1542, #1544). Docs only.

## Learnings consulted

- `learnings-archive/2026-09.md` "Codex loads only `AGENTS.md`; `.claude/rules/` and nested `CLAUDE.md` are
  Claude-only": path-scoped rules must be pointed at by path from `AGENTS.md` and copilot. Kept: the pointers
  stay; only their path lists change.

## Scope (from Scot)

1. Branch rule: "never edit" on `develop`, `staging` and `main` in every file (copilot said "Never commit on").
2. CONFIRMED/ASSUMED labels: match `CLAUDE.md` Rule #0 item 12, which requires them only in its scope (data
   handling, auth, sync and offline, dual-review areas). Both short forms stated the rule unscoped.
3. Add "this repo is public: never push real user data" (from `CLAUDE.md` "Before a PR") to both short forms.
4. Add Rule #0 items 4, 5, 6, 10, 11 and 13 as one-liners to both short forms.
5. Settle the two stale items from the rule files and the code.
6. Row 49 (NO "WHAT IF" FIXES) in all three files; row 64 (review line) in `AGENTS.md` Code Review Rules and
   the short-form summaries.

## Facts

- Rule-file `paths:` frontmatter on `develop` 351f839, CONFIRMED by reading each file:
  - `data-bearing-paths.md`: `spec/fixtures/**`, `spec/factories/**`, `spec/cassettes/**`,
    `spec/vcr_cassettes/**`, `db/seeds.rb`, `db/seeds/**`, `db/migrate/**`, `db/language/**`, `lib/tasks/**`.
  - `deploy.md`: `.github/workflows/deploy-cloudrun.yml`, `Dockerfile`, `config/environments/production.rb`,
    `config/initializers/resque.rb`, `scripts/gcp/**`.
  - `testing.md`: `spec/**`, `.rspec`, `config/application.rb`, `.env.op.template`, `.github/workflows/ci.yml`.
  - `testing-frontend.md`: `app/frontend/tests/**`, `app/frontend/e2e/**`, `app/frontend/node-tests/**`,
    `app/frontend/testem.js`, `app/frontend/playwright.config.js`, `.github/workflows/ci.yml`,
    `app/frontend/app/**`.
  - `compliance-docs.md` and `github-pr.md`: no `paths:`.
- Stale item 1: `ci.yml` loads BOTH `testing.md` and `testing-frontend.md`. The `CLAUDE.md` table was the side
  behind (it left `ci.yml`, `config/application.rb` and `.env.op.template` off `testing.md`, factories and
  `lib/tasks/` off `data-bearing-paths.md`, and `production.rb` and `resque.rb` off `deploy.md`). The short
  forms matched the frontmatter but did not point at `testing-frontend.md` for `ci.yml`. CONFIRMED.
- Stale item 2: `global_id` is `<shard>_<dbid>` (`app/models/concerns/global_id.rb` builds `"1_#{self.id}"`
  and parses `shard, db_id, nonce`). `CLAUDE.md` writes `#shard#_#dbid#`, copilot `#shardnum#_#dbid#`: same
  format, different placeholder. Copilot aligned to `CLAUDE.md`. CONFIRMED.
- Row 64 pattern, CONFIRMED from the merged diffs: #1544 (8b7b478f0) moved `BoardDownstreamButtonSet.update_for`
  out of `Board#post_process` (an `after_save`, inside the save's transaction) to an `after_commit` callback,
  because the build wrote the owner's users row (`Sharing#expire_deep_shared_lists!`) and held its lock for
  minutes. #1542 (307712279) moved that same users-row UPDATE in `save_tracked_downstream` to after the
  outermost transaction commits (the repo's `after_all_transactions_commit`).
- No register row hashes `AGENTS.md`, `CLAUDE.md` or copilot (the compliance-records `DOCUMENT-REGISTER.json`
  hashes only AAC `.claude/agents/` files), so no paired records PR. CONFIRMED.
- Row 49 has no stored canonical wording; the line here is drafted from its recorded description ("nothing
  stops a coding session from building a hypothetical fix or a low-priority what-if issue") and flagged for
  Scot's check in the PR.

## Not done (out of the scope Scot set)

The same comparison found more gaps (the hotfix PR-to-`main` approval, "stay on the active feature branch",
`--attach PATH`, the `secure_serialize` nonce note, the feature-flag exemption missing from copilot, and others).
Left as they are; listed in the PR description.
