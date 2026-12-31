# #1704: a supervision change made offline can be lost

Date: 2026-12-31. Branch: `traci/fix/offline-supervision-change-lost`. Follow-up to #1615.

## Facts (develop 39d242dbb)

| Fact | Label |
|---|---|
| Offline, the change is stored inside the account's own local row as `supervisor_key`, marked `supervisor_command_queued` (`serializers/user.js:91-95`, `services/persistence.js:4683-4686`) | CONFIRMED |
| A sync reloads the account first (`persistence.js:2107`) and sends waiting rows later (`:2260`) | CONFIRMED |
| Every fetched account is written by one call, `store_eventually` in `findRecord` (`:4534`). It does not look for a waiting change | CONFIRMED |
| After a page load the account's row has the real id. A fetch of `self` also returns the real id, so both overwrite it. An unsent change in a row keyed `self` is not overwritten, which is why the existing tests pass | CONFIRMED |
| A row holds one change. A second one made offline replaces the first (`utils/preference_save.js:106`) | CONFIRMED by reading |
| `sync_changed` sends every waiting account row, whoever is signed in (`persistence.js:3522-3560`). The device database is chosen once per app start (`:4872`), so a sign-in without a reload shares it | CONFIRMED by reading |
| A refused save rejects `sync_changed` and leaves the row waiting, so it is sent and refused on every sync (`:3570-3572`) | CONFIRMED by reading |
| The server answers 400 for some refusals (`users_controller.rb:206-225`). For others it logs, answers 200 and looks like success (`user.rb`, `apply_supervisor_key`) | CONFIRMED |

## Proposal

**A (chosen).** Keep the change on the account's row and protect it there.
1. When a fetched account is about to replace a row with an unsent change for the same person, carry the change onto
   the fetched copy. Everything else is the server's fresh copy and `preference_keys` is empty, so the
   replay does not write old values back.
2. Record which signed-in account made the change. Only that account sends it.
3. A refusal (400, 403, 404, 422) removes the change from the row and tells the person. A server or connection
   failure, or an expired sign-in, leaves it waiting.
4. Keep several changes in order and send them one save at a time.
5. Offline, say the change will be sent later instead of "Your response was saved."

**B (rejected).** A separate queue outside the account row. Cleaner, but rows already waiting on devices need the
old path as well, and existing tests describe the row format.

**C (rejected).** Do not store a fetched account while a change waits. The replay would then write the whole old copy
back over newer values, the problem #1141 fixed.

## Open question

- Refusals the server answers with 200. Proposed: add a field to the reply saying the change was not applied, so
  the replay can treat it as refused. Check first that no harmless repeat reports a failure.

## Tests

`app/frontend/tests/unit/models/user-queued-command-test.js`, written before the fix. Still to do: a full
`sync('self')` and page reload in a browser with made-up accounts.
