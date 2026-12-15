# Beta feedback: the text boxes keep the sent text after a send (2026-12-14)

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
existing `set-field` input handlers, so the value written back is the value already in the box.

## Tests

- Red first: `tests/integration/components/beta-feedback-form-send-test.js`, "the text boxes are empty when
  the drawer is opened after a send".

## Learnings consulted

- `learnings-archive/LEARNINGS-2026-01_to_2026-09.md`: "Textarea `@value` on a get-only computed crashes on
  keystroke" (not this case: plain properties, one-way binding with input handlers).
