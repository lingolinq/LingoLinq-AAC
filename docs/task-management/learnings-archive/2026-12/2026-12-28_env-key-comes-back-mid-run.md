# An env key removed at spec load can come back mid-run: check every dotenv load, not just boot

**Keywords:** dotenv, ENV, OPENSYMBOLS_SECRET, globals.js.erb, Sprockets, local rspec, .env

- `globals.js.erb` ran a plain `Dotenv.load` in test each time Sprockets compiled it (first layout
  render, cold cache), re-adding `.env` keys the spec setup had removed. Targeted file runs never
  rendered a layout, so they looked fixed while full runs still failed.
- Before claiming a value cannot reach a test run, `git grep -n -i dotenv` across `app/`, `lib/`,
  `config/` and `spec/`, then test with a run that renders a layout from a cold cache.
- An issue's first-hand "fails with this line, passes without it" is evidence: reproduce that run
  before calling it wrong from a code reading.

Source: `spec/assets/globals_js_spec.rb`.
