# Beta feedback (and two forms with the same cause): text boxes keep text the form cleared (2026-12-14)

## Ask

Found in the dev check of #1541 before the 2026-12-13 freeze: after "Sent. Thank you!" the drawer closes,
and when it is opened again both text boxes still show the text that was just sent. Traci: fix it now, as
its own PR.

## What was verified

- `components/beta-feedback-form.js:703-704` clears `general_feedback` and `workflow_context` after a
  successful send (CONFIRMED, read).
- `components/beta-feedback-form.hbs:94` and `:101` fill both `<textarea>`s through their content
  (`<textarea ...>{{this.general_feedback}}</textarea>`). Text content sets only the box's starting value:
  once a person has typed, clearing the property changes the text content but not what the box shows
  (CONFIRMED on dev with a browser probe, 2026-12-13: `textContent` was empty, `value` still held the text;
  the POST was answered in the browser so no email went out). Pre-existing since #625 (July 2026).
- The drawer is hidden, not destroyed, between opens (send test file, the "closing the drawer while it
  says Sent" test), so the same component and the same boxes are shown again.

## Fix

Bind the box's value instead of its content (`value={{this.general_feedback}}`,
`value={{this.workflow_context}}`), as the form's `<input>`s already do. Typing still goes through the
existing `set-field` input handlers, and Glimmer writes the box only when the value differs from what it holds, so
typing does not move the caret.

Found by the adversarial review and folded in (Rule 16, same root cause):

- **Typing during a send would now be erased unsent.** The message is copied when Send is clicked
  (`beta-feedback-form.js:662,673-674`) and the boxes are cleared on success (`:703-704`); with the value bound the
  clear reaches the screen. Both boxes are `readonly={{this.disabled}}` while the send runs (`disabled` is the sending
  flag, `:684`, `:699`, `:731`).
- **Contact page** (`templates/contact.hbs`): Clear and a successful send set `message` to `''`
  (`controllers/contact.js` `reset`) but the box kept the text, so a second Send posted an empty message. Same fix.
  Its `reset_on_load` observer ran the full `reset` when the account loaded with name and email still empty, which is
  the cold load of `/contact` by a signed-in person; with the value bound that visibly emptied a message typed while
  the account loaded (corrected after the adversarial review on #1566: an earlier version of this log said the binding
  could not wipe a draft). It now fills only name and email (`controllers/contact.js:27-30`).
- **Contact's message box is read-only while sending too** (found by the `/review-pr` pass on #1566, 2026-12-15): a
  successful send runs `reset` (`controllers/contact.js:83`), which now visibly empties the box, so text typed during
  the send would be erased unsent, as on the Beta form. `readonly={{this.disabled}}` (`disabled` is set for the send,
  `:76`, `:84`, `:88`).
- **Record Note** (`components/record-note.hbs`): picking a template set `note` (what Save stores) but the box kept
  the typed text, so the saved note differed from what the supervisor saw. Same fix. Reachable for organization
  managers and supervisors: their organization links carry the templates (`app/models/organization.rb:1384`, `:1404`;
  the member link at `:1348-1370` carries none), and every organization has three default templates unless it set its
  own list (`:947-960`).
- About 40 other textareas still fill through content (`grep -P "<textarea[^>]*>\s*\{\{"`). The review found
  on-screen value changes in these two; the others were NOT checked one by one. Listed as a follow-up, not changed.

## Tests

The first four (the Beta reopen and read-only tests, Record Note, Contact Clear) are red on develop's three templates
(4 fail, 34 pass). The Contact read-only test is red without the lock, and the account-load test is red against this
branch's binding before the `reset_on_load` change (on develop the content binding hid the wipe). The two failed-send
tests are regression guards: develop's error paths already keep the text. Green after, as listed below:

- `tests/integration/components/beta-feedback-form-send-test.js`: "the text boxes are empty when the drawer is
  opened after a send" (fills the second box first and checks it still shows its own text, so the second box bound
  to the main text fails; the reverse, the main box bound to the second text, is caught by the failed-send test below;
  both checked by mutation); "the text boxes cannot be typed in while
  the feedback is sending"; "the text boxes keep the text and can be typed in after a failed send".
- `tests/integration/components/record-note-template-test.js` (new): picking a template after typing shows it.
- `tests/acceptance/contact-clear-test.js` (new, imported in `tests/test-helper.js` per the acceptance README):
  Clear empties the message box; "the message box cannot be typed in while the message is sending" (holds the POST
  open at the Mirage route; red without the lock, at the read-only check); "the message box keeps the text and can be
  typed in after a failed send" (also checks the error was shown once); "the message typed before the account loads is kept when it loads" (red before the
  `reset_on_load` change, at "the message is kept").
- The two failed-send tests fail when the error branch no longer clears `disabled` (checked). With all of them, the
  filter runs 42 of 42.
- Follow-up, not changed (pre-existing, different cause, Rule 16): Contact's Recipient dropdown keeps showing the old
  choice after Clear or a send, because `components/bound-select.js` remembers its label (`:68`, `:82-85`, `:342`),
  so the form can show Technical Support while the message goes to general info.

## Learnings consulted

- `learnings-archive/LEARNINGS-2026-01_to_2026-09.md`: "Textarea `@value` on a get-only computed crashes on
  keystroke" (not this case: plain properties, one-way binding with input handlers).
