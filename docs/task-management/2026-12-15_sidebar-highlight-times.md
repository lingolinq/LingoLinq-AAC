# Sidebar time highlights store the wrong hour outside English

Found while reviewing PR #1553 (Spanish strings). Not caused by it: the bug is on develop. Fixed on its own branch,
`traci/fix/sidebar-highlight-times`, so #1553 stays strings only.

## Facts

- READ: the server parses each time in `process_sidebar_boards` (`app/models/user.rb`), and the sidebar compares
  the stored `HH:MM` strings with the clock (`app/frontend/app/services/app-state.js:3911-3922`). The dialog
  (`components/sidebar-button-settings`) reads and writes `model.button.times`; its text box is the saved value.
  CONFIRMED.
- SHAPES of `model.button.times`: stored `[[HH:MM, HH:MM]]` pairs (server); the dialog's display text (on insert
  and from Add); free text typed into the box; null (cleared when not fenced); undefined. The server can also
  receive nested nils, numbers, missing ends and empty blocks. CONFIRMED.
- The dialog edits the pending sidebar entry (`controllers/user/preferences.js:1370-1371`). The old
  `controllers/sidebar-button-settings.js` is never referenced (the modal is the component,
  `components/modal-container.js:37`); it was left untouched. CONFIRMED.
- The highlight settings show only with `geo_sidebar`, which is on for everyone (`lib/feature_flags.rb:137`).

## Defects (one class: the hour depended on text that could not be read back)

1. The dialog wrote 12-hour text with the translated am/pm ("03:00p.m" in Spanish, "PM" in French). The server
   added 12 hours only for a literal lower-case "pm", so afternoon times were stored 12 hours early. Opening the
   dialog rewrote correct stored times into that text, so the next save broke times nobody edited.
2. In every language, English included, reopening the dialog before saving read its own "03:00pm" as 03:00am.
3. A typed "3pm", "08:00", "3pm-", ";;" or "8.30pm" raised on the server and failed the whole preferences save.

## Fix

- `app/frontend/app/utils/sidebar_times.js`: one reader for 24-hour time and 1-12 with am/pm written as pm, PM,
  p.m, p. m. The dialog shows 24-hour times, and when it closes it stores the box as pairs (the form the server
  keeps and app-state reads), so an offline or failed save no longer leaves text in the live preferences.
- `User.sidebar_time` reads the same forms; a block it cannot read is left out instead of failing the save.
  Any other trailing word after a time is ignored, as before: older installed apps add the locale's own am/pm
  (es "soy", de "Bin"), and rejecting it would drop the block and erase the board's highlight setting.
- Each locale's own am/pm text is not parsed: several are mistranslated (de "Bin"/"Uhr", pt "sou"/"tarde").
- The box's hints go through i18n (`time_placeholder_24h`, `time_blocks_placeholder_24h`, existing `to`).
- Visible change: the box shows "15:00" where English used to show "03:00pm". A bug fix, so no feature flag.

## Reviews

- The proposal was reviewed adversarially before any code was written. That review moved the fix out of #1553,
  added the crash shapes, the pairs-on-close write and the Spanish-pm test, and dropped parsing of each locale's
  own am/pm text.
- A red-team review of the first version found that rejecting an unknown suffix dropped an older Spanish app's
  "08:00soy" block and then removed the board's highlight setting, where develop had stored 08:00. Unknown
  suffixes are ignored again; a spec pins it.

## Tests

`spec/models/user_spec.rb` (four new examples in `process_sidebar_boards`) and
`app/frontend/tests/integration/components/sidebar-button-settings-times-test.js` (five tests). All nine fail on
develop; the older-app example also failed on the first version of this fix. Removing the server's pm handling and block guard, or the client's pm handling and pairs-on-close write,
makes them fail again. The existing 13 server examples still pass unedited.

## Not fixed

- Times already stored 12 hours early cannot be told apart from a real early-morning time, so they are not repaired.
- An older app in a locale whose pm is not an a/p form (de "Uhr") still stores an afternoon 12 hours early, as on
  develop, until it updates.
- Typed text that cannot be read ("noon", an en dash between times) is left out silently when the dialog closes.
