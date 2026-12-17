# Text boxes that ignore a value set by code (follow-up to #1566)

Date: 2026-12-16. Owner: Traci (decision), written by Claude.

## Ask

Traci: double-check the other text boxes built like the ones #1566 fixed, and fix only the ones that need it.

## Cause (same as #1566)

`<textarea>{{this.x}}</textarea>` sets only the starting value. Once a person types, code that sets `x` changes what
the form uses or saves but not what the box shows. `value={{this.x}}` with the existing input handler fixes it
(Glimmer writes `value` only when it differs, so typing does not move the caret).

## Check (develop 9ef932cf9)

A script found 51 text boxes filled through their content. For 38, nothing sets the shown property after setup.
The other 13 were read:

Need fixing (the box is on screen when code sets the value, and the person may have typed first):
- Focus words, the word list (`components/focus-words.hbs:291`): speech adds words (`focus-words.js:560`), picking a
  set loads its words (`:570`), AI generation fills them (`:629`).
- Generate board, labels and description (`components/generate-board.hbs:94`, `:106`): generating fills them
  (`generate-board.js:233-235`).
- Evaluation, AI narrative (`components/eval-comprehensive-runner.hbs:111`): generating again replaces it
  (`eval-comprehensive-runner.js:413`).
- Shared sentence reply (`templates/utterance.hbs:98`): Clear and a successful send empty `message`
  (`controllers/utterance.js:173`, `:187`); the box kept the text, so a second Send went out empty (as Contact did).
- Admin email templates, HTML and plain text (`templates/system-settings/email-edit.hbs:52`, `:58`): loading a
  template sets both (`controllers/system-settings/email-edit.js:116-128`).

Not changed:
- Button Settings inflection rules and level JSON: refreshed only while the dialog opens (`button-settings.js:193`,
  `:245`), before anyone types.
- New goal description: filled only on save when empty.
- Evaluation quick report notes and the narrative's own edit: input handlers, not code changes.
- Record Note's video-mode note box: templates only change the text-mode box (#1566 review).

## Fix

`value={{...}}` on the seven boxes above, keeping each one's input (or keyup) handler. Template lint clean.
The reply box is also read-only while a reply sends (`readonly={{this.reply_status.loading}}`), as #1566 did for
Contact and Beta feedback: a successful send now visibly clears it, so text typed during the send would otherwise be
erased unsent. A failed send sets `reply_status` to `{error: true}`, which unlocks it with the text kept
(`controllers/utterance.js:178-190`).

## Tests

- `tests/integration/components/generate-board-labels-test.js` (new): typed labels, then "Suggest labels"; the box
  shows the generated labels. Red with the old binding (showed "typed first").
- The other forms were not given a test each, to keep usage down: the change is the same one-attribute binding #1566
  tested on three forms. Not click-tested.
