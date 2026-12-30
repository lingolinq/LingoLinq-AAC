# Account deletion leaves records behind

Date: 2026-12-30. Branch: `claude/project-thread-6haqyu`. Author-Model: Claude Opus 5.6.

## Goal

When an account is deleted, every record that belongs only to that person goes with it. The same
holds for the "delete logs" action where a second copy of log-derived data exists.

Finding ids in scope: LL-09ac4107c4, LL-20e90250ec, LL-dbc950d96d, LL-cb9f9c865a, LL-7ba0a698f4,
LL-dfdd44bcfe, LL-caf2528468, LL-c740766308.

## Map of the current code (develop 3b38c92, before the change)

- A deletion request sets `schedule_deletion_at`. The daily `flush_users` task
  (`lib/tasks/scheduler.rake:170`) queues `Flusher.flush_user_completely` per due account.
- `flush_user_completely` (`lib/flusher.rb:491`) calls `flush_user_content` (`:425`), clears log
  authorship, contact messages, the user row, sign-in locks and the HubSpot contact.
- `flush_user_content` is also called by `Subscription#reset_eval`
  (`app/models/concerns/subscription.rb:679`), which KEEPS the account. So a record tied to the
  account's name or relationships belongs in `flush_user_completely` only.
- "Delete logs" calls `flush_user_logs` alone (`app/controllers/api/users_controller.rb:506`).

## Facts

| Fact | Label |
|---|---|
| Nothing in `lib/flusher.rb` names UserExtra, RemoteTarget, SupervisorRelationship, DeletedBoard, OldKey, BoardLocale or TelemetryEvent | CONFIRMED by grep and by a red spec for each |
| `User` declares no `dependent: :destroy` for them (`app/models/user.rb:15-23`), and the schema has no cascade | CONFIRMED |
| Button pictures are looked up through `board_button_images`, which `Board#map_images` no longer fills (`app/models/board.rb:1818-1826`) | CONFIRMED, and `flush_leftovers` says the same |
| A picture on a board can belong to someone other than the board's owner (a supervisor's upload, a copied board) | CONFIRMED: `image_id` is not checked against the owner, and a copy keeps the ids |
| Pictures are also used by address: board icon, organization logo, goal badge, profile picture | CONFIRMED (`board.rb:2030`, `organization.rb:2547`, `user_goal.rb:44`, avatar in `user.settings`) |
| `flush_user_boards` adds a DeletedBoard row for each board it destroys (`board.rb:2608`) | CONFIRMED, so the sweep has to run after it |
| A merge moves boards but leaves `secondary_user_id` on their share links (`transfer_user_content`) | CONFIRMED, so shares of a board that still exists are kept |
| Exports are written under a time first, then the person's name (`lib/exporter.rb`), and nothing stores the address after the Progress row goes | CONFIRMED, so deletion can't find them by prefix |
| `TelemetryEvent.flush` (6 months) had no caller | CONFIRMED by grep |

## Choices

**Button pictures.** (a) Delete every picture the user owns, as `ButtonSound` does. Simple, but a
supervisor deleting their account would blank buttons on the communicator's boards. Rejected.
(b) Delete the ones nobody else shows. Needs a read of every board, because button data is
encrypted. Chosen: it runs in a background job, only when the account has pictures. The cost
grows with the number of boards; it was not measured on a production-sized database.

The scan runs inside the deletion job, on the one background worker production has, and once per
deleted account. A reviewer timed 300 boards of 60 buttons at 0.57 s, so roughly 3 minutes for
100,000 boards.

**Exports.** (a) Record each export on the account and delete it with the account. An export made for
a family just before a deletion must outlive the account, so that would need an exception. (b) Expire
every export after 7 days through the existing deferred-delete rows. Chosen: it covers both. The anonymized research bundle
(`LogSession.anonymous_logs`) uploads by itself and is not included.

**Assessment summaries.** Cleared in `flush_user_logs`, from the user's extras and from the
organization links. No route deletes a single log, so there is no other caller to cover.

## Result

Two reviews (senior and red team) found no Critical or High. Fixed from them: pictures in sentences other people
shared, and `DeletedBoard.process` losing the ids of boards deleted three or more times under one name (it wrote symbol
keys next to the stored string keys).

New specs: `spec/lib/flusher_account_leftovers_spec.rb`, plus examples in
`spec/lib/exporter_spec.rb` and `spec/lib/tasks/scheduler_spec.rb`. Against the old code the
flusher file had 11 examples failing for the reason they name (two more failed on spec setup,
fixed before the change). Mutations checked: the shared-link guard, the image-in-use check by id,
the check by address, and the restored-board guard each turn one or two examples red.

Full suite on this branch: 10,505 examples, 3 failures.
- `outside_services_spec.rb:76` and `word_suggestions_controller_spec.rb:33` fail the same way on develop in this
  container (it has no DNS, and it sets AWS variables).
- `organization_spec.rb:4909` failed once in the full run. It passes alone, with its whole file (381 examples), and on
  develop. The cause was not found; nothing in this change touches organization policy. CI's full run is the second look.

## Not covered

- `BoardContent` (shared copies of button data) is kept when the last board using it goes.
- `DeletedBoard`, `BoardLocale`, `OldKey`, `UserLink` and `ButtonImage` rows of accounts deleted before this change.
- A picture only on someone else's deleted board is removed, so that board comes back without it if they restore it.
- Moving an evaluation account to a person's own account doesn't take their focus words and board folders along
  (`transfer_user_content` never did), and the reset now deletes the copy left behind.
- Export files already in storage before this change: they need a lifecycle rule or a one-time delete.
