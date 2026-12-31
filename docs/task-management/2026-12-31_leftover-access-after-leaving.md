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
- Known limit: a permission answer is cached for up to 30 minutes per goal and viewer, as for every record.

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
