// Canonical registry of the Home-tab dashboard sections — the cards rendered
// inside `.md-grid--dashboard` on the home page. This is the SINGLE source of
// truth shared by:
//   - dashboard/authenticated-view (renders the cards, hides per preference)
//   - display-style (the "choose your display style" modal's checkbox
//     list + live preview toggling)
// so the two can never drift apart.
//
// Each entry knows:
//   key          — stable preference key (what we store in
//                  user.preferences.dashboard_sections)
//   cardClass    — the card's CSS class, used to toggle the matching element in
//                  the modal's live preview clone
//   labelKey/labelDefault — i18n for the checkbox label (reuse existing keys)
//   available(user) — whether this section exists for the given user type
//                     (mirrors the template's render conditions)
//   hero_for     — (optional) the user ROLE this section is the Focused View hero
//                  card for. Focused View promotes exactly one section to the
//                  full-width hero showcase: 'communicator' -> Speak, 'supervisor'
//                  -> My Caseload, 'admin' -> My Organizations. focusedHeroKey()
//                  resolves the winner by HERO_PRIORITY (admin > supervisor >
//                  communicator), gated on the section actually being available.
import i18n from './i18n';
import { caseload_supervisees } from './caseload_access';

var HOME_SECTIONS = [
  // BOARDS IS COMMUNICATOR-ONLY ON THE HOME GRID (2026-09-20). An SLP/supporter's home is
  // their caseload and an org manager's is their organization; for both, a Boards card sits
  // below work they actually came here to do. Communicators (and signed-out/unknown users)
  // still get it.
  // `hasOrgManagement` is a function declaration below, so it is hoisted and callable here —
  // the `org` entry already relies on that, so this is the established pattern rather than a
  // new dependency.
  // A supporter who is ALSO a communicator loses the card: `supporter_role` decides, and that
  // is the role the request named. They keep every other route to boards — the Boards pill and
  // tab in the nav are untouched, as is the account rail's Home Board row.
  { key: 'boards',   cardClass: 'md-card--boards',        labelKey: 'boards',           labelDefault: "Boards",           available: function(user) { return !(user && (user.get('supporter_role') || hasOrgManagement(user))); } },
  // NOT FOR AN ADMIN (org manager), 2026-10-12, requested: "on an admin user, hide the speak button on the home page".
  { key: 'speak',    cardClass: 'md-card--speak',         labelKey: 'speak_mode',       labelDefault: "Speak Mode",       available: function(user) { return !hasOrgManagement(user); }, hero_for: 'communicator' },
  { key: 'extras',   cardClass: 'md-card--extras',        labelKey: 'extras',           labelDefault: "Extras",           available: function() { return true; } },
  { key: 'caseload', cardClass: 'md-card--caseload',      labelKey: 'my_caseload',      labelDefault: "My Caseload",      available: function(user) { return !!(user && user.get('supporter_role')); }, hero_for: 'supervisor' },
  { key: 'rooms',    cardClass: 'md-card--rooms',         labelKey: 'rooms',            labelDefault: "Rooms",            available: function(user) { return !!(user && user.get('supporter_role') && (user.get('supervised_units') || []).length > 0); } },
  { key: 'attention', cardClass: 'md-card--attention',    labelKey: 'communicators_need_attention', labelDefault: "Communicators Need Attention", available: function(user) { return !!(user && user.get('supporter_role') && communicatorsNeedingAttention(user).length > 0); } },
  { key: 'org',      cardClass: 'md-card--org-management', labelKey: 'my_organizations', labelDefault: "My Organizations", available: function(user) { return hasOrgManagement(user); }, hero_for: 'admin' },
  // RETIRED FROM THE HOME GRID 2026-09-20 (`available` false, entries deliberately kept).
  // My Account and Reports no longer appear as cards on the modern home dashboard.
  //
  // WHY `available: false` RATHER THAN DELETING THE ENTRIES. This registry is the single
  // source of truth, so returning false removes them from EVERY consumer at once and that is
  // what makes the Edit Dashboard modal update itself: `layoutPresentation` builds its `vis`
  // map from `availableHomeSections`, and `display-style` builds the modal's checkbox list
  // and its live-preview clone from the same function. Nothing had to be told twice.
  // It also produces a state the layout engine ALREADY handles every day — a key that is
  // present in the order arrays but absent from `vis` is exactly what a user-hidden card looks
  // like — whereas deleting the entries would mean matching surgery on `AREA`, four
  // DEFAULT_ORDER arrays, `FOCUSED_ACTION_KEYS` and the grid-area matrices, for no behavioural
  // gain and a real chance of shifting the remaining cards.
  // Re-enabling is a one-word change back to `true`. Users who had explicitly toggled either
  // card off keep that stored preference untouched in `dashboard_sections`.
  //
  // NEITHER DESTINATION IS LOST: My Account is in the account rail (components/account-rail.hbs)
  // and, for communicators, the far-right nav pill; Reports is in that same rail and in the
  // Extras card list (`extrasItems`, dashboard/authenticated-view.js).
  { key: 'account',  cardClass: 'md-card--account',        labelKey: 'my_account',       labelDefault: "My Account",       available: function() { return false; } },
  // CREATE A BOARD AND EDIT DASHBOARD RETIRED 2026-10-12, the same way (requested: "remove create
  // board button from the home page (not the one on the boards div), and remove edit dashboard ->
  // these should also be removed from the possibilities for shown items on the display design").
  // Creating a board stays one tap away on the Boards card's "+ Create"; Display Design stays on the
  // navbar's Display Style button.
  { key: 'createboard', cardClass: 'md-card--create-board', labelKey: 'create_a_board',   labelDefault: "Create a Board",   available: function() { return false; } },
  { key: 'reports',  cardClass: 'md-card--reports',        labelKey: 'reports',          labelDefault: "Reports",          available: function() { return false; } },
  { key: 'editdashboard', cardClass: 'md-card--edit-dashboard', labelKey: 'edit_dashboard', labelDefault: "Edit Dashboard", available: function() { return false; } }
];

// Toggleable home elements that are NOT placed by the grid engine — they render
// outside the grid but are turned on/off in the Dashboard Design modal and
// persisted in preferences.dashboard_sections exactly like the cards (so
// sectionHidden(user, key) governs them too). `gentleOnly` items only appear on
// the Gentle View layout (Focused View hides them in CSS), so their modal toggle is hidden
// when Focused View is selected. ADD a non-grid toggle here.
var EXTRA_HOME_TOGGLES = [
  { key: 'hero', cardClass: 'md-hero--dashboard', labelKey: 'home_welcome_banner', labelDefault: "Welcome banner", gentleOnly: true }
];
// i18n registration: EXTRA_HOME_TOGGLES labels are rendered via a dynamic
// i18n.t(labelKey, labelDefault), which i18n_generator.rb's literal-only scanner
// can't see. Register them here as literals so they land in the locale files:
//   i18n.t('home_welcome_banner', "Welcome banner")

// The "My Organizations" card shows only when the user actually MANAGES an organization
// (a non-restricted manager-type org). The org management tool is manager/assistant-only —
// every backing endpoint requires 'edit'. Supervisors have view-only org access and their
// work lives in their Caseload, so a pure supervisor should not see an org-management card
// (it would only lead to a view-only landing). A supporter with no manager org has nothing
// to manage here, so the card stays hidden.
function hasOrgManagement(user) {
  if(!user) { return false; }
  var orgs = user.get('organizations') || [];
  var managesOrg = orgs.some(function(o) { return o.type == 'manager' && o.restricted != true; });
  return managesOrg;
}

// Focused View hero resolution. Exactly one section becomes the full-width hero
// showcase; which one depends on the user's role. Priority is most-senior-first
// (admin > supervisor > communicator) per the product decision: an admin who
// also supervises gets the Organizations hero, a supervisor who is also a
// communicator gets the Caseload hero, everyone else gets Speak. Each candidate
// is gated on its section being AVAILABLE to the user (org only exists for org
// managers, caseload only for supporters), so the priority list resolves to the
// first section flagged `hero_for` a role the user actually has.
var HERO_PRIORITY = ['admin', 'supervisor', 'communicator'];
function focusedHeroKey(user) {
  for(var i = 0; i < HERO_PRIORITY.length; i++) {
    var role = HERO_PRIORITY[i];
    for(var j = 0; j < HOME_SECTIONS.length; j++) {
      var s = HOME_SECTIONS[j];
      if(s.hero_for === role && s.available(user)) { return s.key; }
    }
  }
  return 'speak'; // Speak is always available; safety net if no flag matched.
}

// Communicator org_status IDs that signal "needs attention": 'no-home-board' (the
// derived status for a communicator who hasn't set a home board — see json_api/user.rb),
// 'unchecked' (unset/unknown), plus the "waiting for…" and "needing support" clinical
// statuses (see LingoLinq.user_statuses). Excludes the progressing states (training-
// started / recently-implemented / making-progress). Edit this list to tune what the
// "Communicators Need Attention" card flags.
var ATTENTION_STATUS_IDS = ['no-home-board', 'unchecked', 'hourglass', 'equalizer', 'piggy-bank', 'phone', 'exclamation-sign'];

// Supervisees whose org_status falls in ATTENTION_STATUS_IDS. org_status is the hash
// {'state' => '<id>', …} the backend sends per supervisee (json_api/user.rb).
function communicatorsNeedingAttention(user) {
  if(!user) { return []; }
  return caseload_supervisees(user).filter(function(s) {
    var state = s && s.org_status && s.org_status.state;
    return !!(state && ATTENTION_STATUS_IDS.indexOf(state) !== -1);
  });
}

// SHORT badge label per attention status, for the caseload roster row. The full
// LingoLinq.user_statuses labels ("Waiting for Recommendation from Eval",
// "Temporary Solution, Waiting for Funding") are written to be read in a status
// PICKER and are far too long for an inline row badge, so each attention state
// gets a terse "<thing> needed" phrasing here instead. That deliberately matches
// the existing "Board needed" badge beside it, so a row carrying two badges reads
// as one family rather than two unrelated notices.
//
// 'no-home-board' is intentionally ABSENT: the row already renders a dedicated
// "Board needed" badge for exactly that condition (templates/caseload.hbs), and
// emitting both would say the same thing twice on the same row.
//
// Keys must stay a subset of ATTENTION_STATUS_IDS — anything flagged there but
// missing here simply renders no row badge (the dashboard card still lists them),
// which is why attentionBadgeFor returns null rather than falling back to the id.
// The row badge for a single supervisee, or null when nothing is needed. Reads
// `org_status.state` exactly the way communicatorsNeedingAttention does — plain
// property access, because the supervisee entries the backend sends are plain
// hashes on the user record, not Ember Data models — so the caseload row and the
// dashboard's "Communicators Need Attention" card can never disagree about who is
// flagged. Returns { label, hint } for the template to render.
//
// The i18n.t calls sit INSIDE the function, not in a module-level lookup table:
// a table would evaluate every string once at import time, before i18n has
// necessarily loaded its locale, and would then never re-translate when the user
// switches language.
// Written as literal key + double-quoted default calls so i18n_generator.rb's
// static scanner can extract them.
function attentionBadgeFor(supervisee) {
  var state = supervisee && supervisee.org_status && supervisee.org_status.state;
  if(!state) { return null; }
  if(ATTENTION_STATUS_IDS.indexOf(state) === -1) { return null; }
  if(state === 'unchecked') {
    return { label: i18n.t('caseload_attention_status_needed', "Status needed"),
             hint: i18n.t('caseload_attention_status_needed_hint', "This communicator has no status set yet — set one so their progress can be tracked.") };
  }
  if(state === 'hourglass') {
    return { label: i18n.t('caseload_attention_eval_needed', "Eval needed"),
             hint: i18n.t('caseload_attention_eval_needed_hint', "This communicator is waiting for an evaluation.") };
  }
  if(state === 'equalizer') {
    return { label: i18n.t('caseload_attention_results_needed', "Results needed"),
             hint: i18n.t('caseload_attention_results_needed_hint', "This communicator is waiting for a recommendation from their evaluation.") };
  }
  if(state === 'piggy-bank') {
    return { label: i18n.t('caseload_attention_funding_needed', "Funding needed"),
             hint: i18n.t('caseload_attention_funding_needed_hint', "This communicator is on a temporary solution while waiting for funding.") };
  }
  if(state === 'phone') {
    return { label: i18n.t('caseload_attention_device_needed', "Device needed"),
             hint: i18n.t('caseload_attention_device_needed_hint', "This communicator is waiting for their device.") };
  }
  if(state === 'exclamation-sign') {
    return { label: i18n.t('caseload_attention_support_needed', "Support needed"),
             hint: i18n.t('caseload_attention_support_needed_hint', "This communicator needs additional support.") };
  }
  /* 'no-home-board' normally returns null because the row's own "Board needed" badge
     (templates/caseload.hbs:134) covers it — but that badge is wrapped in
     `{{#unless supervisee.modeling_only}}`, so a MODELING-ONLY communicator with no home
     board got neither marker. They are still listed on the dashboard's "Communicators
     Need Attention" card (communicatorsNeedingAttention has no modeling_only exclusion),
     so clicking through landed on a caseload row carrying nothing — breaking the
     invariant both files document, that a communicator on that card is always flagged
     here too. Reuse the row badge's own strings so there is one wording for one state. */
  if(state === 'no-home-board' && supervisee && supervisee.modeling_only) {
    return { label: i18n.t('caseload_board_needed', "Board needed"),
             hint: i18n.t('caseload_board_needed_hint', "This communicator has no home board yet — choose one to finish setting them up.") };
  }
  return null;
}

// The subset of sections that exist for this user (in display order).
function availableHomeSections(user) {
  return HOME_SECTIONS.filter(function(s) { return s.available(user); });
}

// The sections a LAYOUT actually renders for this user, IN THE ORDER THE PAGE SHOWS THEM. `availableHomeSections` answers "does
// this user have it"; the two layouts then diverge, because Focused View drops sections BY
// DESIGN, for everyone, whatever the user's own on/off preference says — `extras` always, and
// `speak` whenever Speak is not the role hero and the org caseload+speak pair does not apply
// (focusedLayout, below). A dropped card is not merely unplaced: gridLayoutState flags it and
// app/styles/app.scss ~55329 sets `display: none !important` on it. So a checkbox for one of
// those is a control that cannot change anything, and the Dashboard Design checklist uses this
// function instead of availableHomeSections to avoid offering one.
//
// DERIVED FROM THE BUILT AREAS, NOT FROM A COPY OF THOSE CONDITIONS. Restating them here would
// be a third copy (focusedLayout and layoutPresentation each hold one), and the next force-hide
// would have to be added to every copy or the surfaces silently disagree. Reading the engine's
// own output cannot drift. It is also the established idiom in this file: gridLayoutState
// derives `speakPlaced` the same way, for the reason its comment gives.
//
// `vis` IS ALL-TRUE ON PURPOSE. The question is "can this layout ever render this section",
// not "is it rendering right now" — so a toggle the user has currently switched off is still
// offered, which is the whole point of having the toggle. The deliberate limit: a force-hide
// CONDITIONAL on another card's visibility is not covered, because it is not hidden by design
// for everyone. An org manager who has hidden My Caseload breaks `orgPair` and loses the Speak
// card while keeping its toggle. That state is unchanged by this function and is reachable
// only by the user's own choice; covering it would mean recomputing the list on every
// checkbox change, and a toggle that vanished because you unchecked a different one would
// read as a glitch.
//
// ADDING A HOME_SECTIONS ENTRY: `orderedVisible` keeps only keys present in the layout's
// default order array, so a new key must also be added to DEFAULT_ORDER,
// SUPERVISOR_DEFAULT_ORDER, ORG_DEFAULT_ORDER and FOCUSED_DEFAULT_ORDER, or it will be absent
// from the areas and this function will stop offering it. All four are complete today.
function sectionsForLayout(user, layout, order) {
  var all = availableHomeSections(user);
  var name = (['gentle', 'focused'].indexOf(layout) === -1) ? 'gentle' : layout;
  var vis = {};
  all.forEach(function(s) { vis[s.key] = true; });
  var built = gridLayoutState(vis, (order && order.length) ? order : null, name, focusedHeroKey(user));
  var placed = {};
  built.areas.forEach(function(row) {
    row.split(' ').forEach(function(token) { placed[token] = true; });
  });
  // Match on AREA NAMES, not keys — `org` occupies the area `org_mgmt` (AREA, below), so
  // comparing raw keys would drop the Organizations row. The spacer tokens `.` and `sup` that
  // framed()/framedN() emit match no AREA value, so they cannot mark a section placed.
  //
  // SORTED INTO PAGE READING ORDER, top-to-bottom and left-to-right, using the
  // `orderIndices` gridLayoutState already computes by walking the built areas. The order
  // ARRAYS (defaultOrderFor and a saved `dashboard_order`) are NOT the rendered order in
  // Focused View and must not be used for this: `focusedLayout` collapses every visible
  // FOCUSED_ACTION_KEYS card into ONE row emitted at the first one's slot, and the org
  // caseload+speak pair is moved to the BOTTOM row. For a supervisor that alone is a visible
  // disagreement — Create a Board and Edit Dashboard sit side by side near the top of the
  // page, while SUPERVISOR_DEFAULT_ORDER ranks them 2 and 8 with Attention, Rooms,
  // Organizations and Boards in between. Reading the areas gets all of that for free.
  var oi = built.orderIndices || {};
  return all
    .filter(function(s) { return !!placed[AREA[s.key]]; })
    .sort(function(a, b) {
      var ia = (oi[a.key] === undefined) ? 999 : oi[a.key];
      var ib = (oi[b.key] === undefined) ? 999 : oi[b.key];
      return ia - ib;
    });
}

// A section is hidden ONLY when the user explicitly turned it off. Missing or
// `true` both mean visible, so any section added in the future defaults to
// visible for existing users.
function sectionHidden(user, key) {
  var map = user && user.get('preferences.dashboard_sections');
  return !!(map && (map[key] === false || map[key] === 'false'));
}

// Build the persisted visibility map from a set of currently-visible keys,
// scoped to the sections actually available to this user.
function sectionsMapFor(user, visibleKeys) {
  var map = {};
  availableHomeSections(user).forEach(function(s) {
    map[s.key] = visibleKeys.indexOf(s.key) !== -1;
  });
  return map;
}

function sectionLabel(section) {
  return i18n.t(section.labelKey, section.labelDefault);
}

// The cards that stack in the grid's RIGHT column, top-to-bottom.
var RIGHT_SECTIONS = ['speak', 'extras', 'org'];

// Grid area name per section key (`sup` is a constant 0-height bottom row).
var AREA = { boards: 'boards', speak: 'speak', extras: 'extras', org: 'org_mgmt', caseload: 'caseload', rooms: 'rooms', attention: 'attention', account: 'account', createboard: 'createboard', reports: 'reports', editdashboard: 'editdashboard' };

// ── THE LAYOUT ENGINE (ordered-list reorder model) ──────────────────────────
// The dashboard is an ORDERED LIST of section keys. The user drags cards in the
// Dashboard Design preview to reorder them; the order is saved as
// preferences.dashboard_order and read by BOTH the real home grid and the modal
// preview, so they can never drift. Layout = pack that ordered list into
// grid-template-areas: small cards fill TWO-PER-ROW; Boards is a full-width row
// wherever it sits in the order; a small card left without a row-partner spans the
// full width (and gets the fullspan treatment). This replaced the old
// swap-permutation + Boards side/raised placement — a single order supports
// inserting a card between ANY rows and moving Boards like any other block.

// Canonical default order (used when the user hasn't reordered). For a
// communicator this packs to: full-width Speak Mode, full-width Boards,
// My Account|Create a Board, Reports|Edit Dashboard, full-width Extras. Speak and
// Extras are full-width showcase rows for communicators (see dashboardLayout's
// `extraFull`), so they pick up the md-grid--fullspan-* styling overrides. The
// leading supervisor-only keys are inert for communicators (filtered out as
// unavailable) — they keep their relative slot for any user who has them.
var DEFAULT_ORDER = ['caseload', 'attention', 'rooms', 'org', 'speak', 'boards', 'account', 'createboard', 'reports', 'editdashboard', 'extras'];

// Supervisor (non-communicator) Gentle default — distinct from the communicator
// order so moving cards here never reshuffles a communicator's home. My Account and
// Create a Board pair up as a two-up row DIRECTLY under My Caseload (the top
// full-width row); the supervisor list cards (Attention/Rooms/Organizations), then
// Boards and the FULL-WIDTH Speak Mode row follow (see dashboardLayout's speak
// full-width handling for supervisors).
var SUPERVISOR_DEFAULT_ORDER = ['caseload', 'account', 'createboard', 'attention', 'rooms', 'org', 'boards', 'speak', 'editdashboard', 'reports', 'extras'];

// Focused View no longer has its own default ORDER: it now starts from the SAME
// role-aware order as Gentle View (see defaultOrderFor / heroFirst), so a card sits
// in the same relative place in both views and only the PACKING differs (Focused
// stacks full-width rows, collapses the utility cards into one row and hides
// Extras). Keeping two orders meant the same user saw two unrelated arrangements.
//
// This constant is retained only as the fallback base inside reorderForFocused()
// for the case where no explicit defaultOrder is threaded in, and as a stable
// full-order fixture for tests. It is NOT the live Focused default any more — do
// not reach for it when you want "the order Focused View starts from".
// ORG MANAGER Gentle default (2026-08-16, requested): My Organizations leads, then the
// Account + Create-a-Board two-up row, then My Caseload, then Boards — everything after
// that keeps the supervisor order it already had. An org manager's dashboard opens on the
// organization they run rather than on a caseload, which is the same reasoning that makes
// `focusedHeroKey` return 'org' for them in Focused View.
// A THIRD constant rather than a reshuffle of SUPERVISOR_DEFAULT_ORDER: a plain supervisor
// (no orgs) must keep leading with Caseload, and editing the shared array in place would
// move every SLP's dashboard too.
var ORG_DEFAULT_ORDER = ['org', 'account', 'createboard', 'caseload', 'boards', 'attention', 'rooms', 'speak', 'editdashboard', 'reports', 'extras'];

var FOCUSED_DEFAULT_ORDER = ['speak', 'boards', 'caseload', 'attention', 'rooms', 'org', 'account', 'createboard', 'reports', 'editdashboard', 'extras'];

// The Gentle View default order for a user: a supervisor (any of
// caseload/rooms/attention/org available) gets SUPERVISOR_DEFAULT_ORDER, everyone
// else DEFAULT_ORDER. Split out from defaultOrderFor so Focused View can share the
// exact same base rather than carrying a second, drifting order.
function gentleDefaultOrder(user) {
  if (!user) { return DEFAULT_ORDER; } // no user → communicator default (matches prior behavior)
  // Match the live grid's supervisor test EXACTLY: dashboardLayout keys off `vis`,
  // where vis[key] = available AND NOT sectionHidden (authenticated-view.js). Using
  // availability alone here would drift for a supervisor who has HIDDEN their
  // caseload/rooms/attention/org cards (grid → DEFAULT_ORDER, but availability →
  // SUPERVISOR_DEFAULT_ORDER), so filter out hidden sections before classifying.
  var keys = availableHomeSections(user)
    .filter(function(s) { return !sectionHidden(user, s.key); })
    .map(function(s) { return s.key; });
  var supervisor = keys.indexOf('caseload') !== -1 || keys.indexOf('rooms') !== -1 ||
                   keys.indexOf('attention') !== -1 || keys.indexOf('org') !== -1;
  // Org managers get their own order, checked BEFORE the generic supervisor branch —
  // they satisfy the supervisor test too, so the more specific case has to win.
  // `hasOrgManagement` (a real manager role on an unrestricted org), not the mere presence
  // of an org card: a user who is only a member of someone else's org is not an org
  // manager and keeps the supervisor order.
  if (hasOrgManagement(user) && keys.indexOf('org') !== -1) { return ORG_DEFAULT_ORDER; }
  return supervisor ? SUPERVISOR_DEFAULT_ORDER : DEFAULT_ORDER;
}

// Role-aware default order — the SINGLE source both the live grid (dashboardLayout,
// via its `vis`-based supervisor check) and the edit surface (display-style.js)
// resolve their default from, so they can never disagree on a supervisor's order.
// BOTH layouts now start from the same role-aware order; Focused View only pulls its
// role hero to the front so that card packs as the top full-width showcase.
function defaultOrderFor(user, layout, vis) {
  var base = gentleDefaultOrder(user);
  // The drag preview + live grid both resolve their default here so they agree. `vis` (the editor's
  // visible cards) keeps the drag seed placing Extras as the live grid does when Speak is hidden.
  if (layout === 'focused') { return heroFirst(base, focusedHeroKey(user)); }
  /* GENTLE ONLY. `gentleDefaultOrder` is the shared base BOTH layouts start from -- Focused
     takes it above and only promotes its hero -- so the Edit-Dashboard-beside-Create-a-Board
     move has to happen on this side of that branch, not inside it. Putting it in the shared
     function reordered Focused's utility row too, which the request did not ask for. */
  return caseloadRowFirst(extrasBesideSpeak(editBesideCreate(base), vis), vis, caseloadRowPartnersFor(vis));
}

// The visible section keys in display order: start from the saved order (or the
// default), append any visible key the saved order is missing (robustness when a
// new card type ships), then drop the hidden ones.
function orderedVisible(vis, order, defaultOrder) {
  var base = defaultOrder || DEFAULT_ORDER;
  var ord = (order && order.length) ? order.slice() : base.slice();
  base.forEach(function(k) { if (ord.indexOf(k) === -1) { ord.push(k); } });
  return ord.filter(function(k) { return vis[k]; });
}

// Pack an ordered list of visible keys into area-row strings (WITHOUT the trailing
// '. sup' spacer). Small cards pair two-per-row; Boards is its own full-width row;
// a small card left without a partner spans the full width.
/* GENTLE PUTS EDIT DASHBOARD IMMEDIATELY AFTER CREATE A BOARD (requested 2026-09-21: "the
   edit dashboard button needs to show to the right of the create a board button by default").
   DERIVED FROM THE SHARED ORDER, NOT A FOURTH LIST. The three *_DEFAULT_ORDER constants are
   read by BOTH layouts -- `focusedLayout` builds on them too (`var base = supervisor ?
   SUPERVISOR_DEFAULT_ORDER : DEFAULT_ORDER`) -- so editing them in place moved Focused's
   utility row as well, which this request did not ask for and which its own tests caught.
   Deriving here keeps one source list and confines the change to Gentle.
   Both callers matter: the live grid (`dashboardLayout`) and the editor/preview
   (`gentleDefaultOrder`). This file already records what happens when only one of them gets a
   new order -- the preview reorders and the real page does not. */
/* SPEAK MODE SITS BESIDE EXTRAS, SPEAK ON THE LEFT (requested 2026-10-09, Gentle View).
   DERIVED, NOT EDITED INTO THE CONSTANTS, for the reason editBesideCreate records directly
   below: the three *_DEFAULT_ORDER lists are read by BOTH layouts, and `focusedLayout` builds
   on them, so moving `extras` in place would reorder Focused's cards too. Applied at the two
   Gentle-only seams instead (defaultOrderFor's gentle branch and dashboardLayout).
   Only when BOTH are visible (the live grid passes `vis`; the editor's default order, which
   lists every card, does not); either alone packs normally. */
function extrasBesideSpeak(base, vis) {
  var i = base.indexOf('speak');
  if (i === -1 || base.indexOf('extras') === -1 || (vis && !(vis.speak && vis.extras))) { return base; }
  var out = base.filter(function(k) { return k !== 'extras'; });
  out.splice(out.indexOf('speak') + 1, 0, 'extras');
  return out;
}

/* MY CASELOAD, SPEAK MODE AND EXTRAS LEAD THE GENTLE PAGE AS ONE ROW (requested 2026-10-12: "the My
   Caseload button needs to show top left on the page ... then speak mode, then extras should show to
   its right, in equal sizes"; decided the same day: org managers too, above My Organizations).
   Derived at the same two Gentle-only seams as extrasBesideSpeak, for the same reason. Moves Caseload
   and whichever of Speak and Extras are visible to the FRONT, in that order; packOrder then emits
   them as one row. Without `vis` (the editor's full default order) all three move. A user with no
   caseload, or with neither partner visible, keeps the order unchanged. */
var CASELOAD_ROW_PARTNERS = ['speak', 'extras'];
/* A SUPPORTER (a caseload + Speak, not an org manager) leads with Caseload | Speak ONLY; Extras
   leaves the lead row and packs lower (2026-10-13 request: "the button to the right of the main
   button should be Speak, not Extras ... just the supporter accounts"). This reverses the
   2026-10-12 Caseload | Speak | Extras equal-thirds row for supporters.
   Keyed on `vis`, not a role object (these functions take no `user`): the exclusion fires only
   when Speak is a caseload-row partner, and Speak is a partner only for a supporter — an admin/org
   manager (`vis.org`) has no Speak (availability gate, HOME_SECTIONS ~38), and a communicator has no
   caseload row. `!vis.org` keeps the admin Caseload | Extras row (even a synthetic org+speak vis)
   unchanged. Threaded into BOTH caseloadRowFirst (order) and packOrder (packing) so they agree, and
   because packOrder is the only enforcer for a saved drag order (caseloadRowFirst leaves saved
   orders untouched), threading it there also makes the rule symmetric: Extras never joins the
   caseload run whatever the saved order. */
function caseloadRowPartnersFor(vis) {
  if (vis && vis.caseload && vis.speak && !vis.org) { return ['speak']; }
  return CASELOAD_ROW_PARTNERS;
}
function caseloadRowFirst(base, vis, rowPartners) {
  if (base.indexOf('caseload') === -1 || (vis && !vis.caseload)) { return base; }
  rowPartners = rowPartners || CASELOAD_ROW_PARTNERS;
  var partners = rowPartners.filter(function(k) { return base.indexOf(k) !== -1 && (!vis || vis[k]); });
  if (!partners.length) { return base; }
  var lead = ['caseload'].concat(partners);
  var rest = base.filter(function(k) { return lead.indexOf(k) === -1; });
  /* AN ADMIN'S ROW SITS DIRECTLY BELOW MY ORGANIZATIONS (requested later on 2026-10-12: "for an admin
     user, move caseload and extras buttons below organizations div"). An admin is an org manager: the
     live grid sees `vis.org`; the editor's default order (no `vis`) is ORG_DEFAULT_ORDER, led by 'org'.
     Keyed that way because the other two orders also list 'org' (inert for non-managers). */
  var orgLed = vis ? !!vis.org : rest[0] === 'org';
  if (orgLed && rest.indexOf('org') !== -1) {
    var at = rest.indexOf('org') + 1;
    return rest.slice(0, at).concat(lead, rest.slice(at));
  }
  return lead.concat(rest);
}

function editBesideCreate(base) {
  var i = base.indexOf('createboard');
  if (i === -1 || base.indexOf('editdashboard') === -1) { return base; }
  var out = base.filter(function(k) { return k !== 'editdashboard'; });
  out.splice(out.indexOf('createboard') + 1, 0, 'editdashboard');
  return out;
}

function packOrder(keys, extraFull, caseloadPartners) {
  caseloadPartners = caseloadPartners || CASELOAD_ROW_PARTNERS;
  var a = function(k) { return AREA[k]; };
  var rows = [], pending = null;
  // Boards is always its own full-width row; Caseload, Rooms, Attention and the
  // My Organizations card too — the supervisor hero + its room/org/attention lists
  // sit full-width at the top of the Gentle home. (Caseload gets the tall big-icon
  // Speak-style showcase via fullspan-caseload in app.scss.) `extraFull` adds more
  // full-width keys per layout (e.g. Speak Mode on the supervisor home).
  var fullWidth = function(key) {
    if (key === 'boards' || key === 'caseload' || key === 'rooms' || key === 'attention' || key === 'org') { return true; }
    return !!(extraFull && extraFull.indexOf(key) !== -1);
  };
  /* EDIT DASHBOARD SITS TO THE RIGHT OF CREATE A BOARD (requested 2026-09-21, Gentle View).
     Stated as a PAIR rather than left to the packing, because packing is positional: it fills
     rows two-at-a-time from whatever is VISIBLE, so the same order array produces different
     pairings for different users. With Account visible the run is account+createboard, then
     editdashboard+reports -- the two never meet. Hiding one card would move them again.
     Naming the pair makes the guarantee hold for every visibility combination, and the
     orders above put the two adjacent so the row is emitted where Create a Board sits.
     Only applies when BOTH are visible; either one alone packs normally. */
  var pairedWith = function(key, next) {
    // Speak + Extras, Speak on the LEFT (2026-10-09). Stated as a pair for exactly the reason
    // the note above gives for Create-a-Board + Edit Dashboard: packing is positional, so the
    // same order yields different pairings for different visibility combinations. Naming the
    // pair makes "side by side, Speak first" hold for every user. `extrasBesideSpeak` puts the
    // two adjacent in the order so the row is emitted where Speak sits.
    if (key === 'speak' && next === 'extras') { return true; }
    return key === 'createboard' && next === 'editdashboard';
  };
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    // The caseload row (caseloadRowFirst): Caseload, then the partners that directly follow it, as
    // ONE row of two or three cells. dashboardLayout widens the grid when it has three.
    var partners = [];
    while (key === 'caseload' && caseloadPartners.indexOf(keys[i + 1 + partners.length]) !== -1) { partners.push(keys[i + 1 + partners.length]); }
    if (partners.length) {
      if (pending) { rows.push(a(pending) + ' .'); pending = null; }
      rows.push([key].concat(partners).map(a).join(' '));
      i += partners.length;
    } else if (pairedWith(key, keys[i + 1])) {
      if (pending) { rows.push(a(pending) + ' .'); pending = null; }
      rows.push(a(key) + ' ' + a(keys[i + 1]));
      i++;
    } else if (fullWidth(key)) {
      if (pending) { rows.push(a(pending) + ' .'); pending = null; }
      rows.push(a(key) + ' ' + a(key));
    } else if (pending) {
      rows.push(a(pending) + ' ' + a(key)); pending = null;
    } else {
      pending = key;
    }
  }
  if (pending) { rows.push(a(pending) + ' .'); }
  return rows;
}

// Wrap packed rows with the constant 0-height '. sup' spacer + matching row sizes
// (every content row 'auto', the spacer '0').
function framed(body) {
  var areas = body.concat(['. sup']);
  var rows = areas.map(function(_row, i) { return i === areas.length - 1 ? '0' : 'auto'; }).join(' ');
  return { areas: areas, rows: rows };
}

function dashboardLayout(vis, order) {
  // Supervisors (any supervisor-only section present) get their own default order
  // (Boards under Organizations) and a full-width Speak Mode row. Communicators
  // get Speak Mode AND Extras as full-width showcase rows (their prominent, always
  // full-width cards, like Boards), so both pick up the md-grid--fullspan-*
  // styling.
  var supervisor = !!(vis.caseload || vis.rooms || vis.attention || vis.org);
  /* ORG MANAGERS get their own order, checked BEFORE the supervisor branch — they satisfy
     the supervisor test too, so the more specific case has to win.
     `vis.org` IS the org-manager signal: the section's own availability gate is
     `hasOrgManagement(user)` (HOME_SECTIONS ~32), so the card is only ever visible to a
     real manager of an unrestricted org. This function receives no `user`, which is why it
     keys off `vis` — the same reasoning gentleDefaultOrder documents for its supervisor
     test.
     THIS IS THE LIVE GRID'S OWN CHOICE OF BASE ORDER. It does not call
     gentleDefaultOrder/defaultOrderFor — those serve the edit + preview surfaces — so a new
     order has to be added in BOTH places or the dashboard and its editor disagree. That is
     exactly what happened when ORG_DEFAULT_ORDER was first wired into gentleDefaultOrder
     alone: the preview reordered and the real page did not. */
  var clPartners = caseloadRowPartnersFor(vis);
  var def = caseloadRowFirst(extrasBesideSpeak(editBesideCreate(vis.org ? ORG_DEFAULT_ORDER : (supervisor ? SUPERVISOR_DEFAULT_ORDER : DEFAULT_ORDER)), vis), vis, clPartners);
  /* NO SMALL CARD GETS A FULL-WIDTH ROW ANY MORE (requested 2026-10-09: "do not allow any of
     the buttons to span the full row"). This was `supervisor ? ['speak'] : ['speak','extras']`,
     which made Speak -- and Extras for a communicator -- full-width showcase rows.
     The CONTENT panels keep theirs: `fullWidth()` in packOrder still returns true for boards,
     caseload, rooms, attention and org unconditionally. Those are panels, not buttons, and the
     request was about the buttons. */
  var extraFull = [];
  // Pull Caseload + its partner (Speak for a supervisor) adjacent in the FINAL visible order too, not
  // just in the default `def`. A SAVED drag order (dashboard_drag_layout is forced on, so one is almost
  // always present) otherwise leaves Speak wherever the user dropped it, and packOrder only attaches it
  // as Caseload's row-partner when it directly follows Caseload — so the Gentle Caseload | Speak row
  // silently failed to form and Caseload rendered as a lone full-width showcase. Focused already forces
  // Speak beside the Caseload hero regardless of order (focusedLayout); this makes Gentle agree (2026-10-14).
  var body = packOrder(caseloadRowFirst(orderedVisible(vis, order, def), vis, clPartners), extraFull, clPartners);
  // A three-cell caseload row needs thirds, so the grid becomes SIX columns (as Focused's Speak row
  // does): every row's cells widen evenly, three tracks per half and two per third.
  if (!body.some(function(row) { return row.split(' ').length === 3; })) { return framed(body); }
  var GRID_COLS = 6;
  var widened = framedN(body.map(function(row) {
    var cells = row.split(' '), out = [];
    cells.forEach(function(c) { for (var n = 0; n < GRID_COLS / cells.length; n++) { out.push(c); } });
    return out.join(' ');
  }), GRID_COLS);
  widened.cols = GRID_COLS;
  return widened;
}

// The small "utility" action cards that share ONE row on Focused View. Extras joined them on
// 2026-10-10, when it started showing on Focused (requested: "show all of the buttons that we have
// available for the home page"); it is styled there as one of these cards (app.scss).
var FOCUSED_ACTION_KEYS = ['account', 'createboard', 'reports', 'editdashboard', 'extras'];

// Wrap packed N-column rows with the constant 0-height spacer ('.' ×(N-1) + 'sup',
// so the spacer row has exactly N columns like the content rows). N-wide
// generalization of framed().
function framedN(body, cols) {
  var spacer = [];
  for (var i = 0; i < cols - 1; i++) { spacer.push('.'); }
  spacer.push('sup');
  var areas = body.concat([spacer.join(' ')]);
  var rows = areas.map(function(_row, i) { return i === areas.length - 1 ? '0' : 'auto'; }).join(' ');
  return { areas: areas, rows: rows };
}

// Focused View: Speak is a full-width hero that defaults to the top (its slot in
// FOCUSED_DEFAULT_ORDER) but is REORDERABLE like any other full-width block — the
// user can drag Boards above it. Extras never shows; each NON-action card (Speak,
// Boards, and Caseload/Org for supervisors) is its own full-width row emitted at
// its position in the saved order; the visible utility cards (Account / Create a
// Board / Reports / Edit Dashboard) share ONE row. The grid widens to EXACTLY the
// number of visible utility cards (`cols`), so when some are hidden the remaining
// cards EXPAND to fill the row instead of leaving empty cells. The utility row is
// emitted at the position of the FIRST visible utility card so a whole row can be
// repositioned above or below it.
// A base order with the Focused View role hero pulled to the FRONT so it packs as
// the top full-width showcase. `heroKey` comes from focusedHeroKey(user): 'caseload'
// for supervisors, 'org' for admins, 'speak' for communicators. Already-first keys
// pass through untouched, and every other card keeps its relative order, so this is
// purely "promote the hero" on top of the shared Gentle order. The hero stays
// REORDERABLE — this only sets the default.
function heroFirst(base, heroKey) {
  if(!heroKey || base[0] === heroKey) { return base; }
  return [heroKey].concat(base.filter(function(k) { return k !== heroKey; }));
}

function focusedLayout(vis, order, heroKey) {
  // Extras is force-hidden in Focused View, and so is Speak Mode whenever Speak is
  // NOT the hero. Speak has no non-hero presentation in Focused (app.scss hides
  // .md-card--speak-as-button there unconditionally), so leaving its key in the
  // order would reserve a full-width row + grid gap for an invisible card. For a
  // supervisor the hero is Caseload and Speak is simply not part of their Focused
  // dashboard. The hero itself stays in the ordered set so it packs AT ITS SAVED
  // POSITION (default = the front, per heroFirst).
  /* EDIT DASHBOARD IS NOT ON THE FOCUSED HOME, AND EXTRAS IS (2026-10-10, requested). Extras used to
     be dropped here and now takes Edit Dashboard's place; the Dashboard Design editor that card
     opened is still one tap away on the navbar's Display Style button. */
  var rest = Object.assign({}, vis, { editdashboard: false });
  /* ORG DASHBOARDS PAIR CASELOAD + SPEAK ON ONE BOTTOM ROW (2026-08-16, requested):
     My Caseload on the left, Speak Mode on the right. Everywhere else a non-Speak hero
     drops the Speak card entirely (the line below), which is why an org dashboard used to
     render Speak with no grid area at all — it was auto-placed into invented columns and
     squashed the whole grid. Keeping it in `rest` gives it a real area again. */
  var orgPair = heroKey === 'org' && !!vis.speak && !!vis.caseload;
  // Keep Speak for a SUPPORTER (caseload hero with Speak): it becomes the right half of the
  // Caseload | Speak beside row below (2026-10-13). Every other non-speak hero still drops it;
  // orgPair already keeps it for the admin Caseload | Speak pair.
  if (heroKey && heroKey !== 'speak' && !orgPair && !(heroKey === 'caseload' && vis.speak)) { rest.speak = false; }
  // Same base order Gentle uses, so a card sits in the same relative place in both
  // views. Classified off `vis` exactly like dashboardLayout does, because this
  // function has no `user` — using availability here instead would drift for a
  // supervisor who has hidden their supervisor cards.
  var supervisor = !!(vis.caseload || vis.rooms || vis.attention || vis.org);
  var base = supervisor ? SUPERVISOR_DEFAULT_ORDER : DEFAULT_ORDER;
  var keys = orderedVisible(rest, order, heroFirst(base, heroKey));
  var a = function(k) { return AREA[k]; };
  var actionKeys = keys.filter(function(k) { return FOCUSED_ACTION_KEYS.indexOf(k) !== -1; });
  /* The pair needs an EVEN column count to split down the middle. With an odd count of visible
     utility cards (since 2026-10-12, Extras alone: Create a Board and Edit Dashboard retired) the
     grid DOUBLES its columns and each utility card spans two, so the pair still halves. It used to
     be abandoned instead, which stacked Caseload and Speak as full-width rows. */
  var utilityCount = Math.max(1, actionKeys.length);
  var span = (orgPair && utilityCount % 2 !== 0) ? 2 : 1;
  var cols = utilityCount * span;
  var fullN = function(name) { var r = []; for (var i = 0; i < cols; i++) { r.push(name); } return r.join(' '); };
  var pairKeys = orgPair ? ['caseload', 'speak'] : null;
  var halfRow = function() {
    var r = [], half = cols / 2, i;
    for (i = 0; i < half; i++) { r.push(a('caseload')); }
    for (i = 0; i < half; i++) { r.push(a('speak')); }
    return r.join(' ');
  };
  var rowsOut = [], actionEmitted = false;
  keys.forEach(function(k) {
    // Paired cards are emitted together at the END, so they are skipped here rather than
    // taking their usual per-key row.
    if (pairKeys && pairKeys.indexOf(k) !== -1) { return; }
    if (FOCUSED_ACTION_KEYS.indexOf(k) !== -1) {
      // All utility cards collapse into ONE row, emitted where the first one sits.
      if (!actionEmitted) { rowsOut.push(actionKeys.map(function(ak) { return span === 2 ? a(ak) + ' ' + a(ak) : a(ak); }).join(' ')); actionEmitted = true; }
    } else {
      // Full-width cards (Speak hero, Boards, Caseload/Org) — each at its order slot.
      rowsOut.push(fullN(a(k)));
    }
  });
  // Bottom row: Caseload left, Speak right.
  if (pairKeys) { rowsOut.push(halfRow()); }
  /* CREATE A BOARD AND EXTRAS BESIDE THE SPEAK HERO (2026-10-10, requested: "make the let's
     communicate button only fill the first column on the home page, and stack the create board and
     edit dashboard buttons to its right (one on top of the other)", and any other action cards
     "below the boards div (where the create board and edit dashboard buttons currently are)").
     The same day Extras replaced Edit Dashboard in that stack (see BESIDE_SPEAK_KEYS).
     Two columns: Speak spans one row per stacked card in the first, the cards fill the second; the
     remaining action cards keep the utility row's slot, side by side or one spanning both.
     BELOW 1025px the grid is a flex column ordered by `orderIndices` (the `--ord-*` properties).
     By default those are read from these areas, so small screens show Speak, then the pair, then
     Boards, as the wide layout does (requested the same day). A SAVED Dashboard Design order is the
     user's own arrangement: then they are read from `flowAreas`, the stacked layout built above
     from that order, so small screens keep following it. */
  var beside = besideSpeak(keys, heroKey);
  var lead = 'speak';
  /* MY CASELOAD LEADS THE SAME ROW where Speak is not the hero (requested 2026-10-12: "modern focused
     show my caseload to the left of extras (like it does on gentle view)"): a supervisor (Caseload hero)
     and an admin (org hero), with Extras on its right. Not with the org Caseload | Speak pair, which
     already gives Caseload its row. */
  if (!beside.length && !orgPair && heroKey && heroKey !== 'speak' && keys.indexOf('caseload') !== -1) {
    // SUPPORTER (caseload hero with Speak): Caseload | Speak, equal halves; Extras falls to the
    // FOCUSED_ACTION_KEYS row (2026-10-13). An admin (org hero, no Speak) keeps Caseload | Extras.
    if (heroKey === 'caseload' && keys.indexOf('speak') !== -1) {
      beside = ['speak'];
      lead = 'caseload';
    } else if (keys.indexOf('extras') !== -1) {
      beside = ['extras'];
      lead = 'caseload';
    }
  }
  if (beside.length) {
    /* SIDE BY SIDE AT EQUAL WIDTH (2026-10-12, requested: "make the width of the buttons evenly split
     over the area ... the buttons shouldn't stack, they should sit side by side and be the same
     size", above 900px). Speak and the visible pair share ONE row, Speak first, a third each (or a
     half each when one of the pair is hidden). SIX columns, so both a third and a half are whole
     tracks; the other action cards (at most Account and Reports, as Edit Dashboard is not on the
     Focused home) split their row the same way, and full-width cards span all six. */
    var GRID_COLS = 6;
    var spanRow = function(rowKeys) {
      // Math.floor + pad to exactly GRID_COLS so the areas string is always valid even when the
      // visible count does not divide 6 (a safety net for a future re-enabled action card; today the
      // reachable counts are 1/2/3/6, which divide evenly and pad to nothing). An invalid column
      // count would otherwise emit a malformed grid-template-areas row.
      var each = Math.floor(GRID_COLS / rowKeys.length), cells = [];
      rowKeys.forEach(function(k) { for (var i = 0; i < each; i++) { cells.push(a(k)); } });
      while (cells.length < GRID_COLS) { cells.push(a(rowKeys[rowKeys.length - 1])); }
      return cells.join(' ');
    };
    var others = actionKeys.filter(function(k) { return beside.indexOf(k) === -1; });
    var gridRows = [], othersEmitted = false;
    keys.forEach(function(k) {
      if (k === lead) {
        gridRows.push(spanRow([lead].concat(beside)));
      } else if (beside.indexOf(k) !== -1) {
        return;
      } else if (others.indexOf(k) !== -1) {
        if (!othersEmitted) { gridRows.push(spanRow(others)); othersEmitted = true; }
      } else {
        gridRows.push(spanRow([k]));
      }
    });
    var besideBuilt = framedN(gridRows, GRID_COLS);
    besideBuilt.cols = GRID_COLS;
    besideBuilt.beside = lead;
    if (order && order.length) { besideBuilt.flowAreas = framedN(rowsOut, cols).areas; }
    return besideBuilt;
  }
  var built = framedN(rowsOut, cols);
  built.cols = cols;
  return built;
}

// The action cards that stack beside the Speak hero in Focused View, in their saved order: Create a
// Board and Extras (Extras took Edit Dashboard's place, 2026-10-10), when Speak is the hero and is
// shown. Empty means the plain layout. At most two, which is what keeps the remaining action cards
// (Account, Reports) to a two-column row.
var BESIDE_SPEAK_KEYS = ['createboard', 'extras'];
function besideSpeak(keys, heroKey) {
  if ((heroKey && heroKey !== 'speak') || keys.indexOf('speak') === -1) { return []; }
  return keys.filter(function(k) { return BESIDE_SPEAK_KEYS.indexOf(k) !== -1; });
}

// Move srcKey to just before/after dstKey in a FULL order array (all section
// keys, including hidden ones, so a hidden card keeps its relative slot). Returns
// a new normalized full order. Drives the Dashboard Design drag-to-insert.
// The saved order, completed against a base: start from the caller's order (or the base when
// there is none) and append any base key it is missing, so callers can index into a FULL order
// even for a user who has never dragged anything. Extracted because reorderInsert and
// reorderForFocused's two branches all did these same three lines verbatim.
function normalizedOrder(order, base) {
  var full = (order && order.length) ? order.slice() : base.slice();
  base.forEach(function(k) { if (full.indexOf(k) === -1) { full.push(k); } });
  return full;
}

function reorderInsert(order, srcKey, dstKey, after, defaultOrder) {
  var base = defaultOrder || DEFAULT_ORDER;
  var full = normalizedOrder(order, base);
  full = full.filter(function(k) { return k !== srcKey; });
  var idx = full.indexOf(dstKey);
  if (idx < 0) { full.push(srcKey); return full; }
  full.splice(idx + (after ? 1 : 0), 0, srcKey);
  return full;
}

// Derive the dashboard grid state from the visibility map + saved order: the
// card-STYLING classes still needed (with-caseload / with-org-mgmt restyle the
// Speak/Caseload cards), the boards-full + per-card fullspan flags, plus the
// computed grid-template areas/rows and a ready-to-apply inline value. `order`
// (optional) is the saved drag arrangement; `layout` selects 'focused' (Speak
// hero + no Extras) vs the default 'gentle'.
function gridLayoutState(vis, order, layout, heroKey) {
  vis = vis || {};
  var classes = [];
  if (vis.caseload) { classes.push('md-grid--with-caseload'); }
  if (vis.org) { classes.push('md-grid--with-org-mgmt'); }
  // Focused View: flag WHICH section is the role hero so the CSS can promote the
  // right card to the full-width showcase (md-grid--hero-<key>).
  if (layout === 'focused') { classes.push('md-grid--hero-' + (heroKey || 'speak')); }
  var built = (layout === 'focused') ? focusedLayout(vis, order, heroKey) : dashboardLayout(vis, order);
  var areas = built.areas, rows = built.rows;
  /* A card that is RENDERED but whose `grid-area` names no area in the template gets
     auto-placed by the browser into an implicit track, which distorts the whole grid.
     That happened to Speak on an org dashboard whose owner had hidden My Caseload:
     `orgPair` needs both, so focusedLayout dropped speak from the areas — but it works
     on a COPY of `vis`, and the card's own visibility comes from a separate path
     (authenticated-view#cardHideStyle <- sectionVisibility), so the card still rendered.
     Derived from the built areas rather than by re-deriving the condition, so it covers
     any future case of visible-but-unplaced, not just this one. */
  var speakPlaced = areas.some(function(row) { return row.split(' ').indexOf('speak') !== -1; });
  if (vis.speak && !speakPlaced) { classes.push('md-grid--speak-unplaced'); }
  /* WHICH OF SPEAK / EXTRAS THE LAYOUT GAVE AN AREA (2026-10-10). app.scss forces both to
     `grid-column: 1 / -1` as a safety net for a card with NO area (the browser would otherwise
     auto-place it into a new track); these flags let that rule skip a card that HAS one. Without
     them the span overrode Gentle's `"speak extras"` row and stacked the two cards in one cell.
     Derived from the built areas, like speakPlaced: Gentle always places both, Focused never
     places Extras, so Focused keeps the safety net exactly as before. */
  if (speakPlaced) { classes.push('md-grid--speak-placed'); }
  if (areas.some(function(row) { return row.split(' ').indexOf('extras') !== -1; })) { classes.push('md-grid--extras-placed'); }
  // Focused's Create a Board / Extras stack beside the Speak hero (focusedLayout). app.scss
  // tightens that stack.
  // `beside` names the card leading that row: Speak, or Caseload (2026-10-12), each with its own class
  // because app.scss spaces them differently (the Speak row tightens the grid's row gap around Boards).
  if (built.beside) { classes.push(built.beside === 'caseload' ? 'md-grid--caseload-beside' : 'md-grid--speak-beside'); }
  // Gentle's Caseload | Speak | Extras row (caseloadRowFirst): app.scss sizes the three like Focused's
  // Speak and Extras, and stacks them at 900px and below. Not Focused, whose org pair also shares a row.
  if (layout !== 'focused' && areas.some(function(row) { var t = row.split(' '); return t.indexOf('caseload') !== -1 && t.some(function(c) { return c !== 'caseload'; }); })) {
    classes.push('md-grid--caseload-row');
    // Three cards (the six-column grid) or two: the 901-950px flex layout sizes them a third or a half.
    if (built.cols === 6) { classes.push('md-grid--caseload-row-3'); }
  }
  // Flag when Boards spans BOTH columns (a full-width 'boards boards' row) so the
  // CSS can let the board strip shrink to fit instead of horizontally scrolling.
  if (areas.some(function(row) { var t = row.split(' '); return t.length > 1 && t.every(function(c) { return c === 'boards'; }); })) { classes.push('md-grid--boards-full'); }
  // Flag a SMALL card that spans both columns (a lone card with no row-partner
  // renders as a full-width 'X X' row). The CSS gives that wide button the page
  // (md-shell) gradient and centres its content.
  //
  // GENTLE ONLY. The fullspan showcase is a Gentle-View concept: in Focused View
  // EVERY non-action card is a full-width row by construction, so emitting these
  // would hand the showcase treatment to whichever cards happen to stack — which
  // is how Speak Mode ended up outranking the Caseload hero for supervisors.
  // Focused styles its cards through .md-card--*-focused instead. This is a no-op
  // for existing users: of the classes Focused could emit, only fullspan-speak has
  // any styling at all, and its target (.md-card--speak-as-button) is display:none
  // in Focused unless Caseload is the hero.
  if (layout !== 'focused') {
    areas.forEach(function(row) {
      var t = row.split(' ');
      // EVERY cell, not just the first two: on the six-column grid (the caseload row) a third is two
      // cells, so `caseload caseload speak ...` would otherwise read as a full-width Caseload.
      if (t.every(function(c) { return c === t[0]; }) && t[0] !== 'boards' && t[0] !== '.' && t[0] !== 'sup') {
        var key = Object.keys(AREA).filter(function(k) { return AREA[k] === t[0]; })[0];
        if (key) { classes.push('md-grid--fullspan-' + key); }
      }
    });
  }
  var areasValue = areas.map(function(row) { return '"' + row + '"'; }).join(' ');
  // Focused View pins the column count to the visible utility-card count (so the
  // utility row fills evenly); Gentle View leaves columns to the stylesheet (null).
  var columns = built.cols ? ('repeat(' + built.cols + ', 1fr)') : null;
  // Reading-order index per section (top-to-bottom, left-to-right through the
  // areas). Emitted as `--ord-<key>` custom properties so the single-column
  // small-screen fallback can flex-`order` the cards to MATCH the large-screen
  // arrangement (incl. drag reorders) instead of a static order. Keyed by section
  // key (org_mgmt → org) so the CSS maps card class → var.
  var areaToKey = {};
  Object.keys(AREA).forEach(function(k) { areaToKey[AREA[k]] = k; });
  var orderIndices = {}, oidx = 0, seenArea = {};
  // `flowAreas` when the layout has one: a SAVED order with the Focused pair beside Speak keeps
  // the user's stacked order on small screens (focusedLayout, "BESIDE THE SPEAK HERO").
  (built.flowAreas || areas).forEach(function(row) {
    row.split(' ').forEach(function(tok) {
      if (tok === '.' || tok === 'sup' || seenArea[tok]) { return; }
      seenArea[tok] = true;
      var key = areaToKey[tok];
      if (key) { orderIndices[key] = oidx++; }
    });
  });
  return { classes: classes, areas: areas, rows: rows, areasValue: areasValue, columns: columns, orderIndices: orderIndices };
}

// Focused-View drag rules. A single utility card may only reorder WITHIN the
// utility row; whole rows reposition between rows. Returns a new full order, or
// null when the drop is disallowed (a utility card dragged onto a full-width row —
// "not single elements inside those rows"). Drives the constrained drag-to-reorder.
function reorderForFocused(order, srcKey, dstKey, after, defaultOrder) {
  var srcAction = FOCUSED_ACTION_KEYS.indexOf(srcKey) !== -1;
  var dstAction = FOCUSED_ACTION_KEYS.indexOf(dstKey) !== -1;
  /* A UTILITY CARD DROPPED ON A FULL-WIDTH ROW IS MIRRORED, not refused (2026-09-22, requested).
     It used to `return null`, because a single utility card cannot meaningfully leave its row
     and land inside a row that spans both columns. The gesture is now read as the one the user
     evidently meant: as though the FULL-WIDTH ROW had been dragged onto the utility card, so the
     two rows exchange places. Implemented by recursing with the roles swapped, which reuses the
     snap-to-block-edge branch below rather than restating it.

     DIRECTION COMES FROM THE CURRENT ORDER, NOT THE POINTER. `after` is measured over whichever
     element was the drop TARGET (_dropAfter, components/display-style.js), and mirroring the
     gesture changes which element that is — so the measured value no longer means what it did
     and is deliberately discarded here. A row sitting BEFORE the utility block is sent after it
     and vice versa, which is what makes this a swap: keeping the pointer half would leave one
     half of every row resolving to where the row already is, i.e. a drop that visibly does
     nothing. (Requested behaviour: "always swap".)

     Recursion is exactly one level deep: the swapped call has srcAction false and dstAction
     true, which takes the branch below and returns. */
  if (srcAction && !dstAction) {
    var swapBase = defaultOrder || FOCUSED_DEFAULT_ORDER;
    var swapFull = normalizedOrder(order, swapBase);
    var rowIdx = swapFull.indexOf(dstKey);
    var actionIdxs = [];
    swapFull.forEach(function(k, i) { if (FOCUSED_ACTION_KEYS.indexOf(k) !== -1) { actionIdxs.push(i); } });
    // Degenerate inputs keep the old refusal: an unplaceable row, or an order with no utility
    // row at all, has no "other side of the block" to swap to.
    if (rowIdx < 0 || !actionIdxs.length) { return null; }
    return reorderForFocused(order, dstKey, srcKey, rowIdx < Math.min.apply(null, actionIdxs), defaultOrder);
  }
  // A full-width row dropped onto the utility row snaps to the utility block's
  // edge, so the row lands directly above/below the WHOLE utility row (never
  // between two utility cards).
  if (!srcAction && dstAction) {
    var base = defaultOrder || FOCUSED_DEFAULT_ORDER;
    var full = normalizedOrder(order, base);
    var actionsInOrder = full.filter(function(k) { return FOCUSED_ACTION_KEYS.indexOf(k) !== -1; });
    if (actionsInOrder.length) {
      dstKey = after ? actionsInOrder[actionsInOrder.length - 1] : actionsInOrder[0];
    }
  }
  return reorderInsert(order, srcKey, dstKey, after, defaultOrder);
}

// THE SINGLE DESCRIPTION OF A LAYOUT.
//
// Three surfaces render the home dashboard: the live page
// (dashboard/authenticated-view), the Dashboard Design modal's live clone, and the
// Display Style chooser's preview iframes. The two previews cannot simply COPY the
// live page — each shows the layout the user is NOT currently in, so every input
// that varies by layout has to be re-derived. Each surface used to re-derive them
// separately, and they drifted: the preview iframes read the saved drag order
// WITHOUT the feature-flag gate the other two apply, so a user with a stale saved
// order and `dashboard_drag_layout` off saw previews packed in an order the real
// page would never render.
//
// This is that derivation, once. Callers pass only what they alone can know: which
// user is being previewed, whether the drag flag is on, and (for the modal, whose
// checkboxes and drag state are live UI not saved prefs) explicit `vis`/`order`
// overrides. Everything layout-dependent comes back from here. Anything that varies
// by layout belongs in THIS function, not in a caller — that is what keeps the
// previews honest.
function layoutPresentation(user, layout, opts) {
  opts = opts || {};
  var name = (['gentle', 'focused'].indexOf(layout) === -1) ? 'gentle' : layout;
  var focused = name === 'focused';

  // Visibility: available to this user type AND not hidden by their saved
  // `dashboard_sections` preference — unless the caller supplies live UI state.
  var vis = {};
  if (opts.vis) {
    Object.keys(opts.vis).forEach(function(k) { vis[k] = opts.vis[k]; });
  } else {
    availableHomeSections(user).forEach(function(s) {
      vis[s.key] = !sectionHidden(user, s.key);
    });
  }
  // A SUPERVISOR (supporter, not an org manager) ALWAYS shows Speak beside My Caseload (2026-10-14
  // request: the SLP's Caseload lead row is Caseload | Speak, styled like the communicator's Speak
  // button). Pin Speak visible so the hide toggle cannot drop it and leave Caseload a lone, full-size
  // card. Scoped to supporter && !org && caseload: an org manager (hero-org) keeps NO Speak (the
  // availability gate), and a communicator is unaffected (Speak is their hero, already shown). Applied
  // for a caller-supplied vis too, so the home grid and the Getting Started / Display Style previews agree.
  if (user && user.get && user.get('supporter_role') && !hasOrgManagement(user) && vis.caseload) { vis.speak = true; }
  // Focused View never shows Edit Dashboard (since 2026-10-10; it showed Extras' slot before).
  // Forced here so the grid matrix and the per-card hiding agree; a card left
  // visible but unnamed in the areas lands in an implicit row of its own.
  if (focused) { vis.editdashboard = false; }

  // Drag order, gated. `dashboard_order` is only ever SET by the flagged drag UI,
  // so with the flag off the saved value must be ignored and the canonical default
  // used instead. This gate is the one the preview iframes were missing.
  var raw = (opts.order !== undefined && opts.order !== null)
    ? opts.order
    : (user && user.get ? user.get('preferences.dashboard_order') : null);
  var order = (opts.dragEnabled && raw && raw.length) ? raw : null;

  var heroKey = focusedHeroKey(user);

  // Non-grid toggles (the welcome hero). Focused View also hides the hero in CSS,
  // so the live page needs only the saved preference; the previews additionally
  // need the gentleOnly rule expressed here because a cloned hero would otherwise
  // depend on that CSS having been carried across.
  var toggles = {};
  EXTRA_HOME_TOGGLES.forEach(function(t) {
    var on;
    if (opts.vis) {
      // Caller supplied live UI state: a key it does not offer stays UNDEFINED so the
      // caller skips it, rather than being driven from a preference its UI can't see.
      if (opts.vis[t.key] === undefined) { return; }
      on = !!opts.vis[t.key];
    } else {
      on = !sectionHidden(user, t.key);
    }
    toggles[t.key] = on && !(t.gentleOnly && focused);
  });

  return {
    layout: name,
    // Document-level: 68 rules in _focused-view.scss are scoped `body.ll-layout-focused`,
    // which is why a preview needs its own document (an iframe) rather than an
    // off-screen node in this one.
    bodyClass: focused ? 'll-layout-focused' : null,
    gridClass: 'md-grid--layout-' + name,
    shellFocused: focused,
    vis: vis,
    toggles: toggles,
    order: order,
    heroKey: heroKey,
    grid: gridLayoutState(vis, order, name, heroKey)
  };
}

export { HOME_SECTIONS, sectionsForLayout, EXTRA_HOME_TOGGLES, RIGHT_SECTIONS, AREA, DEFAULT_ORDER, FOCUSED_DEFAULT_ORDER, ORG_DEFAULT_ORDER, FOCUSED_ACTION_KEYS, availableHomeSections, sectionHidden, sectionsMapFor, sectionLabel, hasOrgManagement, gridLayoutState, reorderInsert, reorderForFocused, defaultOrderFor, focusedHeroKey, layoutPresentation, ATTENTION_STATUS_IDS, communicatorsNeedingAttention, attentionBadgeFor };
export default { HOME_SECTIONS, sectionsForLayout, EXTRA_HOME_TOGGLES, RIGHT_SECTIONS, AREA, DEFAULT_ORDER, FOCUSED_DEFAULT_ORDER, FOCUSED_ACTION_KEYS, availableHomeSections, sectionHidden, sectionsMapFor, sectionLabel, hasOrgManagement, gridLayoutState, reorderInsert, reorderForFocused, defaultOrderFor, focusedHeroKey, layoutPresentation, ATTENTION_STATUS_IDS, communicatorsNeedingAttention, attentionBadgeFor };
