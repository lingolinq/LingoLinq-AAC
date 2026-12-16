# The shared dropdown keeps showing an old choice after the page changes it

Date: 2026-12-16. Owner: Traci (decision), written by Claude.

## Ask

Traci: fix the shared dropdown (`components/bound-select`) so it stops showing the person's last pick after the page
sets a different value (found by the adversarial review of #1566 on the Contact page).

## What was verified (develop a2710151c)

- `choose` stores the picked option's label in `_chosenLabel` (`components/bound-select.js:342`), and the trigger
  prefers it over the current selection (`:82-85`). Nothing ever clears it (`:68` is its only other mention).
- The stated reason (`:67`): "ensures trigger updates even if parent re-render overwrites selection".
- So once a person has picked, a page that sets the selection from code (a reset, a clear after save, a filter
  cleared by another filter) changes the value but not what the dropdown shows.
- Contact: after Clear or a send, `reset` sets `recipient` to 'general info' (`controllers/contact.js:61`) while the
  dropdown still shows the earlier pick, so a second message is routed as general info under a "Technical Support"
  label; support messages become tickets only for a support recipient (`app/models/contact_message.rb:66`).
- A scan of all 160 uses (script, read in the session) found about nine pages that set the shown value after a pick:
  Contact, copy board and set as home (symbol library when the person is chosen), organization room and rooms (cleared
  after adding a person), organizations (jurisdiction cleared after adding), telemetry filters, the evaluation jump,
  note templates, core words. Not tested one by one.

## Fix

`choose` records the picked value with its label (`_chosenId`, same line, so the `.eslint-todo` line anchors at
`:192`, `:328`, `:349` hold). A new `didUpdateAttrs` (after the baselined lines) forgets the label when the page passes
a selection other than the pick; the trigger then shows the page's selection, or the prompt when it is empty. When
the page passes the pick back, the label stays.

What the label still does: the component keeps its own copy of the picked value (`choose` sets `selection`), so for
ordinary ids the label matches what `selectedItem` shows anyway. It is the ONLY way an option whose id is '' or null is
shown, because `selectedItem` treats those as no selection (`:78`): telemetry's "All organization communicators" (id
''), the room pickers' "[ Select User ]" (id null). So the check treats null and '' alike on both sides, and keeps
the label when the page keeps the pick (corrected after the adversarial review: an earlier version said the label
protected nothing).

The old "parent re-render overwrites selection" protection is gone on purpose: a page that passes a different value now
shows it. The adversarial review read every BoundSelect use (159; the 160th grep hit is a comment at
`components/button-settings.js:71`): every `mut` writes the property it shows, the ctrlAction handlers store the
option id unchanged, and no handler converts string and number ids. One exception, unreachable today: the Tool
dropdown shows `integration` (an alias of a record) while its handler saves `integration_id`
(`components/button-settings.hbs:761`, `.js:603`, `:1197`); it never renders, because its condition reads `.content`
on a plain array (`.hbs:757`, `.js:695`). Whoever fixes that row must bind `@selection={{this.integration_id}}`.
Telemetry's device filter, cleared to '' by `set_filter_user`, now shows the generic prompt instead of the stale
device; showing "All devices" there needs the same '' handling in `selectedItem` (not changed).

## Tests

- `tests/integration/bound-select-page-change-test.js` (new): after a pick, the page setting another value, resetting
  to the first value (Contact's Clear), or clearing it shows that value or the prompt. All three red before the fix,
  each at its intended assertion.
- `tests/acceptance/contact-clear-test.js`: "Clear shows the default recipient again" (red before: showed Technical
  Support).
- A fourth test ("keeps showing the pick when the page does not change the selection") was dropped: a mutant that
  always forgets the label still passed it, because the component's own copy of the pick shows the same name.
- After the adversarial review: "keeps showing a picked option whose id is empty" and "... id is null" pin the
  keep-the-label branch (the always-forget mutant fails them) and the null-and-'' check.
- Filter `/bound-select|Contact page Clear/i`: 30 of 30. `npm run lint:js:ci`: the same two
  worktree-only findings as before (`retry_user_lookup`, `confirm_remove_device`).

## Click-test (local stack from this branch, Rails 5015 + Ember 8215, Playwright, 2026-12-16)

- Contact, signed out: picking Sales then Technical Support shows each; Clear shows General Information again and
  empties the message; a pick after Clear shows. No message was sent (a send can email the team).
- Preferences, signed in as the local `example` account: three dropdowns (account type, a "- Select -" use and a
  language) each picked a different option and still showed it 1.5 s later (no snap-back). Nothing was saved.
- Not click-tested: organization room/rooms, telemetry, copy board, evaluation jump, note templates, core words (they
  need an organization or a supervisee set up locally). The component tests cover the shared behaviour.

## Tool dropdown in Button Settings (folded in at Traci's request, 2026-12-16)

Two bugs, both CONFIRMED in a real render (`tests/integration/button-settings-tool-row-test.js`):

1. **The Tool row never showed anything.** It required `user_integrations.content`, but the list is the plain array
   `Utils.all_pages` resolves (`utils/misc.js:96-118`). Fix: `user_integrations_loaded` (an array check, last in
   `components/button-settings.js` for the ESLint baseline); the template lists `user_integrations` directly and binds
   `@selection={{this.integration_id}}`, which is what the handler saves (it showed `integration`, a record).
2. **Choosing "Activate a connected tool" bounced back to "Speak" once the person's tools loaded.** With tools loaded
   and no tool picked, `update_integration` set `model.integration` from undefined (a Button has no default) to null
   (`components/button-settings.js:606-607`); that change re-ran `Button.updateAction` (`utils/button.js:86`), which
   set the action back to talk and hid the section. The old dropdown label memory kept showing "Activate a connected
   tool" over it. Fix: clear `model.integration` only when it holds something (same line).

Tests: empty list shows "You haven't connected any tools yet"; two tools: the action stays a connected tool, the
tools are listed by name and the pick stays shown. Red before each fix; the guard's test fails with the old line put
back. The test returns the button from the modal service's `getSettingsFor` (the component reads settings there
first) and stubs `contentGrabbers.clear`, because it skips the board and grabber setup a real button gets. Click-testing
in the app could not open Button Settings from a script (three attempts), so the render test is the confirmation.
Filter `/button-settings|bound-select|Contact page Clear/i`: 72 of 72.

Adversarial review of d17a1c8af: ship with follow-ups. Its Medium (the test set the action directly, skipping the
Action menu path, which also sets other fields from undefined and might bounce the action too) was checked: the tests
now switch through the real Action menu and the action stays a connected tool. Its Low (no test for a saved tool) is NOT covered: a test that
nudged the observers by hand (this harness skips the didInsertElement model swap that fires them in the app) passed
and failed between runs, so it was dropped rather than shipped flaky. Opening an existing tool button should now show
its tool (`update_integration_id` copies the saved id into `integration_id`, which the dropdown now shows); untested.

## Learnings consulted

- `learnings-archive/2026-09.md` "measure a slow test before touching its timeout" (BoundSelect integration tests
  are slow per click; keep each test to few clicks).
- `LEARNINGS-2026-01_to_2026-09.md` BoundSelect gotchas (stopPropagation, ctrlAction preventDefault): not touched.
