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
- Any preference changed offline can still be replaced by the refresh at the start of a sync, listed or not, unless a
  refresh had already come between it and a waiting supervision change. This is about supervision changes only.
- A person removed offline and added again online ends up removed, and can be added again (see below).

## Review of PR #1726 (2026-12-31)

A senior-dev review and a red-team review ran separately; a third reviewer then challenged their findings and the
proposed fixes before any code changed.

- **An older waiting choice was sent after a newer one, and won.** An invitation rejected offline and accepted online
  was then rejected by the next sync. The same happened with both answers offline, with a pending school removed
  offline and then approved, and with editing given offline and taken back online. On develop the online answer replaced
  the row, so for accounts stored under their real id this branch had made it worse. Fixed: `replaces` in
  `utils/queued_supervisor_command.js`, and `approved_school` from `respondToOrganization`.
- The first proposal also let an online add cancel a waiting removal. Rejected: the server's add never takes editing
  away, so that could leave more access than the person asked for.
- **A stuck account save held up every offline save, boards included.** `in_turn` is now used for accounts only. A time
  limit on it was rejected: a slow device write past the limit brings back the repeat `in_turn` prevents.
- Follow-ups, not fixed: a start code with a user limit whose answer was lost says "did not go through" although it
  did; a bare 403 from the firewall counts as a refusal; a row records one maker, which matters once devices are shared.
- A preference changed offline while a supervision change waits, then changed again online, goes back to the offline
  value at the next sync. Rare, and changing it again corrects it. Follow-up.

Tests after the fixes: 23 in `user-queued-command-test.js`, ten of them new; six failed before the fix and four guard it.
Eight deliberate breaks of the fix were each caught. Browser check repeated on a production build with made-up accounts:
the earlier checks, and an invitation rejected offline then accepted (online, and offline). Only the acceptance was sent
and the server had the person in the school.

### Second round, on the fixes above

One reviewer went over the finished code, and another challenged its findings and the candidate fixes before any change.

- **A row keyed `self` was sent again on every sync.** After a board copy the session record is `self`, and an offline
  save writes a row under that id. The server's answer is stored under the real id, so nothing marked the `self` row as
  sent. Dropping a replaced or refused choice from it left the rest going out at each sync, over newer settings. On
  develop any account edit made offline in such a row does this. Fixed with the row's `persisted` stamp, already used
  for rows with a command (`replay_save_options`, `store_updated_record`, `take_command_off`).
- Rejected: clearing the row when its last command goes. It may hold edits that were never sent.
- **A choice waiting under `self` was missed when the newer one was made under the real id.** Both ids are looked at now.
- Not fixed, very unlikely: editing given offline by an existing supporter's e-mail, then that person removed online.

30 tests in the file now; six of the seven new ones failed before the fix. Six deliberate breaks, each caught. The browser
check was repeated on the final code and passed.
