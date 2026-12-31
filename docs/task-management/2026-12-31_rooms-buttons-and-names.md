# Rooms pages: Remove User works again, and each room card says which room it is (2026-12-31)

Branch `traci/fix/rooms-buttons`, from develop 348d14ee1.

## Ask
Traci, 2026-12-31: "adversarially review the drafts first, then fix both of them" (Drafts A and B from the
#1631 follow-ups). Not filed as issues: both are fixed here.

## Root cause (CONFIRMED)
- `templates/organization/rooms.hbs` and `room.hbs` hand `Stats::UserWeeks` the NAMES of controller actions as text
  (`@delete_user="delete_unit_user"`, ...). `components/stats/user-weeks.js` used `sendAction`, which looked a name
  up. 25c9306ad (2026-02-10) replaced it with direct calls (`this.delete_user(...)`), so each click throws
  "is not a function".
- 11 text arguments: 4 in rooms.hbs, 7 in room.hbs. No other template uses the component.

## What the review of the drafts changed
| Draft said | Checked result |
|---|---|
| Red test: click the X with a function passed in | Passes on the broken code: the fault is in the page templates. Test the real pages. |
| Pass `{{this.method}}` | The handlers are in `actions`; use the controllers' `ctrlAction`. |
| Profile, status and refresh buttons on both pages | Profile and status are on the single-room page only. There is no refresh button: `refresh` runs after a note is saved. |
| Name the person and the room in the dialog | `user_name` would show the "from the org" sentence, so new option names; also `@describedBy`, or it is never read out. |
| Cards need a level-3 heading | Only Focused has a level-2 "Rooms". The default layout needs one (visually hidden). |

Reached only once the buttons work, so handled here:
- Cancel resolves with nothing and `res.confirmed` throws.
- `refresh` ran after a cancelled note too, which reloads every room on the list page.
- `management_action` stays on the record after a save, so the next save of that room (a rename, a goal) sends the add
  or removal again. A removed person could be put back by someone else's open tab.

## What was done
- Both page templates pass `{{this.ctrlAction "..."}}` at all 11 places.
- `models/unit.js`: `member_name` (for the question) and `save_member_change` (sends one add or removal, then clears it on
  the record and in its saved copy, saved or refused). Both controllers use them.
- The question names the person and the room and is tied to the dialog with `@describedBy`. No new translation keys
  (`room_colon` and `remove_label_chip` exist).
- Cards: `role="group"` named by an h3; Add Users, Delete Room, details and the report toggle carry the room's name;
  `aria-expanded` on the toggles (Add Users on the room page too). A visually hidden "Rooms" h2 in the default layout.

## Checks
- `tests/integration/rooms-buttons-test.js`: 17 tests, all red before the fix, each for the reason it targets. 18 single
  breakages (each reachable argument, both Cancel guards, the note guard, each part of the save, the description, the h2)
  were each caught by the test written for them.
- Not reachable by a click, so not covered: `@refresh` on the two supervisor tables (the note button is for communicators).
- Header size, title position and click area measured the same before and after in 4 layouts at 1200px and 375px. The
  h3 first cut the title's click area from 24px to 19px; `display: block` on the title restored it.
- The ESLint gate reports 24 "new" findings in a worktree whose `node_modules` links to another checkout: `no-orphaned-action`
  reads the `app/` next to the plugin's real folder. With this worktree's own plugin none of the 24 appear.

## After the review of the finished code (fine to ship; three small findings fixed)
- With no connection, a save of a room resolves as done, but `unit` is not a stored type and no sync sends it. A removal
  would have been lost in silence, so `save_member_change` now refuses and the person sees the error.
- A note saved on the device with no connection would have replaced the Rooms list with an error; `refresh` does nothing offline.
- The refused-removal tests now also check that the person is told. Tests: 21.
- Left for a follow-up: the organization record keeps its `management_action` after a save too (`people.js`, `reports.js`,
  `organizations.js`), so a later save of Settings can send it again.
