# An env key removed at spec load can come back mid-run: check every Dotenv.load, not just boot

**Keywords:** dotenv, ENV, OPENSYMBOLS_SECRET, globals.js.erb, Sprockets, local rspec, .env

- Deleting a key once when spec/support loads only holds if nothing loads the env files again.
  `app/assets/javascripts/globals.js.erb` ran a plain `Dotenv.load` in test, which re-adds any
  `.env` key missing from ENV each time Sprockets compiles globals.js. The first layout render
  in a full run with a cold asset cache did that, so a real secret in `.env` came back for every
  spec after it. Targeted file runs never rendered a layout, so they looked fixed.
- When asking "can value X reach a test run?", grep every `Dotenv.load` (and `overload`) in
  `app/`, `lib/`, `config/` and `spec/`, not only `spec_helper.rb` and `config/application.rb`.
  Then test the claim with a run that includes a layout render, from a cold cache.
- An issue's first-hand observation ("it fails with `.env`, and passes once I remove the line")
  is evidence. Before calling it wrong from a code reading, reproduce the run it describes.

Source: `docs/task-management/2026-12-19_opensymbols-secret-specs.md`.
