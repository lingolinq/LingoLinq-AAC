# Access left behind after leaving a classroom or a school

Date: 2026-12-31. Branch: `traci/fix/leftover-access-after-leaving`. Follow-up to #1714.

Scot's decision (2026-12-30): an explicit disconnect ends the district's access. #1714 took the student out
of the classrooms. Three older gaps still leave some access behind. A fourth question, whether a disconnect
also ends a teacher approval the family gave through a consent request, waits for Scot and is not here.

## Facts (develop 39d242dbb)

| Fact | Label |
|---|---|
| **Goals.** `UserGoal` grants access through `unit_accessible?` (`user_goal.rb:26-27, 54-58`), which reads only the goal's stored classroom id and the staff member's place in that room | CONFIRMED |
| Two writers of the goal's classroom id: `process_params` (`user_goal.rb:439`, the classroom's own goal) and `assert_goal` (`organization_unit.rb:314`, each student's copy). Nothing clears it. `retire_goal_for` deletes a copy younger than a day and keeps an older one | CONFIRMED |
| `template` does not tell the two apart: the app sends `unit_id` back when a goal is saved (`models/goal.js:25`), so staff editing a student's copy sets `template = true` on it (`user_goal.rb:435-440`) | CONFIRMED by spec |
| `settings['uneditable']` does: `assert_goal` is its only writer on goals, and it has been written next to the classroom id since both were added (399c772eb, 2021-09-23) | CONFIRMED |
| **Edit.** A supervision link holds one `edit_permission` flag. A direct grant and a classroom both set it (`supervising.rb:511`), and nothing records which | CONFIRMED |
| When a room comes off a link that stays, `unlink_supervisor_from_user` (`supervising.rb:235-239`) and `strip_rooms_from_supervision_locked` (`:470-475`, a deleted room or district) change only the room list | CONFIRMED |
| A room's own edit flag for a staff member is on their `org_unit_supervisor` link (`organization_unit.rb:95`) | CONFIRMED |
| **Staff.** `Organization#reject_supervisor` (`organization.rb:886`) is the only path for a staff member leaving by themselves (`supervisor_key_processor.rb:112`). It never touches classrooms; `remove_supervisor` does | CONFIRMED |

## Red test

`spec/models/leftover_access_after_leaving_spec.rb`, before any change: 14 examples, 8 failures, each on the
access that should have ended. The 6 that pass are access that must stay.

## Proposal

**1. Goals: check the student is still in the room when access is read.** In `unit_accessible?`, a student's copy
(`settings['uneditable']`) also needs `unit.communicator?(self.user)`. The classroom's own goal is unchanged.
- Rejected: clearing the classroom id in `retire_goal_for`. It runs in a queued job, only for the room's current
  goal, so copies of earlier goals and students who already left would stay open. It also loses the goal's history.
- A permission answer is cached for up to 30 minutes per goal and viewer, keyed on the goal's `updated_at`, and leaving
  does not touch a goal that keeps running. `remove_communicator` now touches the student's goals, so access ends at once.

**2. Edit: record whether the edit permission was given directly.** New key `data['direct_edit']` on the link
(outside `state`, like `origin`): `true`, `false`, or absent for unknown.
- `link_supervisor_to_user`, direct call: `true` when it gives edit. Otherwise `false` if it is not recorded yet and
  the link has no edit, or is known to be made by rooms.
- Room call: if not recorded yet, `false` when the link is new, known to be made by rooms, or has no edit yet;
  `true` when a direct link that lists no room already has edit.
- When a room comes off a link that stays: if `direct_edit` is `false` and no remaining room gives this staff member
  edit, drop `edit_permission` and refresh their board access. One helper, used by both places above.
- Unknown keeps edit, following the owner's rule for links of unknown origin: keep rather than remove a
  family's own grant.
- Rejected: a separate link per source (every reader of supervision links would change), and working it out from the
  room list on each read (it cannot tell a direct edit grant from a room's).

**3. Staff who leave: call `OrganizationUnit.remove_as_member` from `reject_supervisor`,** after the commit and not
queued, as `disconnect_student` does. It already skips rooms the person is not in.
- Rejected: queueing it as `remove_supervisor` does. A lost job would leave them in the room.

**Mutations that must fail the tests:** drop the `communicator?` check; drop the helper call in each of the two
places; stop recording `false`; ignore the remaining rooms; drop the `reject_supervisor` call.

## Risks and open questions

- Links that already hold both kinds of access when this ships stay as they are.
- A family lowering a supporter from edit to view-only by adding them again does not remove edit today, and still
  will not. Only what a classroom gave is taken back.
- `reject_supervisor` also handles declining an invitation. `add_supervisor` accepts invited staff into a room
  (`Organization#supervisor?` does not check `pending`), so declining takes them out too.


## Proposal review (2026-12-30) and what was built

An adversary review of the proposal found no Critical or High and asked for changes. Each finding was checked in the code.

| Finding | Outcome |
|---|---|
| Room-made links from before `direct_edit` existed kept the room's edit | Fixed: absent plus `origin: 'room'` is treated as room-only |
| `supervising_spec.rb:287` uses rooms with no row and expects edit to stay | Spec unchanged: a listed room whose row is gone still counts, and its own cleanup decides |
| Staff could put a classroom id on a student's own goal through the API | Fixed: a goal is added to a room only by its owner; saving a goal already in the room is unchanged |
| A failure halfway through leaving the school left the classrooms with no way to retry | Fixed: the classrooms go first, then the school link (this replaces "after the commit" in proposal 3) |
| Saved permission answers outlived the student's leaving | Fixed, see proposal 1 |
| `direct_edit` says "not a room", not "the family": a school start code that lists supervisors (`organization.rb`, `parse_activation_code`) makes a direct link, and staff with classroom edit can add themselves directly (`users_controller.rb#update`) | Already there before this change. Question for Scot, with the consent-approval one |
| Staff who left before this ships are still in their classrooms | Needs a production count, then a decision |
| A template goal's text can be copied by id (`user_goal.rb`, `template_id`) with no access check | Follow-up issue draft, in the PR |
| The request's own later save could restore an old board list if the queued jobs finish first | Not changed: needs very unlikely timing |

As built, `direct_edit` is `true` only from a direct edit grant. The proposal's other way to `true` (a direct link that
already had edit when a room was added) stays absent, which keeps edit just the same.

## Verification (2026-12-30)

- New spec: 20 examples, 13 failing before the fix, all passing after it.
- Related specs (every spec file that touches classrooms, supervision, goals or school links): 5,329 examples pass.
  Nine page-rendering examples first failed in the test copy because `vendor.js` had not been generated; they pass after
  `rake extras:assert_js`.
- 13 mutations, each fails a test. One (room-made link with no record) first survived because joining the second
  classroom filled in the record; the test now removes the record after both classrooms are joined.

## PR review (#1718, 2026-12-30) and what changed

A red-team review of 73ffe5931 found no Critical or High. Each finding was checked in the code.

| Finding | Outcome |
|---|---|
| On an older link with no record of its source, deleting one classroom marked the link room-made, so removing the next classroom took a family's edit away | Fixed: `strip_rooms_from_supervision_locked` records `direct_edit: nil` (unknown for good) when the link already has edit, which keeps it |
| No test failed when the board access refresh was removed from `drop_room_edit` | Test added. It settles the queued jobs first, because a refresh left over from the setup hid the missing one |
| Staff removed from a classroom and added back as view-only before the queued job runs keep edit | Already there (`organization_unit.rb:362`). Follow-up draft in the PR |
| Staff who left can still edit the classroom's own goal if they created it | Already there. Follow-up draft in the PR |
| If this is rolled back and shipped again, an edit grant a family gave in between can be lost | Stated in the PR's rollback line |
| Dropping edit permission writes no audit record | Follow-up draft in the PR |

After these changes the spec had 22 examples. Removing the board refresh fails one of them.

## Second PR review (2026-12-31)

A senior-dev pass and a second red-team review read 13e27ee8b. Another reviewer then challenged both the findings and the
fixes before anything was changed. No Critical or High.

| Finding | Outcome |
|---|---|
| The `nil` mark was also written on links with no edit, so edit a classroom gave later never ended | Fixed: written only when the link has edit. Tested in both orders |
| Leaving the school took the classrooms off first, so ending the free plan was refused as stale and other devices were not told | Fixed: the plan ends first, then the classrooms, then the school link |
| Older links the running code already marked as classroom-made, from dates, can lose a family's edit when one of several classrooms is left | No code. Count them in production before the release, and act only if there are any |
| A staff member who leaves by themselves now also removes an older link of unknown source when its last classroom goes. This already happened when the student left or the school removed them | No code. Stated in the PR and included in the same count |
| Goals staff tied to a classroom before this ships stay open to it | No code. Included in the same count |
| A classroom deleted before the cleanup existed stays listed and keeps edit | Comment corrected. A production count found none |

The spec now has 25 examples.
