# 2026-11-30: AiFocusWordSet retention (follow-up to #1282)

Scot (PR #1282, 2026-11-10): "AiFocusWordSet: same 12-month purge, as its own PR." Two reviews of
#1282 found that the privacy page promises AI request records are kept 12 months and deleted with
the account, and that `ai_focus_word_sets` did neither.

## Facts (all CONFIRMED on develop at eeb84453a)

- Written only by `Api::IntegrationsController#focus_generate_words` (`record_generation!`); one
  row per scrubbed prompt, locale and core-words setting (`prompt_hash` unique), shared by everyone
  who asks the same thing. Columns of interest: `scrubbed_prompt`, `words`, `seed_user_global_id`,
  `seed_organization_global_id` (first requester only, `||=`).
- Nothing reads `seed_user_global_id` or `seed_organization_global_id` after writing them.
- `source` is always the default `ai` in code; `curated` and `workshop` exist only as allowed
  values. `created_at` never moves; `updated_at` moves on every cache hit and usage call.
- A missing row is handled: the usage endpoint returns 404 (`integrations_controller.rb:175`), and
  the next generate request creates a new row.
- Account deletion: `flush_user_completely` -> `flush_user_content` -> `flush_user_logs`
  (`lib/flusher.rb:491,497,427`), which already deletes the user's `AiApiLog` rows.

## Decisions (best practice, Traci asked for it on 2026-11-30)

- Purge AI-generated sets 12 months after `created_at`, the same rule as `AiApiLog`, even if
  reused since: the promise is about the record, and the cache regenerates. Curated and workshop
  sets are not AI request records and are kept.
- Delete, not anonymise, the sets a user first asked for when their logs or account are flushed:
  that makes "deleted with the account" literally true; the cost is one cache entry.

## Tests

Red first (7 failing), then green. Mutants caught: source filter removed, `updated_at` instead of
`created_at`, cutoff reversed, `is_a?` guard (ActiveSupport::Duration passes it), flusher scope
nil or all, scheduler call removed.

## Not covered

- `seed_organization_global_id` on organization deletion.
- The pause switch and the legal-draft rows live in #1282; once this merges, #1282 adds
  `ai_focus_word_sets` to `RetentionPurgePause` and the retention table.
