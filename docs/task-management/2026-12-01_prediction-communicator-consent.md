# Word prediction for a communicator checks the communicator's AI consent (2026-12-01)

## Ask

Codex review of release PR #1448 (P1): when a supervisor speaks as a communicator, word
prediction checks the communicator's COPPA and EU under-16 gates but not the communicator's
own AI data-sharing consent. Fix it on `develop` so it reaches staging and the release.
The code came in with #1180 (on staging, not on production).

## Lessons consulted

- `learnings-archive/2026-11.md` "A new consent check fails every existing AI example at once":
  the `'ai data-sharing consent given'` context stubs the consent check for every account, so a
  group that tests consent must not include it (`spec/support/ai_consent.rb` header).
- `learnings-archive/2026-11.md` (2026-11-30): in speak-as, the record the app works with is the
  person being spoken as.

## Fact sheet

- (a) Where the value is read. CONFIRMED.
  - Both prediction endpoints resolve the communicator with `ai_prediction_communicator` and
    refuse with `ai_blocked_for_communicator?`
    (`app/controllers/application_controller.rb:620-637`; callers
    `api/words_controller.rb:62-64`, `api/word_suggestions_controller.rb:26-29`).
  - The data-sharing consent is read only for the signed-in person: `ai_consent_missing?` reads
    `@api_user` (`application_controller.rb:505-507`), and `words_controller` uses the same
    `require_ai_consent!`.
  - `ai_blocked_for_communicator?` checks `coppa_blocks_ai_for?` and `eu_under16_blocks_ai_for?`
    for the communicator, not `ai_consent_blocks_ai_for?`.
- (b) Shapes the communicator can be in. CONFIRMED (`lib/feature_flags.rb`
  `ai_consent_blocks_ai_for?`):
  - no `user_id`, so the communicator is the signed-in person: already covered by the existing
    check;
  - a communicator with a current consent of their own;
  - one with no consent, or a revoked or out-of-date one;
  - one a district manages, covered only by the district's authorization;
  - the hard gate switched off (`AI_CONSENT_HARD_GATE=false`): never blocked.
- (c) Claims checked.
  - The client pauses for 30 s after any 403 and does not read the error text
    (`app/frontend/app/utils/ai_word_predictor.js` `_should_pause`). CONFIRMED.
  - Nothing reads the string `'parental consent required'` outside these controllers. CONFIRMED by
    grep.
  - The communicator's `ai_consent_required` is sent only on their own record
    (`lib/json_api/user.rb:600-601`), so the client cannot mirror this check. CONFIRMED.
  - The existing speak-as spec (`spec/controllers/api/ai_prediction_communicator_spec.rb`)
    includes the stubbing context, so it could not catch this. CONFIRMED.

## Red tests (committed before the change)

`spec/controllers/ai_consent_gate_spec.rb`, group "AI word prediction for a communicator being
spoken for" (4 examples). It runs the real consent check (no stubbing context). The supervisor has
consent in every example; only the communicator's record changes. Before the change: the two
"no consent of their own" examples fail because the predictor is called; the two "consent too"
examples pass.

## Proposal

- **A (chosen): add the communicator's consent to `ai_blocked_for_communicator?`.** One helper serves
  both endpoints, so one line covers both, and the refusal is the same 403 the communicator's COPPA
  and EU gates already give. The signed-in person's own consent check stays as it is.
- **B: a separate check with its own error code** (for example `communicator_ai_consent_required`).
  Rejected for now: the client treats every 403 alike (pause 30 s), and nothing reads the error
  text. It must NOT be `ai_consent_required`: client messages for that code are written for the
  signed-in person's consent route (`utils/article50_gate.js:186-188`), so a supervisor would be told
  to accept AI themselves.
- **Simplest alternative: check only the communicator's consent, dropping the supervisor's.**
  Rejected: out of scope, and the prediction is still logged under the supervisor's account
  (`user: @api_user`).
- **Risks:** a communicator without consent now gets no AI predictions while spoken for, which is
  the intent. The error text says "parental consent required" even for an adult; nothing shows it.
- **Not resolved:** the client cannot know the communicator's consent ahead of time (the field is
  own-record only), so the rail sends one request and pauses after the 403. Follow-up, not here.
- **Mutation that must turn the tests red:** dropping the new `ai_consent_blocks_ai_for?` term.

No separate proposal review: the fix-proposal skill requires one only for authentication or
sessions, account isolation and billing. The PR gets the dual review (consent is on that list).

## Progress

- Task log first, then the red tests, then this proposal, then the change (proposal A).
- With the change, the five related spec files pass: `ai_consent_gate_spec`, `ai_prediction_communicator_spec`,
  `words_controller_spec`, `word_suggestions_controller_spec`, `feature_flags_spec` (109 examples, 0 failures). Before
  the change the same run had exactly the two new red examples failing.
- Falsified: with the new `ai_consent_blocks_ai_for?` term removed, `ai_consent_gate_spec` gives 2 failures (the two
  "no consent of their own" examples); restored from the commit, tree clean.
- First run locally on Ruby 3.4.4 (the Gemfile allows `~> 3.4.3`); after installing 3.4.13, the version `develop`
  pins and CI uses, the same five files pass on it too (109 examples, 0 failures).
- Lesson added to `learnings-archive/2026-12.md`.

## Reviews

- `/review-pr` (range from develop `1517debdf` to `a85a85c4a`): approve with comments, two Lows, both fixed: the line
  range above was stale, and the positive word-suggestions example did not assert the status.
- `/adversary-review` (same head): ship with conditions, nothing that blocks. Applied:
  - the refusals now assert their error text, which also pins "never `ai_consent_required`";
  - a district-managed communicator, refused without the district's authorization even with a consent of their own,
    and allowed once the district authorizes (kills a mutant that checks only the account's own consent: 1 failure);
  - the supervisor still needs a consent of their own when the communicator has one;
  - comments that no longer matched: `ai_feature_gate.js` (no longer a full mirror) and the header of
    `ai_prediction_communicator_spec.rb`; the lesson's wording about what #1180 added.
  - Mutants on the final tests: dropping the new term gives 3 failures in `ai_consent_gate_spec`; checking only the
    account's own consent gives 1.
- A first version of the district example failed with correct code: it set "not called" and then "called" on the
  predictor in one example. Split into two examples, both pass (see the lesson).
- Not in this PR, listed in the PR body: the communicator's "Allow AI features" setting and their organization's AI
  switch are checked by the client but not by the server (waiting on Traci, because it changes an existing #1180
  example's setup); who the predictor treats as the person the data belongs to; the client's cache and pause do
  not track who is being spoken for.
