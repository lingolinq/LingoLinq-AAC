# users#alerts: apply the logs read rule (private logging, logging cutoff)

Follow-up from #1423 ("Not covered": the inbox endpoint). Branch `traci/fix/alerts-log-read-rule`, from develop
`f6e506930`.

## Learnings consulted

- `LEARNINGS.md:27-29`: permissions are Redis-cached for 30 minutes; anything that changes the answer (the per-request
  `valet_mode?` flag) must be in the cache key (`permissions_redis`).
- `learnings-archive/2026-11.md`: no entry for alerts, private logging or the cutoff.

## Facts

- **(a) Where the inbox is read.** CONFIRMED.
  - The client calls `GET /api/v1/users/<id>/alerts` (`app/frontend/app/services/persistence.js:2646`, `fetch_inbox`).
  - `users#alerts` (`app/controllers/api/users_controller.rb:1205-1211`) checks only `allowed?(user, 'supervise')`,
    then returns every note on the user's log with `notify_user` set that is not cleared.
  - `JsonApi::Alert.build_json` (`lib/json_api/alert.rb:8-40`) returns each note's `text`, its saved `prior` quote,
    and its author.
- **(b) Which notes the inbox can hold.** CONFIRMED, at least two writers:
  - messages to the user, saved by `LogSession.message` on the recipient's log;
  - the user's own notes written with notify.
- **(c) The logs read rule.** CONFIRMED.
  - `User#logs_readable_by?` (`app/models/user.rb:3860-3872`): the user, or anyone with `'supervise'`. Under private
    logging, only the user (judged by `true_reader`).
  - `LogSession#readable_by?` adds the logging cutoff (`effective_logging_cutoff_for`, `user.rb:3995`).
  - `users#alerts` applies neither.
- **What private logging promises.** CONFIRMED: the preferences page says "Restrict access to my raw usage logs. NOTE:
  User account reports will still be available to supervisors with access permissions." It does not mention
  messages or the inbox.

- **Saved quotes.** CONFIRMED: every reply saves `prior_record_code` with its quote (`LogSession.message`,
  `log_session.rb:1341`, since 2019-02-28, `7dd9d2664`). The app's note recorder also writes `prior` and
  `prior_record_code` from the client (`record-note.js:147,183`).

## Decision (Traci, 2026-12-01): hide quotes only

Supervisors keep seeing every message and who sent it. Only the quoted earlier message ("in reply to: ...") is
dropped for a viewer who could not read that note. Rejected: the full logs rule on the whole inbox (supervisors
would lose sight of messages for privately logged users), and hiding the communicator's own notes.

This also closes the `sharer_id` gap noted in #1423 (`utterances_controller.rb:38-45`: the acting account picks
the reply id, but only the sharer is checked): whoever placed a quote, each inbox viewer is re-checked.

## Red tests (e615fd863), each failed before the fix for the stated reason

- `json_api/alert_spec` "keeps the message but drops the quote for a supervisor when the communicator logs
  privately": got "private words".
- "drops the quote for a supervisor when the quoted note is older than the logging cutoff": got "old words".
- "drops a quote whose earlier record cannot be found": got "gone".
- `users_controller_spec` "does not show a supervisor the quoted message from a privately logged communicator's log"
  and "... to an admin acting as the communicator": got "private words".
- Guard against over-blocking (passes before and after): "keeps the quote for the supervisor who wrote the quoted
  note, even under private logging".
- Local runs use `RBENV_VERSION=3.4.4`: develop pins 3.4.13 (#1397), which this machine does not have yet. CI runs
  3.4.13.

## Proposal (adversarially reviewed; see below)

1. `LogSession.saved_quote_readable?(note, reader, true_reader:)`: parse `prior_record_code` here, accepting only a
   note or a shared sentence (not `Webhook.find_record`, which constantizes any class name, and this code can come
   from the client). Then the same `reply_quote_readable?` rule #1423 uses for reply emails and the reply page.
2. `JsonApi::Alert.build_json`: include `prior` and `prior_author` only when that passes for the viewer
   (`args[:permissions]`, `true_reader: args[:true_user]`).
3. `users#alerts` passes `permissions: @api_user, true_user: @true_user`.

Trade-offs: a quote whose record was deleted disappears, even for the communicator; up to 30 extra lookups per page;
the logging-code header is not honoured (as on the reply page and in emails).

## Proposal review (2026-12-01) and Traci's decisions

Findings, each checked against the code before acting:
- High: a non-text `prior_record_code` (number, hash, true, array; client-writable through logs#create) would make
  the inbox fail for everyone. The fix checks `is_a?(String)`. Test: "drops the quote without failing when the saved
  record code is not text".
- Medium: the log page (logs#index, logs#show, `JsonApi::Log`, `lib/json_api/log.rb:66`) returns the same saved
  quote, and `user/log.hbs:378-381` shows it. Traci: fix it here too.
- Medium: the tests did not pin allowed viewers or the shared-sentence branch; positive, shared-sentence and
  allow-list tests added (0510c5101).
- Low: the quoted author showed without quoted text; both are now dropped together.
- Low: owner at a 0-hour cutoff lost quotes of others' notes in their own inbox. Traci: the owner always sees
  them. `LogSession#readable_by?` gains `owner_sees_at_zero:` (mirrors `logs_controller.rb:87`); reply quotes pass
  it, logs#show does not. This also applies to reply emails and the reply page, which use the same rule.
- Low: co-supervisors lose the quote of a note on another supervisor's log in back-and-forth threads. Traci:
  intended.
- Low: about 3 extra queries per quoted alert (up to 30 per page). Accepted.
- Narrowed claim: the `sharer_id` gap is closed for the inbox and the log page, the two places a saved quote is
  shown.

## Status (stopped under Rule #0.13, 2026-12-01)

Two slips in a row (Edit calls refused because the file had not been read). Committed what is verified.
- Done and passing: `saved_quote_readable?`, `owner_sees_at_zero:`, the inbox (`JsonApi::Alert`,
  `users#alerts`), the viewer passed from logs#index, show, create and update.
- Left:
  1. `lib/json_api/log.rb:66-67`: drop `prior` and `prior_contact` unless
     `LogSession.saved_quote_readable?(log, args[:viewer] || args[:permissions], true_reader: args[:true_user])`.
     The two log-page tests (`logs_controller_spec:1477`, `:1489`) fail until then.
  2. The related suites, the mutation runs, then the PR.

## Status (2026-12-04): fix complete, merged with develop, tests and mutations run

- Log-page gate added in `lib/json_api/log.rb` (drops `prior` and `prior_contact` unless
  `saved_quote_readable?` passes for `args[:viewer] || args[:permissions]`). Merged `origin/develop` (no rebase).
- The local test DB needed develop's `20261108120000_add_updated_at_index_to_cluster_locations` migration (Traci
  approved); the `db/schema.rb` dump diff it produced was Postgres formatting only and was discarded.
- Related suites (alert, log, utterance JSON; users, logs, utterances controllers; log_session, utterance,
  remote_target models; user_mailer), Ruby 3.4.13: **965 examples, 0 failures, 10 pending** (baseline 958 on #1423's
  head; +7 tests from this branch).

### Mutation checks (one at a time, restored from the commit; 8 related spec files, 896 examples)

| Mutant | Failing tests |
|---|---|
| no `is_a?(String)` check | alert_spec:90 (record code not text) |
| `Webhook.find_record` instead of the allow-list | alert_spec:101 (code names anything but a note or sentence) |
| drop the Alert gate | 9: alert_spec:36, 54, 81, 90, 101, 111, 124; users_controller_spec "privately logged" and "admin acting as the communicator" |
| drop the Log gate | logs_controller_spec:1477, 1489 |
| Alert gate keyed on `prior` only | alert_spec:111 (quoted author without text) |
| no `owner_sees_at_zero` | alert_spec:140 (communicator at a 0-hour cutoff) |
| `users#alerts` passes no viewer | users_controller_spec "still shows the quoted message ..." |
| `users#alerts` passes `@true_user \|\| @api_user` | **survived (0 failures)**, then caught by a new test |

The survivor was a real gap, not an equivalent mutant: `@true_user` is set only under act-as
(`application_controller.rb:210,228`), and an admin-org manager holds `'supervise'` on every account
(`user.rb:87`, `Organization.manager_for?`). Judging by the operator would show an admin acting as supervisor S the
quote of a note on co-supervisor T's own log, which S may not read. New test: users_controller_spec "judges the quote
by the supervisor an admin acts as, not by the admin" (asserts first that the admin alone would be allowed it). It
passes on the fix and fails on the mutant (got "co-supervisor words").

Left: `/pr-preflight`, open the PR to develop (Traci's go-ahead), then `/review-pr` and `/adversary-review` plus the
Codex connector review.

## Adversarial review (2026-12-04) and fixes

`/adversary-review` on 7a6a0c45e: approve with conditions, no Critical or High. Each finding was then re-tested
(probes and mutants), and all five held:
1. Medium: nothing pinned that the 0-hour exemption is owner-only (a mutant dropping
   `reader == self.user && true_reader == reader` passed all 897 related examples). Test added (alert_spec:153).
2. Medium: the owner at a non-zero cutoff loses quotes of notes older than the cutoff in their own inbox. Traci
   (2026-12-04): follow best practice. Decision: **the owner is exempt only at a 0-hour cutoff**, the rule the
   logs list uses (`logs_controller.rb:87`). This PR extends it to the reply page and reply emails, which on develop
   applied the cutoff to the owner with no exemption (corrected 2026-12-06 after red-team round 2). This corrects the 2026-12-01
   wording "the owner always sees them": that was about the 0-hour case. Pinned (alert_spec:168).
3. Low (pre-existing, broader reach than reported): the log page hid the quote but kept `prior_record_code`. Through
   the ordinary reply flow (`LogSession.message`), a co-supervisor's log JSON carried a shared sentence's code with its
   nonce, and `utterances#show` serves that sentence without sign-in (`utterance.rb:16`, `:71`). Fixed: the code is
   dropped with the quote (`lib/json_api/log.rb`); red test first (logs_controller_spec:1519 got the code).
4. Low: logs#update echo and log-page act-as were untested (two mutants passed 123 examples). Tests added
   (logs_controller_spec:1534, :1543).
5. Low: PR-body rows corrected (the quoting email is `utterance_share`, `user.rb:4840` is the in-app notification).

Slip (recorded): the first mutation rerun ran with the log.rb fix uncommitted, and the script's `git checkout`
restore erased it, contaminating every later mutant. Fix re-applied and committed (8436a0855); the script now refuses
to run on uncommitted changes; everything rerun clean.

Runs at 8436a0855: related suites **971 examples, 0 failures, 10 pending**. All 13 mutants caught, each by its
targeted test (902 examples per run): the 8 above plus owner exemption without the reader check (alert_spec:153),
owner exempt at any cutoff (alert_spec:168), log page keeps `prior_record_code` (logs_controller_spec:1519),
logs#update without viewer (:1534), logs#index judged by the operator (:1543).

## Merge with develop (2026-12-06)

Merged `origin/develop` (835da73f0) as 7fc6f6b14. One conflict, in `learnings-archive/2026-12.md`: both sides appended
2026-12-04 entries; both kept. No new migrations.

Related suites after the merge: first run **971 examples, 1 failure** (`users_controller_spec:3702`, board_revisions,
"should call a board revoked right after its share is removed, before the private board cache is rebuilt"). Not
reproduced: it passes alone, paired with each earlier spec file, and in `users_controller_spec` whole (440, 0); the
same ten files on develop gave 949, 0; a second full run on the branch gave **971 examples, 0 failures, 10 pending**.
The test depends on a queued job not running yet (lines 3710-3712); the cause of the one failure is not established
(no other rspec or worker process was running at the second run). It touches board sharing, not quotes. Recorded as
an unexplained one-off, not a regression.

## PR #1486: CI failure, red-team round 2 and fixes (2026-12-06)

- **CI `rspec-shard-3` failed on three `spec/models/user_spec.rb` tests** (`:4080` avatar URL on a contact note,
  `:4146` reply avatars, `:4165` malformed `prior_contact`). They built alert and log JSON with no viewer and no
  `prior_record_code`, which the fix now hides. My local related set had never included `user_spec.rb`; it is in the
  set from now on. **Traci approved (2026-12-06) a setup-only change**: each test now names a real quoted note and
  passes the owner as the viewer; every assertion is unchanged.
- **Red-team round 2** (`/adversary-review` at 26dbea903): approve with conditions, no Critical or High. All five
  round-1 fixes verified. New findings, each re-checked at file:line:
  1. Medium, fixed: a reply whose quote is refused at save time keeps only `prior_record_code`
     (`log_session.rb:1243`, saved at `:1364`); no test covered that shape, so dropping
     `|| json['note']['prior_record_code']` from the log-page gate passed every test. New test
     (logs_controller_spec "drops the record code of a reply that saved only the code"); the mutant now fails it (got
     the sentence code).
  2. Low, follow-up: a text-valued per-supervisor cutoff (`logging_permissions[id]['cutoff']` stored as a String)
     raises in `readable_by?` (`cutoff.hours`). logs#index already failed on the same data; this PR makes the inbox
     reach it for quoted alerts. Not fixed here.
  3. Low, follow-up: on the log page, passing `true_user` through (logs#index, logs#show, `log.rb`) and the
     `true_reader == reader` half of the owner exemption are not pinned. No leak today (act-as is refused on a private
     containing log before the gate). Not fixed here.
  4. Low, fixed: the 0-hour wording said the reply page and emails "already use" the exemption; on develop they did not
     (`readable_by?` with no exemption, develop `log_session.rb:1280`). This PR extends it to them. Corrected above and
     in the PR body.
- **Runs at cd4abae67** (related set plus `user_spec.rb`): 1466 examples, 11 failures, 17 pending. The 11 are
  `add_premium_voice` and `track_protected_source` tests asserting `AuditEvent.count` (got 2 or 3); `audit_events` is
  empty outside a run, and `user_spec.rb:5094` fails the same way alone on develop (b58bf1c12). A local-environment
  difference, not this PR; CI ran the file with only the three quote failures above. The three changed tests and the new
  code-only test pass.
- **Lint report on develop (`closeDrawerAndStartTour`, from #1483): not a develop problem.** Develop's CI ESLint gate
  at b58bf1c12 reported no new findings. The action is wired (phone drawer "Take a tour" ->
  `onCloseDrawerAndStartTour` -> `send('closeDrawerAndStartTour')`). `lingolinq/no-orphaned-action` indexes the
  `app/` tree beside the rule file, so run from a checkout behind develop (the main checkout was 11 commits behind) it
  flags the action. No change made.
- Slip (recorded): a stray `cat >>` with no input hung one command; it created an empty file, which was removed.
