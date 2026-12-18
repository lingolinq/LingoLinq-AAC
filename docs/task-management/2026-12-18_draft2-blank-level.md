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
the form showed. Only the removed attribute is reset, to the person's `override` if there is one, else false, on the
saved button and on the tile (a later save copies the tile).

Known limit: a Hidden Tool hide on a button that also has a hide level rule cannot be told apart from the level's own
hide, so clearing the hide level shows the button.

## Progress

- [ ] red tests (save path and move path)
- [ ] fix
- [ ] lint rows re-anchored
- [ ] targeted Ember runs and mutants (one at a time)
- [ ] screenshots of the same-level display for Traci
- [ ] adversarial review of the fix
- [ ] lesson in `learnings-archive/2026-12.md`
