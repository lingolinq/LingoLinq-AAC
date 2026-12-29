source 'https://rubygems.org'

# TODO: https://rails-assets.org/ for bower support

gem 'dotenv'

group :development, :test do
  gem 'rack-cors'
  gem 'guard'
  gem 'guard-rspec'
  gem 'rspec-rails'
  # GHSA-v34c-wjr3-v6v9 (report reads files outside the project); bundler-audit minimum
  gem 'simplecov', '>= 1.3.3', :require => false
  gem 'rack-test'
  gem 'rails-controller-testing'
  # Specs never reach the real network (spec/spec_helper.rb disables it)
  gem 'webmock', require: false
  gem 'drb'
  gem 'irb'
  # CVE-2026-34060 (GHSA-c4r5-fxqw-vh93); bundler-audit minimum
  gem 'ruby-lsp', '>= 0.26.9', require: false
  gem 'ruby-lsp-rails', require: false
  gem 'rubocop', require: false
  gem 'rubocop-rails', require: false
  gem 'brakeman', require: false
  gem 'bundler-audit', require: false
end

gem 'benchmark'

# Required for Ruby 3.4+ compatibility with Rails 7.0+
gem 'mutex_m'
gem 'matrix'

# CVE-2026-54904/54905/54906; bundler-audit minimum
gem 'concurrent-ruby', '>= 1.3.7'
# CVE-2026-54463/54464/54465, GHSA-2x63-gw47-w4mm, GHSA-pf93-24xc-xgxc, GHSA-q3c8-h5pg-2836, GHSA-xr87-hm5c-qpwp; bundler-audit minimum (transitive via actioncable)
gem 'websocket-driver', '>= 0.9.2'
# GHSA-4w5q-wg7v-w6gp, GHSA-9f42-57jx-vpp3, GHSA-j82w-28jv-3pmj, GHSA-qq38-m9mg-xjj5,
# GHSA-8gmh-2hhj-2hv9, GHSA-539f-xcgw-2gjg, GHSA-9crm-g4mf-wc5j,
# GHSA-q5vw-6v74-fg2g, GHSA-jrfq-gw62-2f3j, GHSA-xfg6-27c4-wr4r, GHSA-grhv-8jgq-r74x,
# GHSA-xj9m-f88p-5j38, GHSA-h78h-gj97-g737, GHSA-fccw-gx6q-mh6c, GHSA-x378-rg7m-2c49,
# GHSA-cwmp-x65r-27fv, GHSA-c7j3-jq7p-v3pr, GHSA-qg8x-qm93-fw27, GHSA-v6hg-69pc-4f3f,
# GHSA-qrq6-rcpx-pmm6, GHSA-mrrj-5mhw-rcf2; bundler-audit minimum (transitive via signet)
gem 'addressable', '>= 2.10.0', require: false

# Rails 7.2 with Ruby 3.4 support (Phase 3: final upgrade)
# 7.2.3.1+ addresses Active Storage proxy DoS (GHSA-p9fm-f462-ggrg / CVE-2026-33658)
# 7.2.3.2+ addresses Active Storage variant RCE (GHSA-xr9x-r78c-5hrm / CVE-2026-66066)
gem 'rails', '>= 7.2.3.2', '< 7.3'
# CVE-2026-33210 (format string); bundler-audit advisory minimum
gem 'json', '>= 2.19.2'
# oj is a faster JSON parser/generator (5-10x faster than stdlib json).
# Used via Oj.mimic_JSON in config/initializers/oj.rb to transparently
# replace the JSON module across the app, including Rails internals.
# CVE-2026-54500/54502/54592; CVE-2026-133859 / GHSA-7cgx-8vc6-8c3w (mutex deadlock) needs >= 3.17.7;
# bundler-audit minimum
gem 'oj', '>= 3.17.7'
# OpenStruct is used across app/ and lib/ (lib/safe_http.rb requires it). oj loaded it until 3.17.8, and
# ostruct leaves Ruby's default gems in a later Ruby, so declare it here for production.
gem 'ostruct', '>= 0.6.3'
# GHSA-46fp-8f5p-pf2m + GHSA-5qhf-9phg-95m2 + GHSA-8whx-365g-h9vv + GHSA-9wjq-cp2p-hrgf
# (allowed_uri? javascript: bypasses via char refs; SVG href local-reference bypass); ensure >= 2.25.2.
# GHSA-345x-3rq2-jfrm, GHSA-h6v6-rg66-fqj4, GHSA-jcff-cj73-4w4f, GHSA-m3x9-938q-5767, GHSA-mf2j-8f84-cc9q,
# GHSA-p9wj-w8xq-vjx6 (scrubber mutation XSS, CSS url() and allowed_uri? bypasses, SVG ReDoS) need >= 2.25.3
gem 'loofah', '>= 2.25.3'
# GHSA-cj75-f6xr-r4g7 (possible XSS with certain configs); transitive via actionview/actiontext, pin patched.
# GHSA-cpgf-5mjf-73p7 + GHSA-h7wh-q2qr-458c (shared scrubber state XSS, ReDoS) need >= 1.7.2
gem 'rails-html-sanitizer', '>= 1.7.2'
# GHSA-3w22-6jfg-527w + GHSA-4p39-36wj-23h4 + GHSA-v995-44v6-5fqm (attribute use-after-free, HTML5
# noscript mutation XSS); transitive via loofah and rails-html-sanitizer; bundler-audit minimum
# GHSA-gqcm-cgjr-rj43 (HTML5 memory use), GHSA-6hw9-9f4r-6qjx and GHSA-m2m9-x8hc-cr69 (JRuby only) need >= 1.19.8
gem 'nokogiri', '>= 1.19.8'
# GHSA-6jxj-px6v-747w et al.; GHSA-pq4g-8rxf-4g29 (bad-URL tokenization, CSS sanitizer bypass) needs >= 1.0.8.
# bundler-audit minimum. crass is required by loofah and sanitize, both direct dependencies
# (rails-html-sanitizer also pulls in loofah). GHSA-cpc4-vxpc-8mf7 + GHSA-r354-rvfx-wqvc (CSS sanitizer
# bypasses via token handling) need >= 1.0.10.
gem 'crass', '>= 1.0.10'
# ERB @_init deserialization guard bypass (def_module/def_method/def_class); pulled transitively, pin patched 6.x
gem 'erb', '>= 6.0.4'
gem 'pg', '~> 1.5'
gem 'sass-rails', '~> 6.0'
gem 'sprockets-rails', '~> 3.5'
# uglifier is deprecated, use terser via ember-cli-terser (already in frontend)
# mimemagic is deprecated, Rails 7 uses marcel/mini_mime internally

gem 'typhoeus'
gem 'aws-sdk-rails'
gem 'aws-sdk-sns', '~> 1'
gem 'aws-sdk-ses', '~> 1'
gem 'aws-sdk-mediaconvert', '~> 1'
gem 'aws-sdk-cloudfront', '~> 1'
gem 'aws-sdk-s3', '~> 1'
# Required by Anthropic::BedrockClient (classic Bedrock plane, see lib/ai_client.rb).
# The gem hard-`require`s this at construction as a guard; the actual signing uses
# Aws::Sigv4::Signer from aws-sdk-core, already present via aws-sdk-s3.
gem 'aws-sdk-bedrockruntime', '~> 1'
gem 'http-2'
# GHSA-5r7x-x5pm-94xj, GHSA-m39q-9jm7-xp4q, GHSA-r23w-h6cg-h95q, GHSA-r5h4-xh93-f339 (resque-web XSS and
# CSRF; the dashboard is mounted at /jobby in config/routes.rb); the CSRF fix needs >= 3.2.0
gem 'resque', '~> 3.2'
gem 'puma', '~> 7.2', '>= 7.2.5' # >= 7.2.1 clears CVE-2026-47736 / CVE-2026-47737 (PROXY protocol v1 parser); >= 7.2.2 clears the 2026-11 advisories (GHSA-86xc-wrr9-xmmq and six others); >= 7.2.3 clears GHSA-4v6q-hvv7-49h9; >= 7.2.4 clears GHSA-w67v-xw8r-x55m and four others; >= 7.2.5 clears GHSA-g9rf-rjhq-wqqj and GHSA-9qvr-mjr2-xx79
gem 'paper_trail', '~> 15.0'
gem 'geokit'
gem 'obf'
# rubyzip is READ-ONLY here: OBF::Utils.build_zip -- the only caller of the 2.x-only
# Zip::File::CREATE -- is monkey-patched onto zip_kit in
# config/initializers/zip_kit_patch.rb, and its retained build_zip_rubyzip alias has no
# callers. What still runs through rubyzip is OBF::Utils.load_zip (Zip::File.open(path))
# and Zipper's glob/entries/get_input_stream, all unchanged in 3.x.
# 2.x is unpatchable for CVE-2026-85396 (path traversal, High); the fix is 3.4.0+ only.
# GHSA-52ff-mjh2-chm5, GHSA-8r6w-687c-6m4x (>= 3.7.1), GHSA-fmhr-2h97-2qjq (>= 3.9.0); bundler-audit minimum
gem 'rubyzip', '>= 3.9.0'
gem 'zip_kit', '~> 6.3'
gem 'accessible-books'
gem 'sentry-ruby'
gem 'sentry-rails'
gem 'stripe'
# Rack 3.x for Sinatra 4 CVE fixes (CVE-2024-21510, CVE-2025-61921)
# GHSA-5v64-555j-wjxm, GHSA-2j8w-xcrc-x985, GHSA-wvg4-6p58-3gh3, GHSA-p8x9-v4hv-2w4g; bundler-audit minimum
# GHSA-frgv-948x-h96g, GHSA-r243-pfwh-7rpx, GHSA-58mf-c3jj-277p
gem 'rack', '>= 3.2.9'
gem 'rack-attack'
gem 'rack-timeout'
gem 'pg_search'
gem 'silencer'
gem 'go_secure'
gem 'permissable-coughdrop' # TODO: Republish as permissable-lingolinq
gem 'boy_band'
gem 'ttfunk', '1.7'
gem 'ruby-saml', '>= 1.18.0' # CVE-2025-25291/25292 SAML auth-bypass floor; lockfile already resolves 1.18.1 (LL-6f1977944f)
gem 'rotp'
gem 'googleauth', '~> 1.11'
# CVE-2026-54297; bundler-audit minimum (transitive via googleauth, stripe, etc.)
gem 'faraday', '>= 2.14.3'
# GHSA-gp6v-qjfx-hrxc; bundler-audit minimum (transitive via googleauth, signet)
gem 'jwt', '>= 3.3.1', require: false

gem 'clowne', '~> 1.4' # Declarative model cloning DSL for board copy optimization

gem 'sinatra', '~> 4.2', '>= 4.2.2' # >= 4.2.2 pins rack-protection 4.2.2, clearing GHSA-pf75-2v58-7mxg, GHSA-r29j-38x9-qr26, GHSA-vvhm-j6m8-64cw
# GHSA-wgw9-qhqg-8hv5 (CSS nesting bypasses the property and protocol allowlists in <style>,
# which Processable#process_html allows through Sanitize::Config::RELAXED); ensure >= 7.0.1.
# GHSA-599p-54q3-ff89 and GHSA-mg79-gw37-jxx7 (both custom-config only; DEFAULT and RELAXED,
# the configs Processable uses, are not affected) are fixed in 7.0.2. GHSA-c48c-gjq9-vcq5 (var() and
# image-set() bypass the CSS URL protocol allowlist), GHSA-gvjx-gg7f-4rjq (allowlists bypassed when
# sanitized CSS is reserialized) and GHSA-v33q-c83g-g2f2 (Sanitize#node! can leave unsanitized
# content) need >= 7.0.4, the bundler-audit minimum.
gem 'sanitize', '>= 7.0.4'
gem 'anthropic', '~> 1.36'
gem 'ruby-openai', '~> 7.0'  # Used for Gemini fallback (OpenAI-compatible endpoint)

group :doc do
  # bundle exec rake doc:rails generates the API under doc/api.
  gem 'sdoc', require: false
end



# See https://github.com/sstephenson/execjs#readme for more supported runtimes
# gem 'therubyracer', platforms: :ruby

# Turbolinks makes following links in your web application faster. Read more: https://github.com/rails/turbolinks
# gem 'turbolinks'

# Use ActiveModel has_secure_password
# gem 'bcrypt-ruby', '~> 3.1.2'

# Use Capistrano for deployment
# gem 'capistrano', group: :development

ruby "~> 3.4.3"
