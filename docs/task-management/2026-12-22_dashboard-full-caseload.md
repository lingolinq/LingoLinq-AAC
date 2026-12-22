# The supervisor dashboard counts and checks the whole caseload (2026-12-22)

Branch `traci/fix/dashboard-full-caseload`, from `develop` at `f437e7750`. Follow-up A from #1623
(#1606), kept as a follow-up there and assessed as needed by an adversarial need review on
2026-12-22.

## What is wrong

The Modern home page reads the raw `supervisees` attribute in two places:

- the hero line's communicator count, `slpCommunicatorCount`
  (`app/frontend/app/components/dashboard/authenticated-view.js:74-75`);
- the "Communicators Need Attention" card, through `communicatorsNeedingAttention`
  (`app/frontend/app/utils/dashboard_sections.js:131-136`), which feeds both the card's list
  (`authenticated-view.js:127-130`) and whether the card is offered at all
  (`dashboard_sections.js:42`).

The user JSON carries at most 10 supervisees (`lib/json_api/user.rb:270`). The model refetches the
full list into `supervisees` and `all_supervisees` when there are 10 or more
(`app/frontend/app/models/user.js:849-853`), but a save of the user puts the server's 10 back into
`supervisees`; `all_supervisees` is a plain property and survives. The first sync on a new device
saves the user (`ever_synced`), so this is common. Until a reload, a supervisor with 23 communicators
sees "10 communicators", and the card only looks at the first 10 by user name: it disappears when
none of those 10 is flagged.

The Caseload page already reads `known_supervisees` (`all_supervisees || supervisees`,
`user.js:871-872`), and so does `has_caseload_access` (`app/frontend/app/utils/caseload_access.js:17`).

## Fix

One reader for "the people this user supervises", exported from `utils/caseload_access.js`
(`known_supervisees`, falling back to `supervisees`), used by `has_caseload_access`,
`communicatorsNeedingAttention` and `slpCommunicatorCount`. The computeds that depend on the list
(`slpCommunicatorCount`, `attentionCommunicators`, the layout computed and `sectionAvailable`) gain
`known_supervisees` as a dependency key, so the card appears when the full list lands. No flag:
this restores intended behaviour (the card was meant to cover the caseload; `json_api/user.rb`
sends `org_status` per supervisee for it).

## Red test

`tests/unit/components/dashboard-need-attention-test.js`, new cases: `supervisees` holds 10
unflagged, `known_supervisees` holds those 10 plus 2 flagged. Expect 2 attention rows, the card
available, and a count of 12; at `f437e7750` it gives 0, unavailable, 10. A second case sets the full
list after first render and expects the card to appear (the dependency key).

## Verification

- Red first: the two new tests failed at `f437e7750` with the two existing ones passing.
- A slip on the way: the first version read through `caseload_access`'s `read`, which used Ember's
  `get(user, key)`. `dashboard_sections` is also handed plain objects that carry their own `get()`
  (`tests/unit/utils/dashboard-sections-layout-test.js` stubs users that way), and Ember's `get`
  reads the property, not that method, so the attention card vanished in two layout tests. `read`
  now calls the object's own `get()` when it has one, which is what `dashboard_sections` did before;
  for Ember user records the two are the same. The test was not changed.
- `ember test --filter "/dashboard|caseload|sections|authenticated|attention/i"`: 207 tests, 0 failures.
- Falsified: removing `known_supervisees` from the `attentionCommunicators` and `sectionAvailable`
  keys turns "the card appears when the full caseload arrives" red.
- Lint: the only errors in the changed files are the two baselined `ember/no-runloop` rows of
  `authenticated-view.js` at 1546 and 1622, unmoved; each edit there replaces a line in place and
  the import is the new last line. `dashboard_sections.js` and `caseload_access.js` have no
  baselined rows.
