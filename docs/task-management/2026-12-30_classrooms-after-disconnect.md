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

**A (chosen).** `disconnect_student` schedules `OrganizationUnit.remove_as_member(user.global_id,
'communicator', global_id)` after its transaction, for both seat states. `remove_user` drops its own call.
One place covers every explicit disconnect, and expiry is not touched.

**B (rejected).** Add the call to the family path and to `remove_user`'s seat branch separately. Same
effect, three call sites, and the next caller can forget it, which is how this gap arose.

**C (rejected).** Make `link_room_pair` also require an accepted school link. It would stop new links but
leave the existing ones and the student in the room.

**Mutation that must fail the test:** remove the call from `disconnect_student`; or make it conditional on
no seat.

**Risks and open questions**

- The cleanup is queued, as today for link-only removals, so access ends when the job runs.
- Students who left a school before this ships stay in its rooms. Needs a read-only count first.

## Not in this change

- Seat expiry. Today it also removes the school link and starts the hand-back to the family, which is not
  what Scot decided. Separate proposal.
- #1703 (guardian disconnect) and #1704 (offline supervision changes).
