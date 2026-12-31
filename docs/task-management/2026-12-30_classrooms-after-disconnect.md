# Classrooms after a school disconnect

Date: 2026-12-30. Branch: `traci/fix/classroom-access-after-disconnect`. Follow-up to #1615.

## Decision (Scot, 2026-12-30)

An explicit disconnect, by the family or the school, ends the district's access, and reconnecting needs
fresh approval. An expired paid seat is not a disconnect: premium features end, and the district keeps
managing the student while the relationship stays authorized. Expiry is a separate change (see below).

## Facts (develop c43da3c29)

| Fact | Label |
|---|---|
| Room membership is a `UserLink` of type `org_unit_communicator`. It decides who is in the room when supervision links are made (`organization_unit.rb`, `link_room_pair`, `room_member?`) | CONFIRMED |
| Both explicit disconnects run `Organization#disconnect_student`: the family (`supervisor_key_processor.rb:124`) and the school (`organization.rb:1716`) | CONFIRMED |
| Only `remove_user`, and only when `disconnect_student` found no seat, schedules `OrganizationUnit.remove_as_member` (`organization.rb:1724`) | CONFIRMED |
| Seat expiry runs `License#release_user!` directly, never `disconnect_student` (`license.rb`, `expire_stale_licenses!`) | CONFIRMED |
| `remove_communicator` takes the student off the room at once and queues the supervision cleanup, backed by a `room_member_removal` row | CONFIRMED |
| A supervision link the family made directly survives the room cleanup | CONFIRMED by spec |

## Red test

`spec/models/organization_disconnect_classrooms_spec.rb`, before the fix: 7 examples, 5 failures, each at
"still in the room". The two that pass are the cases that already work: the school removing a link-only
student, and seat expiry leaving the rooms alone.

## Proposal

**A (chosen, changed by the review).** `disconnect_student` takes the student out of the school's rooms
itself, right after its transaction and for both seat states. `remove_user` drops its own queued call. One
place covers both explicit disconnects, and expiry is not touched. The review added two conditions:

1. **Not queued.** The first draft queued `remove_as_member`. If that job were lost, the student would stay
   in the rooms, and the family could not try again, because the school link is already gone. Each room's
   supervision cleanup keeps its own fallback row (`record_member_removal`).
2. **Only rooms the member is in.** `remove_as_member` visited every room in the school. For a link made
   before origins were recorded (#1117), a visit from a room the student was never in deleted a supporter
   the family had added directly. The same check now applies when a staff member leaves a school.

**B (rejected).** Add the call to the family path and to `remove_user`'s seat branch separately. Same
effect, three call sites, and the next caller can forget it, which is how this gap arose.

**C (rejected).** Make `link_room_pair` also require an accepted school link. It would stop new links but
leave the existing ones and the student in the room.

**Mutations that fail the tests (run):** without the `disconnect_student` change, 7 of 9 examples fail;
without the room check, the older-supporter example fails. With both, 9 pass.

**PR review (#1714).** A teacher taken out of a room just before the disconnect kept access: the teacher's
job no longer found the student, and the student's job no longer found the teacher. The student's cleanup
now also reads the student's own supervision links. Red first (1 of 11 failed), then 11 pass. Two examples
were added: that one, and a staff member leaving a school. The room check also protects the second.

A supporter link made before origins were recorded (2026-10-14) that lists only the student's own room is
still removed with the room, because nothing shows whether the family or the room made it.

**Risks and open questions**

- Students who left a school before this ships stay in its rooms. Needs a read-only count first.

## Not in this change

- Seat expiry. Today it also removes the school link and starts the hand-back to the family, which is not
  what Scot decided. Separate proposal.
- #1703 (guardian disconnect) and #1704 (offline supervision changes).
- Smaller points from the proposal review that were already there. They are kept in a private note for Scot.
