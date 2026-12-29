# LingoLinq Infrastructure Guide

This document describes the deployment architecture for LingoLinq-AAC. AI agents
(Claude Code, Codex, Copilot) and people should read it before making any
infrastructure change. Last rewritten 2026-09-12 after the Render decommission; the
deploy pipeline itself is the source of truth for anything this page and
`.github/workflows/deploy-cloudrun.yml` disagree on.

## Owner

- **User:** Scot Wahlquist (swahlquist), scot@lingolinq.com
- **GitHub:** lingolinq/LingoLinq-AAC
- **License:** AGPLv3

## Hosting summary

Everything runs on Google Cloud Platform. The Render workspace that hosted the app until
the 2026-07-22 cutover was deleted on 2026-09-09; nothing at `*.onrender.com` belongs to
LingoLinq any more and those hostnames must not be referenced (they are re-registrable
by third parties). Final Render database archives, restore-verified 2026-09-08, live in
`gs://lingolinq-prod-render-archive` under a one-year retention policy (see
`RESTORE-MANIFEST-2026-09-08.md` at that bucket's root).

| Environment | Branch | GCP project | Hostname | Notes |
|---|---|---|---|---|
| production | `main` | `lingolinq-prod` | `app.lingolinq.com` (`lingolinq.com` and `www` 301 to it) | approval-gated deploy |
| staging | `staging` | `lingolinq-nonprod` | `staging.lingolinq.com` | unattended deploy |
| dev | `develop` | `lingolinq-nonprod` | `dev.lingolinq.com` | unattended deploy |
| n8n | n/a | `lingolinq-nonprod` | `n8n.lingolinq.com` | automation; GitHub webhooks and Google Chat point here |

The three nonprod hostnames are Cloud Run domain mappings; the `*.run.app` service
URLs also work and some n8n workflows still use them. Both forms are valid.

## Production architecture

```
app.lingolinq.com
      |
      v
Global HTTPS load balancer (lingolinq-lb-ip: 136.68.41.122) + Cloud Armor
      |
      v
Cloud Run service lingolinq-web
      |
      +--> Cloud SQL PostgreSQL (lingolinq-prod-pg, private IP)
      +--> Memorystore Redis (lingolinq-prod-redis, TLS / rediss://)
      +--> AWS S3 + CloudFront (uploads and media)

Cloud Run worker pool lingolinq-worker  (Resque: priority, default, slow, whenever)
Cloud Run job lingolinq-migrate         (db:migrate before each web rollout)
Cloud Run job lingolinq-probe           (health-checks each new web revision before it takes traffic)
Cloud Run job lingolinq-scheduler       (scheduled rake tasks; see below)
```

| Resource | Type | Purpose |
|---|---|---|
| `lingolinq-web` | Cloud Run service | Rails web app behind the load balancer |
| `lingolinq-worker` | Cloud Run worker pool | Resque workers |
| `lingolinq-migrate` | Cloud Run job | runs migrations; also the recipe for one-off `rails runner` work (override args, `USER_KEY` required) |
| `lingolinq-probe` | Cloud Run job | deploy health check (`bin/deploy-health-probe`). Runs inside the VPC so it can still reach the new revision's tagged `run.app` URL once public ingress is closed. Needs `--vpc-egress all-traffic` on the job and Private Google Access on `lingolinq-subnet`; no secrets or database connection |
| `lingolinq-scheduler` | Cloud Run job | scheduled rake tasks. The job is deployed on every release; whether Cloud Scheduler triggers are attached must be verified live (`gcloud scheduler jobs list`) before assuming the tasks run. Missed-run detection: see "Scheduler liveness" below. Staging's copy, `lingolinq-scheduler-staging` in `lingolinq-nonprod`, runs once a day; see the Staging bullet under "COPPA offboarding sweep" |
| `lingolinq-prod-pg` | Cloud SQL PostgreSQL | private-IP only |
| `lingolinq-prod-redis` | Memorystore Redis | TLS; app connects with `rediss://` |
| `lingolinq-lb-ip` | global address | `136.68.41.122`; trusted as a proxy in `config/application.rb` (`trusted_proxies`). If it changes, change it there too, or every client shares one rate-limit bucket. Never release it while that line names it. |
| Google-managed certificate | SSL | `app.lingolinq.com`; recreate a cert stuck in `FAILED_NOT_VISIBLE` before touching DNS |

### Scheduler liveness (missed-run detection)

Production alerting can see a scheduler run that FAILS. Until this was added it could not
see one that never happened, and those are different events: `PROD Cloud Run job execution
FAILED` filters on `metric.label.result="failed"`, and a run that does not happen produces
no execution to count.

That gap was not theoretical. From 2026-07-21 (the day before the GCP cutover, when the
Render cron was suspended) to 2026-09-02, `scheduler:dispatch` was not run by the scheduler,
and nothing alerted. The retention, purge, flush and expiry tasks it dispatches, including
`Flusher.flush_deleted_users` (a GDPR Art. 17 concern), were not run by it either. Whether
any ran by another route is not established; see
`docs/legal/2026-09-14_scheduler-dispatch-interruption-and-restoration.md`. Findings
`LL-3e36a18199` (closed on this control) and `LL-cbc8bc4211` (the impact assessment).

The detector is a Cloud Monitoring **metric-absence** policy on
`run.googleapis.com/job/completed_execution_count` for the `lingolinq-scheduler` job in `us-central1`,
firing after 90 minutes with no completed execution, with a reminder every 24 hours while
the incident stays open. Across 398 completed executions from 2026-09-02 to 2026-09-19 the
longest gap between completions was 69.7 minutes, so 90 minutes leaves about 20 minutes of
headroom. It is not immune to false alarms: the task timeout is 3000s, so one execution
finishing more than about 30 minutes later than usual can trip it. The window is deliberately
far shorter than a day, because the 06:00 UTC daily block carries the retention work and has
no catch-up.

```bash
scripts/gcp/prod-scheduler-liveness-alert.sh --check   # read-only; exit 0 OK, 1 FAIL, 3 NOT YET ARMED
scripts/gcp/prod-scheduler-liveness-alert.sh --apply   # create or update it (WRITES to prod)
```

`--check` compares the live policy with the committed definition in
`scripts/gcp/prod-scheduler-liveness-alert.json`: condition, channel, runbook text and
reminders. It requires exactly one policy with that exact name and an enabled channel.

**Limits of metric absence (Google's documented behaviour).**

- **It cannot fire until it has seen a data point after it was installed or last modified.**
  Re-applying while the scheduler is already stopped leaves it silent. `--check` reports that
  state as NOT YET ARMED.
- **Metrics of deleted resources are not considered.** If the `lingolinq-scheduler` job itself
  is deleted, this alert stays silent, and so does the FAILED policy. A job-independent second
  control, for example on Cloud Scheduler attempt errors, is an open follow-up.

**Delivery, proven 2026-09-18.** The policy was applied that day
(`alertPolicies/16889750021495574173`). To prove the email channel it notifies actually
delivers, a temporary threshold policy on the same channel was created to fire at once on the
healthy state (a completed execution in the last hour). Scot confirmed the email arrived, and the
temporary policy was deleted. The Cloud Monitoring API has no "send test notification" method,
which is why a firing policy was used. All four production policies notify that same channel
(`notificationChannels/2035727736516782378`), so this proves delivery for each of them at the
channel level. `--check` fails if the channel has been changed since that proof
(`DELIVERY_PROVEN_AT` in the script); re-prove delivery the same way, then update it.

**Firing, proven 2026-09-19, without an outage.** A temporary copy of the policy with the same
filter and aggregation, a 30-minute window and no notification channel was created at
06:17:57Z. The last completed execution before it was at 06:02:56Z. The copy opened incident
`0.oct1kkuk1c7n` at 06:42:53Z, while production was healthy and simply between hourly runs, and
closed it at 06:24 past the next hour (07:06:24Z), after the 07:01:22Z execution completed. The
temporary policy was then deleted. This shows the absence condition both fires and clears on this
metric. It also showed that a data point written shortly before a policy change arms it, which is
the rule `--check` uses. The filter was later scoped to `us-central1`. A read-only
time-series query showed it selects the same single series with the same points, so the result
carries over.

Secrets are read from GCP Secret Manager by name (`--set-secrets` in the deploy
workflow). The list each project must hold is in the workflow header. Authentication
from GitHub Actions is keyless (Workload Identity Federation); production's provider
admits only `refs/heads/main`, nonprod's only `refs/heads/staging` and
`refs/heads/develop`.

## Staging and dev (nonprod)

Staging and dev share one project (`lingolinq-nonprod`), one Cloud SQL database, one
Redis, one Secret Manager secret set, and ONE worker pool (`lingolinq-worker-staging`)
that runs the staging image. Resources carry a `-staging` or `-dev` suffix. Consequences:

- A job-class, argument-shape, or queue change on `develop` is not runnable until it
  merges to `staging`; dispatching it from dev enqueues work the staging worker cannot
  process.
- A `develop` migration lands in the database staging serves. Migrations must be
  expand-contract everywhere, and a destructive migration on `develop` breaks staging
  immediately.
- Dev deploys the web service and runs its own migrate Job but never a worker pool or
  scheduler (gated on the `DEPLOY_WORKER` environment variable).

## Deploy pipeline

`.github/workflows/deploy-cloudrun.yml` runs on push to `main`, `staging`, and
`develop`. A push to `main` creates a production deployment that proceeds once a
reviewer approves it in the `production` GitHub environment. Order: migrate Job, then a
new web revision with no traffic, two consecutive health probes on its tagged URL (sent by
the `lingolinq-probe` job from inside the VPC), traffic pinned to that revision by name, then the worker pool is replaced. Rollback is a
`gcloud run services update-traffic ... --to-revisions <name>=100` (see the PR
template); it never rolls the schema back, which is why migrations are expand-contract.

Hotfix branches may merge directly into `main`; what makes automatic deploy safe is the
set of required checks on `main` (with `enforce_admins` on), the environment approval,
the WIF ref conditions, and the candidate rollout, not branch provenance.

### Weekly release gate

The weekly workflow opens the `staging` to `main` PR with `GITHUB_TOKEN`.
That token does not trigger the gate's `pull_request_target` workflow when
the bot opens or edits the PR. The gate does listen for an `edited` event
from a maintainer. See [GitHub's workflow trigger rules](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs).

If `data-bearing-paths/main` is missing, have a maintainer make a real edit
to the release PR description, such as recording the staging verification.
Wait for the data-bearing workflow, then check the status on the PR's current
head. If the head moved, read the status again on the new head. Set
`release_pr` to the release PR number before running this check.

```bash
set -o pipefail
head_sha=$(gh pr view "$release_pr" --repo lingolinq/LingoLinq-AAC --json headRefOid --jq '.headRefOid') &&
  gh api --paginate "repos/lingolinq/LingoLinq-AAC/commits/$head_sha/statuses?per_page=100" |
    jq -s '([.[][] | select(.context == "data-bearing-paths/main")] | first // empty) |
      {state, source: .creator.login, run: .target_url}'
```

The check must report success from the configured data-bearing App on that
head before merging. Empty output after a successful command means the
status is still missing. If the edit produces no workflow run, check the
repository's Actions event policy for the gate.

For gate rollout, include a bot-created weekly release PR with a new staging
head and no existing verdict. Confirm that the maintainer edit starts the
gate and the App posts the expected verdict on that same head. Record the
head SHA and run URL with the rollout evidence.

## AWS (account 239044785114)

- IAM user `lingolinq-app` for the Rails app: S3 read/write only; Cloud Run uses a
  separate least-privilege IAM user minted in `scripts/gcp/iam/`.
- Buckets: `lingolinq-prod-uploads`, `lingolinq-dev-uploads`,
  `lingolinq-staging-uploads`, `lingolinq-uploads` (legacy), `lingolinq-*-static`,
  `lingolinq-logs-*`. Upload buckets: ACLs disabled (BucketOwnerEnforced; the app's
  `acl: public-read` is ignored), versioning on. CORS is pinned to the app hostnames of
  the cutover; re-check every bucket whenever a hostname changes.
- `lingolinq-prod-uploads` also has Block Public Access: it is read through CloudFront
  (Origin Access Control) or presigned GETs, never public object URLs (the
  `UPLOADS_S3_NO_ACL` comment in `.github/workflows/deploy-cloudrun.yml`).
- `lingolinq-dev-uploads` (dev and staging both use it) allows anonymous reads on `*`
  except session logs (`extras*/LogSession/*`), `extras-cache*`, and the import,
  download and feedback-recording prefixes, which it refuses without a signature
  (Scot, 2026-12-18). Nonprod has no `UPLOADS_S3_CDN`, so the app hands out raw bucket
  URLs and reads two kinds of button list unsigned: the set's list
  (`extras*/BoardDownstreamButtonSet/*`) and, for a viewer who cannot see every board in
  the set, a per-viewer list (`extras-cache*/button_set_cache/*`). A deny over either
  breaks Find a Button and word prediction there. The deny still covers `extras-cache*`,
  so on dev and staging Find a Button fails for a viewer who cannot see every board in a
  set; left as is (Scot, 2026-12-21: an unlikely case, and production is not affected).
  The other buckets' policies are not recorded here.
- Prefixes: `images/*`, `sounds/*`, `downloads/*`, `extras*/*`, `imports/*`.
- CloudFront (`UPLOADS_S3_CDN`) fronts production uploads.
- Other AWS integrations: SES (email), SNS (notifications), MediaConvert (media; Elastic Transcoder was discontinued 2025-11-13),
  Bedrock (runtime AI; credentials provisioned separately from developer tooling).
- MediaConvert (issues #966, #981): `lib/transcoder.rb` submits jobs only when
  `MEDIACONVERT_ROLE_ARN` and `UPLOADS_S3_BUCKET` are set. `MEDIACONVERT_QUEUE_ARN` is
  optional in nonprod (omit = account Default queue) and required in production so jobs
  cannot land on the shared nonprod queue. `MEDIACONVERT_ENDPOINT` is optional. Completion
  is EventBridge -> SNS -> `POST /api/v1/callback`. Subscription confirmation needs
  `SNS_ARNS` (one topic ARN per environment; the deploy shape check rejects commas) and
  `SNS_REGION` on the web service. Those GitHub vars are `APP_SNS_ARNS` and
  `APP_SNS_REGION` in `deploy-cloudrun.yml`. Applied IAM documents live in
  `scripts/gcp/iam/`. Staging uses `lingolinq-dev-uploads`; subscribe only the staging
  host on the nonprod topic (staging and dev share one database). Convert_* still logs
  and returns false when the Role is unset.

### SES events and alarms

- **Pipeline.** Every environment sets `SES_CONFIGURATION_SET=lingolinq-transactional`
  (`APP_ENV_VARS_STATIC` in `deploy-cloudrun.yml`), so `SesConfigurationSetInterceptor`
  (`config/initializers/amazon_ses.rb`) tags all mail, staging included. The configuration
  set publishes SEND, REJECT, BOUNCE, COMPLAINT, DELIVERY and DELIVERY_DELAY to SNS topic
  `lingolinq-ses-events` (us-west-2). Two SQS queues subscribe to it:
  - `lingolinq-ses-events`: every event, 14-day retention, no raw delivery. Nothing reads
    it: it is the per-message delivery record finding LL-42a24ee911 asked for. Provisioned
    by `scripts/gcp/phase5-ses-config-set-setup.sh`.
  - `lingolinq-ses-feedback`: only Bounce and Complaint (`FilterPolicyScope=MessageBody`,
    `FilterPolicy {"eventType":["Bounce","Complaint"]}`), 14-day retention, raw delivery
    off, with dead-letter queue `lingolinq-ses-feedback-dlq` after 24 receives (about a day
    of hourly runs). Provisioned by `scripts/gcp/ses-feedback-queue-setup.sh`
    (`--dry-run`, `--apply`, `--check`).
- **Consumer.** `SesEventsWorker` (`app/workers/ses_events_worker.rb`) reads
  `lingolinq-ses-feedback` in the hourly block of `scheduler:dispatch`, up to 100 receives
  of 10 messages per run. Permanent bounces (every subtype, including
  `OnAccountSuppressionList`) call `UserMailer.bounce_email`, which turns email off for
  every user with that address and records `email_disabled_reason: 'bounce'` and
  `email_disabled_at` (only when the flag goes from off to on; PaperTrail whodunnit
  `system:ses-events`), on a locked row without moving `updated_at`, which is the inactivity
  sweep's activity clock. An account already off for another reason is left alone. Only
  addresses in the event's `mail.destination` are acted on: `bouncedRecipients` can come
  from the bouncing server's own report.
  Complaints are counted but not acted on (owner decision, 2026-11-09). Transient bounces
  are deleted without action. Malformed messages are counted and deleted. A message whose
  handling raised stays on the queue for the next run, and the task then fails so the
  execution goes red. Logs carry counts and event types only. Parsing:
  `app/models/ses_event.rb`. Changing a user's email to a different address clears the
  flag, reason and time (`User#process_params`).
- **Env var.** `SES_EVENTS_QUEUE_URL` (GitHub environment variable
  `APP_SES_EVENTS_QUEUE_URL`), optional; unset means the worker is a no-op. Set it in the
  **production** environment only: staging events reach the same queues, and two
  consumers would split one. A production consumer acting on a staging bounce is
  accepted, because a permanent bounce is a property of the mailbox. Value after rollout:
  `https://sqs.us-west-2.amazonaws.com/239044785114/lingolinq-ses-feedback`. Never set it
  by hand on the service or Job; the next deploy's `--set-env-vars` removes it.
- **IAM.** `scripts/gcp/iam/lingolinq-cloudrun-s3-ses-policy.json` statement
  `SQSConsumeSesEventsQueue` grants `sqs:ReceiveMessage`, `sqs:DeleteMessage` (also covers
  `DeleteMessageBatch`) and `sqs:GetQueueAttributes` to `lingolinq-cloudrun-prod`. During
  the rollout it lists both queues; the last rollout step removes `lingolinq-ses-events`.
  The repo file is a mirror; apply it as a new policy version.
- **Alarms.** `scripts/gcp/ses-reputation-alarms.sh` (`--dry-run`, `--apply`, `--check`)
  creates SNS topic `lingolinq-ses-alarms` with an email subscription (recipient from
  `ALARM_EMAIL` or `--email`) and five CloudWatch alarms: `Reputation.BounceRate >= 0.02`
  (AWS reviews at 5%, may pause at 10%), `Reputation.ComplaintRate >= 0.0005` (AWS reviews
  at 0.1%, may pause at 0.5%), `ApproximateAgeOfOldestMessage >= 3h` on
  `lingolinq-ses-feedback` (the consumer is not draining it), any message on the DLQ, and
  `NumberOfNotificationsFailed >= 1` on the topic (SNS could not deliver to a queue and
  does not retry). The stale alarm does not catch one message that keeps failing (SQS
  drops a message received 3 or more times from that metric); the DLQ alarm does. The
  subscription delivers nothing until its confirmation link is clicked.
- **Send-failure alert (GCP).** `scripts/gcp/prod-mail-failure-alert.{json,sh}`
  (`--check`, `--apply`): a log-match policy on `[inactivity sweep] mail stopped`,
  `SES delivery failed`, and `[job failed] <Mailer> . deliver_message` from the scheduler Job,
  the web service and the worker pool, on the scheduler liveness alert's proven channel.
  Every failed Resque job logs `[job failed] <class> . <method> <error class>`
  (`lib/job_failure_log.rb`, a Resque failure hook on `Worker` and `SlowWorker`; no
  arguments or error message). Confirm once that app logs are `textPayload` (the command is
  in the script header).
- **Moving messages out of the DLQ.** After fixing the cause, an admin principal runs
  `aws sqs start-message-move-task --source-arn arn:aws:sqs:us-west-2:239044785114:lingolinq-ses-feedback-dlq --region us-west-2`
  (no destination: messages go back to the queue they came from), and checks progress with
  `aws sqs list-message-move-tasks --source-arn <same>`. A DLQ message keeps its original
  enqueue time, so it expires 14 days after SES published it. Do not inspect it with
  `receive-message`: each receive counts.
- **What `email_disabled` suppresses**: every mail sent through `General#mail_message` via
  `Notifiable#channels_for`, except `password_changed`, `email_changed`,
  `email_changed_prior_address` and `forgot_password`. `Api::UsersController#forgot_password`
  sends a reset to an account whose email a bounce turned off (owner decision, 2026-11-09)
  and to no other disabled account; demo logins carry reason `demo`
  (`DemoDistrict::Seeder.disable_email!`). The inactivity sweep still proceeds for an
  account whose notice is not sent, and writes AuditEvent `inactivity_notice_not_sent` with
  the step and reason (`email_disabled` or `no_address`). Mail sent with `mail(...)`
  directly (parental consent, `login_no_user`, `utterance_share`, `lesson_assigned`, admin
  mail) is not gated. Full list: `docs/task-management/2026-10-14_ses-bounce-handling.md`.

**Production rollout order** (each step only after the one before it is verified):

1. `scripts/gcp/ses-feedback-queue-setup.sh --dry-run`, then `--apply`, then `--check`
   (admin principal). From here the new queue collects bounces and complaints; the old
   queue keeps everything. The same run adds a topic-policy Deny so only the
   `lingolinq-transactional` configuration set can publish to `lingolinq-ses-events` (the
   consumer acts on whatever arrives, so any other publisher could forge a bounce). Confirm
   SES events still arrive after it: send one mail from the app and check that
   `ApproximateNumberOfMessages` on `lingolinq-ses-events` goes up. If it does not, remove the
   `DenyPublishExceptSesConfigSet` statement and stop.
2. Apply the IAM policy (both queues) as a new default version of `lingolinq-cloudrun-s3-ses`
   (admin principal with MFA; see `scripts/gcp/iam/README.md`). Diff the live default
   version against the repo file first, then
   `aws iam create-policy-version --policy-arn arn:aws:iam::239044785114:policy/lingolinq-cloudrun-s3-ses --policy-document file://lingolinq-cloudrun-s3-ses-policy.json --set-as-default`.
   A managed policy keeps at most five versions; delete the oldest non-default one first if
   needed.
3. **Gate:** read the SES account's suppression setting:
   `aws sesv2 get-account --region us-west-2 --query SuppressionAttributes`. Do not go on
   until the owner has seen the answer. If `BOUNCE` is listed, SES drops mail to a suppressed
   address without sending it (and without counting it against reputation), so the reset a
   bounce-disabled user asks for will not arrive. If `BOUNCE` is NOT listed, every reset to a
   bounced address is a new hard bounce that counts toward `Reputation.BounceRate`; resets
   are capped at 6 per account per window (`Passwords#generate_password_reset`), but the
   owner decides whether that is acceptable before the code ships.
   **Result (2026-11-12, read by Scot in the SES console):** the account-level setting
   suppresses both bounces and complaints. Not yet read: whether the `lingolinq-transactional`
   configuration set overrides it (SES console, Configuration sets, Suppression list options,
   or `aws sesv2 get-configuration-set --configuration-set-name lingolinq-transactional --region us-west-2 --query SuppressionOptions`).
   `scripts/gcp/phase5-ses-config-set-setup.sh` sets no override, so the account setting
   applies unless one was added by hand; confirm before step 4. With the account setting in
   force, a reset sent to a bounced address is accepted, not delivered, and does not count
   toward `Reputation.BounceRate` (it still counts toward the daily sending quota). A
   bounce-disabled user recovers when the address is changed to a different one, which clears
   the flag: the user (while signed in), a supervisor with edit permission, a full
   organization manager, or a site admin can change it on the profile edit page; full
   organization managers and site admins can also set a password in Support Actions
   (`app/models/user.rb:86,88`, `users_controller.rb:210`). A complaint does not turn email
   off, and neither does later mail to that address: SES reports it as a Complaint event with
   `complaintSubType` `OnAccountSuppressionList`, which the consumer counts and ignores
   (`app/models/ses_event.rb` `classify_complaint`). Whether that subtype should turn email
   off is an open owner decision.
4. Merge and release the code to `main`. With the variable unset, the scheduler logs
   `process_ses_events ... skipped`.
5. Drain the old queue's backlog once: set `APP_SES_EVENTS_QUEUE_URL` in the `production`
   environment to the OLD queue
   (`https://sqs.us-west-2.amazonaws.com/239044785114/lingolinq-ses-events`) and deploy.
   Watch the hourly `[process_ses_events]` and `[SES events]` lines until a run shows
   `failed 0` and receives fewer than 1000 messages. Real bounces in the backlog will turn
   those users' email off. This run deletes the old queue's messages, the one time it does.
6. Switch the variable to `lingolinq-ses-feedback` and deploy. Events published since step 1
   were on both queues; handling one twice is harmless (`bounce_email` skips an account
   already off).
7. `ALARM_EMAIL=<address> scripts/gcp/ses-reputation-alarms.sh --dry-run`, then `--apply`,
   click the confirmation link, and run `--check`.
8. `scripts/gcp/prod-mail-failure-alert.sh --apply`, then `--check`, after confirming the
   `textPayload` assumption in its header.
9. Remove `lingolinq-ses-events` from the IAM statement (repo file and a new policy version)
   once a run on the new queue shows `failed 0`.

## Background jobs (Resque)

Queues: `priority` (board downloads/exports, Progress actions, translations), `default`,
`slow` (transcoding, large imports, button-set updates), `whenever` (overflow:
`User#track_boards` under `any_queue_pressure?`, `LogSession#update_board_connections`
under `queue_pressure?`, LessonPix batch image cache, daily `BoardContent.link_clones`).
Worker start command:

```
env QUEUES=priority,default,slow,whenever INTERVAL=0.1 TERM_CHILD=1 bundle exec rake environment resque:work
```

Keep `whenever` last so Resque prefers the other three. The Cloud Run entrypoint
(`bin/docker-worker-entrypoint`) defaults `QUEUES` to this list; the deploy workflow
does not override it. Do not set `QUEUES` by hand on the live worker pool: the next
deploy uses `--set-env-vars`, which replaces the whole set. Local `Procfile`
`resque_slow` uses the same four queues.

Cloud Run sends SIGTERM with a short grace period; the BoyBand wrapper requeues
in-flight jobs, so non-idempotent jobs can run twice.

Board download flow: UI POSTs `/api/v1/boards/:id/download`; `BoardsController#download`
calls `Progress.schedule(board, :generate_download, ...)` onto `priority`; the worker
runs `Board#generate_download` through `Converters::Utils.board_to_remote`; the file
lands under `downloads/` and the UI polls the progress URL.

Common issues: stuck at "Initializing..." means no worker is draining the queue (wrong
database, wrong Redis namespace, or worker down); S3 access denied on images means a
bucket policy narrower than `*`; silent job failures sit in the Resque failed queue
(`RedisInit.errors` in a console).

Seeds and board imports (`db:seed`, the `lingolinq:import_*` and `openaac:` tasks) upload
pictures, so they run where the app's full environment is: the scheduler Job pattern
(`docs/ops/staging-translate-library-job.md`), not a boot-secrets-only migrate Job. In a
deployed environment without S3 the importer refuses before creating any board
(`Uploader.ensure_deployed_uploads_configured!`, lingolinq_mobile#3).

Redis namespace isolation uses `REDIS_NAMESPACE_SUFFIX` (`config/initializers/resque.rb`);
staging and dev share `-dev` on the nonprod Redis.

## Console and one-off work

Use `bin/audit_console` from a Cloud Run exec shell or through the `lingolinq-migrate`
job with overridden args. It sets `USER_KEY`, which the audited-session control requires
in production and which attributes record writes via PaperTrail. `rake`, other
`bin/rails` subcommands, and `psql` are not audited; prefer the console.

The migrate Job carries the workers' `REDIS_NAMESPACE_SUFFIX`, and the deploy refuses to run it
when its suffix differs from the draining worker pool's (in dev, staging's shared pool). Before
that change, nonprod migrate Jobs had no suffix, so every job a one-off run enqueued went to the
`lingolinq` namespace, which no nonprod worker reads (lingolinq_mobile#3). The fix reaches each
Job at its next deploy, and `lingolinq-migrate-staging` only once the workflow change is on
`staging`. `lingolinq-migrate-dev` runs the develop image while the shared worker runs staging's,
so a one-off there that enqueues a job class or arguments that exist only on develop fails on
the worker; use `lingolinq-migrate-staging` for one-offs whose code is on staging.

## Key environment variables

Required for each web service and its worker: `DATABASE_URL`, `REDIS_URL`,
`REDIS_NAMESPACE_SUFFIX`, `RAILS_ENV` / `RACK_ENV`, `RAILS_MASTER_KEY`, `AWS_KEY` /
`AWS_SECRET`, `UPLOADS_S3_BUCKET`, `STATIC_S3_BUCKET`, `DEFAULT_HOST`,
`SECRET_KEY_BASE`, `SECURE_ENCRYPTION_KEY`, `SECURE_NONCE_KEY`, `COOKIE_KEY`. See
`.env.example` for the full list and the deploy workflow header for which are secrets.

### Offline app shell (`OFFLINE_APP_SHELL`)

Lets the web app open with no network once it has been added to a Home Screen and has synced
(`lib/offline_shell.rb`). Rails serves a service worker at `/sw.js` that keeps a copy of a generic app
page (`/offline-shell`) and the files it loads; board data is already on the device.

- **Trusted devices only.** Even when it is on, the app keeps the worker only on a device the
  signed-in user chose "Trust this Device" for. Signing in as "This is a Shared Device" removes the
  worker and its copy, so a shared device does not open offline (offline, nothing can end the last
  person's session there).
- **Setting:** `OFFLINE_APP_SHELL=on` on the web service turns it on; unset or any other value is off.
  It comes from the GitHub environment variable `APP_OFFLINE_APP_SHELL` (Settings > Environments >
  dev / staging / production > Environment variables) through `deploy-cloudrun.yml`. Roll out dev
  first, then staging, then production.
- **Turning it off (the kill switch):** set `APP_OFFLINE_APP_SHELL` to `off` (or delete it) and redeploy;
  the deploy moves traffic to the new revision after its health probe. `gcloud run services update
  --update-env-vars OFFLINE_APP_SHELL=off` on its own changes nothing users see: the service serves a
  revision pinned by name (see the deploy section), so the update makes a new revision with no traffic.
  To skip the deploy anyway, follow it with `gcloud run services update-traffic <web service> --region
  us-central1 --to-revisions <new revision>=100` (this skips the health probe), and change the GitHub
  variable too, or the next deploy turns it back on. With the setting off, `/sw.js`
  serves a worker that deletes its caches and unregisters itself, and the app itself removes the worker
  and deletes its caches when the page says the setting is off (it can unregister before the browser
  has fetched that removal worker). Each device drops both the next time it opens the app online.
- **Do not remove the `/sw.js` route** to turn the feature off, now or later: a 404 there does not
  unregister an installed worker. The route must keep serving the removal worker.

### COPPA offboarding sweep (`COPPA_OFFBOARDING_SWEEP_ENABLED`)

The daily 06:00 UTC scheduler run includes `OffboardingCoppaExpirationWorker`
(`app/workers/offboarding_coppa_expiration_worker.rb`). For a legacy offboarding account whose
parent declined and whose export did not go through, it exports the account and schedules its
deletion 36 hours later. Deletion cannot be undone, so the sweep is off unless this is set.

- **Setting:** the GitHub environment variable `APP_COPPA_OFFBOARDING_SWEEP_ENABLED`, read by
  `deploy-cloudrun.yml` and passed to the scheduler Job only (never the web service, worker pool or
  migrations). The value must name the environment it is in: `staging:report` or `staging:true` in
  the `staging` environment, `production:report` or `production:true` in `production`. `report` is a
  dry run that logs what it would do and changes nothing; `true` deletes. Unset means off.
- **Scope:** set it only under Settings > Environments > <env> > Environment variables, never at
  repository or organization scope. A value at those scopes is the fallback for every environment;
  a value naming another environment, or any other value, fails the deploy before anything is
  deployed.
- **Which deploys apply it:** only a deploy that updates the scheduler Job, which happens when the
  environment's `DEPLOY_WORKER` is `true` (production and staging). That step reads the value back
  from the Job and prints `Scheduler Job <name> COPPA offboarding sweep mode (read back): <mode>`;
  that line is the confirmation for turning it on or off. It is printed right after the Job is
  updated, before the step's other checks. No line means the mode is unconfirmed (the step did not
  run, or reading the Job failed): check it with `gcloud run jobs describe <name>`.
- **Dry run before turning it on:** set `<env>:report`, deploy, and read the next 06:00 UTC run's
  `[OffboardingCoppaExpiration] mode=report` line: the count, and up to 200 `global_id`s with
  their reason. Do this again right before enabling, not from an old count. A one-off dry run on
  the `lingolinq-migrate` Job (as in #902) needs `RAILS_LOG_TO_STDOUT=true` in the execution
  overrides, or its log lines never reach Cloud Logging.
- **Turning it on:** set `<env>:true` and deploy. Not before a retry cap exists: an account whose
  export keeps failing is claimed and released, and so rewritten, on every daily run with no limit,
  which also keeps it out of the 12-month inactivity purge (that purge selects on `updated_at`).
- **Staging:** since 2026-12-28 the Cloud Scheduler trigger `lingolinq-scheduler-staging-daily`
  (`lingolinq-nonprod`, `us-central1`, `5 6 * * *` UTC) starts its scheduler Job once a day, so the
  hourly and daily tasks both run at 06:05 UTC, on the database and queue staging shares with dev.
  The deploy workflow does not manage the trigger. The daily tasks, the sweep included, run only
  when the Job starts between 06:00 and 06:59 UTC (`lib/tasks/scheduler.rake`, `hour == 6`).
  Started by hand at any other hour it runs only the hourly tasks and prints no sweep line. To stop
  the daily run: `gcloud scheduler jobs pause lingolinq-scheduler-staging-daily --project
  lingolinq-nonprod --location us-central1` (`resume` turns it back on).
- **Turning it off:** delete the variable and deploy. Removing the value from the Job by hand
  (`gcloud run jobs update --remove-env-vars`) stops it until the next deploy, which puts it back
  while the variable still exists, so always delete the variable too. A run already in progress
  finishes in the mode it started with (a daily run can last up to 50 minutes), so also check
  `gcloud run jobs executions list --job <name>` and cancel a running execution.

## Development environment

WSL2; Ruby 3.4.13 (`.ruby-version`); Node 22 (`.nvmrc`); Ember 5.12; Rails per Gemfile;
Bundler and npm. AI tooling: Claude Code (rules in `CLAUDE.md`), Codex (`AGENTS.md`),
Copilot (`.github/copilot-instructions.md`); project MCP servers in `.mcp.json`.

## Critical warnings

- `jquery-integration` is `false` in `app/frontend/config/optional-features.json`; do
  not turn it on (it reintroduces a `Component.reopen` deprecation).
- Never commit secrets; reference Secret Manager and 1Password names.
- Feature flags are required for new user-facing features.
- S3 bucket policies must cover `*`, not just `downloads/*`.
- A worker whose `DATABASE_URL` does not match its web service silently fails every job.
