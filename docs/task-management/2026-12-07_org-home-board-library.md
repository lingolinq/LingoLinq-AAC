# Org home board ignores the member's symbol library (fix, implemented, verification incomplete)

Branch `traci/fix/org-home-board-library` (from `origin/develop` 0c67c55ee). Stage: review round
2 applied, fix implemented in the working tree (not committed). Verification items 1 to 4 of "Status
after review round 2" were completed on 2026-12-07; see "Verification run (2026-12-07)". Dual review
round 1 is done and its fixes are applied and verified; see "Dual review (round 1)" at the end. The sections between here and there are the round-1 proposal;
where round 2 changed them, the round-2 section wins.

## Symptom

A member picks their organization's home board (board picker "Pick this Board", or "Set as Home
Board") with a non-default symbol library (for example PCS). The home board they get shows the
original symbols. A start code that names a library has the same result.

## Learnings read first

Grepped `LEARNINGS.md` and `learnings-archive/` for `home_board`, `shallow`, `swap_library`,
`symbol_library`, `org home`. The entries that apply:

- `'async'` in `non_user_params` is set only on the server. A browser PUT always takes the sync
  branch of `process_home_board` (archive 2026-01..09, "check whether a server flag is reachable
  from the CLIENT").
- An in-request sync copy of a large set (VF84) went over `Rack::Timeout` (16 s,
  `config/initializers/rack_timeout.rb:1`) on staging and returned 500 after part of the work
  was done (archive, "Signup default library boards", 2026-07-06).
- `settings['swapped_library']` is the copy-idempotency key; a nil marker counts as a library
  mismatch and mints a new set (archive, "`swapped_library` is a provisioning idempotency key").
- A copy job that loads the user, works for seconds, then saves it overwrites what was saved in
  the meantime (`User#like_library_copy!` comment, `user.rb:4231-4236`; archive 2026-10 "A helper
  that reloads its caller").
- Check reachability from a live entry point before designing a fix (2026-12.md, 2026-12-06).

## Decisions (Traci, 2026-12-07)

1. The full copy runs as a **background Progress job** with progress the client follows, like
   other copies. No duplicate sets on retry.
2. **Start codes** (and an org default library) that name a non-default library give the new user
   a **full copy** in that library, also as a job. No library: shallow clone as today.
3. Owner authorization on the existing full-copy paths (org `assignment_action`, eval reset):
   **record only** (finding F1 below); not changed.
4. **Protected vocabulary**: if the full copy is refused, fall back to today's shallow clone with
   original symbols.
5. Re-pick replacing an existing shallow-clone home is acceptable. The old clone is not deleted
   (verified, below).

Authorization: candidate B. Copy **as the member**; for a private org board, share it with the
member first, as the shallow path does now.

## Fact sheet

### (a) Where is the library READ?

| # | Fact | Label |
|---|---|---|
| a1 | The client org branch writes the library as `swap_library` into `preferences.home_board`, with `shallow: true, copy: true, copy_from_org` | CONFIRMED `app/frontend/app/utils/edit_manager.js:2683-2716` (key at :2713) |
| a2 | A plain `user.save()` sends `preferences` whole | CONFIRMED `app/frontend/app/models/user.js:171`, `app/frontend/app/serializers/user.js:89-95` |
| a3 | `User#process` hands the whole hash to `process_home_board` | CONFIRMED `app/models/user.rb:3494` |
| a4 | `process_home_board` reads the library ONLY as `home_board['symbol_library']` | CONFIRMED `user.rb:4363`, `:4365` |
| a5 | So the org pick arrives with library `nil` | CONFIRMED by red test R1 |
| a6 | `copy_to_home_board` reads the library in the two reuse checks and `retry_incomplete_library_swap`; the shallow branch never reads it; only the `else` branch passes it to `copy_board_links(swap_library:)` | CONFIRMED `user.rb:4253`, `:4261`, `:4274-4291`, `:4293-4295` |
| a7 | Images are swapped only in `copy_board_links` | CONFIRMED `user.rb:5048-5055` |
| a8 | Render-time substitution uses only `library_alternates[pref]` already on an image, so a shallow clone shows the original symbols | CONFIRMED `app/models/button_image.rb:458-500` |
| a9 | A shallow clone that is already home blocks a re-pick of the same board (`global_id(true)` drops the sub id) | CONFIRMED `user.rb:4256`, `app/models/concerns/global_id.rb:12-16`; red test R4 |

Every path into `copy_to_home_board`:

| Caller | Library source | shallow? | sync/async | Label |
|---|---|---|---|---|
| Member/supervisor PUT, org branch | `home_board['symbol_library']`, **nil** today | yes | sync, inside the PUT | CONFIRMED `user.rb:4365` |
| `process_home_board` async branch | same read | caller's | Progress | CONFIRMED `user.rb:4363`; only server callers set `async` |
| Start code activation | `overrides['symbol_library']` or `org.settings['preferred_symbols']`, 3rd arg; also writes `preferences.preferred_symbols` | **always** | Progress, no `for_user` | CONFIRMED `app/models/organization.rb:2087`, `:2092`, `:2135`, `:2140-2150` |
| Org `assignment_action` `copy_board:<key>:<symbols>` | `'symbol_library' => symbols` | no (full copy) | Progress, updater = board owner | CONFIRMED `organization.rb:2619-2624` |
| Eval reset | `opts['symbol_library']` / org `preferred_symbols` / `'original'` | no (full copy) | sync | CONFIRMED `app/models/concerns/subscription.rb:670-675` |

### (b) Every shape the library can hold

`nil`, `''` (Ruby-truthy: `'' || 'original'` is `''`), `'original'`, `'default'` (both "no
swap" in `copy_board_links` :5048 and `retry_incomplete_library_swap` :4312), or a library name
(`pcs`, `symbolstix`, `lessonpix`, `opensymbols`, `twemoji`, `arasaac`, ...). The fix treats
`nil`, `''`, `'original'` and `'default'` as default. The client narrows protected libraries to
`'original'` without extras (`utils/board-copy.js:142-147`); `swap_images` refuses lessonpix
without extras (`app/models/board.rb:3011`). Writers: the client (a1, `board-copy.js:142`,
`models/user.js:1047-1052`), start codes, assignment action, eval reset.

### (c) Cross-file claims checked

| Claim | Result |
|---|---|
| Org admin can set a PUBLIC board as an org home board | CONFIRMED `organization.rb:2544-2548`; private only if a manager/supervisor owns it (`:2549-2557`) |
| The org branch is reachable from the picker | Call chain CONFIRMED (`components/board-preview-overlay.js:370` -> `utils/board-copy.js:129-200` -> `copy_board`); the picker listing a public org board is given by the coordinator, not re-traced. The comment at `edit_manager.js:2694-2706` calling the branch unreachable is wrong for public org boards; the fix corrects it |
| Only the org branch sends `copy: true` on a user PUT | CONFIRMED (`grep "copy: true"` in `app/frontend/app` finds only `edit_manager.js:2715`) |
| `copy_board_links` authorizes with `auth_user` | CONFIRMED `user.rb:5036`; `app/services/board_set_copier.rb:75` copies a board the member OR `auth_user` can view (same rule at :328) |
| BoardCloner refuses protected vocabulary the source's owner may not copy, by raising | CONFIRMED `app/cloners/board_cloner.rb:28-33`, after `Progress.set_error` |
| `Progress.set_error` sets a class variable that the NEXT `error!` in the process picks up | CONFIRMED `app/models/progress.rb:76-80`, `:91-92` |
| A naive full copy of a protected board raises, and for a protected SUB-board leaves the root copy behind | CONFIRMED by probe spec (`scratchpad/probe/naive_full_copy_probe_spec.rb`, 2 examples, 0 failures; log `orglib-red2-probe-protected.log`) |
| `Progress.schedule` already returns the existing unfinished job when class, id, method, arguments and `for_user` all match | CONFIRMED `progress.rb:116-128` (window: started in the last 4 h, or pending and created in the last 1 h) |
| A user PUT can already answer with a job: `start_progress` | CONFIRMED `app/controllers/api/users_controller.rb:243-249`; client attr `models/user.js:148`; followed with `progress_tracker.track` in `routes/index.js:374`, `routes/register.js:123`, `components/add-supervisor.js:186` |
| copy_board reports job progress through `opts.on_progress`, used by the copying window and set-as-home | CONFIRMED `edit_manager.js:2658-2676`; `components/copying-board.js:191-196`; `components/set-as-home.js:189-195`. The background drawer state is `services/copy-progress.js` (`progress(token, percent, detail)`), fed by copying-board |
| The picker path (`copy_or_reuse_as_home`) passes no `on_progress`; it shows the "Preparing your Board" overlay for the whole copy | CONFIRMED `components/board-preview-overlay.js:356-372`, `board-copy.js:152` |
| An old shallow clone is NOT deleted when replaced | CONFIRMED: it is virtual (no board row; `Board.find_by_global_id("<orig>-<user>")`, `user.rb:4291`), and its `UserExtra.replaced_roots` entry (`user.rb:4284-4290`) keeps it listed in the member's boards (`boards_controller.rb:110-118`). Nothing in `copy_to_home_board` removes either. R4 asserts the entry survives |

### Private org boards and data access (dual-review area)

- `process_home_board` sets `board_updater = board.user` when the caller is attached to
  `copy_from_org` (`user.rb:4331-4338`) and allows the copy because the key is an org home board
  (`:4352`, `:4359`). CONFIRMED.
- Members can view an org home board ROOT (`sharing.rb:253-260`), not its sub-boards. The shallow
  branch's `share_with(self, true)` (view, include downstream; `user.rb:4276-4283`) adds view on
  downstream boards **authored by the root board's authors** (`sharing.rb:290-311`). CONFIRMED.
- With `auth_user = owner`, BoardSetCopier copies every downstream board the OWNER can view
  (`board_set_copier.rb:75`), including a third party's private board shared with that manager,
  and a public org board's private sub-boards (which a shallow clone does not show the member,
  `board.rb:90`). CONFIRMED by reading.
- The fix copies with `auth_user = member` after the same share the shallow branch makes, so the
  member receives copies of exactly the boards the shallow path already lets them view. The member
  never gets edit on the originals; protected vocabulary ownership stays with the source owner
  (`board_cloner.rb:84-94`, no `new_owner`).

### Finding F1 (record only, decision 3): owner-authorized full copies

The org `assignment_action` (`organization.rb:2623`), eval reset (`subscription.rb:674`), and a
user PUT with `copy` and no `shallow` (spec `user_spec.rb:5546`) copy with `auth_user = board.user`,
so a member can receive copies of private boards they could never view (third-party boards shared
with the manager; a public org board's private sub-boards). Not changed by this fix. Recorded here
for a later decision.

## Diagnosis

1. **Wrong field name.** Client sends `home_board.swap_library`; server reads `symbol_library`
   (a1, a4).
2. **Shallow clone cannot swap** (a6-a8), and a shallow-clone home blocks a re-pick (a9). Start
   codes always request shallow (`organization.rb:2140-2142`), so they hit the same wall.

## Final design

### Server

**`User#copy_to_home_board`** (`app/models/user.rb:4247-4309`), three-way branch on the request:

- `shallow` and a default library: unchanged shallow clone.
- `shallow` and a non-default library (new): a member-authorized full copy.
  1. Pre-check: if the original or any board in its live downstream set has
     `protected.vocabulary` and fails `copyable_if_authorized?(board.user)` (the predicate
     BoardCloner raises on, `board_cloner.rb:29-30`), take the shallow branch instead (decision
     4). Use the same downstream list BoardSetCopier copies (`selected_board_ids`,
     `board_set_copier.rb:224-233`), not the cached `downstream_board_ids`, which can be truncated.
  2. Private original: `share_with(self, true)` and refresh available boards, exactly as the
     shallow branch does at `user.rb:4276-4283` (extracted into one helper both branches call).
  3. `copy_for(self)` and `copy_board_links(..., auth_user: self, swap_library: library)`.
  4. Backstop: rescue the BoardCloner refusal, clear `Progress.set_error(nil)` so the class
     variable does not mark a later job, and fall back to the shallow clone. Any root copy made
     before the refusal is left (the pre-check makes this path rare; logged).
- not `shallow` (assignment action, eval reset, non-shallow PUT): unchanged (F1).
- The "already home" early return at `:4256` must not match a shallow-clone home when a
  non-default library is requested (a9).
- Write `preferences.home_board` with `update_settings_locked` (`user.rb:2407`) on the job path, so
  a job that ran for minutes does not overwrite settings saved meanwhile (ASSUMED needed: the
  existing start-code job has the same exposure today; not reproduced).

**`User#process_home_board`** (`user.rb:4328-4385`):

- Read `home_board['symbol_library'] || home_board['swap_library']` (old clients and offline-queued
  saves keep sending `swap_library`).
- When `copy` and `shallow` are set and the library is non-default, never copy inline:
  `@home_board_progress = Progress.schedule(self, :copy_to_home_board, args, board_updater.global_id,
  library, for_user: non_user_params['updater'])`. Arguments are normalized to
  `{'id', 'shallow' => true, 'locale', 'level'}` so a repeat pick schedules identical arguments and
  `Progress.schedule` hands back the running job (`progress.rb:116-128`) instead of a second one.
  `for_user` is the requester so they can poll it without widening `Progress`'s view permission
  (`progress.rb:16-28`). The preference is left as it was until the job writes it.
- Default library: unchanged (sync shallow clone).

**`Api::UsersController#update`** (`users_controller.rb:243-249`): add
`json['user']['home_board_progress'] = JsonApi::Progress.as_json(progress)` beside
`start_progress`. This one response key is the whole API change.

**Start codes** (`organization.rb:2140-2150`): no change needed. They already schedule
`copy_to_home_board` with `shallow` and the library, so the new branch gives them the full copy.
Recommended: pass `for_user: activate_for` (they have none today; legacy rows are world-readable,
`progress.rb:13-20`).

**No duplicate sets:**
- While the job runs: identical normalized arguments return the same Progress.
- After it finishes: the reuse checks at `user.rb:4253`/`:4261` match `swapped_library`; the
  client's `findExistingUserCopy` (`board-copy.js:178`) also reuses the copy before calling
  `copy_board`.
- Known gap: if the job dies mid-copy, or the swap finds no images and writes no
  `swapped_library` (archive #861), a re-pick mints a new set. Not addressed here.

### Client

**`editManager.copy_board`, org branch** (`edit_manager.js:2707-2745`):
- send `symbol_library` (keep `swap_library` for one release, harmless);
- clear `home_board_progress` on the record before `user.save()` (Ember Data keeps an attribute the
  next payload omits, so a stale job would otherwise be followed);
- after the save, if `home_board_progress` is present: `progress_tracker.track` it, call the
  existing `report_progress(event)` (feeds `on_progress`, so the copying window, set-as-home and the
  copy-progress drawer show the server's percent and sub-status unchanged); on finished,
  `user.reload()`, then the existing `stored_id` check and `findRecord`; on errored, reject with
  the existing copy-failed message.
- Without a job, the current path is unchanged.
- Correct the "unreachable" comment at `:2694-2706`.

**`models/user.js`**: `home_board_progress: attr('raw')` beside `start_progress` (:148).

**Picker** (`copy_or_reuse_as_home`): no change needed; it keeps its overlay for the job's
duration. Optional follow-up: pass `on_progress` so the overlay can show a percent.

### Files and functions the fix changes

- `app/models/user.rb`: `process_home_board`, `copy_to_home_board`, plus one extracted helper
  (share-private-original) and one predicate (full copy refused by protected vocabulary).
- `app/controllers/api/users_controller.rb`: `update` (one response key).
- `app/models/organization.rb`: `parse_activation_code` (optional `for_user:` only).
- `app/frontend/app/utils/edit_manager.js`: `copy_board`, org branch, plus the comment.
- `app/frontend/app/models/user.js`: one attribute.

## Risks

- **Supervisor picks for a communicator:** the job's `for_user` is the supervisor. Another
  supervisor picking the same board at the same time gets a separate job and a second set (rare).
- **Before the job ends**, the PUT response still carries the old home board. Every surface that
  reads `preferences.home_board` right after the save, other than the org branch, sees the old
  board until the reload. Only the org branch sends this request (fact c).
- **A full copy stops following the org's later edits to the board** (accepted with decision 2), and
  adds rows per member.
- **Logout during the job.** The job keeps running after a logout, and the reload/`findRecord`
  would run under the next session (the #1141 lesson, `board-copy.js:132-137`). The org branch is
  not cancellable today (`can_cancel_home_copy`), and this proposal keeps it so. Guard the reload
  with the same `owner_gone` check copy_board already uses (`edit_manager.js:2838`).
- **Offline:** an org pick saved offline replays later as a plain save (`utils/preference_save.js`)
  and gets its job then. The client is not waiting at that point, so the home board changes
  silently when the job ends.

## Red tests (uncommitted; revised to the final design)

RSpec, `spec/models/user_spec.rb`:

| Test | Line | Status now | Why red / role |
|---|---|---|---|
| R1 library reaches the copy (inline or job), client sends `swap_library` | 5576 | **RED** `[nil]` vs `['pcs']` | name mismatch |
| R5 non-default library is scheduled as a Progress job, not copied inline | 5593 | **RED** `copy_to_home_board` called inline | decision 1 |
| R2 shallow + non-default library: full copy, `swap_library`, `auth_user` = member | 5777 | **RED** shallow clone made | decision + B auth |
| R2b private org board: shared with member (view, downstream, no edit) before a member-authorized copy | 5802 | **RED** shallow clone made | B auth |
| R7 protected root: falls back to the shallow clone, no rows created | 5830 | passes (GUARD) | goes red under a naive full copy (probe: raises) |
| R7b protected sub-board: shallow fallback, no partial copies | 5845 | passes (GUARD) | goes red under a naive full copy (probe: raises, leaves 1 orphan) |
| R4 re-pick replaces a shallow-clone home with a swapped copy; clone stays in `replaced_roots` | 5865 | **RED** early return keeps the clone | a9, decision 5 |
| R3 default libraries keep the shallow clone (`'original'`, `'default'`, nil, `''`) | 5887 | passes (characterization) | unchanged behaviour |

Both describes: 31 examples, 5 failures (R1, R5, R2, R2b, R4); the 21 pre-existing examples
pass. Log `orglib-red2-rspec-user.log`.

`spec/models/organization_spec.rb` (`parse_activation_code`), each running the job the start code
actually scheduled, with its scheduled arguments:
- R6 "makes a full copy in the start code's symbol library" (:4262): **RED**, a shallow clone is
  made.
- R6c "keeps the shallow clone for a start code with no symbol library" (:4276): passes
  (characterization).
- 23 examples, 1 failure. Log `orglib-red2-rspec-org.log`.

`spec/controllers/api/users_controller_spec.rb` R8 "answers an org home board pick with a
non-default library with the copy job's progress" (:583): **RED**, `home_board_progress` is nil.
It also checks the job's method and `for_user`. Log `orglib-red2-rspec-controller.log`.

Ember, `app/frontend/tests/unit/utils/org-home-board-library-test.js` (new plain-QUnit file;
`edit_manager-test.js` untouched):
- E1 "the org branch sends the chosen library as symbol_library": **RED** (`undefined`).
- E2 "waits for the copy job, reports its progress, then resolves with the stored home board".
  The PUT answers with `home_board_progress` and no home board; the test asserts it is tracked,
  percent 40 reaches `on_progress`, the user is reloaded once, and the call resolves with the job's
  board. **RED**: rejects with "Failed to update user's home board".
- 2 tests, 2 fail. ESLint clean. Log `orglib-red2-ember.log` (Node 22 build in `orglib-dist`,
  `timingStrict=1`).

Logs are in
`/private/tmp/claude-501/-Users-traciday-Documents-GitHub-lingolinq-LingoLinq-AAC/c338a6be-4936-4879-8fc0-20b750356ee0/scratchpad/`.

Mutations that must turn them red after the fix:
- R1: drop the `swap_library` fallback.
- R5/R8: copy inline again.
- R2/R2b: pass `auth_user: updater`, or skip the share.
- R4: restore the `:4256` early return.
- R7/R7b: remove the pre-check and the rescue.
- R6: restore the unconditional shallow branch.
- E1: send `swap_library` only.
- E2: drop the `home_board_progress` branch.

## Environment notes

- `npm ci` in a fresh worktree fails on Node 22 (`sqlite3@4.2.0` via `indexeddbshim`, no
  prebuilt binary). `npm ci --ignore-scripts` then `npx patch-package` installs; the test build
  does not need sqlite3.
- RSpec in a worktree without `.env`: `bundle exec dotenv -f ../LingoLinq-AAC/.env rspec ...` with
  `REDIS_NAMESPACE_SUFFIX=-orglib-test`.

## Review round 2 (adversarial review, verified by the coordinator) and Traci's decisions

Decisions:
- **H1.** Every account's `preferred_symbols` defaults to `opensymbols` (`user.rb` preference
  defaults, `'preferred_symbols' => 'opensymbols'`, filled on save). Default libraries are therefore
  nil, `''`, `original`, `default` AND `opensymbols`: the linked shallow clone. Only a deliberately
  chosen other library makes a full copy.
- **H2.** No `for_user:` on start-code jobs (the poller during signup is not signed in;
  `progress.rb` view permission). `for_user:` on the member PUT job stays.
- **H3.** A start code with a library must not hold signup. The full copy runs in the background
  after the account exists, sets the home board when done, and a copy failure never looks like a
  failed signup. No library: exactly as today.

Fixed in this change: M1 (entitlement), M2 (dead job), M3 (client resolves only on a real change),
M4 (user-owned start codes), M5 (real-copier tests), and the Lows (narrow rescue, pre-check uses
the copier's view rule, locked writes on the job path, new branch inside the updater-gated branch).

### What was implemented

Server:
- `app/models/user.rb`
  - `DEFAULT_HOME_LIBRARIES`, `HOME_COPY_JOB_STALE_AFTER` (30 min).
  - `home_copy_library(lib)`: nil for the defaults (H1). pcs/symbolstix need PURCHASED extras,
    lessonpix purchased extras or own LessonPix credentials (M1).
    **Deviation from the brief, for Traci:** the brief said "unless swap_images would be allowed".
    swap_images also allows TRIAL extras (`subscription.rb` subscription_hash sets
    `extras_enabled` for `grace_trial_period`), and every new account in a spec is trialing (probe
    2026-12-07: `extras=true grace=true state=:trialing_communicator`). Counting trial extras would
    give trial accounts a permanent premium copy, and it would change the existing spec
    `users_controller_spec.rb` "should update user settings when start code is provided" (symbolstix
    start code, expects the shallow clone), which Rule 0.14 does not let me edit. Purchased-only keeps
    that spec green; the shallow clone's symbols follow current entitlement at render time.
    **Traci confirmed (2026-12-07):** trial users stay linked until they buy extras; only purchased
    extras count.
  - `process_home_board`: reads `symbol_library || swap_library`; inside the updater-gated branch,
    with `copy` + `shallow` + a kept library + a saved account (`self.id`), schedules
    `copy_to_home_board` with normalized args `{'id','shallow','background',locale,level}`,
    `for_user: updater`, `stale_after: HOME_COPY_JOB_STALE_AFTER`, and keeps it in
    `@home_board_progress`. Otherwise unchanged (inline, or Progress when `async`).
  - `copy_to_home_board`: three-way branch (shallow + default = unchanged shallow clone; shallow +
    kept library = `copy_home_board_as_self`; not shallow = unchanged owner-authorized copy, F1). The
    "already home" early return no longer matches a shallow-clone home when a library is to be kept.
  - `store_home_board_pref`: with `background`, writes on a locked fresh row
    (`update_settings_locked`), and with `only_if_unset` leaves a home board set meanwhile alone;
    otherwise the old whole-object save (sync callers hold unsaved edits).
  - `share_home_original(original, background, fresh_links:)`: the shallow branch's share, extracted;
    the `available_private_board_ids` save is locked on the job path. `fresh_links: true` (copy-as-self
    only) takes the row's current `updated_at` before `update_available_boards`, because
    `UserLink.links_for` is keyed on `updated_at` (`user_link.rb:107`) and the job's copy was loaded
    before the share touched the row. Without it the member could not view the shared sub-boards and
    M5's first example failed (probe log `orglib-probe-m5.log`).
  - `shallow_home_clone(original, background, shared:)`: the old shallow branch body.
  - `copy_home_board_as_self(original, library, background)`: share, pre-check
    (`protected_copy_refused?` over the root and `BoardSetCopier#planned_boards`), `copy_for(self)`,
    `copy_board_links(auth_user: self, ...)`. Rescues only `BoardCloner::CopyRefused`, clears
    `Progress.set_error(nil)` and restores PaperTrail whodunnit, falls back to the shallow clone.
- `app/cloners/board_cloner.rb`: `BoardCloner::CopyRefused < RuntimeError`, same message (existing
  specs match the message).
- `app/services/board_set_copier.rb`: public read-only `planned_boards` (the copier's own list and
  view rule).
- `app/models/progress.rb`: `schedule(..., stale_after: nil)`; default behaviour unchanged.
- `app/controllers/api/users_controller.rb#update`: `json['user']['home_board_progress']`.
- `app/models/organization.rb#parse_activation_code`: with a kept library, schedules the copy with
  `background` + `only_if_unset`, no `for_user`, records it in `SignupCopies` (so
  `pending_signup_copies` lists it and the picker waits for it), and returns it as
  `:home_board_progress`, not `:progress`, so signup (which tracks `start_progress`) does not wait (H3).
  A user-owned code passes no library unless its owner may hand the board out (public, or `share`)
  (M4). No library: unchanged.

Client:
- `app/frontend/app/utils/org_home_copy.js` (new): `finish_org_home_copy` follows
  `home_board_progress`, reports through copy_board's `report_progress`, resolves only when the job
  result is true and the reloaded home board id changed (M3), rejects with the existing
  `user_home_failed` message on error, no-op or a 15-minute timeout and untracks (M2), and skips the
  reload once the owning app is gone.
- `app/frontend/app/utils/edit_manager.js`: org branch sends `symbol_library` (and `swap_library`),
  clears `home_board_progress` before the save, calls `finish_org_home_copy`; the wrong "unreachable"
  comment is corrected. Net zero lines above the `.eslint-todo` anchors at 2838 and 2909; the import is
  appended at the end of the file. `npm run lint:js:ci`: `new=0` (log `orglib-lint-js-ci.log`).
- `app/frontend/app/models/user.js`: `home_board_progress: attr('raw')` on the existing
  `start_progress` line (the anchor at line 194 does not move).

Signup drawer: not feasible in this change. Signup ends with `session.override`, which reloads the
page (`services/session.js` override -> `reload('/')`), so a client-side tracker started at signup
cannot survive; showing the job in the copy-progress drawer needs a boot-time watcher over
`pending_signup_copies`, a new surface. Recorded as a follow-up.

### Findings recorded (not changed here)

| Finding | Occurrence | Recurrence |
|---|---|---|
| F1: owner-authorized full copies (org `assignment_action`, eval reset, non-shallow user PUT) can copy private boards the member could never view | occasional: needs a private board linked from an org home board that the owner can see and the member cannot; districts reuse boards across staff | likely: three paths share `copy_to_home_board`'s non-shallow branch and nothing stops a new caller using it |
| F2: a user-owned start code needs only VIEW access to its board, and the shallow path then deep-shares it (as the board owner) with everyone redeeming the code, so view access to a third party's private board can be handed out | rare: needs a supervisor with view-only access to someone else's private board who makes a start code for it | occasional: the check lives in `activation_code` only; M4 closes it for full copies, not for the shallow share |
| F3: the job does not re-check org membership when it runs (window = queue delay) | rare: membership must be removed in the seconds to minutes between pick and job | rare: one call site |
| F4: `process_home_board` checks the UPDATER's orgs, not the member's (`user.rb` `attached_orgs(non_user_params['updater'])`) | occasional: a supervisor in the org picking for a communicator outside it | occasional: existing code, own follow-up |
| F5: a job that dies mid-copy, or a swap that records no `swapped_library`, leaves a set a re-pick does not reuse | rare: worker crash, or a board with no swappable images | occasional: `swapped_library` is the only idempotency key (archive #861) |
| F6: the copy-refused backstop leaves boards copied before the refusal | rare: the pre-check catches the cases the copier would reach | rare |
| F7: a protected board is never public (probe), so a protected sub-board the member cannot view is skipped by a member-authorized copy and stays linked to the original, as in the shallow clone | rare | rare |

## Red tests, round 3 (logs `orglib-red3-*.log`)

All new tests below were run against the unfixed code and failed for the intended reason, or are
labelled GUARD/CHARACTERIZATION (pass before the fix; the GUARDs are for mutation checks).
- `user_spec.rb`, process_home_board + copy_to_home_board: 44 examples, 10 failures. Red: R1 (`[nil]`), R5
  (inline call), M1 pcs-with-purchased-extras (inline call, full copy not made), R2, R2b, R4, M1
  copy_to_home_board, M5 x2 (shallow clone made), only_if_unset (home replaced). M5's setup first
  failed on a view check, fixed by refreshing the sharer's available boards in the setup (log
  `orglib-red3-rspec-user-m5.log` shows the red after that fix).
- `organization_spec.rb` parse_activation_code: 28 examples, 4 failures (R6 full copy, H3 background,
  M4 own board, M4 third party: library still passed).
- `users_controller_spec.rb`: R8 (`home_board_progress` nil), H3 create (start_progress present).
- `progress_spec.rb`: stale_after (ArgumentError, the keyword did not exist).
- Ember `org-home-board-library-test.js`: 7 tests, 7 red.

Revised during implementation: R7b's premise was wrong (a protected board is never public, so the
member-authorized copier skips it and nothing raises); rewritten to a viewable protected sub-board of a
private org board. It is a GUARD (passes before and after the fix).

## Status after review round 2 (stopped under Rule #0 item 13)

Self-inflicted errors close together: R7b's wrong premise; E2 not isolated (it passed alone but failed
in a wider run, because `owner_gone` saw an earlier test's torn-down app state; fixed by giving the
test a live stand-in owner); then a botched re-run (the rebuild flag failed in zsh, so the old build was
re-tested). Work stopped there.

Verified:
- Targeted RSpec after the fix: user describes 44/44 after the R7b and M5 fixes (logs
  `orglib-green-rspec-user.log` 42/44 before them, `orglib-green-rspec-m5.log`,
  `orglib-green-rspec-r7b.log`); organization 28/28; controller 4/4; progress 6/6.
- Ember: the 7 new tests pass alone (`orglib-green-ember.log`); `editManager` 145 (144 pass, 1 skip),
  `register` 50/50, `signup` 10/10.
- `npm run lint:js:ci`: new=0.
- `git diff`: only additions in spec files.

NOT verified (next steps):
1. Rebuild and re-run the Ember `copy`, `home` and `index` filters with the E2 owner fix (the runs in
   `orglib-ember2-*.log` used the stale build). One unrelated-looking failure,
   `scanner: scanner next - should properly increment the element index`, needs a baseline.
2. The combined RSpec run (`orglib-full-rspec.log`, 2384 examples, 28 failures) has no baseline. The
   failures sampled are `WebMock::NetConnectNotAllowedError` for `opensymbols.org/api/v2/token` and
   `AuditEvent.count` mismatches. The likely cause is the environment: specs were run with the main
   checkout's `.env` (via `dotenv -f`), which supplies a real `OPENSYMBOLS_SECRET`, against the rule
   that specs not depend on the developer's environment. Re-run the same files with the same env on a
   baseline worktree at 0c67c55ee, and without that `.env`, before calling any of them a regression.
3. Mutation spot-checks (H1, M1, M3, M5, the start-code background path) and the GUARD tests (R7,
   R7b, M1 trial) against the fixed code.
4. Ember suites for set-as-home, copying-board, copy-progress and the register/index routes, by
   module name, after the rebuild.
5. Dual review before a PR (this touches access to other users' boards).

## Verification run (2026-12-07)

Closes NOT-verified items 1 to 4 above. Logs `orgver-*.log` in the scratchpad named above. No app or
test code changed in this run; every mutation was applied from a backup outside the repo, run, and
restored (`cmp` identical each time); `git diff --stat` is unchanged (12 files, +723/-70).

Environment: no `.env` loaded wholesale. A loader exported only DB_USER, DB_PASSWORD, REDIS_URL,
SECURE_ENCRYPTION_KEY, SECURE_NONCE_KEY, COOKIE_KEY, OBJC_DISABLE_INITIALIZE_FORK_SAFETY and
DEFAULT_HOST (no OPENSYMBOLS_SECRET, AWS, GEMINI or USER_KEY); `REDIS_NAMESPACE_SUFFIX=-orgver-test`,
`TZ=UTC`. With that environment the `opensymbols.org` WebMock failures of `orglib-full-rspec.log` are
gone: they came from the `.env` secret, not from the fix.

**RSpec** (user, organization, api/users_controller, progress, api/boards_controller,
board_set_copier, relinking, processable, sharing, signup_copies, subscription, board):
- fix: 2384 examples, 12 failures, 12 pending (`orgver-rspec-fix.log`, `.json`).
- baseline 0c67c55ee (`LingoLinq-AAC-investigate`), same files and environment, run after the fix
  run, not beside it: 2348 examples, 12 failures, 12 pending (`orgver-rspec-base.log`, `.json`).
- Failing example ids, descriptions and messages identical in both (diffed). All 12 are AuditEvent
  count noise from 15 leftover test-DB rows (`expected: 0 got: 15`, `expected: 1 got: 16`; 8
  `add_premium_voice`, 3 `track_protected_source`, 1 subscription `purchase_extras`). No rows deleted.
  No failure is absent from the baseline: no candidate regression.

**Ember** (fresh build `orgver-dist`, 15:55; baseline build `orgver-base-dist` from a throwaway
worktree at 0c67c55ee, since removed), `timingStrict=1`:
- org home board (new file) 7/7; editManager 145 (144 pass, 1 skip); board-copy 10/10; set-as-home
  13/13; copying-board 12/12; copy-progress 9/9; copy-progress-drawer 2/2; register 50/50; signup
  10/10; home 358/358; copy 338 (337 pass, 1 skip); index 125 (124 pass, 1 fail).
- The index failure is `scanner: scanner next - should properly increment the element index`; it
  fails the same way on the baseline build (index 125, 124 pass, 1 fail). Baseline noise.
- Baseline copy: 331 (330 pass, 1 skip); the +7 are the new tests.
- No `[late-read]`, `[leak-check]` or `[queued-fetch]` lines in any run. `[owner-gone]` appears 11
  times in the copy filter, all charged to `Unit | Route | user/board-detail device copy` tests, and
  exactly 11 times in the baseline copy run: pre-existing.

**Mutations** (one at a time):
| Mutation | Result |
|---|---|
| H1: drop `'opensymbols'` from `DEFAULT_HOME_LIBRARIES` | RED: 3/3 opensymbols characterizations (process_home_board, copy_to_home_board, start code) (`orgver-mut-h1.log`) |
| M1: `home_copy_library` returns the library without the entitlement check | RED: trial-extras pcs (process_home_board), copy_to_home_board `"pcs"` shallow, and the pre-existing users_controller "should update user settings when start code is provided" (`orgver-mut-m1.log`) |
| M3: client resolves on any stored id (`if(stored)`) | RED: "a finished true job that left the home board unchanged rejects"; 6 others pass (mutant build `orgver-mut-dist`, `orgver-ember-mut-m3-org_home_board_.log`) |
| M5: no `fresh_links: true` on the copy-as-member share | RED: "copies the manager's private sub-boards ... (real copier)"; the third-party negative example stays green, as expected (`orgver-mut-m5.log`) |
| Start code returns `:progress` again | RED: organization "runs a start code's full copy in the background ..." and controller "does not make signup wait ..." (`orgver-mut-startcode.log`) |
| GUARD: skip the protected-vocabulary pre-check only | R7b RED (1 partial board copy left, `expected: 0 got: 1`); **R7 stays green**: the `CopyRefused` rescue backstop catches a protected ROOT before anything is copied, so R7 does not guard the pre-check alone (`orgver-mut-r7pre.log`) |
| GUARD: skip the pre-check AND narrow the rescue | R7 and R7b both RED (R7 raises `BoardCloner::CopyRefused`) (`orgver-mut-r7both.log`) |

**Lint/syntax:** `npm run lint:js:ci` new=0 (`orgver-lint-js-ci.log`); `ruby -c` OK on the 6 changed
app files and 4 changed spec files (`orgver-ruby-c.log`). Pre-existing spec files: `git diff` shows
only additions.

Not run here: the full RSpec and full Ember suites. Dual review: see the next section.

## Dual review (round 1)

Both passes reviewed the working tree:

`REVIEWED=working tree vs origin/develop (08317f4bf3efe815769700383f575902e04efea4), HEAD 0c67c55eed5c0546c2969a8652eb8f962a698dfd, in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-org-library`

- `/review-pr` (senior dev): approve with follow-ups.
- `/adversary-review` (red team): ship with follow-ups. No data-access hole; nothing blocking.

The coordinator checked these findings against the code. The 7 below are fixed. Each new test was red
before its fix, green after it, and red again with the fix reverted. Every revert was applied from a
backup outside the repo and restored byte-identical (`cmp`).

| # | Finding | Fix | Tests (red before; red again with the fix reverted) |
|---|---|---|---|
| 1 | Medium, both passes: the member-PUT copy job overwrote a home board chosen while it ran | `process_home_board` records the home board the pick replaces as `only_if_home` in the job arguments (a repeat pick still matches the running job); `store_home_board_pref` leaves the preference alone, and the job returns false, unless the locked fresh row still holds that id | `user_spec` "keeps a home board chosen while the member-PUT copy job ran" (job run through `Progress.perform_action` with its stored arguments). CHARACTERIZATION companion: "stores the member-PUT job's copy when the home board did not change while it ran" |
| 2 | Low, both passes: regression from this change. A shallow pick with a default library passed the raw library (usually `opensymbols`), so the reuse checks stopped matching an existing unswapped copy | A shallow pick that is not a full copy passes no library (as before: the org branch's library never arrived); non-shallow paths unchanged | "reuses the member's existing unswapped copy for a default-library org pick" (red: a shallow clone was made); guard "still passes the library to a non-shallow home board copy" |
| 3 | Low, both passes: re-picking the board that is already the right home reported "Failed to update user's home board" | `org_home_copy.js` resolves whenever the job result is `true`, even if the id did not change; false and nil still reject | **Spec changed, so a test from this session was revised:** "a finished true job that left the home board unchanged rejects" became "... resolves with that home board". Added "a finished job whose result is false rejects"; the existing nil-result test is kept |
| 4 | Low, senior pass: a trialing member's own LessonPix account was ignored | `home_copy_library`: LessonPix with purchased extras OR the member's own LessonPix `UserIntegration` (new `own_lessonpix_account?`, read directly rather than through `Uploader.lessonpix_credentials`, which returns the platform account when extras are enabled) | "keeps lessonpix for a trialing member with their own LessonPix account" (red); guards: trial without an account gets nil; purchased extras keep it |
| 5 | Medium, senior pass, PLAUSIBLE: a picker pick after the 60 s signup wait could duplicate a start code's full copy, which can take minutes | `SignupCopies.pending_home_copies` (the pending entries whose job is `copy_to_home_board`, which only start-code full copies record; `UserBoardProvisioner` records `copy_board_to_library`). Sent as `pending_signup_home_copies` next to `pending_signup_copies`, to the same audience. Ember: a `user` attribute; `board-copy.js` `signup_copy_timeout` waits `HOME_COPY_TIMEOUT_MS` (15 min) for those and 60 s for the rest. An older server sends no list, so the client keeps 60 s | `signup_copies_spec` `.pending_home_copies` x3, `json_api/user_spec` x2 (sent; not sent to others), Ember "a start-code full copy gets the home-copy timeout ..." and "wait_for_signup_copy arms its timer with the home-copy timeout ...". Reverts: the server filter, the JSON line and the client wiring each turned their own test red |
| 6 | Low, adversary pass: PaperTrail recorded the member as the author of copies someone else requested | The member-PUT job records `requested_by` (the updater). `copy_home_board_as_self` passes it as `user_for_paper_trail` and keeps `auth_user: self` and `copier_id: self`. Defaults to the member (start codes) | "records who requested a member-PUT copy in the job's arguments", "attributes the copy to the requester in PaperTrail while copying as the member" (both red); guard "... to the member when no requester is named" |
| 7 | Low, adversary pass: the `owner_gone` comment in `org_home_copy.js` said "logout" | Comment corrected: it detects app teardown (`live_service.js`) | comment only |

Server and client files changed in this round: `app/models/user.rb`, `lib/signup_copies.rb`,
`lib/json_api/user.rb`, `app/frontend/app/utils/org_home_copy.js`, `app/frontend/app/utils/board-copy.js`,
`app/frontend/app/models/user.js` (the attribute goes on the existing `pending_signup_copies` line, so the
`.eslint-todo` anchors do not move). Tests were added to `spec/models/user_spec.rb` (new describe "org home
board pick, dual review round 1"), `spec/lib/signup_copies_spec.rb`, `spec/lib/json_api/user_spec.rb` and
the session's Ember file. `git diff` on the tracked spec files shows only additions.

Behaviour notes: in the board picker, the "Preparing your Board" overlay can now wait up to 15 minutes
for a start code's full copy. **Corrected after review round 2:** there is no Cancel on that wait for an
org board. The picker's "Pick this Board" passes no `isCancelled` (`board-preview-overlay.js:370`), and the
Boards dialog turns cancelling off for org board keys (`can_cancel_home_copy`, `board-copy.js`). Two more
callers now wait up to 15 minutes for a start code's full home copy, because they pass no timeout:
`sidebar-editor.js:425` and `assign-vocal-flair-home.js:117`. An unsaved account with a premium library
on a shallow pick now gets the shallow clone, as it did before this change.

Verification (logs `orgr1-*.log` and `orgver-ember-r1-*`, `orgver-mut-r1-*` in the scratchpad):
- RSpec, the same 12 files as the verification run, same safe env: 2397 examples, 12 failures, 12
  pending (`orgver-rspec-fix-r1.log`). The failure descriptions and messages match the 0c67c55ee
  baseline exactly (the AuditEvent leftover-row noise). `signup_copies_spec` + `json_api/user_spec`:
  100 examples, 0 failures (`orgr1-f5-green.log`).
- Ember (fresh build `orgr1-dist`, `timingStrict=1`): org home board 10/10; editManager 145 (144, 1
  skip); board-copy 10/10; set-as-home 13/13; copying-board 12/12; copy-progress 9/9;
  copy-progress-drawer 2/2; register 50/50; signup 11/11; home 361/361; copy 341 (340, 1 skip); signup
  copy 6/6; index 125 (124 pass, 1 fail: the baseline scanner test). No late-read, leak-check or
  queued-fetch lines. 11 owner-gone lines in the copy filter, the same 11 as the baseline.
- `npm run lint:js:ci` new=0 (`orgr1-lint-js-ci.log`; the first run flagged `qunit/require-expect` in
  a new test, fixed with `assert.expect(2)`). `ruby -c` OK (`orgr1-ruby-c.log`).

### Recorded only (not changed)

| Finding | Source | Occurrence | Recurrence |
|---|---|---|---|
| Duplicate copies: a re-pick after `stale_after` (30 min) while a slow job still runs, or two supervisors picking the same board for one communicator (separate `for_user`, so separate jobs) | both | occasional | occasional |
| Partial copies when the copy fails with an error other than `CopyRefused`; a retry then adds more orphans (PLAUSIBLE) | adversary | rare | occasional |
| No cancel for long org home-board copies (the org branch cannot be cancelled, `can_cancel_home_copy`; the job can now take minutes) | senior | occasional | likely |
| `protected_copy_refused?` reloads `board.user(true)` once per planned board (N+1). A latency cost on large sets, not a correctness problem | senior | (latency) | (latency) |

## Review round 3 (adversary, on the round-1 fixes)

Run at Traci's standing instruction that review rounds continue as long as warranted. The reason: the
round-1 fixes, including a new JSON field (`pending_signup_home_copies`), had not been reviewed. PII preflight
exit 0. `REVIEWED=working tree vs origin/develop (08317f4bf3efe815769700383f575902e04efea4), HEAD 0c67c55eed5c0546c2969a8652eb8f962a698dfd, in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-org-library`.
Verdict: ship with follow-ups, nothing blocking.

Confirmed clean:
- `pending_signup_home_copies` goes to the same audience as `pending_signup_copies` (the `supervise` block,
  `json_api/user.rb:53-57`) and carries a subset of its keys.
- `only_if_home` neither blocks a legitimate write nor lets a stale one through.
- A true result resolves, and false, nil and errors reject.
- `requested_by` is built on the server and can't be set from a client PUT.
- `own_lessonpix_account?` matches `Uploader`.
- No pre-existing test line was edited.

| Finding | Occurrence | Recurrence | Action |
|---|---|---|---|
| The log claimed Cancel releases the 15-minute wait; it doesn't for org boards. The sidebar and starter-board callers also wait 15 minutes. | rare (backlogged queue + start-code full copy + same-board pick) | occasional (whenever Resque is under pressure) | Log corrected above. Slow but correct (the long wait is what prevents a second copy), so not changed; a picker cancel or a shorter sidebar timeout is a follow-up. |
| `SignupCopies.unfinished` is read twice per supervised-user render (`json_api/user.rb:54-56`) | likely | likely | Small latency cost; record. |
| Picking a public org board that is already your home board (set directly, not copied) with a library you may keep resolves without applying the library | rare | rare | Same as before this PR; record. |

## PR #1503 dual review

`REVIEWED=PR lingolinq/LingoLinq-AAC#1503 at b0c19716833e519342e3cd5e271de47fc8baed1c`

- Senior dev: approve with follow-ups. Adversary: ship with follow-ups. Nothing blocking.

### Not fixed, by decision: judging whether a copy job is dead

| Finding | Source | Occurrence | Recurrence |
|---|---|---|---|
| (a) A start-code full copy whose job is truly lost never finishes, so it stays listed in `SignupCopies` (`finished_at` nil, `signup_copies.rb:52`) for up to 6 h (`:11`). Every board-picker pick of that board waits up to 15 min (`signup_copy_timeout`), then starts a new job. Verified premise correction: a deploy does not lose the job. The worker runs with `TERM_CHILD=1` (`bin/docker-worker-entrypoint:13`), and boy_band rescues `Resque::TermException` and re-enqueues (`boy_band.rb:169-170`), so a lost job needs a SIGKILL or OOM mid-copy | adversary, Medium | rare | occasional |
| (b) `Progress.schedule(stale_after:)` measures from `created_at` (`progress.rb:125`), so a live but slow job (a queue backed up over 30 min) counts as dead. A re-pick after the client's 15-minute timeout starts a second full copy, which then fails `only_if_home`, leaves an orphan board set and shows "Failed to update user's home board" | senior, Low | rare | occasional |

Impact on the person: (a) up to 15 minutes of "Preparing your Board" with no cancel, then a working
copy; (b) a correct home board, plus a false failure message and an extra board set in My Boards. No data
is lost in either case.

**Decision (Traci, 2026-12-07): not built.** Both are rare. The fix touches the shared
`Progress.update_current_progress` and the `Board#swap_images` hotspot. Its adversarial design review found the
first design would have made deploys worse.

A heartbeat design was drafted: a once-a-minute "alive" write while a job runs, and the alive rule used in
both checks. Red tests were written for it. Its adversarial review (the impact on every board-copy path
was traced) found:
- The heartbeat itself is safe for every copy path. Nothing else writes a Progress row during a job, and
  the cost is at most one extra save a minute.
- All the risk is in the alive rule, which only this PR's org pick and start-code paths would use:
  - M1: a job re-queued by a deploy keeps `started_at` and an old `updated_at`, so the rule would call it
    dead. That is worse than today's rule.
  - M2: a single slow board inside `swap_images` can pass the limit.
  - M3: the limit was undecided, and the tests didn't pin it.
- Verdict: "sound with changes":
  - reset a re-queued job to pending on `Resque::TermException`;
  - heartbeat per button as well as per board;
  - an alive limit of about 10 min, tested on both sides;
  - an explicit, non-raising touch;
  - stronger tests.

Verified while reviewing: `update_current_progress` saves only when the percent rises by more than 0.3
(`progress.rb:220-223`). A copy still writes once per board, through `update_minutes_estimate`
(`progress.rb:191-198`). `swap_images` reports no progress.

**Revisit if** queue waits over 30 minutes appear, or someone reports an extra board set together with
"Failed to update user's home board" after picking an org board. Build then with the corrected design
above. The drafted red tests were removed from this branch (they fail without the fix) and saved outside
the repo as `heartbeat-red-tests.patch` in the session scratchpad, which is temporary; the design and the
test names here are the durable record:
- `progress_spec.rb`, schedule:
  - "reuses a started job created long ago that wrote recently"
  - "reuses a queued job past stale_after within the pending window"
- `progress_spec.rb`: a "heartbeat" describe with 4 examples.
- `signup_copies_spec.rb`:
  - "leaves out a started home copy that has not written for longer than the stale limit"
  - two characterization tests: a recently-written home copy stays listed, and a library copy keeps
    the 6 h record.
- `board_spec.rb`: "sends a Progress heartbeat for each board it visits".

If built, the review's missing cases should be added too:
- a re-queued job is not dead;
- an unstarted job older than 1 h is dead;
- the exact limit, tested on both sides.

This PR's test at `progress_spec.rb:144` would also need to age `updated_at`.

### Recorded only

| Finding | Source | Occurrence | Recurrence |
|---|---|---|---|
| Two requesters re-picking the same board at once get two copies, and the second sees "Failed to update user's home board". Cause: `Progress.schedule` already separates jobs by `for_user` (`progress.rb:120-122`, "each user gets their own result hash"), so two different requesters always get separate jobs. `requested_by` is not the cause (coordinator's correction) | both | rare | rare |
| The start-code job re-deciding at run time can save a stale user row in a window of a few seconds (PLAUSIBLE) | review | rare | rare |
| Trial accounts are offered PCS and other premium libraries in the org pick, but get the linked board with no message. This is Traci's decision; a notice is a follow-up | review | occasional | likely |
| `before_home_id` is passed to `finish_org_home_copy` but no longer used | review | nit | nit |
