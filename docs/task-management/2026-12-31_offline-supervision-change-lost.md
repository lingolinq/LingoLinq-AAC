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

## What was built (2026-12-30)

`utils/queued_supervisor_command.js` holds the waiting changes; both persistence files, `preference_save.js` and the
dashboard call it. Differences from the proposal:

- **A second way to lose the "sent once" rule.** A sync refreshes the account in the background while it sends the
  change. A refresh that read the row before the answer came, and wrote it after, put the sent change back. Reads and
  writes of an account row now take turns (`in_turn`).
- **An ended sign-in also answers 400.** It carries `invalid_token` and is not a refusal, so the change keeps waiting.
- **The installed app gets refusals as 200** with the real status inside, so that status is read too.
- **Refusals the server answered with 200.** The reply now carries `supervisor_key_refused`. Repeating a removal that
  already happened is not a refusal: that is what a resend after a lost answer looks like.
- The refusal message stays 10 seconds. The default 3 seconds ended while the sync was still running.
- Changes stored by older versions have no maker recorded. Only the account itself sends those.

## Verification (2026-12-30)

- `user-queued-command-test.js`: 13 pass. 12 deliberate breaks (9 app, 3 server) each fail at least one test.
- Real browser, real sync, private local server, made-up accounts:
  - Leaving a school and removing a supporter offline both waited, survived a page reload, and were sent once, in order.
    Two more syncs and a reload sent nothing. The server showed both connections ended.
  - Accepting an invitation that had been withdrawn was refused once, the person was told, and it was not sent again.
  - After signing out and into another account on the same device, the second account sent nothing. Signing out had
    already cleared the device's rows, so the rule that only the maker sends is proven by the unit tests, not here.
- Not checked: the installed iOS and Android apps.

## Left as it is

- A supervision change refused while online says nothing in the app, as before. The new reply field makes that possible.
- Other account edits made offline outside the listed preferences can still be replaced by the refresh at the start of
  a sync. This is about supervision changes only.
