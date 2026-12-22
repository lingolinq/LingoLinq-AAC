# Word-prediction symbols fall back to the placeholder (2026-11-29)

## Symptom

In Speak Mode the word-prediction rail showed the placeholder symbol for words whose buttons have a
picture on the communicator's boards. The rail's picture address pointed at the raw uploads-bucket
host. That host does not serve public reads in production, so the image failed and the rail swapped
to the fallback. The same picture on the uploads CDN host loads. The board itself showed the picture,
because board JSON serves the CDN address.

## Cause

- The button-set generator stored each button's picture as `image.url`, the canonical bucket address
  (`app/models/board_downstream_button_set.rb`, the `button_data` hash).
- Nothing rewrites that address on the way into the stored button-set file (`detach_extra_data` and
  `generate_for` upload the button hashes as they are).
- Only the inline (non-remote) JSON path applied `Uploader.fronted_url` (`lib/json_api/button_set.rb`).
  When remote extra data is on, the client loads the stored file and gets the raw address.
- Board JSON and image JSON serve `best_url`, which is `Uploader.fronted_url(url)`
  (`app/models/concerns/uploadable.rb`), so board pictures were on the CDN while button-set pictures
  were not.
- Offline sync caches board pictures under the CDN address (`board.map_image_urls` reads
  `board.image_urls`, then `personalize_url`, then `store_url`). No code stores a button-set picture
  address, so the raw address also never hit the offline cache. `find_url` already carried a
  hard-coded OpenSymbols bucket to CDN fallback for this same mismatch.

## Consumers of a button-set picture address (client)

- Prediction rail: `utils/word_suggestions.js` calls `LingoLinq.Buttonset.fix_image`.
- Find-a-button search: `find_buttons` calls `fix_image`.
- Find-a-button combos, board intro, inbox: `find_sequence` image loop (its own copy of the logic).
- Focus words: `find_routes` reads `btn.image` directly.
- All of them read `bs.get('buttons')`, which `load_buttons` sets from the stored file.

## Fix

1. The generator stores `Uploader.fronted_url(image.url)`, so new and regenerated files hold the
   CDN address.
2. `Uploader.fronted_url_map` returns the bucket to CDN prefixes `fronted_url` uses (same ENV pairs,
   both address forms). `JsonApi::ButtonSet` sends it as `image_url_map`.
3. The client applies the map once in `load_buttons` (`LingoLinq.Buttonset.front_image_urls`) to every
   list it takes from a stored file, so every consumer above gets the CDN address, and the offline
   lookup key matches what sync stored. Unknown hosts, null and non-string values pass through. No
   host is written into client code.
4. No bulk regeneration: existing files are covered by step 3 and are rewritten as boards change.

Where the CDN variable is not set (the deploy workflow marks it optional outside production), the
map is empty and nothing changes.

## Tests

- `spec/models/board_downstream_button_set_spec.rb`: stored address is on the CDN for both bucket
  address forms; other hosts and nil unchanged.
- `spec/lib/json_api/button_set_spec.rb`: `image_url_map` sent, and empty without a CDN.
- `spec/lib/uploader_spec.rb`: `fronted_url_map` entries agree with `fronted_url`.
- `app/frontend/tests/unit/models/buttonset-image-url-map-test.js`: `load_buttons` rewrite, no-map
  passthrough, prediction path (`fix_image` lookup key), combo path (`find_sequence`).

## Follow-ups (not in this change)

- `BoardDownstreamButtonSet.word_map_for` (the `word_map` API) returns the stored address; old files
  stay raw there until regenerated.
- Images with `cached_copy_url`: board JSON serves the cached copy, the button set stores the
  original address, so the offline keys still differ for those.
- The hard-coded OpenSymbols fallback in `find_url` could read the server map instead.
