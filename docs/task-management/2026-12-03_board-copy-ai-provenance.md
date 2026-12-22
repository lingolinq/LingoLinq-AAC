# Keep the AI provenance marker on boards copied from the app

## Scope

A board copy made from the app's copy flow should keep the source board's EU AI Act Article 50(2) provenance marker (`settings['ai_generated']`), with the same verify-and-normalize rules the server-side cloner already applies. No change to marker minting, the JSON view, the cloner, or the client.

## Diagnosis (fact sheet)

- **(a) Where the marker is read.** `Art50Marker.marked?(settings)` (`lib/art50_marker.rb`) and the JSON view `Art50Marker.public_view(board.settings['ai_generated'])` (`lib/json_api/board.rb:58`) both read `board.settings['ai_generated']`. CONFIRMED.
- **Two copy routes.** `copy_for` goes through `BoardCloner`, which carries the normalized marker (`app/cloners/board_cloner.rb`, "carry the AI-generation provenance marker onto copies"). The app's copy flow, `create_copy` in `app/frontend/app/models/board.js` (called from `app/frontend/app/utils/edit_manager.js`), instead POSTs a new board with `parent_board_id`, which `Api::BoardsController#create` hands to `Board.process_new`. `Board#process_params` handles `parent_board_id` in its own branch (it copies `protected` and `source_board_id`, then calls `BoardContent.apply_clone`), and nothing in that branch set the marker. `apply_clone` shares only `BoardContent::OFFLOADABLE_ATTRIBUTES` (buttons, grid, translations, intro, background). CONFIRMED.
- **The client cannot send it.** After a board read the client holds only the public view (no signature), and `process_params` keeps a client-sent marker only if `Art50Marker.normalized` verifies it. CONFIRMED (`app/models/board.rb`, "if params['ai_generated']").
- **(b) Shapes of the parent's marker.** Absent; valid canonical; valid with unsigned extra keys; tampered or no longer verifying (for example after a key change); not a hash. `Art50Marker.normalized` returns the canonical marker for the second and third and nil for the rest, and does not raise (`verify` rescues). CONFIRMED.
- **(c) Order inside `process_params`.** The `parent_board_id` branch runs before the `params['ai_generated']` block, which assigns only when a supplied marker verifies, so a rejected public view leaves the carried marker in place. The `disconnect` branch runs after and touches only parent ids. CONFIRMED by the new specs.

## Candidates

1. **Carry it in the `parent_board_id` branch of `Board#process_params`** with `Art50Marker.normalized`, next to the existing `protected` carry. Chosen: smallest change, same rule as the cloner, on the one path the app's copy flow uses.
2. **Carry it inside `BoardContent.apply_clone`.** Rejected: that method is content offload. It is also called by `BoardCloner` and for legacy relinking in `BoardContent` (with `prevent_new_copy_unless_necessary`), so it would mix responsibilities and write settings on paths that are not copies being made.
3. **Have the client send the marker.** Rejected: the client never holds the signed marker, and exposing the signature to clients would undo the server-only verification.

## Test and falsification

- New `describe 'propagation through a parent_board_id create (client copy)'` in `spec/models/board_art50_marking_spec.rb`, six examples: carries a valid marker, leaves an unmarked source unmarked, strips unsigned keys, refuses a tampered marker, keeps the carried marker when the client sends only the public view, keeps it on a disconnected copy.
- Before the fix: 22 examples, 4 failures (each `got: nil`). After: 22 examples, 0 failures.
- Mutation 1, carry line deleted: 4 failures. Mutation 2, raw marker copied without `normalized`: 2 failures (unsigned keys, tampered marker). Restored from a saved copy; `cmp` matched.
- Regression: `spec/models/board_spec.rb`, `spec/models/board_content_spec.rb`, `spec/controllers/api/boards_controller_spec.rb` and the marking spec, 622 examples, 0 failures, 3 pending (existing "Not yet implemented" stubs).
- Local runs used a private test database (`DATABASE_URL=postgres:///<private test db>`): the shared local test database had rows encrypted under another key.

## Open questions

- Copies made by this flow before the fix stay unmarked; there is no backfill. Whether to mark them is a product and compliance decision, not part of this change.
- Shallow copies (a parent loaded with a sub id) were not exercised separately; the branch reads `parent_board.settings` the same way for both.
