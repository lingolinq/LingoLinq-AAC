# LingoLinq Data Retention Schedule

> # DRAFT - NOT YET ATTESTED
>
> **This successor carries NO attestation of its own.** It supersedes
> `docs/legal/2026-09-14_data-retention.md` (`DOC-4dc241c83a`, attested 2026-09-16), which remains
> frozen and byte-identical. That predecessor was accurate about Render, which was already gone when it
> was written. This successor exists for a different reason: three of its rows described retention
> controls the code does not implement, as the rationale block below sets out. Every attestation statement reproduced below belongs to a predecessor version and is
> retained as history; none of them attests these bytes. Internal use only until the CEO attests
> this file.
>
> **Reason for supersession (2026-09-22).** Three rows of section 2 described retention controls
> that do not exist in the code that runs today. Each was verified by reading the runtime source at
> `origin/develop` e64653c59 before this file was written:
>
> - **User account records.** The predecessor said "plus 2 years of inactivity, then soft-delete".
>   The window in code is **12 months** and the outcome is **permanent destruction**, not a
>   PII-masking soft delete.
> - **Communication logs (`LogSession`).** The predecessor said "3 years default". **No default
>   exists**; `lib/data_policy_enforcer.rb` purges only where a policy sets `retention_months`.
> - **`AuditEvent`.** Not listed at all in any predecessor. The table has **no retention control**
>   and grows without bound.
>
> Every other row is carried forward from the predecessor, including its own
> corrections and its unresolved doc-versus-code gaps. The predecessor's reason for supersession is
> retained below as lineage.
>
> **Rows changed beyond the three above, disclosed 2026-09-25.** An earlier draft of this block
> said every other row was carried forward *byte-identical*, which was not true of three cells and
> would have been frozen by attestation. The `LogSnapshot` mechanism cell was rewritten from
> "**None.** ... is not swept by `Flusher`" to the **Partial** wording now in section 2, because
> `Flusher.flush_user_content` has swept it since `eec90591a`; its retention-window cell was
> corrected at the same time, having been left contradicting the mechanism beside it. The two
> `AiApiLog` cells were updated where they described `LL-3e36a18199` as open, which it has not been
> since Scot closed it on 2026-09-18. No other cell differs from the predecessor.
>
> **Rows changed after that disclosure, 2026-11-06 (#1061, #1060).** The retraction recorded on 2026-08-30 had not reached this draft. Section 1 no longer calls 45 CFR § 164.316(b)(2) an access-log rule. The three `AiApiLog` tier rows no longer rest on a statutory floor or on Article 50 record-keeping, and their tracking pointers name the current data-flow draft. A healthcare-linked `AiApiLog` row was added. The account row now says warnings are not guaranteed and that the shorter path also covers an expired plan. The `PaperTrail` and analytics window cells no longer state an unimplemented window as the retention period, and the `PaperTrail` basis is marked unconfirmed. The `ClusterLocation` window, basis, mechanism and notes cells were corrected, and the HIPAA audit basis was dropped from the `AiApiLog` IP row to match the data-flow draft. The withdrawals are the company's position as recorded in `app/models/ai_api_log.rb`; counsel's confirmation of them (questions 6 and 13) remains open.
>
> **Rows changed 2026-11-08 (#1282).** Four `AiApiLog` tier rows became one row: 12 months for every account, on a basis of business need, enforced by a daily purge; the EU-only purge and its jurisdiction stamp were removed. The `ClusterLocation` row now records a 12-month purge measured from last use. The `PaperTrail` and analytics rows were rewritten to describe what the code does today, with no basis claimed; the analytics row withdraws "aggregates are non-identifiable". No other cell changed.
>
> **Predecessor's reason for supersession (2026-09-14).** The Render backup row carried an explicit end condition, "Ends when
> the Render fallback is decommissioned". That condition has been met: the Render workspace was
> deleted on 2026-09-09 (0 services, 0 databases, 0 disks). The 35 day Render-managed backup window
> no longer exists, and the only surviving copy of pre-cutover production data is a GCS archive
> under a one-year retention policy. Both rows are restated below.
>
> **Also copied forward from PR #969 (2026-09-14), which landed on the predecessor after this
> branch started:** cadence-versus-execution language for `LL-3e36a18199` (scheduler interrupted
> 2026-07-21 to 2026-09-02). Without that copy-forward this successor would have re-asserted that
> retention jobs "run" as of 2026-09-14. See `docs/legal/2026-09-14_scheduler-dispatch-interruption-and-restoration.md`.
> Does not close, downgrade, or re-attest any finding.
>
> **The attester must confirm** the 2026-09-09 deletion date against the vendor record (dashboard
> screenshot or account-deletion email), and decide the Article 17 question raised by the archive
> row's retention policy. **That policy is NOT locked** (`isLocked` absent, verified live
> 2026-09-14), so it is removable by a project admin. This archive must not be called immutable.

**Supersedes:** `docs/legal/2026-09-14_data-retention.md` (`DOC-4dc241c83a`), which remains frozen
and keeps its 2026-09-16 attestation over its own bytes. This dated record is the operative
retention schedule from 2026-09-22 forward.
**The document register (`audit-reports/DOCUMENT-REGISTER.json`) is the authoritative record of
this file's attestation state.**

**Owner:** Privacy Office (privacy@lingolinq.com)
**Last reviewed:** 2026-09-22 (this successor; predecessor 2026-09-14, attested 2026-09-16 by Scot Wahlquist, CEO)
**Next review:** 2027-04-20 (unchanged. This successor is a targeted doc-versus-code correction of three rows, with the further rows disclosed above, and does NOT reset the review clock)
**Earlier in the same lineage:** attested `docs/legal/DATA_RETENTION.md` (DOC-bff9acf51f), also frozen. Retained here as lineage, not as this record's direct predecessor.
**Attestation history:** first attested 2026-06-21. That attestation covered an earlier revision:
PR #569 (2026-07-10) and PR #656 (2026-07-22) rewrote the AI-log retention rows, and the
2026-07-22 Gate 1 cutover moved the production database off Render, which the backup rows did not
reflect until the 2026-07-23 correction below. Re-attested 2026-07-23 against the then-current
revision. This 2026-08-09 draft supersedes that attested cut for the Flusher erasure updates in
PR #721. That draft was itself superseded, and this 2026-09-22 record is the one now awaiting CEO attestation.
**Related:** `docs/legal/2026-09-14_incident-response-breach-runbook.md`, `docs/legal/2026-09-14_subprocessor-register.md`, `docs/legal/2026-09-14_compliance-data-governance.md` (the current heads; the predecessors `BREACH_RUNBOOK.md`, `SUBPROCESSORS.md` and `COMPLIANCE.md` remain frozen)

## 1. Purpose

This schedule documents how long LingoLinq keeps each category of data, the legal basis for that window, and how deletion is executed. It is designed to satisfy:

- GDPR Article 5(1)(e) storage-limitation requirements
- HIPAA documentation retention under 45 CFR § 164.316(b)(2)(i), which attaches its six-year period to required Security Rule documentation. Our reading, drafted for counsel as question 6 of `docs/legal/2026-08-30_minimum-necessary-privacy-retention-ai-use-counsel-review.md`, is that it does not reach `ai_api_logs`
- FERPA and state student-data laws, including Illinois SOPPA, California SB 1177, and New York Education Law 2-d
- COPPA deletion-on-request obligations at 16 CFR § 312.10
- US federal and state tax-record retention rules

Default retention windows apply unless a customer data processing addendum specifies a shorter window, in which case the contractual window controls.

## 2. Retention Schedule

| Data type | Retention window | Legal basis | Deletion mechanism | Notes |
|---|---|---|---|---|
| User account records (`users` table and dependents) | Active for the life of the account. After **12 months with no write to the account record** a deletion warning cycle begins, and the account is then permanently erased. Shorter paths exist: see the mechanism and notes cells | GDPR Article 5(1)(e); FERPA; contract | `User.check_for_subscription_updates` (`app/models/concerns/subscription.rb`) selects `updated_at < 12.months.ago`, sends up to **two** `deletion_warning` emails at least 3 weeks apart (attempts 1 and 2; nothing is delivered to an account with no email address or with `email_disabled`), then on the next eligible pass takes the `attempts > 2` branch, which sets `schedule_deletion_at = 36.hours.from_now` and sends `account_deleted`; the daily `flush_users` step of `scheduler:dispatch` runs `Flusher.flush_deleted_users`, which **enqueues** `Flusher.flush_user_completely` on a worker (500 rows per run) | **CORRECTED 2026-09-22.** Every predecessor read "Active for the life of the account plus 2 years of inactivity, then soft-delete", with `Flusher.flush_user_completely` named as the mechanism. Both halves of the window were wrong: the code window is 12 months, and the outcome is permanent destruction (`flush_record` plus an `AuditEvent` of type `user_permanently_destroyed`), not a soft delete that masks PII. Exempt from the sweep: accounts with `preferences['never_delete']`, accounts with `allow_log_reports` whose `updated_at` is within 36 months, and the `testing@example.com` fixture accounts. **This is not the only automatic destruction path, and 12 months is not the shortest.** An expired free trial or plan (`expires_at < 1.week.ago` and `updated_at < 4.weeks.ago` with `billing_state == :expired_communicator`) enters the same warning cycle, reaching erasure in roughly 10 weeks. `schedule_deletion_at` is also written by self-serve account deletion (`app/controllers/api/users_controller.rb`) and by **COPPA offboarding consent** (`app/models/user.rb`, `app/workers/offboarding_coppa_expiration_worker.rb`), which its own comment records as irreversible once it fires. **Those two COPPA routes are not equally live, corrected 2026-09-25.** A parental-consent DECLINE schedules deletion immediately and is ungated. The daily EXPIRY sweep is not an operative destruction path by default: `OffboardingCoppaExpirationWorker.mode` returns `:disabled` unless `COPPA_OFFBOARDING_SWEEP_ENABLED` is set to `true` or `report`, and both `:disabled` and `:report` schedule nothing by construction. That variable is set nowhere in this repository, so on any deployment that has not set it explicitly the expiry route destroys no account. The attester must confirm the deployed value before this row is read as an operative window. Note also that the window measures `users.updated_at`, a row-write timestamp rather than a usage timestamp, and the warning loop itself rewrites it. Execution is subject to the same scheduled-dispatch caveat recorded in the `LogSession` row below |
| Communication logs (`LogSession`) | **No default window, and no general purge.** Runs only for users sponsored by an organization that sets `retention_months`, and only for 5 of the log types | GDPR Article 5(1)(e); FERPA; customer contract | `lib/data_policy_enforcer.rb`, dispatched daily at 06:00 UTC via `scheduler:dispatch` (configured cadence; production scheduled dispatch of `rake scheduler:dispatch` was interrupted from 2026-07-21 to 2026-09-02 (finding `LL-3e36a18199`, closed 2026-09-18; the impact of that interruption is still unassessed under open finding `LL-cbc8bc4211`), so this task was not run by the scheduler in that window; whether it ran by any other route has not been established. Captures dated 2026-09-14 record hourly execution from 2026-09-02 and one run of the daily 06:00 UTC block on each of the twelve UTC dates 2026-09-03 through 2026-09-14. Across September 3 to 14, each of the six inspected task summaries appeared once per UTC date and reported zero for its stated result. Six of the eleven daily tasks were inspected; the remainder were not queried. These observations do not verify every daily task, do not establish stored population size or contents, and do not evidence completion of downstream asynchronous work. See `docs/legal/2026-09-14_scheduler-dispatch-interruption-and-restoration.md`.) | **CORRECTED 2026-09-22.** Every predecessor read "3 years default, configurable per user or organization via data policy". Three things were wrong. (1) No default exists: `lib/data_policy_enforcer.rb` skips any organization whose policy sets no positive `retention_months` (`next unless months && months > 0`). (2) There is **no per-user path at all**: the job iterates `Organization.where("data_policy_version > 0")` and then that org's `sponsored_users`, so a standalone account is never reached (open finding `LL-d8072299bf`). (3) Only `RETAINABLE_LOG_TYPES` (`session`, `note`, `assessment`, `eval`, `journal`) are purged; `daily_use`, `modeling_activities` and `profile` sessions are deliberately excluded and have **no** automated purge, including the `profile` sessions whose identifiable summaries are cached into `UserExtra` (open findings `LL-1890f6a922`, `LL-de9c94bf36`, and `LL-caf2528468` for the profile cache). A configured window is enforced within that scope, and district customers commonly set 5 years |
| Communication snapshots (`LogSnapshot`) | **Erased with the account; no cascade from the parent log** | GDPR Article 17; FERPA | **Partial.** `LogSnapshot` is keyed by `user_id`, not by `LogSession`, and has no `dependent: :destroy` and no database foreign key. `Flusher.flush_user_content` does sweep it on full account erasure (`lib/flusher.rb`, since `eec90591a`, 2026-09-03), but nothing removes it when the parent log is hard-deleted | Open finding LL-1e2ab28aab. Individually deletable by the user via the snapshots API; a hard delete leaves the row (label, date range, `device_id`, dangling `location_id`) |
| Audio and video recordings (`UserVideo`, `ButtonSound`) | Tied to user account retention | FERPA; GDPR | `Flusher.flush_user_content` destroys owned rows; Uploadable schedules S3 `remote_remove` for the primary `url`; the `MediaObject` concern additionally schedules removal of the transcription working copy, prior-transcode originals, the video thumbnail, and an abandoned/never-confirmed upload's raw object on destroy | Includes off-board / message-bank voice recordings. Thumbnail removal first lists the video's own S3 objects, which needs `s3:ListBucket` on the uploads-bucket credential in addition to the delete permissions the other categories rely on; this permission is not yet verified in production, with a bounded best-effort fallback (the first five thumbnail indices only, stops at the first gap) if listing fails or is denied. A transcode job whose completion is never recorded (owning record destroyed mid-job, or a lost/never-delivered SNS completion notification) leaves its S3 output with no persisted application metadata for this sweep to discover -- tracked separately as LL-c4566fa37f. LL-854b1d3853 remains open pending independent (dual-reviewer) verification of complete media-object erasure |
| Board definitions (`Board`) | Retained while the owning user or shared copies remain active | Contract; FERPA school-official role | Flusher cascade for owner delete; shared copies persist with their owners | Public boards published to the library follow a separate public-content policy |
| AI API logs (`AiApiLog`), all accounts | **12 months from creation, for every account; configured for daily scheduled execution** | Business need: a record of what was sent and when, checking that identifying details were filtered out, finding and fixing errors, and tracking usage and cost. No statutory basis is claimed | `AiApiLog.purge_old_logs!` (`app/models/ai_api_log.rb`), batched `delete_all`, daily via the `purge_old_ai_api_logs` task in `scheduler:dispatch` (`lib/tasks/scheduler.rake`). Rows tied to an account are also deleted when the account is deleted (`Flusher.flush_user_logs`, `lib/flusher.rb`) | **REPLACED 2026-11-08 (#1282).** One row replaces four tier rows (EU-jurisdiction up to 5 years, children 12 months, all other accounts 24 months, healthcare-linked up to 6 years) and the EU-only `purge_old_eu_logs!` job. The `jurisdiction` stamp that existed only for that job is no longer written; the column stays. Neither 45 CFR 164.316(b)(2) nor EU AI Act Article 50 is a basis for this window (both retracted 2026-08-30, #888). The `ai_api_logs` table was created 2026-02-21 (`db/migrate/20260221000001_create_ai_api_logs.rb`), so no row can be older than 12 months before 2027-02-21. |
| AI API logs (`AiApiLog`), IP address field, all accounts | 90 days; **configured for daily scheduled execution** | GDPR data minimization | `AiApiLog.redact_old_ip_addresses!` daily via `scheduler:dispatch` (`lib/tasks/scheduler.rake`, PR #222) | **CORRECTED 2026-09-14.** This cell previously read "**enforced today**". Production scheduled dispatch of `rake scheduler:dispatch` was interrupted from 2026-07-21 to 2026-09-02 (finding `LL-3e36a18199`, closed 2026-09-18; the impact of that interruption is still unassessed under open finding `LL-cbc8bc4211`), so this task was not run by the scheduler in that window; whether it ran by any other route has not been established. Captures dated 2026-09-14 record hourly execution from 2026-09-02 and one run of the daily 06:00 UTC block on each of the twelve UTC dates 2026-09-03 through 2026-09-14. Across September 3 to 14, each of the six inspected task summaries appeared once per UTC date and reported zero for its stated result. Six of the eleven daily tasks were inspected; the remainder were not queried. These observations do not verify every daily task, do not establish stored population size or contents, and do not evidence completion of downstream asynchronous work. See `docs/legal/2026-09-14_scheduler-dispatch-interruption-and-restoration.md`. On each observed execution the update reported zero affected rows. That does not establish whether qualifying rows existed at other times. As of the 2026-08-17 live re-verification recorded in `docs/legal/2026-08-25_ai-data-flow-classification.md`, `ip_address` was null on all 64 `AiApiLog` rows then present; the table has not been re-queried since, so the current population is unknown. Scoped inspection at commit `4104b657b`: three files reach `AiApiLog.log_ai_call` (`lib/ai_board_generator.rb:679`, `lib/ai_word_predictor.rb:408`, `lib/eval_narrator.rb:314`), covering the `board_generation`, `focus_word_generation`, `word_prediction` and `eval_narration` request types, and `ip_address` does not appear in any of those three files. Other write paths have not been exhaustively inspected; the model assigns the parameter when supplied (`app/models/ai_api_log.rb:91`) and `AiApiLog.redact_old_ip_addresses!` writes the column directly (`:225-229`). Row-lifecycle deletion (when the owning account is deleted) is separate and runs via the Flusher cascade below, which is itself dispatched from the same daily block. |
| Authentication and audit trails (`PaperTrail` versions on User, Board, LogSession and others) | **No retention period is set.** `User.flush_old_versions` deletes LogSession versions older than 1 week, User versions older than 1 month and Board versions older than 6 months, each only when more than 300 such versions exist. Versions of ButtonImage, ButtonSound, ProfileTemplate and EvalProtocol are not trimmed by any job | None claimed | `User.flush_old_versions` (`app/models/user.rb`), queued daily by the `clean_old_deleted_boards` task in `scheduler:dispatch` (`lib/tasks/scheduler.rake`). On account deletion, `Flusher.flush_record` deletes the versions of every record it destroys, matched on `item_type` and `item_id` (`lib/flusher.rb`). `rake db:prune_versions` (30 days, all types, `lib/tasks/db_maintenance.rake`) exists and nothing calls it | **REWRITTEN 2026-11-08 (#1282).** Describes what the code does today; no new purge is added. The earlier "6 years is intended" window and the HIPAA reference are removed. LogSession, ButtonImage and ButtonSound record a version only when the record is destroyed (`has_paper_trail :on => [:destroy]`). |
| Console and administrative audit events (`AuditEvent`) | **No retention limit today; the table grows without bound** | HIPAA 45 CFR § 164.312(b) audit controls; accounting of disclosures | **None.** `app/models/audit_event.rb` defines no purge method and no task in `lib/tasks/scheduler.rake` references the model | **ADDED 2026-09-22.** This category was absent from every predecessor schedule. Rows are written by audited console sessions (`bin/audit_console`) and by permanent-destruction events, and nothing removes them. Undocumented and unbounded retention is itself the finding; no window is asserted here |
| Analytics (`WeeklyStatsSummary`, `TelemetryEvent`) | **No retention period is set.** Per-user weekly summaries are kept until the account is deleted or the user's logs are flushed. Weekly trend rows (`user_id = 0`) are kept indefinitely, including after an account is deleted. Raw `TelemetryEvent` rows are kept indefinitely | None claimed | `Flusher.flush_user_logs` (`lib/flusher.rb`) deletes a user's own `WeeklyStatsSummary` rows on account deletion and on a logs flush requested through `POST flush/logs` (`app/controllers/api/users_controller.rb`). Nothing deletes trend rows. `TelemetryEvent.flush` (6 months) and `ApiCall.flush` exist and nothing calls them | **REWRITTEN 2026-11-08 (#1282).** Describes what the code does today; no new purge is added. The earlier "aggregates are non-identifiable" statement is withdrawn: trend rows store user global ids in `data['user_ids']`, `research_user_ids`, `publishing_user_ids` and `home_board_user_ids` (`WeeklyStatsSummary.track_trends`, `app/models/weekly_stats_summary.rb:306`), and those ids remain after the account is deleted. Per-user summaries also keep each location cluster's IP address and coordinates under `locations` (`app/models/weekly_stats_summary.rb:79,114`); the 12-month `ClusterLocation` purge does not remove those copies. |
| Session cookies and device fingerprints | Session lifetime plus 14 days | GDPR consent or legitimate interest; ePrivacy | Browser expiry plus server-side session purge | EU users require opt-in consent before non-essential cookies |
| ClusterLocation (IP and geolocation) | **12 months after last use; configured for daily scheduled execution** | Data minimization. No statutory basis is claimed | `ClusterLocation.purge_unused!` (`app/models/cluster_location.rb`), batched `delete_all` on `updated_at`, daily via the `purge_unused_cluster_locations` task in `scheduler:dispatch` (`lib/tasks/scheduler.rake`), backed by an index on `cluster_locations.updated_at`. `Flusher.flush_user_logs` also removes a user's clusters on account deletion and on a logs flush | **CORRECTED 2026-11-08 (#1282).** "Last use" is `updated_at`: each time a session joins a cluster, the queued `generate_stats(true)` adds it to the cluster's counters and saves. `created_at` would delete clusters still in use. Deleting a cluster does not remove the IP address or coordinates stored on the sessions themselves (`LogSession.data`), which follow the communication log row above, nor the copies of each cluster's IP address and coordinates kept in weekly usage summaries (`WeeklyStatsSummary` `locations`, written by `Stats.location_use_for_sessions`, `lib/stats.rb`), which follow the analytics row below. |
| Backups (Google Cloud SQL, live production) | 7 most-recent automated daily backups, plus point-in-time recovery over a 7 day transaction-log window | Operational recovery | Managed automatically by Cloud SQL (`lingolinq-prod-pg`, us-central1; daily backup at 08:00 UTC, PITR enabled) | Verified against the live instance 2026-07-23. This replaces the pre-cutover Render 35 day window: the recovery window is now **shorter**. No approved RPO target is recorded in the current runbook or schedule, so this attestation does not assert that the window meets an RPO target. Restoring from backup does not defeat deletion; we re-run deletion jobs post-restore |
| Backups (Render managed PostgreSQL, ENDED 2026-09-09) | Ended. Was a 35 day rolling window while the write-frozen fallback existed | Operational rollback for the 2026-07-22 cutover | No longer executed. Render deleted the instances with the workspace on 2026-09-09 | The end condition this row carried ("ends when the Render fallback is decommissioned") is MET. Render-managed backups no longer exist and nothing can be restored from them. Superseded by the archive row below. Whether Render retains residual copies after account deletion is not confirmed with the vendor; the Render DPA is retained |
| Final Render database archive (`gs://lingolinq-prod-render-archive`) | 1 year from 2026-09-02, under an UNLOCKED retention policy | Evidentiary and operational record of the decommissioned platform | GCS bucket retention policy: `retentionPeriod` 31,557,600s (365.25 days), effective 2026-09-02T17:30:22Z. **`isLocked` is ABSENT, so the policy is not locked and a project admin can shorten or remove it.** NEARLINE, public access prevention enforced, uniform bucket-level access, 7 day soft-delete. Verified against the live bucket 2026-09-14 | Two custom-format `pg_dump` sets taken 2026-09-08 from `lingolinq-prod-db` and `lingolinq-dev-staging-db`, restore-verified into stock PostgreSQL 18.6 with `pg_restore --exit-on-error`, both exit 0. See `RESTORE-MANIFEST-2026-09-08.md` at the bucket root. **Open question for the attester:** an Article 17 erasure request against this archive IS executable. The policy blocks object deletion while it stands, but it is unlocked, so the sequence is remove the policy, then delete. Erasure here is a decision, not a technical impossibility, and this schedule must not claim otherwise. Prod carried no real users at cutover; the 2.4 GB dev/staging dump has not been assessed for real content |
| Incident log (`docs/legal/INCIDENT_LOG.md`) | 7 years minimum from incident close | HIPAA; state breach statutes; legal hold | Manual, only with Privacy Contact approval | Append-only; no deletion without legal review |
| Support tickets | 3 years from last activity | Legitimate interest; tax defense | Help-desk tool retention policy | Tickets referencing PHI follow HIPAA audit retention |
| Billing and tax records | 7 years | IRS recordkeeping guidance; state tax rules | Accounting system scheduled purge | Includes invoices, payment records, purchase orders |
| Marketing consent records | Life of the account plus 3 years | Accountability under GDPR Article 7(1) | HubSpot retention policy; mirrored in user settings | Proves consent or withdrawal of consent on request |
| Pen-test reports and security assessments | 6 years | HIPAA evaluation requirements; SOC program expectations | Secure document store with periodic review | Also retained if required for legal hold |
| Vendor agreements, DPAs, BAAs | Term plus 7 years after termination | Contract statute of limitations; tax | Contract repository retention | Includes AWS BAA, HubSpot DPA, Render DPA |
| Employment and contractor records | 7 years after separation | FLSA, IRS, state employment law | HR system retention | Includes time entries in Clockify |
| Children's data (users under 13) | Account and content are not automatically deleted solely because a user turns 18 | COPPA 16 CFR § 312.10 | Explicit user or verified parental deletion path; no age-based deletion mechanism | Verified parental deletion requests processed within 30 days; applicable legal holds and consent-age requirements remain controlling |
| Supervisor consent records (`SupervisorConsentService`) | Life of the relationship plus 2 years | COPPA, FERPA; accountability | Flusher cascade when parent user is deleted | Token-based, 14 day token TTL |
| Deleted-user tombstones | Indefinite (identifier only, no PII) | Integrity, prevent replay | Tombstones stored outside live tables | Used to prevent recreating deleted identifiers |

### Backup and RPO review (2026-07-23)

The live Cloud SQL configuration was verified with `gcloud sql instances describe lingolinq-prod-pg`:

- Region: `us-central1`
- Automated backups: enabled, 7 retained backups, daily start time 08:00 UTC
- Point-in-time recovery: enabled, with 7 days of transaction-log retention

No approved recovery point objective (RPO) target was found in this schedule, the breach runbook, or
the repository's current infrastructure documentation. The current capability is therefore verified,
but whether it meets the organization's RPO is undetermined and is not asserted by this attestation.
The infrastructure owner must set the target and validate it with a restore exercise. If the target
requires recovery beyond the current 7-day PITR window, increase transaction-log retention and review
backup retention. If the target requires less potential data loss than the tested Cloud SQL recovery
path supports, shorten the backup interval and validate the resulting restore procedure.

## 3. Deletion Mechanism

LingoLinq performs deletion through `lib/flusher.rb`. The Flusher cascades from the top-level record (typically `User` or `Organization`) and removes:

- User settings blob (`users.settings` secure-serialized)
- Associated `Board`, `LogSession`, `UserVideo`, `ButtonSound` (including off-board / message-bank), `AiApiLog`, `Device`, and related connection/integration records swept by `flush_user_content`
- S3 objects for destroyed uploadable media when the URL is unique and marked removable
- External CRM records (HubSpot) when `ExternalTracker` has written them
- Session artifacts and active tokens

Known gaps tracked for remediation: the Flusher cascade must be verified against any newly added model. A 2026 April audit flagged `License`, `UserVideo`, `UserExtra`, `AiApiLog`, `ContactMessage`, and `LogSnapshot`; `License`, `UserVideo`/`ButtonSound`, and `AiApiLog` now have explicit Flusher handling. `LogSnapshot` is swept on full account erasure but not on a hard delete of the parent log (open finding LL-1e2ab28aab). `UserExtra` and `ContactMessage` remain unverified: no claim is made here either way. These gaps are tracked in the findings register (`audit-reports/FINDINGS.json`), which is the single source of truth for remediation status; there is deliberately no separate gap tracker, because a second list would drift from the register.

Retention enforcement jobs are **configured to run** under `lib/tasks/scheduler.rake` at 06:00 UTC daily. Production scheduled dispatch of `rake scheduler:dispatch` was interrupted from 2026-07-21 to 2026-09-02 (finding `LL-3e36a18199`, closed 2026-09-18; the impact of that interruption is still unassessed under open finding `LL-cbc8bc4211`), so this task was not run by the scheduler in that window; whether it ran by any other route has not been established. Captures dated 2026-09-14 record hourly execution from 2026-09-02 and one run of the daily 06:00 UTC block on each of the twelve UTC dates 2026-09-03 through 2026-09-14. Across September 3 to 14, each of the six inspected task summaries appeared once per UTC date and reported zero for its stated result. Six of the eleven daily tasks were inspected; the remainder were not queried. These observations do not verify every daily task, do not establish stored population size or contents, and do not evidence completion of downstream asynchronous work. See `docs/legal/2026-09-14_scheduler-dispatch-interruption-and-restoration.md`. The `DataPolicyEnforcer` reads the org-level effective data policy and applies that organization's window to its sponsored users. It does **not** reach a child organization that inherits a policy rather than setting `data_policy_version` itself, which is the hierarchy shape district customers use (open finding `LL-14edf1a801`).

## 4. Data Subject Rights

Users and authorized representatives may request export or deletion of their personal data at any time by emailing privacy@lingolinq.com or by using the in-product "Export my data" and "Delete my account" controls. Under GDPR we respond within one calendar month; under COPPA parental deletion requests are processed within 30 days. Verified requests trigger the Flusher mechanism described in section 3. For HIPAA-covered tenants, deletion is coordinated with the covered entity per the Business Associate Agreement.

## 5. Legal Holds

A legal hold suspends deletion for the specific data in scope. Legal holds are applied by the Privacy Contact in consultation with counsel and are tracked in `docs/legal/LEGAL_HOLDS.md` (create as needed). Systems honor the hold through a `legal_hold_until` timestamp on the relevant record or by flagging the tenant; automated retention jobs skip any record with an active hold.

**Note added 2026-11-29 (#1282):** the per-record hold described above is not built: no `legal_hold_until` field or tenant hold flag exists in the code or the database schema, so no retention job checks one. What exists is a pause for each of the two daily purges as a whole, the AI request log purge and the location cluster purge. It is a stored setting (`RetentionPurgePause`, `lib/retention_purge_pause.rb`), set from the audited console, and it survives deploys. While it is set, that purge deletes nothing and the scheduler records the run as paused.

**Note added 2026-11-30 (#1282):** `docs/legal/AWS_BAA_ACCEPTED.md` cites the 2026-08-04T05:44:42Z `AiApiLog` row (the one internal verification call: `request_type: word_prediction`, no user attached, no user or student data) as evidence. The 12-month purge deletes that row on or after 2027-08-04. The record quotes only that row's `created_at` and `request_type`; the rest (no user attached, no user or student data in the payload, and that it was the first and only row as of 2026-08-04) are conclusions it records, and they cannot be re-checked by a query once the row is gone. Copying the row's non-personal column values into the evidence store before that date would preserve them; that needs a production read through the audited console.

## 6. Review Cadence

- Annual review of this document every April, or sooner if a law, regulation, or material contract changes.
- Quarterly review of retention job execution logs to confirm the jobs are running as scheduled. **Note added 2026-09-14:** no recurring-review entry corresponding to this control exists in `audit-reports/compliance-calendar.json`, so the register holds no record of its performance. Whether it has been performed outside the register is unverified.
- Each new model or column added to the application must be reviewed against this schedule before it ships to production; the `compliance-check` slash command exercises this review.

## 7. References

- GDPR Article 5(1)(e): storage limitation
- HIPAA Security Rule 45 CFR §§ 164.308, 164.316
- FERPA 34 CFR § 99.31
- COPPA Rule 16 CFR Part 312
- IRS Publication 583 on recordkeeping
- LingoLinq COMPLIANCE.md
- LingoLinq SUBPROCESSORS.md
- LingoLinq BREACH_RUNBOOK.md

---

Footer: LingoLinq users can request export or deletion of their personal data at any time by emailing privacy@lingolinq.com. Deletions are executed through the Flusher mechanism described in section 3 and confirmed back to the requester in writing.
