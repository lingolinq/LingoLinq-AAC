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
    (`app/controllers/application_controller.rb:620-634`; callers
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

## Progress

- Task log first.
