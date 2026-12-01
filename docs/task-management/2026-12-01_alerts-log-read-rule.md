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

## Open decision (Traci)

Whether a supervisor should see a privately logged communicator's inbox, and under the cutoff, which messages.
