# One menu on phones (2026-12-19)

Branch: `traci/feat/one-phone-menu`, from `origin/develop`.

## Request

On a phone the home section showed two dropdowns stacked: the pill nav's collapsed menu
(Dashboard, Boards, Extras, ...) and, under it, the account rail's own dropdown. Traci: "the two
dropdowns are confusing". Asked for one menu, with a styled divider and heading for each section,
and the Home Page row hidden when the user is already on the home page.

## Change

- At 640px and narrower (the width where the pill nav itself turns into a dropdown, the
  `.md-pillnav-dropdown--primary` block in app.scss), the account rail renders its rows inside the
  pill nav's list instead of in its own dropdown.
  - `components/user-pill-nav.hbs` / `.js`: the list offers itself through app state
    (`pillnav_account_slot`) using the new `modifiers/register-element.js`. It takes the slot back
    only if the slot still holds this list.
  - `components/account-rail.js`: `phoneScreen` (matchMedia 640px), `pillNavSlot` (where to render
    the rows, or null for the rail as before), `onHomePage`.
  - `components/account-rail-rows.hbs` (new): the rows, shared by the rail and the merged menu, so
    they are written once.
  - The pill nav only renders on the home section's pages. Everywhere else the slot is null and the
    rail renders as before.
- The register-element calls are deferred to `afterRender`: setting the slot inside the render that
  read it is a backtracking error.
- Leaving the phone width closes the rail's dropdown, so it does not come back already open.
- Headings: "Main menu" (new key `main_menu`) and the account section's heading show only once
  both sections are in the list (a `:has()` rule), so a one-section list has no heading.
- The list is taller and scrolls (it was a flat 320px with `overflow: hidden`).

No feature flag: a change to the existing home navigation, not a new feature.

## Modern view only

This covers the **Modern** view's home section. The **Basic** view's home page has its own two
dropdowns from different components: the classic rail's "Home Page Menu" (`aside.ch-rail`) and the
Actions / Boards / Updates tab picker (`.ch-tabselect.md-pillnav-dropdown--fit`). This branch does
not merge those. Found 2026-12-29, when Traci still saw two dropdowns on the phone in Basic view.

## Status (2026-12-29)

- Committed to the branch on Traci's instruction. Not pushed, no PR.
- Lint fixes made before the commit:
  - `modifiers/register-element.js` used `schedule` from `@ember/runloop`, which `ember/no-runloop`
    rejects (2 errors). It now defers with a microtask. The rule's suggested replacement,
    ember-lifeline, is not a dependency.
  - `account-rail.js` had a second `onHomePage` that duplicated the existing one (`no-dupe-keys`).
    Both answered the same (`index` or `user.home`), so nothing changed in practice. The duplicate is
    removed, and the existing one's comment now says it also hides the phone menu's Home Page row.
- `lint:js:ci` still exits 1, but every finding it lists is a `lingolinq/no-orphaned-action`
  warning in files this branch does not touch. Develop shows the same class (the short-screens
  branch, with no JS changes, lists 28). Template lint on the three changed templates passes.
- Checked in WebKit at 390x844, Modern view: one dropdown, with Main menu (Dashboard, Boards, Extras,
  Updates), then Account menu and its rows; no page errors.
- Not yet done: QUnit tests for the merged menu, and a check on the phone.
