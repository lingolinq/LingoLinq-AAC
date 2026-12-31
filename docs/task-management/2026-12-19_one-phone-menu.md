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

## Basic home page (added 2026-12-29)

Request: "yes, merge the Basic home page dropdowns too".

- `components/dashboard/classic-view.hbs`: the home page's sections (`sectionMenuItems`, the same list
  and rules the old dropdown used) now lead the Home Page Menu's rows, under a "Dashboard sections"
  label, then a divider and a "Menu" label before the existing rows. A choice calls `selectSection`
  (sends `set_index_nav`); ClassicRailDropdown already closes on any button chosen inside it. The
  open section wears `is-active` and `aria-current="page"`.
- The page no longer renders `Dashboard::SectionMenu`. Confirmed unused (only its own test rendered
  it), then deleted with Traci's approval ("if it is truly unused then yes"): the component, its
  test `tests/integration/section-menu-test.js`, the `.ch-tabselect` rule in `_classic-home.scss`,
  and the three `:where(:not(.ch-tabselect))` exclusions in app.scss. `:where()` adds no
  specificity, so with no `.ch-tabselect` element left those rules weigh and match exactly as before.
- `_classic-home.scss`: `.ch-rail__sections` is hidden by default and shown in the existing
  `max-width: 550px` block, in place of the rule that showed `.ch-tabselect` there (edited in place).
  Between 551 and 900px the tab strip shows and the menu has no section rows, as before.
- The labels are `<p>`, not `<h2>`: app.scss sets every `h2` to `font-size: 25px !important`, and
  beating it would need another `!important` (Rule #0 item 7). The list is named by its label
  through `aria-labelledby`; the "Menu" label is `aria-hidden` (the rail already has its aria-label).
- Tests: two e2e cases in `e2e/basic-view.spec.js` (390px: one menu, no `.ch-tabselect`, choosing
  Boards closes the menu and switches the tab; 800px: tab strip visible, no section rows).
- Checked in WebKit at 390x844 on the local stack: sections Actions (active), Boards, Updates;
  Boards switched the panel to Browse Boards and closed the menu; no page errors.
- Not checked: Focused and Gentle layouts at 390px, which restyle `.ch-rail .ch-row`
  (`_focused-view.scss`).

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

## Basic home: smaller main cards on phones (2026-12-29)

Request: "on phones, the four main buttons in basic are large, they don't need to be, make the
arrows appear on the same row as the words and change Modeling Ideas to Modeling on small devices
where it doesn't fit with the arrow".

- `_classic-home.scss`, the existing `max-width: 500px` card block, edited in place: the arrow was
  absolutely placed in the bottom right corner under 34px of padding; it is now the compact row's
  own last item, and the card drops the compact row's `clamp(91px, 12vh, 125px)` floor. Cards went
  from 108px to 82px (400-500px wide) and 70px (under 400px).
- The narrow sub-block moved from `max-width: 389px` to `399px` and tightened the arrow's padding:
  with the arrow beside the name, a 390px phone came up 7px short and broke "Modeling" mid-word.
- Under 360px the arrow is hidden: at 320px a card is 132px and icon + name + arrow leave 41px,
  less than "Speak" needs (44px). The arrow is decoration; the whole card is the button.
- `classic-view.hbs`: the Modeling Ideas card carries both names; a new `max-width: 539px` rule
  shows "Modeling". Measured: "Modeling Ideas" needs 107px and wraps from 320 to ~535px wide.
  It also wraps around 1400px on desktop (four across with the rail beside); not a small device,
  left alone.
- Measured in WebKit, Gentle and Focused, at 320/360/390/440/500/501/520/539/540/800: every name
  on one line, arrow vertically centred on the name, no page errors. Seen on the iPhone 18 Pro Max
  (440pt, Focused).

## Basic home menu: sections in one row, label "Dashboard" (2026-12-29)

Requests: "on the dashboard sections, is it possible to show those all on one row in the
dropdown?" and "change the header label to just DASHBOARD on the dropdown".

- The label is now `{{t "Dashboard" key="dashboard"}}` (an existing key).
- `.ch-rail__sections .ch-rail__list` is a wrapping flex row (`flex-direction: row` restated: the
  base `.ch-rail__list` rule is a column). Names centred, 44px tall, 6px padding, 4px gap. The open
  section is a verdigris underline, like a selected tab, instead of the left edge stacked rows had.
- Three sections (no caseload) fit one row at every width down to 320px. Four (Communicators)
  need about 325px of panel; below that a container query on `.ch-rail__sections`, with
  `:has(> .ch-rail__item:nth-child(4))`, makes them two by two instead of three and one. Measured
  in Gentle and Focused at 320-440: one row at 414 and up, 2x2 at 400 and below. Without `:has()`
  or container queries (iOS 15 and older) the row just wraps.
- Glass (2026-12-29, requested: "make them glassmorphic"): each section is a translucent
  denim-to-verdigris wash (the menu trigger's hues), a frosted white rim, a lit top edge, a soft
  shadow and `backdrop-filter` blur, under the existing `.ch-row::before` gloss; the open one is
  the same wash more deeply tinted, with the underline. Ink stays $la-navy. Seen in Gentle and
  Focused at 320, 390 and 440.
- Divider (2026-12-29, requested: "modern and indented into the page, instead of gradual
  gradient"): the fading slate line under "Dashboard" sections is now a solid 3px groove, darker
  along its inside top edge and lit along its bottom, so it reads as cut into the panel.
- Edge contrast (2026-12-29, requested: the white rim made inactive sections look hidden): the rim
  is `rgba($brand-dusty-denim-aa, 0.72)`, 3.15:1 against the panel (WCAG 1.4.11 needs 3:1 for a
  control's boundary); white at 0.85 was about 1:1. Navy would need 0.55 (3.18:1); the denim keeps
  the glass hue. The wash went from 0.16/0.12 to 0.18/0.14.
- Outline (2026-12-29, requested: "make the outline slate and slightly thinner"): 0.75px brand
  slate at 0.9, 4.31:1 against the panel. 0.8 would meet 3:1 (3.51); the margin is for the
  thinner line.
- Divider, sunken to a point (2026-12-29, requested: "look more like it comes to a point of depth
  into the page (sunken in) ... into the central point of it"): a lens, hairline at the ends and
  5px (now 4px, "a little less deep") at the centre (`clip-path`), shaded on its top inside and lit along its bottom lip, darkest
  at the centre. Asked whether a border would do it: a border is one width along its length, so it
  cannot taper; two borders (dark over light) give the even etched groove this replaced.
- Divider width (2026-12-29, requested: "make the left and right edges stretch out further"): it
  runs into the open panel's 12px padding, `left/right: -10px`, 2px short of the panel edge.
- Divider ends (2026-12-29, requested: "extend left and right further", "darker on the left and
  right ends", "the fade is too much ... make it fade less"): it runs to the panel edge
  (`left/right: -12px`); the taper is curved, keeping most of its depth out to 15% from each end;
  and the shading is navy 0.22 at the ends to 0.26 at the centre instead of a centre glow that
  faded to nothing.
- Divider, final (2026-12-29): after comparing design systems (Material's 1px outline-variant
  divider, Apple's menu separators "a horizontal line or a short gap", shadcn/Radix 1px border
  colour), Traci chose a flat hairline: 1px brand slate at 0.25 (then 0.4, "a little darker"), aligned with the section buttons,
  14px above and below. It replaces the sunken lens above.
- Divider width, final (2026-12-29): full width of the open menu panel (`left/right: -12px`),
  as dropdown menus do (iOS menus, shadcn/Radix menu separator); aligned-with-content is the
  list pattern. Requested after comparing the two.

## Basic Boards tab: glass filter buttons (2026-12-29)

Request: "give these buttons glassmorphism and make them look less bubbly" (the Suggested / Mine /
Community / Recent `.ch-subtab` buttons, every width).

- `_classic-home.scss` `.ch-subtab`, edited in place: 12px corners instead of full pills; the
  phone menu section buttons' glass (denim-to-verdigris wash, 0.75px slate rim at 0.9, lit inner top
  edge, `ch-gloss` over the top half, soft shadow, backdrop blur). Hover and selected are deeper
  washes; selected keeps a denim edge.
- `_focused-view.scss`: the same wash LAYERED OVER Focused's opaque fills, keeping that file's
  rule that these sit opaque on the page ground. The selected button keeps its solid #4E77B0
  (white label 4.58:1; any white sheen would drop it under 4.5), with a lit edge and deeper shadow,
  and no gloss. Edge was navy 0.16, now slate 0.9.
- Checked in WebKit at 440 in Gentle and Focused: all four 44px tall, no page errors.

## Review (2026-12-29)

Senior-dev pass (`/review-pr`, REVIEWED=range origin/develop (4ba1f103) ... b7ec427d) and two local
red-team slices (Modern, Basic). No Critical or High. Each finding was checked before acting.

Fixed:
- Choosing a section dropped keyboard focus to `<body>` (the chosen button hides as the menu
  closes; the removed SectionMenu returned focus to its toggle). `selectSection` now focuses
  `.ch-rail__menu-trigger`; the 390px e2e case asserts it.
- On hover and keyboard focus the section buttons lost their glass and the open one its underline:
  `.ch-rail button.ch-row:hover, :focus-visible` (0,3,1, `_focused-view.scss`, both layouts) beat
  them. That rule now skips `.ch-row--section`, inside `:where()` so its weight is unchanged for
  every other row.
- In the merged Modern menu on Boards, Extras, Updates and Caseload, the Home Page row was lit and
  `aria-current="page"` (`activeRow` is 'home' across the home section) beside the menu's own lit
  option. In the phone menu the row is never marked; it is only the way home.
- "Account menu" was read twice (an exposed list item and the group's label) while "Main menu" was
  hidden. The account heading is now `aria-hidden`; its group still takes its name from it. (At first both headings were hidden, which left "Main menu" unread; corrected 2026-12-30, see the second red-team round.)
- `.ch-subtab`'s gloss painted over the bare-text label. `isolation: isolate` plus `z-index: -1`
  puts it behind the text.
- The Gentle selected filter differed from the rest by tint alone (about 1.2:1): it now has the
  sections' verdigris underline and a 700 weight.
- `backdrop-filter` dropped from the section and filter buttons: nothing visible behind them to
  blur, and a GPU cost on old devices. A comment claiming the sections carry a gloss corrected
  (the rail turns `.ch-row::before` off).
- Tests: `tests/integration/register-element-test.js` (insert, removal, replacement; falsified by
  removing the modifier's teardown call, which fails the removal test). The 800px e2e case now
  asserts the section rows exist before asserting they are hidden, so it fails on develop.

Refuted:
- "Rows move into a pill dropdown that CSS hides at 375px": `.md-pillnav-dropdown--primary`
  (two classes, `!important`) outranks the one-class hides at 375 and 550.
- "The rail's click and Escape handlers read a missing `#acct_rail_nav`": both return on
  `menuOpen` first and null-check the element.

Not changed:
- Focus after an account row in the merged menu navigates away and re-renders; roughly the same
  as develop (PLAUSIBLE, pre-existing class).
- No e2e case yet for the Modern merged menu at 390/800px (follow-up).
- `e2e/menu-positions.spec.js` (Traci approved changing it, 2026-12-29): its 640px "top menu is at
  the home page's height" case measured the page title under `#acct_rail_nav`, which this branch
  no longer draws on the Organizations page at <=640px (the rows are in the top dropdown). The
  helper now measures from the LOWEST visible of `#acct_rail_nav` and `.md-pillnav-dropdown--primary`:
  on an org page both are drawn and the rail is lower, as before; on the Organizations page the
  dropdown is the only one. A first try took the first match in DOM order and measured the org page
  from the dropdown (85px, over the 60px limit), which was the wrong menu, not a layout fault.
  All six height cases pass on this branch. The other nine menu-positions failures (Goals,
  Recordings and Stats content positions; the org member cases) fail identically on develop's
  baseline (the short-screens server, develop plus board-only CSS): 9 failed, 8 passed there.

## Second red-team round (2026-12-30, local substitute)

Local `/adversary-review-local`, four reviewers (Modern half, Basic half, the fix commits, and #1701) at head `1ac0c983d`. The canonical `/adversary-review` did not run here. No Critical, High or Medium. Every earlier fix was re-checked and holds. Verified by hand:

- CONFIRMED, Low (test coverage): on an org page at 640px the menu-positions helper is satisfied by the org tabs' own dropdown, which also carries `md-pillnav-dropdown--primary` (controllers/organization.js:363). The old check required `#acct_rail_nav` there, so a missing rail on org pages at 640px would no longer fail. Suggested fix: assert `#acct_rail_nav` visible on the org page in the `width <= 900` branch.
- CONFIRMED, Low (a11y): the "Main menu" heading is `aria-hidden`, and the main options are in no named group (user-pill-nav.hbs:133), so that name reaches no screen reader. The earlier fix removed the double reading of "Account menu" but did not give the main options a name. Suggested fix: a `role="group" aria-labelledby` wrapper like the account rows.
- CONFIRMED, Low (coverage): no workflow under `.github/workflows/` runs Playwright, so focus return after a section choice and the section rows' `is-active` / `aria-current` are checked only by hand-run e2e. The deleted SectionMenu QUnit test covered the old equivalent in CI.
- CONFIRMED, Low (coverage): register-element-test's replacement case copies the take-back rule instead of calling `offerAccountSlot`.
- PLAUSIBLE, Low (cosmetic): with four sections and "Updates (12)", the 330px 2x2 threshold (measured with bare "Updates") may give a 3+1 wrap at 360-414px. No clipping.
- PLAUSIBLE, Low: rotating a phone across 640px with focus on an account row drops focus to the page.
- PLAUSIBLE, Low (cosmetic): the bold selected filter label is slightly wider.
- CONFIRMED, minor: the Basic section rows sit inside the rail labelled "Your account".

### Fixes for the second round (findings and fixes red-teamed first, 2026-12-30)

- menu-positions: on an org page and its Rooms page at 900px and below, `#acct_rail_nav` must be visible before the gap is measured (the org tabs, not the top menu, sit in the navbar there, so the rail keeps its rows). Coming from /organizations, this also checks the rows were handed back. Ran: 11 passed, 6 failed, all six the Goals/Recordings/Stats cases that fail on develop too.
- "Main menu" heading: `aria-hidden` removed (the reviewer's option, in place of a group wrapper). It is `display: none` unless the account section has joined, and nothing takes its name from it, so it is read once. A group wrapper would have needed a nested list.
- New `tests/integration/classic-view-section-focus-test.js`: the real `selectSection` inside the real dropdown; focus returns to the trigger, and is not moved to a hidden one. Falsified: with `trigger.focus()` removed, the first test fails ("focus is on the trigger, not the page"). A first draft swapped out the app-state service and broke a document-level touch handler; it now uses the real service, as the dropdown's own test does. QUnit, wider filter: 111 of 111. `lint:js:ci`: the same 31 findings as before, none in these files.
- Not fixed, recorded: the section rows' `is-active` / `aria-current` stay covered only by e2e; the 3+1 wrap with "Updates (12)", focus on rotation across 640px, and the bold filter width stay PLAUSIBLE.
