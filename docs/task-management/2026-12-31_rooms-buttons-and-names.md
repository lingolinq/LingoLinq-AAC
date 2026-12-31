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
