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
