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

To be filled in.

## Tests

To be filled in.

## Learnings consulted

- `learnings-archive/2026-09.md` "measure a slow test before touching its timeout" (BoundSelect integration tests
  are slow per click; keep each test to few clicks).
- `LEARNINGS-2026-01_to_2026-09.md` BoundSelect gotchas (stopPropagation, ctrlAction preventDefault): not touched.
