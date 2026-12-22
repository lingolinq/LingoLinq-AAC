# Mark cached AI focus-word sets made before marking shipped; record the 2026-12-07 scope decisions

## Scope

Scot's decisions of 2026-12-07 on Article 50(2) content made before marking shipped:

- Add a one-time job that marks every existing `source = 'ai'` focus-word set with no verifying marker, recording provider and model as "unknown". Do not regenerate the words.
- Record the decisions in `docs/legal/EU_AI_ACT_ARTICLE_50_PLAN.md` (new §9.3, plus a row in the §9 table).

No change to marker minting, focus-word generation, the purge, or any read path.

## Fact sheet

- **(a) Where the marker is read.** `AiFocusWordSet#ai_generated_marker` and `#ai_generated_public_view` (`app/models/ai_focus_word_set.rb`) parse the `ai_generated` text column and re-verify it through `Art50Marker` on every read. The only API reader is `focus_words_response` in `app/controllers/api/integrations_controller.rb` ("ai_generated: focus_set.ai_generated_public_view"). The frontend does not display it: `git grep ai_generated app/frontend/app` finds only the eval flow. CONFIRMED.
- **(b) Shapes the column can hold.** Blank; a valid canonical marker; a marker that no longer verifies (forged, or signed under another key); unparseable JSON (`parsed_ai_generated` rescues to nil). The last two read as unmarked (nil). CONFIRMED, by the existing "reads a forged marker as unmarked" example and the rescue.
- **(c) Cross-file claims.**
  - `Art50Marker.build` takes `generated_at:` and needs every signed field to be a non-empty string, so "unknown" verifies. CONFIRMED (`lib/art50_marker.rb`, `build` and `verify`).
  - A later AI accretion replaces the marker: `record_generation!` assigns a fresh marker when one is passed. CONFIRMED (`app/models/ai_focus_word_set.rb`).
  - Which provider generated sets made before 2026-07-09 was not recorded: the table has no provider or model column, and the generator itself had other providers before: commit b3fbd39a49 (2026-02-24) is "Switch AI provider from OpenAI/Gemini to Anthropic Claude", and `lib/ai_board_generator.rb` says "GEMINI_API_KEY fallback disabled 2026-07-09". So provider is "unknown" as well as model. CONFIRMED (`db/schema.rb`, `git log -S gemini -- lib/ai_board_generator.rb`).

## Candidates

1. **Class method on the model, run through `bin/audit_console runner`.** Chosen. The audited console writes an `AuditEvent`; a rake task would not (CLAUDE.md, Security: only `console` and `runner` are audited). It also sits next to `purge_old_sets!`, the existing data-maintenance method on this model.
2. **Data migration.** Rejected. It would run on every fresh database, including test and dev, and would sign markers at deploy time with no audit record of who ran it.
3. **Regenerate the words to get a real marker.** Rejected by the decision (do not regenerate).

`update_column` writes only the marker: no validations, no callbacks, and `updated_at` does not move, so the change does not look like a content edit.

## Test and falsification

- New `describe "mark_legacy_ai_sets!"` in `spec/models/ai_focus_word_set_spec.rb`, seven examples:
  1. marks an unmarked AI set as unknown provider and model, dated at `created_at`, with the words and `updated_at` unchanged;
  2. marks hidden AI sets;
  3. leaves curated and workshop sets alone;
  4. keeps a marker that still verifies;
  5. replaces a marker that no longer verifies;
  6. a second run does nothing (also crosses batches);
  7. refuses a bad batch size.
- **Before the code:** 22 examples, 7 failures, all `NoMethodError`. **After:** 22 examples, 0 failures.
- **Mutations**, each restored from a saved copy and confirmed with `cmp`:
  - skip check removed: 2 failures;
  - source filter removed: 1 failure;
  - `generated_at` left to default to now: 1 failure.
- Local runs used a private test database (`DATABASE_URL=postgres:///<private test db>`), as in the 2026-12-03 log.

## Running it

Once per environment, after this is deployed there:

```
bin/audit_console runner 'puts AiFocusWordSet.mark_legacy_ai_sets!'
```

It prints the number of sets marked. A second run prints 0.

## Open questions

- The batch prediction dictionary and user-saved focus lists are waiting on counsel; see plan §9.3. AI boards generated before board marking shipped were closed as test data (Scot, 2026-12-08).
