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
  (`controllers/utterance.js:173`, `:187`); the box kept the text, so a second Send did nothing (`reply` returns on an
  empty message, `:177`), and typing more sent the old text again with the new words (corrected after review).
- Note Templates contents (`components/note-templates.hbs:27`), missed by the scan and found by the adversarial review:
  it shows `current_template.text`, a computed of the picked template (`note-templates.js:63`), so editing template A
  and then picking B (or Add New, `:98`, `:103`) kept A's text in the box, and the next keystroke wrote it into B.

Not changed:
- Admin email templates: loading a template first swaps the form for "Loading..." (`email-edit.js:112-117`,
  `.hbs:7`), so the boxes are rebuilt with the loaded text (first included, reverted after the adversarial review).
- Button Settings inflection rules and level JSON: refreshed only while the dialog opens (`button-settings.js:193`,
  `:245`), before anyone types.
- New goal description: filled only on save when empty.
- Evaluation quick report notes and the narrative's own edit: input handlers, not code changes.
- Record Note's video-mode note box: templates only change the text-mode box (#1566 review).

## Fix

`value={{...}}` on the six boxes above, keeping each one's input (or keyup) handler. Template lint clean.
The reply box is also read-only while a reply sends (`readonly={{this.reply_status.loading}}`), as #1566 did for
Contact and Beta feedback: a successful send now visibly clears it, so text typed during the send would otherwise be
erased unsent. A failed send sets `reply_status` to `{error: true}`, which unlocks it with the text kept
(`controllers/utterance.js:178-190`).

## Tests

- `tests/integration/components/generate-board-labels-test.js` (new): typed labels, then "Generate with AI"; the box
  shows the generated labels, and the description box the generated description. Red with the old labels binding
  (showed "typed first") and with the old description binding (at "and the generated description"); green with the
  fix.
- A Note Templates test (pick A, type, pick B, the box shows B's text) was red on the old binding at the intended
  assertion and green alone with the fix, but failed every time it ran after the Generate board test (no options
  found when picking a template; cause not found). Dropped rather than shipped order-dependent.
- The other forms were not given a test each, to keep usage down: the change is the same one-attribute binding #1566
  tested on three forms. Not click-tested.

## Adversarial review (faf4f9b93): ship with follow-ups

Fixed: the missed Note Templates box (Medium), the unneeded email-edit change (reverted), the reply wording, and the
missing description check. Not changed, follow-ups:
- Text typed while an AI request runs (focus words, generate board, narrative Regenerate) is replaced when it returns;
  those boxes could be read-only while busy. Before this fix the reverse happened silently.
- Pre-existing: the narrative box listens for keyup, so a paste or dictation is not saved until the next key press,
  and emptying the box hides it (`eval-comprehensive-runner.hbs:110`).
- No test for the focus words, narrative, reply or Note Templates boxes (same binding as tested); not click-tested.

## Second review round (c6eeb7c9b): adversarial (ship with follow-ups) and /review-pr (approve with comments)

- Fixed: the goal page's sequence description and description boxes (`templates/goals/goal.hbs:106`, `:119`). The
  route does not turn editing off when the goal changes (`routes/goals/goal.js:21-25`) and the previous/next/header
  goal links show while editing, so one goal's typed description was carried into the next and saved with it.
- Fixed: the Generate board test finds "Generate with AI" by its text, not by being the first ghost button.
- Confirmed by the review: Note Templates' Remove path (`note-templates.js:83-87`) had the same cross-template write;
  the binding fixes it too. The reply box's read-only lock cannot stay on (both send outcomes replace `reply_status`).
- Follow-ups, not changed: a test for the reply box (lock, clear, unlock with text kept); the Note Templates test
  (order-dependent failure, cause unknown).
- Fixed (Traci, 2026-12-17): the AI boxes are read-only while their request runs, so text typed during the wait is
  not replaced when the result arrives: focus words (`ai_generating`), Generate board labels and description
  (`status.generatingLabels`), the evaluation narrative (`aiBusy`). Each flag is cleared on success and failure
  (`focus-words.js:628`, `:685`; `eval-comprehensive-runner.js:407`, `:434`, `:450`; `generate-board.js` replaces
  `status`), so the lock cannot stay on. The Generate board test holds the request open: both boxes are read-only,
  then editable after; it times out without the lock.
- Third review (1dc082c71 + c23f68a2d): ship with follow-ups. Fixed: the Generate board name input is read-only while
  generating too (the result always replaces it, `generate-board.js:234`; the server always sends a name, the AI's or a
  fallback from the prompt, `boards_controller.rb:686-691`). The test fails at "so is the name box" without the lock. Follow-ups, not changed: goal edit mode
  survives previous/next and Cancel does not roll edits back (`controllers/goals/goal.js:147-149`, pre-existing);
  Create Board stays enabled while labels generate (`generate-board.js:102-103`); no failure-path test for the locks
  and no tests for the focus words and narrative locks; the narrative box disappears when emptied (pre-existing).
  Note on the goal fix: A's text reached B only when the person typed in B's box.
