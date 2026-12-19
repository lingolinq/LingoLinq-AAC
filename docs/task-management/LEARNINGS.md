# LEARNINGS (curated)

This is the curated set of durable lessons for LingoLinq-AAC, grouped by the surface they apply to.
Every historical entry, including the ones condensed here, lives verbatim in
`learnings-archive/LEARNINGS-2026-01_to_2026-09.md`; grep that file by surface keyword (`scanner`,
`attest`, `!important`, `i18n_generator`) when you need the full trace. Each new lesson is its own
file, `learnings-archive/YYYY-MM/YYYY-MM-DD_<slug>.md` (one file per lesson, so PRs adding lessons
never conflict), and is promoted here only by a reviewed PR.

Admission rule for an entry in this file:

- (a) It generalizes beyond one PR: a future task in a different file would hit it.
- (b) It is at most 8 lines and carries exactly one citation that resolves at HEAD (a `path:line`, a
  symbol, or a script name). Never a dated task-log filename; those are gitignored and dangle.
- (c) It is not already stated in CLAUDE.md or a skill.
- (d) It states no infrastructure fact contradicted by the global hosting truth: GCP Cloud Run, Render
  deleted 2026-09-09, Node 22, Ember 5.12, Rails 7.2, base branch `develop`.

## Rails and background jobs

- **`allowed?` renders on denial, so at most one call per expression.** It calls `api_error` then returns
  false; `allowed?(a) || allowed?(b)` double-renders, and the allowed path persists a record then 500s.
  Use the pure `user.allows?(@api_user, perm)` for all but the last check. Symbol: `allowed?` in
  `app/controllers/application_controller.rb`.
- **A serialized client model sends `""` for unset ids, and `""` is truthy in Ruby.** Use `.presence`.
  Tell: an `allowed?` 400 body without `resource_id` means the object was nil (a lookup miss), not a
  permission denial. Symbol: `find_by_path` in `app/models/concerns/global_id.rb`.
- **Permissions are Redis-cached for 30 minutes, so `allows?` can disagree with the DB.** A runner and
  the server can answer differently; `touch` both users to force a recompute. Anything that changes the
  answer (the per-request `valet_mode?` flag) must be in the cache key. Symbol: `permissions_redis` in
  `app/models/concerns/permissions.rb`.
- **Every external-model call site gates the same way.** `ai_feature_enabled_for?` (org opt-out, COPPA,
  EU under-16, prefs; returns false unless the flag is in `AI_FEATURES`), then `PiiScrubber.redact_for_ai`,
  then an `AiApiLog` row in `ensure`. Call the gate BEFORE any shared-cache short-circuit; a cache hit
  must not skip consent. Symbol: `ai_feature_enabled_for?` in `lib/feature_flags.rb`.
- **A gate keyed on a caller-asserted identity must derive the egressed data from that identity.**
  Checking consent for `user_id` while shipping an unbound free-text payload lets a consented id carry
  another child's data. Symbol: `narrate` in `app/controllers/api/eval_sessions_controller.rb`.
- **PiiScrubber and `filter_parameters` never touch explicit `Rails.logger` interpolation.** Cloud Run
  ingests every stdout line into Cloud Logging, so log opaque `global_id`s or nothing; the log formatter
  catches only emails, phones, SSNs and IPv4. Cite `lib/pii_scrubbing_formatter.rb`.
- **`after_all_transactions_commit` is not a durable outbox.** It closes the Redis-vs-Postgres ordering
  race, not the crash window after commit. Write a same-transaction `RemoteAction` as the fallback and
  keep the post-commit enqueue as the fast path. Symbol: `schedule_board_cache_refresh` in
  `app/models/concerns/supervising.rb`.
- **`schedule_for` on an unsaved record enqueues `id: null` and dispatches to the class.** The job fails
  forever as `method not found`. Enqueue create-time instance jobs from `after_commit`, never from
  `process_params`. Symbol: `update_privacy` in `app/models/board.rb`.
- **`Worker.process_queues` destroys the RemoteActions it processes.** It runs `RemoteAction.process_all`
  before draining Resque, so RA-row assertions after two waves flake to zero; assert after one wave.
  Symbol: `process_queues` in `lib/worker.rb`.
- **A new user preference is a three-touch change.** Add the key to `PREFERENCE_PARAMS` (an unlisted key
  is dropped silently and the save response reverts the UI), add a `preference_defaults` entry, and on
  the client set `preferences.device.updated = true` so the raw attr dirties (create `device` first if
  absent). Symbol: `PREFERENCE_PARAMS` in `app/models/user.rb`.
- **Client-supplied URLs and uploads are defended at the server sink, not in the UI.** `SafeHttp` resolves
  DNS, rejects private and link-local answers, pins IPs into libcurl and re-checks each redirect hop;
  `ButtonImage#process_params` coerces non-`image/*` types and runs `SvgSanitizer` (SVG must still pass,
  OpenSymbols serves it). Cite `lib/safe_http.rb`.
- **An unset env var can turn a storage optimization into silent data loss.** With `REMOTE_EXTRA_DATA`
  unset, `detach_extra_data` is a no-op that still returns true, so data stripped into a transient stash
  was the only copy. Never move the sole copy until the destination write is confirmed. Cite
  `app/models/concerns/extra_data.rb`.
- **Board translation egress to Google is `users#translate` and `WordData`, not `translate_set`.** An
  off-switch on `translate_set` alone still leaks labels. Spelling-key letters (`+e`) must be
  identity-mapped, never sent; Google returns solfege and abbreviations. Symbol: `letter_compose_key?`
  in `lib/board_translation_words.rb`.
- **Spawning ImageMagick: argv only, reject a one-element argv, pass `:in => File::NULL`, escape `%`,
  `\` and leading `@` in labels.** A one-element `system(*args)` is the shell form, an empty argv element
  makes IM read stdin and hang the worker, and `-label` has its own interpreter that `Shellwords`
  cannot defuse. Cite `lib/image_magick_runner.rb`.
- **The prod uploads bucket blocks public access, so server-side reads of uploaded objects must be
  signed.** A raw `s3.amazonaws.com` fetch returns a 403 body that surfaces as a zip error or `File not
  found`; staging can pass where prod fails. Symbol: `signed_internal_url` in `lib/uploader.rb`.
- **A media record's `protected` flag is an entitlement boundary; never relax its predicate to fix
  rendering.** The real bug was `settings['protected']` stored as the string `"false"`, which is truthy;
  cast on write and read. Cite `lib/json_api/image.rb`.
- **`BoardCloner` copies only allowlisted settings keys.** A new `settings` key is silently dropped from
  every copy until it is added to the allowlist. Cite `app/cloners/board_cloner.rb`.

- **"Default for new accounts" is not the `preference_defaults` bucket.** `generate_defaults` is a
  `before_save` with no `new_record?` guard around the bucket loops, so every bucket entry is
  backfilled onto EVERY existing user on their next routine save — flipping one silently changes
  accounts that never chose it, and persists the new value as an explicit choice. Seed the
  new-account value inside the `if self.new_record?` block, which runs BEFORE the loops, so the
  bucket's `== nil` test skips it and existing users still fall to the old value. Pin both halves.
  Symbol: `generate_defaults` in `app/models/user.rb`.

- **`User#admin?` is not site admin.** `admin?` is also true for admin-organization managers, and the
  user JSON's `admin` key follows it. Site-wide System Settings writes (the default flag list, Canary,
  Beta, App defaults) need `settings['admin']` itself, so an account can open System Settings and still
  get "Site admin required" on save. Several checks return 403: read the response body, not the status.
  A page that must know reads `site_admin` from the user's own record; the user JSON never carries
  `settings`. Symbol: `require_site_admin!` in `app/controllers/concerns/api/system_settings_access.rb`.

## Ember reactivity and data

- **`store.push` does not overwrite a dirty `attr('raw')`, and in-place mutation does not dirty it.**
  Clone the array (and nested objects) before `set`, or the follow-up `save()` is skipped. Symbol:
  `sync_changed` in `app/frontend/app/utils/persistence.js`.
- **`findRecord(..., {reload: true})` never reaches the network.** The adapter is offline-first and
  ignores ED's reload option; the opt-out is `persistence.force_reload`, set and restored around the
  call. Symbol: `force_reload` in `app/frontend/app/models/base.js`.
- **`sessionUser.id` can be the literal `'self'`.** Compare people with `utils/backend_user_id.js`
  (`same_person`, `backend_user_id`), never by `id`, and send the real id wherever an id is NESTED in a body
  (`log[user_id]`, `events[].user_id`): the server rewrites only top-level `id`/`*_id` params equal to `'self'`
  (`ApplicationController#replace_helper_params`, after the token check) and drops or 404s the rest. Cite
  `app/frontend/app/serializers/application.js` (the pin must stay: section 20 of `2026-11-10_offline-followup-proposals.md`).
- **Three different "users" exist; pick per purpose.** `sessionUser` is the authenticated account;
  `currentUser` is swapped to the communicator in speak mode (`feature_flags` and personal prefs follow
  it); the `user` route model is the board OWNER in the URL. "Whose page is this" comes from
  `permissions.user_id`. Symbol: `feature_flags` in `app/frontend/app/services/app-state.js`.
- **Route state traps.** Query params are sticky per singleton controller (add `resetController`), a
  `deactivate`-only teardown leaves controller state for the next visit, and "show this on entry" must
  be a computed over the resolved record, not a flag set in `setupController` before the promise
  resolves. Cite `app/frontend/app/routes/board-picker.js`.
- **Observers are not an event bus, and they fire synchronously here.** They skip unchanged values and
  race registration, so register a direct opener; `_DEFAULT_ASYNC_OBSERVERS` is unset, so `set()` runs
  the observer inline, while `willDestroy` is non-eager and needs a tick. Cite
  `app/frontend/config/environment.js`.
- **`stashes.online` is seeded only by an observer that never fires on a machine that starts online.**
  Unset, `push_log` parks every log in localStorage and nothing reaches the server. Symbol: `push_log`
  in `app/frontend/app/services/stashes.js`.
- **The adapter's `ajax` override must go through `ajaxOptions`.** Calling `$.ajax` with ED's raw options
  form-encodes every write: arrays become index-keyed hashes, numbers and booleans become strings, and
  `false` arrives truthy. Cite `app/frontend/app/adapters/application.js`.
- **Handler binding contracts must match the template form.** `{{on "evt" this.fn}}` does not bind
  `this`; bind a factory in `init` (not `didInsertElement`, which is `undefined` for the first render).
  A factory helper pairs with `(this.x "name")`, an immediate-invoke helper with `(fn this.x "name")`;
  mixing halves silently kills the handler. Symbol: `ctrlAction` in `app/frontend/app/components/available-boards-section.js`.
- **A template-bound `style={{...}}` wipes imperative `el.style.setProperty` on the same element.** One
  owner per element's `style`. Symbol: `_sync_prediction_tile_size` in
  `app/frontend/app/controllers/user/board-detail.js`.
- **`global_transition` runs on every `routeWillChange`: it closes all modals and calls
  `toggle_edit_mode`.** No modal survives a transition, an edit-to-edit hop re-opens the copy prompt,
  and mode derives only from `stashes.current_mode`. Symbol: `global_transition` in
  `app/frontend/app/services/app-state.js`.
- **The session-entry gates (terms-agree, Art.50 disclosure) live only in the index route.** Any login
  that lands elsewhere skips them. Symbol: `maybeShowSessionEntryGate` in `app/frontend/app/routes/index.js`.
- **A board's key is not stable.** Renaming rewrites it and copies get a `_<n>` suffix, so key-shape
  heuristics reclassify boards and `LIKE '%/name'` misses copies. Classify a copy by
  `parent_board_key`. Cite `app/frontend/app/utils/board-brands.js`.

- **A nav-precedence computed can make a whole template branch unreachable.** `templates/user.hbs`
  tested `accountRailContext` first and `homeNavContext` second; once the first grew to include
  `user.logs`, the second branch could never run, so the entire "arrived from the home pill-nav"
  case was dead while its computed still looked correct in isolation. When two computeds gate
  sibling branches, assert the PAIR on the one route both can claim, never each one alone.
  Cite `app/frontend/tests/unit/controllers/user-nav-context-test.js`.

## Templates, i18n and modals

- **`i18n_generator.rb` is a static, single-line parser.** Dynamic `{{t bound key=bound}}` keys are
  invisible; a single-quoted default deletes the key on the next run; a call whose `)` is on the next
  line is dropped; `--merge` only adds missing keys, so a reworded default never refreshes other
  locales. Cite `i18n_generator.rb`.
- **`{{t "text" key="k"}}` renders the locale value when `k` already exists, and `%%` is not
  unescaped.** Reusing a key makes the inline text dead, and a locale value without the leading `*** `
  marker counts as already translated. Cite `app/frontend/app/utils/i18n.js`.
- **Strict-mode templates resolve bare names as helpers.** Write `this.prop`; template-lint misses
  `no-implicit-this` in several large legacy templates, so grep for bare `{{snake_case}}` too. Cite
  `app/frontend/.template-lintrc.js`.
- **The modal slot is single-tenant.** `modal.open('X')` is a no-op unless `X` is registered in
  `modal-container`; a second `open` in the same run loop replaces the first before it mounts; `open()`
  resolves only on close; work that must survive dismissal belongs in a service plus an app-level
  component. Symbol: `_openModal` in `app/frontend/app/services/modal.js`.
- **`raw_events` synthesizes clicks inside modals, so a modern `{{on "click"}}` handler fires twice.**
  Idempotent actions hide it; creates double-post. Symbol: `dispatchPassThroughClick` in
  `app/frontend/app/utils/raw_events.js`.

- **Widening where a nav renders turns its literal `is-active` into a lie.** A row hardcoded
  `class="… is-active" aria-current="page"` is right while the nav renders on one page and wrong on
  every other the moment it moves to a shared template; nothing catches it, since both states render
  and lint clean. Let `<LinkTo @activeClass="is-active">` compute it — supported in 5.12, and it
  leaves the existing SCSS selector alone. Two things it will not do: it never sets `aria-current`,
  and `@route` names one route, so a page reachable under two names needs `@current-when`.
  Cite `app/frontend/app/components/account-rail.hbs`.

## Board rendering and scanning (AAC input paths)

- **A board tile has four render paths; a change must land in each.** Board-detail speak mode uses
  `_make_btn` (a hand-picked field subset; an omitted field vanishes on every re-render), edit mode uses
  `_make_ember_btn`, the classic renderer builds `fast_html` (eval boards stay on it by design), and the
  board preview is a separate canvas painter. Symbol: `_make_btn` in `app/frontend/app/controllers/user/board-detail.js`.
- **Board-detail chrome receives clicks by two routes.** Ember `{{on}}` and the `raw_events` fallback
  for synthetic dwell, gaze and touch input; when the dedup misfires, a toggle action net-cancels.
  Symbol: `defer_board_detail_chrome_click_to_ember` in `app/frontend/app/utils/raw_events.js`.
- **A "vocalization same as label, drop it" optimization destroys special vocalizations.** `+q`,
  `:space`, `:shift` are actions, not words; one localize-then-save pass wiped every keyboard key on a
  board. Reproduce save bugs through the in-app control, not the URL. Symbol:
  `_localized_button_fields` in `app/frontend/app/controllers/user/board-detail.js`.
- **Find-a-button on a sub-board must search from the navigation root, and client-built button sets key
  on numeric `global_id`, never the ED `id`.** Symbol: `_resolveSearchRoot` in
  `app/frontend/app/components/find-button.js`.
- **Modal scanning needs both `.modal_targets .btn` markup AND `{ scannable: true }`.** Either alone
  strands the switch user; and any new `scanner.find_elem` call in `start()` must be null-guarded
  because the specs stub that seam. Symbol: `scannableTargets` in `app/frontend/app/services/modal.js`.
- **Scanner recovery assumes an emptied group leaves the layout.** A container that keeps its box while
  empty defeats `next_element`'s zero-box recovery; `escape()` keeps a class allow-list on purpose so the
  switch user always has an exit; `scanner.started` is set in `start()` and never cleared, so a guard
  keyed on it collapses to its other term. Symbol: `escape` in `app/frontend/app/utils/scanner.js`.
- **A cancellation that resolves lands on the success path.** The prediction cancel resolved `[]`,
  indistinguishable from "no words", and blanked the panel under a live dwell. Keep stale predictions
  visible until the new set arrives; never swap under a dwell. Symbol: `_pending_reject` in
  `app/frontend/app/utils/ai_word_predictor.js`.
- **Render-check the Classic speak bar on `/<user>/board/<name>`.**
  `application.hbs` wraps the whole global header, `#speak` included, in `{{#unless this.on_board_detail}}`,
  so on a `/board-detail/` route the Classic bar is absent by design. Board-detail renders its own
  `id="speak"` sentence row, so probe a selector it does not render (`.speak-bar__button-list-wrap`), not
  `#speak`. In-app navigation lands on board-detail unless the user's board view style is classic. A
  hard load of the Classic URL also works since #1037. Symbol: `on_board_detail` in
  `app/frontend/app/controllers/application.js`.

## SCSS and layout

- **`!important` rules of this stylesheet.** A non-important declaration never beats an important one
  at any specificity (bare `.md-shell` paints with `!important`; the `board-card-modern` mixin's
  cosmetics beat any variant; a plain inline style loses, so JS fit-to-size writes inline `!important`).
  Between two importants, specificity then source order decide. Symbol: `board-card-modern` in `app/frontend/app/styles/app.scss`.
- **At equal specificity, emit order wins, and it is not what the file suggests.** `@use`d partials are
  emitted before every app.scss rule; byte-identical duplicates exist and the later copy wins; a later
  `gap` shorthand resets an earlier `row-gap`. Cite `app/frontend/app/styles/app.scss`.
- **A media query adds no specificity.** An un-nested higher-specificity rule outranks the breakpoint
  fix, and an `!important` base makes a whole ladder of non-important media rules dead. Fix the base
  rule. Cite `app/frontend/app/styles/app.scss`.
- **The root font-size is 10px, so `rem` renders at 62.5%.** Write px or the `$aac-font-size-*` tokens;
  a spec authored against 16px lands below the AAC type floor. Cite `app/frontend/app/styles/app.scss`.
- **Grep SCSS for BEM as `&__name`, not the full class.** Full-name greps report "unstyled" falsely,
  deleted surfaces leave orphan blocks, and deleting CSS is text surgery: `:not(.dead)` is a live
  selector and multi-line selector lists break silently. Validate with `npx --no-install sass
  --load-path=app/styles app/styles/app.scss /dev/null` from `app/frontend`. Cite `app/frontend/app/styles/app.scss`.
- **The scroll container is `#content`, and route templates render straight into it.** Overlays that
  must scroll with the page live inside it; there is no `.ember-view` wrapper between `#content` and a
  route's `.md-shell`. Symbol: `id="content"` in `app/frontend/app/templates/application.hbs`.
- **Overflow traps.** `overflow-y: auto` clips the X axis; `overflow-x: hidden` makes Y a scroll box and
  kills descendant `position: sticky`; `overscroll-behavior: contain` on a non-overflowing scroll box
  swallows the wheel; `cqmin` under `container-type: inline-size` resolves to the viewport; percentage
  padding resolves against width on all sides. Symbol: `overflow-x: hidden !important` in `app/frontend/app/styles/app.scss`.
- **Lint, build and the acceptance suite cannot see a containing-block change.** Moving an absolutely
  positioned node out of a `position: relative` parent re-anchors it to the next positioned ancestor; the
  Classic speak-bar Intro button left its bar (`offsetParent` became `HEADER`) with every gate green. Before moving
  a node, check the old parent's `position` and compare `offsetParent` and the rect before and after; only
  a targeted computed-style test holds it. Symbol: `.speak-bar__button-list-wrap` in `app/frontend/app/styles/app.scss`.
- **Sprockets rewrites `url(#id)` fragment refs inside CSS data-URI SVGs in production.** Gradient fills
  go transparent on deploy only; keep gradients out of embedded SVGs. Symbol: `Sprockets` comment in
  `app/frontend/app/styles/app.scss`.

- **"Hide the page header in this view" is only safe if the header is decoration.** Four selectors
  were hidden as one group on the stated reasoning that each "holds only the icon + title, no action
  controls". True for three of them; the logs `<h2>` also holds every filter link the page has, so
  hiding it removed the only route to them. Read the markup behind each selector before adding it to
  a shared hide group, and re-read the group's justification comment — it was written about the
  members that existed then. Cite `app/frontend/app/styles/_focused-view.scss`.

## Tests and CI

- **Two frontend test idioms coexist, and the QUnit harness has its own rules.** Jasmine-wrapped
  (`describe`/`it`, local `stub`; `persistence.ajax = fn` does not stub) versus QUnit (`module`/`test`,
  `strictEqual` enforced). Import app modules as `'frontend/...'`, ED model ids must be strings under
  `throwOnUnhandled`, and a zero-match filter reports "1 tests, 1 failed". Cite `app/frontend/tests/helpers/jasmine.js`.
- **App-booting acceptance modules leak singleton state into later modules, and a test that leaks into
  a shared service hangs the run rather than failing.** Restore the exact state the boot mutated; four
  harness-level reorderings were tried and do not work. Cite `app/frontend/tests/acceptance/README.md`.
- **Acceptance harness traps.** A self-rescheduling `runLater` (the user refresh cycle) never settles
  test waiters and hangs every acceptance test; Mirage 3 calls the default export with its config and
  expects a server back, and a 2.x-style zero-arg export throws in `beforeEach`. Symbol: `refresh_user`
  in `app/frontend/app/services/app-state.js`.
- **A unit test never waits with `settled()`; wait on its own outcome.** `settled()` waits for EVERY
  run-loop timer in the app. An earlier test can leave the stashes 15-minute flush timer armed, and then
  every `settled()` hits the 15s timeout, intermittently, depending on how earlier tests race (#1094: 13
  tests, then 10 more). A timed-out test never runs its `finally`, so a global stub restored there leaks
  into later tests. Use `waitUntil(() => <own result>)`, the code's own promise, or animation frames, and
  restore globals in afterEach. Reproduce with `later(() => {}, 20 * 60 * 1000)` from `QUnit.begin`.
  Symbol: `setupRestoreOnTeardown` in `app/frontend/tests/helpers/restore-on-teardown.js`.
- **`Worker.scheduled?` flakes repo-wide off BoyBand's 30-second `sizeof/<queue>` cache.** One example
  that pushes a queue past 500 makes every later `scheduled?` a false negative for 30 wall-clock
  seconds; the cache keys are deleted in `before(:each)`. Cite `spec/spec_helper.rb`.
- **Two clock reads are a flake, and there is no Timecop here.** A spec that rebuilds a stamped value
  from a second `Time.now` (or `N.ago.to_i`) fails at any boundary; capture once and reuse. Run
  date-window specs under `TZ=UTC`; `Date.today` is local. Symbol: `decorate_completion` in
  `app/models/lesson.rb`.
- **Falsify in place, add a positive control, and sweep sanitizers against an oracle.** Reverting the
  whole file makes stubs inert; a negative assertion passes when its selector matches nothing; a hang
  test must assert on the spawn option, not hang the suite; curated examples miss the byte the author
  did not think of. Cite `spec/lib/image_magick_runner_spec.rb`.
- **`.eslint-todo` is line-anchored: fix a shifted finding only if the fix cannot change behaviour.** The fingerprint is
  `file|rule|line|column|severity|messageHash`, so inserts make old findings "new". Any fix that needs a test to prove it safe changes
  behaviour (a partial list: `ember/no-runloop` and the inline-function finding on its line, computed dependencies, `_super`, orphaned
  actions, duplicate keys) and goes in its own tested PR; in tests, rewriting an assertion is a test change needing approval. Placing
  new code to keep rows still is fine; deleting or compressing old lines is not. `npm run lint:js:todo` absorbs every finding, so it
  needs approval and its own commit. Read-only evidence: `npm run lint:js:ci` `findings=` plus the findings you cleared equals the base
  branch's; higher means a real new finding. Pair every "new" row (the gate prints 50; `npx eslint . --ext .js,.mjs --format json`
  lists all) on the fingerprint minus line; check added lines for a same-shape swap. Cite `app/frontend/scripts/eslint-todo-gate.js`.
- **`.lint-todo` can fuzzy-match a shifted todo by source hash, and a plain run can append to it.** An exact
  match (rule, range and hash) runs first, then rule plus hash with the range ignored. That is weak where a
  rule hashes only an attribute (`require-context-role` hashes just `role="..."`) or a file has several
  same-rule, same-hash rows: the first unmatched row wins, so a new violation can take over a fixed one's
  todo. An edit inside the hashed span (the node, or the attribute or parent `<label>` a rule hashes
  instead) orphans it; an insert can orphan a `<form>` hundreds of lines above. `--clean-todo` defaults on
  outside CI (`--fix` forces it) and appends `remove|` rows for resolved AND expired todos alike, so the
  file no longer says which; an expired violation still errors that run. Use `--no-clean-todo` to read. Cite `app/frontend/.lint-todo`.
- **Browser probes lie in three ways.** Puppeteer `page.click` delivers nothing inside the nested modal
  scroll containers; Playwright e2e specs write the signed-in user's real device prefs and poison later
  runs; a fixed sleep tests the old bundle, so poll the built asset for a marker. Cite
  `app/frontend/e2e/helpers.js`.

- **Menu ORDER is invisible to every check except a test.** Reordering two near-identical `<li>`
  blocks lints clean, builds clean and passes every existing test in both orders — and it is the
  edit most likely to leave a stale `{{if}}`/`{{unless}}` pairing that ticks the option the user is
  NOT on. Assert the label SEQUENCE, each badge's containment within its own row (a document-wide
  query for a shared pill class passes with the badge on the wrong row), and `aria-checked` per row.
  Cite `app/frontend/tests/integration/view-switcher-menu-order-test.js`.
- **Tell an `.eslint-todo` line shift from a real finding before touching the baseline.** Editing a
  legacy file moves its grandfathered entries and the gate reports them as new. It is a SHIFT when
  rule, column and message hash all match and every moved entry shares one constant offset — then
  re-anchor those specific lines. Regenerating the whole file instead rewrites the timestamp and
  folds in any other session's uncommitted state. Cite `scripts/eslint-todo-gate.js`.

- **Rewording a `# TEMPORARY` comment in `lib/feature_flags.rb` is a spec change.** The spec parses
  those annotations and compares them with its `TEMPORARY_FORCED_ON` inventory, so a "comment-only"
  edit turns `rspec` red. Moving a flag off the inventory needs approval (Rule #14) and an inverted
  "must stay ON" tripwire, as `home_tour` has. Symbol: `temporary_entries` in
  `spec/lib/feature_flags_spec.rb`.

## Compliance registers and legal docs

- **Attested legal docs are frozen bytes; supersede, never re-pin.** A successor must not inherit the
  predecessor's attestation dates, the metadata table is not the signed statement, and any hash quoted
  in prose must be a blob reachable from merged ancestry. Cite `docs/legal/README.md`.
- **The register's PII guard walks the whole record, and its IP regex refuses any dotted quad.** EN 301
  549 clauses like `9.1.4.3` get a finding silently skipped; never claim a finding is tracked until its
  row exists. Symbol: `deep_strings` in `scripts/promote-finding.rb`.
- **Scot's decisions live on two axes: `status` AND `disposition.state`.** A guard on status alone
  re-validates a dismissed finding as a routine `reseen`. Symbol: `SCOT_OWNED_CLOSED` in
  `scripts/audit-merge.rb`.
- **A finding id is `SHA256(ruleKey|file)`, and evidence must match per source line.** Rescoping a row's
  file in place reddens `register-lint.rb` in CI (it recomputes and requires the derived id) and the
  local citation-check; a register-adding script with a looser snippet matcher reddens the local
  citation-check later. Cite
  `scripts/audit-merge.rb`. The id half does not hold for a row whose ruleKey is the
  self-referencing withheld form (`minimized-finding-` + its own id, lowercased), which register-lint
  allows only on a row listed in `audit-reports/SELF-REFERENCING-RULEKEY-IDS.json`: on a listed row in
  that form neither script recomputes the id (citation-check skips every row in the form; register-lint
  skips only a listed one, and refuses an unlisted one anyway), so an in-place rescope there shows no id
  mismatch (the snippet check still runs) and needs review instead.
- **Register merges are unions, then regenerate; never `json.dumps` the file.** Keep both sides' unique
  rows and the longer notes trail, and edit prose by exact text replace, since a Python dump escapes
  `§` across every note. Cite `scripts/regenerate-register.sh`.
- **Scrubbed AI prompts are pseudonymized personal data, never "de-identified" or "anonymous".** Those
  words are legal claims in the legal docs folder. Symbol: `redact_for_ai` in `lib/pii_scrubber.rb`.

## Deploy and infra (GCP)

- **A Cloud Run post-deploy secret assertion must check every traffic target with `percent > 0`.**
  `latestReadyRevisionName` is not what users hit under a canary or rollback split. Cite
  `scripts/gcp/assert-runtime-secrets.sh`.
- **Bedrock credentials are a dedicated atomic pair.** Never fall back to `AWS_KEY`/`AWS_SECRET` (the
  S3/SES principal has no Bedrock actions) and never mix halves of two families. Symbol: `configured?`
  in `lib/ai_client.rb`.
- **dotenv loads `op://` references as literal strings, so `present?` is not "injected".** Treat a
  value starting with `op://` as unset. Symbol: `google_translate_token_injected?` in
  `lib/library_board_translator.rb`.

## Repo hygiene and tooling

- **Removing a UI feature is incomplete until every coupled site is gone.** i18n keys in every locale
  file, the model whitelist, docs naming the action, lint-todo rows and tests; a clean grep of
  `app/frontend/app` is half the job. Cite `public/locales`.
- **`chmod +x` does not reach the index when `core.fileMode` is false.** CI-invoked shell harnesses must
  be `100755`: `git update-index --chmod=+x <path>`. Cite `scripts/tests`.
- **`npm ci --dry-run` deletes `node_modules` first.** There is no check-only mode; the `patch-package`
  postinstall then fails on an empty tree. Cite `app/frontend/package.json`.
- **A default change orphans the comments that justified the old default.** Comments asserting which
  side is the default are risk documentation, not prose: one file opened "NOT THE DEFAULT … every
  rule here reaches only users who deliberately chose it", written to tell the next editor how safe
  a rule in it was. Flipping the default inverted that sentence without touching the file. Grep the
  preference KEY and its old value across `.scss`, `.js` and `.rb` before finishing; three comments
  were wrong here and only one was in a file the change otherwise touched.
  Cite `app/frontend/app/styles/_focused-view.scss`.
