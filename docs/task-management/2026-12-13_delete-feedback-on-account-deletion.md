# Delete a person's feedback and contact messages when their account is deleted (2026-12-13)

Audit finding LL-23cb5d8e11 (Q4 compliance audit, 2026-12-10): `ContactMessage` rows (beta feedback and
Contact Us messages) survive account deletion, but the privacy policy promises deletion. Scope from Scot:
fix deletion only; a time-based purge (3 years) is a later follow-up. Branch `claude/project-thread-0rp83j`
from develop (the session's assigned branch name).

Learnings consulted: `learnings-archive/LEARNINGS-2026-01_to_2026-09.md` "Gotcha: Flusher
`transfer_user_content` is not a checklist for `flush_user_content`" (sweep per-user rows explicitly,
`flush_record` per row) and "Gotcha: adding lines above `Flusher.flush_user_completely` reds
`hard-delete-on-request`" (keep the `def` on its ledger line, `audit-reports/CAPABILITY-LEDGER.json`).

## Fact sheet

- **Where the link to a person is read.** `ContactMessage` has no `user_id` column (`db/schema.rb`
  `contact_messages`). The submitter's `global_id` is written to `settings['user_id']`
  (`app/models/contact_message.rb:57`) when the message comes from a signed-in API user, and the
  supervisor who wrote it on that user's behalf goes to `settings['supervisor_id']` (`:61`), with the
  supervisor's name and email replacing the user's (`:62-63`). CONFIRMED.
- **Every shape it can hold.** `settings` is `secure_serialize`d: encrypted JSON by default
  (`go_secure` 0.70 `SecureJson.dump` / `encrypted_dump`), so it cannot be filtered in SQL. A message
  can have: both keys (supervisor wrote it), only `user_id` (the user wrote it), or neither (a signed-out
  Contact Us message, which carries only a typed name and email). CONFIRMED.
- **What hangs off a message.** `has_one :beta_feedback_recording` with no `dependent:`
  (`contact_message.rb:9`). The recording row points back by `contact_message_id`; its video lives in
  S3 (or a local file) and is removed by `BetaFeedbackRecording#delete_remote!`. The daily
  `flush_expired_beta_feedback_recordings` task (`lib/tasks/scheduler.rake:266`) retries any expired,
  not-yet-deleted recording, and a failed remote delete leaves the row for that retry
  (`spec/models/beta_feedback_recording_spec.rb:34`). Screenshots are base64 inside `settings`, so they
  go with the row. Neither model is paper-trailed. CONFIRMED.
- **Which path deletes an account.** Every account deletion (user request `users_controller.rb:494`,
  inactivity sweep, COPPA decline) sets `schedule_deletion_at`; `Flusher.flush_deleted_users` then runs
  `Flusher.flush_user_completely`, which calls `flush_user_content` and destroys the user
  (`lib/flusher.rb:491-520`). `flush_user_content` is also called by eval-account reset
  (`app/models/concerns/subscription.rb:643`), which keeps the account, so the sweep belongs in
  `flush_user_completely`, not in `flush_user_content`. Nothing in either method touches
  `ContactMessage` today. CONFIRMED.

## Red test first

Added to `spec/lib/flusher_spec.rb` (`flush_user_completely`), fake data only (`example.com`):
1. a beta feedback message the deleted user sent is gone;
2. a message a supervisor wrote on the user's behalf is gone when the supervisor's account is deleted;
3. another person's message is kept;
4. an attached recording has its file removed, and is detached and marked expired so the daily sweep
   retries if the remote delete did not happen.

## Proposal

- **A (chosen). Sweep in `flush_user_completely`.** Before the user row is destroyed, walk
  `ContactMessage.find_each`, decrypt each row's settings, and `flush_record` every message whose
  `user_id` or `supervisor_id` is this account. For an attached recording: detach it, set its
  `expires_at` to now, try `delete_remote!` once; a failure (or exception) is logged and left to the
  existing daily expiry sweep, so a flaky S3 call cannot stop the account deletion or loop it.
  Risk: a full-table scan per deletion. Acceptable: feedback volume is small and this runs in a
  background worker. A follow-up can add an indexed column if it grows.
- **B. Add a `user_id` column, backfill, and delete by query.** Rejected for this fix: a migration plus a
  backfill of encrypted rows is a larger change (data-bearing path) for the same result at beta scale.
- **Not done (follow-ups):** time-based purge; rows left by accounts deleted before this fix;
  signed-out messages matched only by email; copies already sent by email or to Zendesk.

## Results

Local environment: this container could not install Ruby 3.4.13 (the Ruby download host is not on its
network allowlist), so specs ran on Ruby 3.3.6 with a scratch copy of the Gemfile that drops only the
`ruby "~> 3.4.3"` line (not committed), Postgres 16, Redis, `RAILS_ENV=test`, throwaway local keys.
CI runs the real Ruby 3.4.

- Before the fix: `TZ=UTC bundle exec rspec spec/lib/flusher_spec.rb -e "flush_user_completely"` gave
  `17 examples, 5 failures, 1 pending` (the 5 new examples; each failed because the message was still there).
- After the fix: the same command gave `17 examples, 0 failures, 1 pending` (the pending one is the
  existing "should remove any public comments by the user").
- Falsification, each restored afterwards: removing the call reds all 5; dropping the `supervisor_id`
  match reds only the supervisor example; matching every row reds only "should keep messages other people
  sent"; removing the `rescue` reds only the storage-failure example.
- Related specs (`flusher`, `contact_message`, `beta_feedback_recording` models, `beta_feedback`,
  `messages`, `beta_feedback_recordings` controllers): `150 examples, 0 failures, 1 pending`.
- Full suite on the branch: `9722 examples, 54 failures, 52 pending`. The same 54 examples on unchanged
  develop (`9d4825a`, separate worktree): `54 examples, 54 failures`. They are environmental here: missing
  built frontend assets (`//= require vendor.js`, offline shell and board pages), ImageMagick drawing
  checks, and DNS. None are in the files this change touches.
- `ruby scripts/capability-check.rb --check`: OK (the `flush_user_completely` def stays on line 491).
