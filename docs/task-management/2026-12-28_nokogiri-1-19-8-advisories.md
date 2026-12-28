# nokogiri 1.19.8: three advisories turned `security-scan` red (2026-12-28)

Branch `traci/security/nokogiri-1-19-8`, from develop 268bb0e1c. Found while checking CI on #1630.

## Diagnosis (CONFIRMED)

- `security-scan` failed on #1630's head 3c3ef3bba (a docs-only push) at the bundle-audit step: 27 report lines,
  all `nokogiri 1.19.7`, three advisories, each "update to '>= 1.19.8'":
  - GHSA-gqcm-cgjr-rj43 (High): HTML5 parser memory use on unclosed formatting elements (CRuby; applies to us).
  - GHSA-6hw9-9f4r-6qjx, GHSA-m2m9-x8hc-cr69 (High): unbounded entity expansion, JRuby only (bundle-audit flags
    them on every platform).
- Not caused by #1630: develop pins the same `nokogiri (1.19.7-*)`. Develop's own run passed at 2026-12-28 01:44 UTC;
  the failing run read ruby-advisory-db commit 7737a8a, "last updated 2026-12-27 22:19 -0500" (03:19 UTC), after it.
  Develop's next run will fail the same way. Brakeman's exit 3 is in both runs and is advisory.
- Same class as the 2026-12-20 lesson "`security-scan` can turn red on code nobody changed"
  (`learnings-archive/2026-12.md`), whose recipe this follows.

## Change

- `Gemfile`: floor `nokogiri >= 1.19.8` (bundler-audit minimum), with the three advisories named.
- `Gemfile.lock`: `bundle lock --update nokogiri --patch --conservative`, 1.19.7 to 1.19.8 on all nine platforms;
  nothing else moved. (Without `--patch` it took 1.20.0, a minor release; the smallest fixed version is 1.19.8.)

## Upgrade notes against callers

Release notes for v1.19.8 (2026-12-23): security fixes only. New errors are raised only on pathological input (HTML5
clone memory over 32 MiB plus 128 bytes per input byte; an XSLT transform that stops with no result; inserting a node
beside an `XML::Attr`). `app/` and `lib/` Ruby code has no `HTML5`, `DocumentFragment`, XInclude or XSLT call. Direct callers:
`lib/svg_sanitizer.rb:188` (`Nokogiri::XML` parse) and `app/controllers/session_controller.rb:270-292` (SAML metadata,
built with `<<` and `prepend_child` on element nodes, not beside an attribute); nokogiri also reaches us through
loofah and rails-html-sanitizer.

## Verification

- `bundle-audit check --update` (advisory db 7737a8a, the one CI used): "No vulnerabilities found".
- `Nokogiri::VERSION` 1.19.8; `HTML5("<p>a<b>b")` parses.
- `bundle exec rspec spec/lib/svg_sanitizer_spec.rb spec/models/concerns/processable_spec.rb
  spec/models/contact_message_spec.rb spec/models/user_goal_spec.rb spec/models/organization_unit_spec.rb
  spec/models/button_image_spec.rb`: 305 examples, 0 failures, 5 pending (skips defined in those files).
- `bundle exec rspec spec/controllers/session_controller_spec.rb -e saml`: 69 examples, 0 failures.
- The full suite runs in CI.
