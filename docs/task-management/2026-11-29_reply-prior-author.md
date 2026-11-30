# Reply shows the earlier message's real author (#1368 follow-up)

Branch `traci/fix/reply-prior-author` from develop a85fdfb33. Found by the red-team review of the merged #1368
(03a5dacf8): #1368 fixed the `priot_contact` typo in `lib/json_api/alert.rb`, which made `prior_author` reach the
inbox, and `components/inbox.hbs:83` now prints its name. That name is wrong whenever the person replying is not
the person who wrote the earlier message. #1368 is on develop and staging, not on main (checked 2026-11-29), so
production has not shown it.

Learnings consulted: `LEARNINGS.md` and `learnings-archive/` searched for find_reply, prior_contact, "in reply",
attribution. Nothing applies.

## Fact sheet

**(a) Where the value is READ.**
- Inbox: `lib/json_api/alert.rb:17-18` emits `prior_author` from the saved `note.prior_contact`;
  `app/frontend/app/components/inbox.hbs:83` prints `prior_author.name`. CONFIRMED.
- Log page: `lib/json_api/log.rb:68-69` maps `note.prior_contact`; `app/frontend/app/templates/user/log.hbs:380`
  prints it. CONFIRMED.
- Reply email: `app/mailers/user_mailer.rb:275` calls `LogSession.find_reply(reply_id, @user, @recipient)`;
  `app/views/user_mailer/utterance_share.{text,html}.erb:5-7` print `@prior[:contact]['name']`. CONFIRMED.
- Reply page: `lib/json_api/utterance.rb:29-32` calls `find_reply(..., nil, utterance.user)` and shows
  `prior.author`. CONFIRMED. Sender is nil here, so it already resolves to the prior author.

**(b) Every shape, and its writer.**
- `LogSession.find_reply` (`app/models/log_session.rb:1207-1230`) builds the contact:
  1. `prior_note.data['author_contact']` when present. Written only for a note sent by a supervisor's contact
     (`log_session.rb:1771`, from `LogSession.message`'s `contact`). Correct already: it is the prior author.
  2. Otherwise `{id, name, image_url}` of `sender`. `sender` is the caller's argument when given
     (`:1212-1213` only fill it when nil). CONFIRMED wrong whenever sender is not the prior author:
     - `utterances_controller.rb:95-103` (reply to a shared sentence): sender = the sharer replying; the prior
       record is the communicator's Utterance. Red: "names the earlier message's author, not the person replying".
     - `user_mailer.rb:275` (communicator shares a sentence as a reply to a note): sender = the communicator; the
       prior record is a supervisor's note. Red: mailer example, email read "in reply to test-student".
- Utterances never carry `author_contact` (`git grep author_contact` finds none in utterance.rb,
  utterances_controller.rb or json_api/utterance.rb). CONFIRMED, so case 2 always applies to them.
- A note does NOT always have an author. `log_session.rb:364` aborts a save without `author_id`, but erasing a
  user runs `update_columns(author_id: nil)` on their notes (`lib/flusher.rb:493-494`). CONFIRMED (corrected after the
  proposal review; the first version of this sheet said the opposite).
- Client-sent `note.prior_contact` (`controllers/record-note.js:146`, `components/record-note.js:182`) is saved as
  sent (`log_session.rb:1869-1871` maps only the avatar). Its source `prior.contact` was not traced (log JSON puts
  the contact under `author.contact`, `json_api/log.rb:40-41`). Not load-bearing for this fix; out of scope.

**(c) Cross-file claims.**
- `find_reply`'s permission gate (`:1215`, prior record's user must be sender or recipient) needs the caller's
  `sender` and stays as it is. CONFIRMED by reading.
- Existing specs: `log_session_spec.rb:1630-1635` passes a sender that is not the author but asserts only
  non-nil; `:1646-1680` pass nil sender; `user_mailer_spec.rb:876` uses one person as sharer and author and asserts
  no name. None asserts the wrong name, so none changes. CONFIRMED.

## Red tests (written first, run against develop a85fdfb33)

- `log_session_spec.rb` "names the earlier message's author, not the person replying": FAIL, got the replier.
- `log_session_spec.rb` "saves the earlier author on a reply to a shared sentence" (through `LogSession.message`,
  the saved `note.prior_contact`): FAIL, got the replier.
- `user_mailer_spec.rb` "names the earlier message's author when the sharer replies to someone else's note": FAIL,
  the email said "in reply to test-student" above the supervisor's note.
- Coverage the #1368 review asked for (pass today; falsified by mutation below):
  `json_api/utterance_spec.rb` reply-page prior author with the absolute avatar address;
  `json_api/board_version_spec.rb` "Unknown User" image (one added assertion in the existing example).

## Proposal

**Diagnosis.** `find_reply`'s fallback contact uses `sender`, which is the earlier author only when the caller
passed nil. Two callers pass the person replying (`log_session.rb:1269` via `utterances_controller.rb:95`, and
`user_mailer.rb:275`).

**Option A (proposed).** Build the fallback from the prior record's own author: `prior_note.author` for a
LogSession note, `prior_note.user` for an Utterance. Keep `sender` for the permission gate only.
- Fixes new replies in the inbox and log page, and reply emails, through the one function.
- Unchanged: `author_contact` replies, the reply page (sender nil already gives the same person), the gate.

**Option B (rejected).** A plus correcting old saved replies when they are read, by looking the author up from
`prior_record_code`. Wrong names saved before the fix exist on dev and staging (test data); production has no real
users yet. An extra lookup per alert and more code for no real user.

**Simplest alternative considered:** pass `nil` as sender from the two callers. Rejected: the gate at `:1215`
needs the sender, and a nil sender would let any record id be quoted.

**Risks.** `name` stays `user_name`, as today; the log JSON uses `display_name` for authors, so the two can differ.
Kept out of scope (a change in what every reply shows). Old saved replies keep the wrong name (Option B).

**Unresolved.** None found. Where `prior.contact` comes from on the client is untraced (out of scope above).

**Mutation that must turn the tests red:** restore `sender` in the fallback. For the coverage tests: drop
`DefaultAvatar.contact` at `json_api/utterance.rb:32`; replace `DefaultAvatar.url(0)` at
`json_api/board_version.rb:94` with `DefaultAvatar.path(0)`.

## Proposal review (adversary, a85fdfb33): proceed with changes. Each finding checked here.

- Medium, CONFIRMED (`lib/flusher.rb:493-494`): erased authors leave `author_id` nil, so Option A as written would
  raise on `nil.global_id`. Fixed: no contact when the author is gone. Spec "leaves the earlier author out when that
  account was erased". Fact sheet corrected above.
- Medium, CONFIRMED (`app/models/webhook.rb:205-207`): `find_record` returns any class from a client-sent record code.
  Fixed: only a LogSession note or an Utterance can be replied to. Spec with a UserBadge record code.
- Medium, CONFIRMED: every red spec had the earlier author as the recipient, so naming `recipient` passed. Added a
  three-person spec (note on C's log by A, C replies to C's other supervisor S2: expects A).
- Low, CONFIRMED path: naming the earlier author could show a third party's identity to someone who could not see
  the earlier note (a note on S's own log by T, quoted to C). Rule added (`reply_author_visible?`): name the author
  only when they are the sender or the recipient, or the recipient may read the earlier note's log (`'supervise'`,
  the permission `logs_controller.rb:51` uses; it includes the log owner, `user.rb:56`). Spec "leaves the earlier
  author out when the recipient could not see the earlier note". The quoted text itself is unchanged (pre-existing).
- Low, CONFIRMED, pre-existing: `utterances#reply` passes a bare utterance id (`utterances_controller.rb:102`);
  Utterance ids are protected (`utterance.rb:9`), LogSession ids are not, so `find_by_global_id` on LogSession ignored
  the nonce and could find a note with the same database id first. Fixed inside `find_reply` (skip the note lookup
  when the id has a nonce part) rather than in the controller, whose two specs pin the bare id
  (`utterances_controller_spec.rb:122,141`; changing them needs approval). Spec "finds the shared sentence, not a
  note with the same database id".

## Runs (8f7acb982)

- log_session, user_mailer, json_api utterance / board_version / alert / log, utterances controller, utterance
  model: 368 examples, 0 failures, 8 pending (all pre-existing `pending`).
- user_spec "default avatar on the app's own host" and "reply": 14 examples, 0 failures.

## Falsified (each mutation applied alone, restored from the commit)

| Mutation | New tests that fail |
|---|---|
| M1 fallback names `sender` (develop's behaviour) | 6 (both find_reply author specs, three-person, `.message`, hidden-third-party, mailer) |
| M2 fallback names `recipient` | 4 (three-person among them) |
| M3 no visibility rule | 1 (hidden third party) |
| M4 no erased-author guard | 0 at first: the erased-author spec's recipient could not see the log, so the visibility rule hid the author anyway. Spec changed to reply as the log's owner; then 1 (NoMethodError) |
| M5 no note/sentence restriction | 1 (UserBadge record code) |
| M6 no nonce skip | 1 (same-id note) |
| M7 reply page without `DefaultAvatar.contact` (`json_api/utterance.rb:32`) | 1 |
| M8 board version `DefaultAvatar.path(0)` (`json_api/board_version.rb:94`) | 1 |

Review tier: the visibility rule decides whether one user's identity is shown to another, which is on the
dual-review list ("access to another user's ... data"), so this PR gets `/review-pr` and `/adversary-review`.

## Second scope: the quoted text leaks (Traci chose to fix it here, 2026-11-29)

Final-diff review (adversary, 54d66da91), Medium, CONFIRMED and pre-existing: `find_reply` returns the earlier
note's text to any reader once the gate passes (prior record's user is the sender or the recipient). Path,
read here: a modeling-only supporter M (has 'model', not 'supervise': `user.rb:69,71`) calls utterances#share with
`sharer_id` = communicator C (`utterances_controller.rb:38-43` checks only 'model'), `user_id` = M (M is among C's
supervisor ids, `utterance.rb:100-105`) and `reply_id` = any note on C's log (LogSession ids are unprotected and
sequential). `deliver_to` -> `notify('utterance_shared')` -> `deliver_message` -> `UserMailer.utterance_share` ->
`find_reply(note, C, M)`: the gate passes (note.user == C == sender) and the email quotes the note.
`logs_controller.rb:27` would refuse M the same log. Outside email contacts get the same quote: the mailer never
asks who reads it.

Also from that review: the author-visibility rule tested the wrong person in two callers (the reply page passes no
sender, so sender becomes the author; the mailer's `@recipient` for a contact id `<gid>x<hash>` casts to the
contact's owner); a 'supervise' -> 'model' mutant survived; the reply page's `.slice` is safe only by accident.

### Facts: who reads each quote

- `LogSession.message` (inbox, log page; callers utterances#reply, share-to-supervisee `utterance.rb:119`,
  SMS-in `remote_target.rb:140-148`): the recipient, a User. The reply note is saved on the recipient's log.
- `UserMailer.utterance_share` (`user_mailer.rb:275`): the email's reader. `recipient_id` is a user's global id when
  `User#notify('utterance_shared')` delivers to a user (`user.rb:4854-4858` -> `utterance.rb:262`), a contact id
  `<gid>x<hash>` for a contact (`utterance.rb:214`), or absent for a typed-in address (`utterance.rb:202-204`).
- Public reply page (`json_api/utterance.rb:26-33`): whoever the sentence was shared with,
  `utterance.data['share_user_ids'][share_index]` (a user id or a contact id).

### Red tests (run on 54d66da91, each fails by quoting)

- log_session: "quotes nothing from a note the recipient could not read" (replaces this branch's own
  "leaves the earlier author out when the recipient could not see the earlier note", which asserted the leak);
  "still sends a reply whose earlier note the recipient could not read, without quoting it".
- user_mailer: "does not quote a note on the communicator's log to a modeling-only supporter"; "does not quote the
  earlier note to an outside email contact" (contact id and typed-in address). Positive control, passes today:
  "quotes the earlier note to another full supervisor of the communicator".
- json_api/utterance: "does not quote the earlier note on a reply page shared with an outside contact".

### Proposal

One rule in `find_reply`, applied to the whole quote (text and author): quote the earlier record only when the
reader wrote it or may read its log (`prior_note.user.allows?(reader, 'supervise')`, the check `logs_controller.rb`
makes; it includes the log's owner, `user.rb:56`). Otherwise return `{message: nil, contact: nil, record_code:}` so
the reply is still sent and threaded, without the quote. This replaces `reply_author_visible?`.

- New optional `reader` argument. Omitted: the recipient, else the sender (after the existing fills), which keeps
  `LogSession.message` and the existing `find_reply(x, nil, nil)` specs on their current meaning.
- Mailer: reader = the user named by a plain user id in `recipient_id`; nil for a contact id or no id.
- Reply page: reader = the user named by a plain user id in `share_user_ids[share_index]`; nil for a contact.
  `json['prior']` is set only when there is text; the author is nil-safe.
- Outside readers (contacts, typed-in addresses) get no quote: the option Traci chose ("1", which named this).

Alternatives:
- Return nil (refuse) when the reader may not read it. Rejected: `LogSession.message` returns false without a prior
  (`log_session.rb` `return false unless prior && prior[:record_code]`), so the reply itself would not be sent.
- Check in each caller. Rejected: three copies of one access rule.

Risks: a parent emailed through a contact no longer sees the earlier message quoted; the reply page link is a bearer
link, so "reader" is the intended recipient, not whoever opens it (unchanged exposure for permitted readers).
Unresolved: none found. Legacy-nonce utterance ids (no nonce part) still meet the note lookup first (Low,
pre-existing; no writer of 'legacy' in the repo).

Mutations that must turn tests red: drop the rule (quote always); 'supervise' -> 'model' (new modeling-only
mailer spec); reader = recipient in the mailer (contact-id case resolves to the owner); reply page reader = owner.

### Proposal review (adversary, 54d66da91 + uncommitted specs): proceed with changes. Checked here; Traci decided 2026-11-29.

- Medium, CONFIRMED: the reply page's reader (`share_user_ids[index]`) is chosen by the sharer, and the page is
  public (`utterances_controller.rb:4-14`, `utterance.rb:71`). Fixed: the page judges the signed-in viewer
  (`args[:permissions]`); not signed in, no quote.
- Medium, CONFIRMED: 'supervise' alone is weaker than the logs read rule (`logs_controller.rb:39-43`, `:200-205`:
  private logging and the logging cutoff). Fixed by moving the rule into `User#logs_readable_by?` and
  `LogSession#readable_by?`, used by `logs#show` and by reply quotes (Traci: "scope - yes"). Other logs actions keep
  their own copies of the same checks (not changed here).
- Medium, CONFIRMED: an outside contact would lose the quote of their own message. Traci: contacts should see their
  own earlier message. Fixed: exact match of the reader's contact id to the note's server-written
  `author_contact['id']`, in email only.
- `user_mailer_spec.rb:876` ("should include the previous message if defined") quoted a sentence to a typed-in
  address. Traci approved encoding the new behaviour: renamed "does not quote the previous message to a typed-in
  address", expects no quote. Her option B case is a new example: "quotes the previous sentence to a supervisor who
  may read the communicator's logs".

### Runs and mutations (b946954d4)

Related suites (log_session, user_mailer, json_api utterance / board_version / alert / log, utterances and logs
controllers, utterance and remote_target models): 501 examples, 0 failures, 8 pending (pre-existing). user_spec
reply / avatar / logging examples: 15, 0 failures.

| Mutation | Tests that fail |
|---|---|
| N1 always quote | 10 |
| N2 'model' instead of 'supervise' | 2 (modeling-only mailer and reply page) |
| N3 no private-logging check | 1 |
| N4 no logging cutoff | 2 (mailer cutoff, `logs_controller_spec.rb:1510`) |
| N5 mailer reader is `@recipient` | 2 (contact cases) |
| N6 reply page reader is the owner | 2 |
| N7 contacts never see their own words | 1 |
| N8 no "reader wrote it" clause | 4 |
| N9 `logs#show` skips the shared rule | 1 (`logs_controller_spec.rb:1510`) |

### Final review round 2 (adversary, 8f160ef59): ship with conditions. Checked here; fixed in 36140b407.

- Medium, CONFIRMED by its probe: a supervisor S of a privately logged R could quote any note on R's log into R's
  inbox (`utterance.rb:118-125` -> `LogSession.message`), which supervisors read through `users#alerts`
  (`users_controller.rb:1208-1209`, 'supervise' only). Fixed: a sender who supervises the recipient must also pass
  the rule. A non-supervising sender is not checked (they cannot read the inbox; `log_session_spec.rb:1568`, an
  existing test, depends on that and is unchanged). A shared sentence counts as readable by whoever it was shared
  with, or whose contact it was shared with, so supervisor and contact replies keep their quote.
- Medium, CONFIRMED: no logs#show spec covered private logging or act-as. Added: supervisor refused, admin acting
  as the user refused, owner shown.
- Low, CONFIRMED: the reply page ignored the person behind an act-as session. Fixed: `utterances#show` passes
  `@true_user`; spec.
- Low, CONFIRMED: logs#show now answers 400 (not a 500) for a log with no start time under a cutoff. Pinned by a
  spec.
- Low: reply-page specs were weaker than their names. Added a full-supervisor viewer of someone else's note.
- Low, PLAUSIBLE: a note without text lost its author on the reply page. Fixed; spec.
- Left open, pre-existing and outside this branch: `users#alerts` ignores private logging, so a privately logged
  user's own notifying notes (and a quote a non-supervising sender places there) reach supervisors.

Runs (36140b407): related suites 515 examples, 0 failures, 8 pending; user_spec subset 15, 0 failures.

| Mutation | Tests that fail |
|---|---|
| P1 no supervising-sender check | 1 |
| P2 no shared-with rule | 2 |
| P3 no contact-of match | 1 |
| P4 reply page ignores act-as | 1 |
| P5 author dropped when no text | 1 |
| P6 logs#show ignores act-as | 1 |
| P7 private check uses reader, not true_reader | 2 |

### Final review round 3 (adversary, 36140b407; Traci requested a third round, 2026-11-29). Fixed in fbca2bf36.

- High, CONFIRMED by its probe: a modeling-only supporter holds 'model' but not 'supervise' (`user.rb:69-71`) yet is
  a supervisee link, so `share_with`'s supervisor-to-communicator branch let them reach `LogSession.message`, where
  the sender check (supervise only) skipped them: a privately logged note reached the inbox full supervisors read.
  Fixed: the sender is checked when they hold 'supervise' or 'model' on the recipient. Spec "does not let a
  modeling-only supporter copy a private note into the inbox full supervisors read" (red before the fix).
- Medium, CONFIRMED: the act-as guards (author clause, shared-with clause, `utterances#show` passing `@true_user`)
  were unpinned. Specs added (model and controller with `X-As-User-Id`).
- Low, CONFIRMED: the 'x' delimiter in the contact-id match was unpinned. Spec added.
- Not findings (checked by the reviewer): a sender writing share_user_ids gains nothing they could not already read
  or email; org and admin managers hold 'supervise'; act-as admins who authored the earlier note get logs#show's answer.
- Left open with `users#alerts` (next branch): alerts ignore the logging cutoff too, so a supervisor exempt from a
  cutoff could quote an old note to supervisors under it (PLAUSIBLE).

Runs (fbca2bf36, develop merged at e92d8b896): related suites including users_controller_spec, 952 examples,
0 failures, 10 pending.

| Mutation | Tests that fail |
|---|---|
| Q1 no 'model' sender check | 1 |
| Q2 author clause ignores act-as | 2 |
| Q3 shared-with clause ignores act-as | 1 |
| Q4 `utterances#show` drops `@true_user` | 1 (controller spec; `log_session_spec.rb:4284` also failed once, then passed 3 of 3 alone and in the full run: it queries whole tables, so leftover rows can disturb it; unrelated) |
| Q5 no 'x' delimiter | 1 |

### Codex review of PR #1423 (a3ee4c920): one P1, CONFIRMED. Fixed locally.

A note an outside contact wrote is saved with the contact's OWNER as `author` and the contact in `author_contact`
(`LogSession.message`). The "reader wrote it" shortcut treated the owner as the writer, so the owner was quoted a
contact's message from a privately logged user's log without passing the read rule. Fixed: the author shortcut
applies only when the note has no `author_contact`; the contact still sees their own words through the exact
contact-id match. Spec "does not treat a contact's owner as the author of a note that contact wrote" (red before
the fix: got the note's text). Runs: related suites 953 examples, 0 failures, 10 pending; user_spec subset 14, 0.

### Low findings from `/review-pr` (f67b13bc9), adversarially tested (Traci's request, 2026-11-30)

- `users#alerts` ignores the read rule: real, pre-existing, out of scope (alerts branch). The tester confirmed the
  only caller that hands `LogSession.message` a user-chosen reply_id is `share_with`'s supervisor-to-communicator
  branch (`utterance.rb:115-125`); `utterances#reply`, SMS-in and organizations choose it on the server. It also found
  a gap in THIS PR's sender check, fixed here (below). Also for the alerts branch: under `sharer_id`, the account
  acting (`@api_user`) picks the reply_id but only the sharer is checked (`utterances_controller.rb:38-45`).
- Signed-out reply-page visitors see no quote: not a defect. The reply code does not identify the share target (one
  `reply_nonce` per utterance, `utterance.rb:33-39`; the index letter is editable, `json_api/utterance.rb:27`; the
  nonce is not checked for non-private utterances, `utterance.rb:71`), so a link holder cannot be trusted as the
  contact. Before this PR any link holder saw every index's quote. A per-index secret would be a new feature.
- `reply_quote_readable?` density: style only; every clause order traced, no leak.

Fixed (real, in this PR's clause): a supervisor signed in by modeling password (valet mode) holds neither
'supervise' nor 'model' (`user.rb:69-71` require `!valet_mode?`) but keeps its supervision links, so
`share_with` still let it reach `LogSession.message` and the sender check skipped it. The sender is now also
checked when it has a supervision link to the recipient (`supervised_user_ids`); a valet session then fails the
read rule and nothing is quoted. Spec "does not let a supervisor signed in by modeling password (valet mode) quote
a note into the inbox" (red before the fix: got the note's text). Runs: related suites 954 examples, 0 failures,
10 pending; user_spec subset 14, 0.

### Full review of #1423 (2026-11-30): `/review-pr` approve with comments; red team (f67b13bc9)

- `/review-pr`: `REVIEWED=range origin/develop (4a22206fed92ee4ecf5253e1003759842f9dc505) ... f67b13bc9
  (f67b13bc9317a32d5d1f825245101561e81a4e21)`. Three Lows, tested above.
- Red team: one High, CONFIRMED by its probe, the same valet-mode sender gap found independently; fixed in
  d1e996c4d (it checked that hunk and the new spec). Everything else clean: email (typed-in, notify, contact paths;
  `add_contact` matches on `ref`, so an owner cannot repoint a contact hash at their own mailbox, `user.rb:3410-3415`),
  act-as, reply page, SMS-in, `utterances#reply`, logs#show equivalence, scope normalisation (`device.rb:406`).
- Trade-off, recorded at the reviewer's request: a supervisor signed in by modeling password (valet mode) now never
  gets the earlier message quoted when replying to a supervisee's note. Safe direction (valet sessions cannot read
  a supervisee's logs either), but a loss for that person. (Corrected 2026-11-30: an earlier wording said valet
  sessions cannot read logs at all; they can read their own account's logs, `user.rb:57`, see below.)
- Suites at d1e996c4d: 954 examples, 0 failures, 10 pending; user_spec subset 14, 0.

### Codex re-review of c1dee329b (2026-11-30): one P1, CONFIRMED. Fixed in 7f2ebcbeb.

A session signed in by modeling password (valet mode) passed the "reader wrote it" and "shared with you" shortcuts in
`reply_quote_readable?`, which return before any permission check. Red tests (32ec8c64b), each got the text before the
fix: a valet sender quoting a note its own account wrote into the inbox (`log_session_spec` "does not let a valet
session quote a note its own account wrote into the inbox"); a valet viewer on the reply page seeing the account's own
note, or a sentence shared with the account (`json_api/utterance_spec`).

Proposal (adversarially reviewed before editing): B, one refusal for any valet reader at the top of
`reply_quote_readable?`, over A, a valet condition on each shortcut. A is not equivalent: a valet session may read its
OWN account's logs (`user.rb:57` grants `view_detailed` under the 'full' scope, `permissable.rb:152`; logs#show serves
them), so A would still quote the account's own note on the reply page. The review also found a route around B:
`utterances#share` with `sharer_id` set to the account's own user name passes the `!= global_id` check and swaps in a
fresh copy of the account without the valet flag (`utterances_controller.rb:39-43`). CONFIRMED over HTTP by a
`valet_token_user` controller spec (a2f18ad54, red: got the note's text). Fixed: `share` keeps `@api_user` when
`sharer_id` resolves to the same account id. The logs#show comment now names the valet exception.

Runs at 7f2ebcbeb: related suites 958 examples, 0 failures, 10 pending; user_spec reply/avatar/logging 31, 0.

Mutations (each alone, restored from the commit): drop the valet line, 4 fail (`log_session_spec:1808`,
`json_api/utterance_spec:51`, `:62`, `utterances_controller_spec:359`); let share swap in the copy, 1 fails
(`utterances_controller_spec:359`).

Checked, no defect: the mailer's `@recipient` and act-as's linked user are fresh loads and never valet; act-as needs a
full sign-in, so `true_reader` is never valet; nothing in `LogSession.message` or `find_reply` re-finds the reader.

Follow-up, pre-existing (not this PR): logs#show lets a valet session read its own account's PRIVATE logs (the
private-logging check compares identity, and the valet is the owner), and LogSession ids are unprotected.
