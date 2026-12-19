# Draft 2: clearing Button Settings' Basic level form removes the level rule

Branch `traci/fix/draft2-blank-level`, from develop at `ffaaa4fc5`. Started 2026-12-18 from the handoff
`~/lingolinq-handoff/2026-12-17-draft2-blank-level/HANDOFF.md` (work after PR #1582).

## Decisions (Traci)

- 2026-12-17: setting the Basic level dropdowns to "[  ]" and saving removes the button's level rule.
- 2026-12-18: when a button has both a hide level and a link level and only one is cleared, that one goes and the
  other stays.
- 2026-12-18: a rule that hides and turns the link off at the SAME level opens with both dropdowns showing that level
  (today only the hide dropdown shows it). Screenshots go to Traci for review before she approves this display change.
- 2026-12-18: the open code moves out of `components/button-settings.js` into `utils/level_form.js`, and the nine
  `.eslint-todo` rows it shifts are re-anchored (same rule, column and hash; one constant offset). Approved under Rule 14.

## Facts (checked in code on develop)

- CONFIRMED: Button Settings fills the form from the rule on open (`components/button-settings.js` 152-199). Its
  else-if chain sets only `hidden_level` for a level that holds both `hidden: false` and `link_disabled: false`.
- CONFIRMED: Save turns the form into the rule in `apply_level_form` (`utils/edit_manager.js` 3045). Basic with both
  levels blank matches no branch, so the old rule stays (the bug). Basic with one level set starts from the old rule
  and rewrites only that attribute, so a cleared second level is kept.
- CONFIRMED: a tile built at a display level below 10 carries the level's values (`models/board.js` 523-536, 597), and
  `process_for_saving` copies the tile's `hidden` and `link_disabled` (`utils/edit_manager.js` 2306-2307).
- CONFIRMED: `Button.set_attribute` writes an `override` only when a level already holds that key
  (`utils/button.js` 1349); the Hidden Tool sets `hidden` directly with no override (`utils/edit_manager.js` 1866-1876).
- CONFIRMED: the move path puts `carried_for_move`'s values onto the button added to the folder
  (`utils/edit_manager.js` 1710).

## Design

One classifier, `level_form_for(mods)` in `utils/level_form.js`, decides what the form shows; Button Settings' open
code and the save both use it. For a Basic save, an attribute is removed only when the form showed a level for it and
the person cleared that level. The classifier is exact for each attribute it shows: it marks a rule Advanced when an
attribute appears at two levels, at a level with `true`, or in `pre` with anything but `true`, so a shown attribute's
entries are exactly `pre[attr]` (true or absent) and `level[attr] = false`. Removing those entries removes only what
the form showed. After any form branch runs (cleared Basic level, "No Level Overrides", Advanced), each of `hidden` and
`link_disabled` that the old rule set and the new rule no longer sets is reset, to the person's `override` if there is
one, else false, on the saved button and on the tile (a later save copies the tile). A value the save itself moves onto
the button (a rule no level changes) is left as moved. "No Level Overrides" and Advanced had the same defect on develop
(the tile's level-given `hidden: true` was saved after the rule went, hiding the button at every level), found by the
adversarial review and fixed here because it has the same cause (Rule 16).

Known limits:
- A person's own Hide or link-off with no override cannot be told apart from the rule's value, so removing the rule
  resets it. That covers the Hidden Tool on a button with a hide rule, and any hide or link-off made before its rule
  existed (`Button.set_attribute` writes an override only when a level already holds the key).
- Accepted: a rule typed in Advanced as `{3: {hidden: false, link_disabled: false}}` with no `pre` now opens Basic with
  both dropdowns at 3, and saving it unchanged adds `pre.link_disabled: true`. Only Advanced typing makes that shape (the
  paint tools and the Basic save always write `pre`); develop already did this for a link rule at its own level.

## Review

Adversarial review at `e246d860b` (2026-12-18): no Critical or High. Both earlier blockers closed, checked with a
harness over 19,683 rule shapes. Findings handled: the leftover hide in "No Level Overrides" and Advanced (fixed), the
wider known limit (above), the Advanced-typed shape (accepted, above), four missing tests (added).

Full-diff adversarial review at `799ebb8b1` (2026-12-18), then two more adversarial passes on its findings (Traci asked
for each). Outcome:
- High (rated Medium by the first two passes): "No Level Overrides" dropped the person's override. The reset read the
  override from the rule after the None branch had set it to null, so it always wrote false. One tick of Hide or
  Disable link on a button with a level rule stamps an override (`components/button-settings.js` 345-364 records the
  opening values, then `Button.set_attribute`), so the path is two ordinary clicks. Fixed: the override is read before
  the branches run, and a rule left in place still decides which override counts (an Advanced edit that deletes the
  override is kept). Red first: 3 tests failed on `799ebb8b1`; the one-tick test passes on both and pins the path.
- Follow-up, not fixed: a rule with a value before every level and no level that changes it (only Advanced typing makes
  it) opens as "No Level Overrides" and an untouched save resets that value to false; develop also deleted the rule and
  its result depended on the editor view. A fix belongs in the None branch only (the old `pre` value, the override
  first); a fix in every branch brings back a rule deleted in Advanced.
- Follow-up, not fixed: on a talk button, clearing only the hide level of a same-level rule leaves a link rule the form
  cannot show (no Speak Mode effect; an "L3" badge in edit mode). Develop kept the whole rule.
- CI: `spec/models/board_spec.rb:1460` failed on this PR and on develop (run 49580993568, 2026-12-15). Cause: #1544 moved
  the button-set build to `after_commit` (`app/models/board.rb` 68), so `last_tracked` is stamped after the tracking
  `RemoteAction` is created, and `remote_action.rb` 109-110 skips scheduling when a second boundary falls between them.
  Not touched here (Rule 16); the spec change needs its own approval (Rule 14).

## Mutants

Build 1 (reset both rules; no tile write; ignore override; remove a level shown blank): each caught by its own test.
Build 2 (old same-level display): caught. Build 3 (removal skips `pre`): survived, since the save's collapse step moves
the leftover onto the button; caught after adding the override-false test.

## Progress

- [x] red tests (save path and move path): 12 red on develop
- [x] fix
- [x] lint rows re-anchored (nine rows, -40 lines)
- [x] targeted Ember runs and mutants after the review fixes (all green; every mutant caught)
- [x] screenshots of the same-level display sent to Traci; she approved the display 2026-12-18
- [x] adversarial review of the fix
- [x] lesson in `learnings-archive/2026-12.md`
- [x] merged develop (`c4658209e`; docs and rules only, no app code), learnings conflict kept both entries
- [x] push and PR to develop (Traci's OK 2026-12-18): #1592
- [x] full-diff adversarial review and two passes on its findings; High fixed (override read before the branches)
- [x] merged develop again (`b26df3eac`), learnings conflict kept both entries
- [ ] Codex review; board_spec flake decision (Traci)
