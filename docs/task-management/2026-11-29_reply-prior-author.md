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
