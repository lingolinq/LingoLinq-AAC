# Buttons and fields a screen reader can't name

Date: 2026-12-30. Branch: `claude/project-thread-6haqyu-names`. Author-Model: Claude Opus 5.6.

## Goal

Every control in the audited list says what it is when a screen reader reaches it (WCAG 2.1 AA
4.1.2, 3.3.2, 1.3.1). No layout or behaviour changes.

## What was wrong, and the change

| Pattern | Where | Change |
|---|---|---|
| Icon-only button or link | board intro sections, Board Ideas and batch recording back arrows, evaluation arrows, Focus Words sets, picture options, board sharing, curriculum rows, goal templates, log stars, communication profiles and status, report status | `aria-label`; it names the item too where a list repeats the button |
| Close button that reads "times" | 13 pop-ups | `aria-label` "Close", the wording other pop-ups already use |
| Name only in a hover tooltip | Recordings, sidebar buttons in Preferences | `aria-label` beside the tooltip. A browser may take the icon font's character as the name before it looks at `title` |
| Picture as the only content | profile pictures, badges on a profile, partner logos, GIF results | the picture's own words |
| `aria-labelledby="dLabel"`, an id that is on no page | skin tone, status | points at the menu's button or label |
| Open dropdown list with no name | `BoundSelect`, `ModernSelect` | named by its trigger, or by `@ariaLabel` |
| Field with no label | embed code, device rename, Button Stash | `aria-label` |

- `BoundSelect` gained `@ariaLabel`, with the meaning it has on `ModernSelect`. Only the evaluation picker uses it.
- GIPHY results reach the page with no title. The words come from the result's page address, which reads
  `/gifs/<words>-<id>`; a result with only an id is "GIF 3".
- The skin tone button is named by its label and its current choice. A plain `<label for>` would have hidden the choice.

## Checked

- `tests/integration/controls-have-names-test.js` draws the real templates: 34 of 34 fail on develop 3b38c92, 34 of 34
  pass with the change.

## Not covered (seen on the way)

- The trash link beside each goal in a goal sequence (`goals/goal.hbs`) still has no name. It deletes the sequence's own
  header goal, whichever row it is on, and doesn't ask first (`controllers/goals/goal.js`, `delete_goal` ignores the goal it is
  given). A name such as "Delete Two words" would promise the wrong thing, so the link needs fixing first.
- The account menu and More Resources also pointed at `dLabel`. That fix is in the pull request on announcements and menus,
  which edits the same lines.
- The speaking board's own menus (`templates/application.hbs`, `templates/brief.hbs`) also use `dLabel`.
- 55 dropdowns have no label tied to their trigger, so the trigger says only the current choice.
- The names of the stock profile pictures (`app.js`) are English in every language.
- The status button in the status pop-up is named by its label alone, so the current status isn't read with it.
