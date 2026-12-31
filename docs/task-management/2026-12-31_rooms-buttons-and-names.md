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

## The same fault on organizations, folded in (Traci, 2026-12-31)
Traci asked whether anything the PR left out belonged in it, after an adversarial review for necessity. One item did.
- **Fault (reproduced by a red test).** People, Reports and Organizations set `management_action` on the organization
  record and save it. Nothing cleared it and the server never returns it, so the next save of that record sent it again.
  Settings saves the same record. One person can hit it: a mistyped name is refused on People, then Settings cannot be
  saved until the page is reloaded. Premium symbols that were added do the same.
- **Fix.** The send-once code moved from `models/unit.js` to `utils/save_once.js` and is used at all three places. It
  also clears `assignment_action` (the home board for a new person) and refuses when offline: `organization` is not a
  stored type either, so an offline add looked saved and was never sent.
- **Alternative rejected:** clearing at each call site. That is three copies of a rule that needs both the set and the push.
- **Tests:** `tests/integration/organization-member-change-test.js`, 9, each red before the code it covers. 5 single
  breakages of the final helper and its callers were each caught.
- **Review of the finished code:** nothing wrong in the app. Two points, both fixed: the new import moved six known lint
  findings in `reports.js` down a line, which the lint gate counts as new (the import now sits with the ones at the end of
  the file); and Settings saved while an add was still on its way sent the add too, so the values are now cleared as soon
  as the save has taken its copy. That made the clear after a refusal needless except in one rare
  order (a room save still pending and then accepted, an add refused, then Cancel in Edit Room), so it was removed.
- **Left out after the same review:** the Add Users names (a named group is accepted practice), a test for `@refresh` on the
  supervisor tables (no control reaches it), and focus after a removal (an annoyance on every organization page, so it
  belongs in one change for all of them).
