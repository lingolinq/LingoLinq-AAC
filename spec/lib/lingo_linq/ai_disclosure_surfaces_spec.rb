# frozen_string_literal: true

require 'spec_helper'
require 'json'

# Cross-surface truthfulness guard for every place LingoLinq describes its runtime
# AI to users.
#
# WHY THIS EXISTS
#   On 2026-08-02 the structured registries (LingoLinq::AiConsentDisclosures and
#   LingoLinq::Article50Disclosures) were corrected to say runtime AI egresses to
#   AWS Bedrock, that Anthropic receives nothing on that path, that no
#   zero-data-retention guarantee is claimed, and that eval narration is inactive.
#
#   Every one of those claims ALSO lives in places no register, artifact check, or
#   module spec touches:
#     - app/frontend/app/templates/privacy.hbs  (Ember, never loaded by Rails specs)
#     - public/locales/*.json                   (13 files; 12 still claimed a Gemini
#                                                fallback disabled 2026-07-09)
#     - config/locales/en.yml                   (server-rendered consent copy)
#
#   Fixing the metadata left all of them asserting the old, false story. The gap was
#   caught in review, not by CI, which is exactly the hole this file closes.
#
# The banned-claim list and the negation handling live in
# spec/support/ai_disclosure_claims.rb, shared with the rendered-page specs in
# spec/controllers/ai_consent/disclosures_controller_spec.rb.
describe 'AI disclosure rendered surfaces' do
  repo_root = File.expand_path('../../..', __dir__)

  privacy_template_path = File.join(repo_root, 'app/frontend/app/templates/privacy.hbs')
  rails_locale_path = File.join(repo_root, 'config/locales/en.yml')
  # EVERY Rails locale file, not just en.yml. Hardcoding en.yml here is how
  # config/locales/es.yml kept serving both retention bases retracted by #888 on
  # the unauthenticated Article 50 notice (?locale=es) with no spec noticing.
  rails_locale_paths = Dir[File.join(repo_root, 'config/locales/*.yml')].sort.freeze
  frontend_locale_paths = Dir[File.join(repo_root, 'public/locales/*.json')].sort.freeze

  let(:privacy_template) { File.read(privacy_template_path) }
  let(:rails_locale) { File.read(rails_locale_path) }
  let(:spanish_locale) { File.read(File.join(repo_root, 'config/locales/es.yml')) }

  describe 'app/frontend/app/templates/privacy.hbs' do
    it 'asserts none of the banned AI claims' do
      offenders = AiDisclosureClaims.offending_claims(privacy_template)
      expect(offenders).to be_empty,
                           "privacy.hbs still #{offenders.join('; ')}"
    end

    # Structural, not phrase-matched: the phrase list missed this claim twice,
    # written a different way each time.
    it 'never ties evaluation summaries to data egress without marking them inactive' do
      violations = AiDisclosureClaims.eval_egress_violations(privacy_template)
      expect(violations).to be_empty,
                            "privacy.hbs asserts evaluation-data egress:\n  #{violations.join("\n  ")}"
    end

    it 'names AWS Bedrock as the runtime host' do
      expect(privacy_template).to match(/Amazon Bedrock/)
    end

    it 'states that AI-drafted evaluation summaries are inactive' do
      expect(privacy_template).to match(/evaluation summaries are currently inactive/i)
    end

    it 'allows valid district authorization to cover approved school-purpose AI' do
      expect(privacy_template).to match(/district may authorize LingoLinq, including its approved AI supports/i)
      expect(privacy_template).to match(/school-authorized educational purpose and no other commercial purpose/i)
      expect(privacy_template).not_to match(/school-curriculum use of LingoLinq with no AI features/i)
      expect(privacy_template).not_to match(/regardless of school enrollment/i)
    end

    # The honest disclaimer must SURVIVE the guard above -- this pins the
    # distinction between denying a guarantee and making one.
    it 'declines rather than asserts a zero-retention guarantee' do
      expect(privacy_template).to match(/do not currently claim a zero-data-retention guarantee/i)
    end
  end

  describe 'public/locales/*.json' do
    it 'has locale files to check' do
      expect(frontend_locale_paths).not_to be_empty
    end

    # Every user-visible AI string, not just the vendor paragraph. Scoping the
    # previous version of this check to `privacy_sharing_ai_vendors` alone is
    # exactly why a stale claim in `privacy_special_ai_consent_intro` shipped.
    AI_STRING_KEYS = %w[
      privacy_sharing_ai_vendors
      privacy_sharing_ai
      privacy_special_ai_consent_intro
      privacy_special_ai_board_suggestions_note
      privacy_special_coppa_v2
    ].freeze

    it 'asserts no banned AI claim in any user-visible AI string' do
      failures = frontend_locale_paths.flat_map do |path|
        data = begin
          JSON.parse(File.read(path))
        rescue JSON::ParserError
          next []
        end

        AI_STRING_KEYS.flat_map do |key|
          value = data[key]
          next [] if value.nil?

          AiDisclosureClaims.offending_claims(value).map { |d| "#{File.basename(path)} [#{key}]: #{d}" }
        end
      end

      expect(failures).to be_empty, "stale AI claims still shipped to users:\n  #{failures.join("\n  ")}"
    end

    it 'never ties evaluation summaries to data egress without marking them inactive' do
      failures = frontend_locale_paths.flat_map do |path|
        data = begin
          JSON.parse(File.read(path))
        rescue JSON::ParserError
          next []
        end

        AI_STRING_KEYS.flat_map do |key|
          value = data[key]
          next [] if value.nil?

          AiDisclosureClaims.eval_egress_violations(value).map { |s| "#{File.basename(path)} [#{key}]: #{s}" }
        end
      end

      expect(failures).to be_empty, "eval-egress claims still shipped to users:\n  #{failures.join("\n  ")}"
    end
  end

  describe 'config/locales/*.yml (server-rendered consent copy, every locale)' do
    it 'has Rails locale files to check, including the Spanish Article 50 translation' do
      expect(rails_locale_paths.map { |p| File.basename(p) }).to include('en.yml', 'es.yml')
    end

    it 'asserts none of the banned AI claims in any Rails locale file' do
      failures = rails_locale_paths.flat_map do |path|
        AiDisclosureClaims.offending_claims(File.read(path)).map { |d| "#{File.basename(path)}: #{d}" }
      end
      expect(failures).to be_empty,
                          "Rails locale copy still asserts banned AI claims:\n  #{failures.join("\n  ")}"
    end

    it 'never ties evaluation summaries to data egress without marking them inactive, in any Rails locale file' do
      failures = rails_locale_paths.flat_map do |path|
        AiDisclosureClaims.eval_egress_violations(File.read(path)).map { |s| "#{File.basename(path)}: #{s}" }
      end
      expect(failures).to be_empty,
                          "Rails locale copy asserts evaluation-data egress:\n  #{failures.join("\n  ")}"
    end

    it 'does not present evaluation data as currently sent (English copy)' do
      expect(rails_locale).to match(/what_we_send_item_eval:.*nothing is sent today/i)
    end

    # POSITIVE presence guards for the one-window retention wording (#1282). These
    # replaced the #888 retraction-sentence pins on 2026-11-29: the retraction
    # sentences were dropped when the tiers were (Scot, 2026-11-10). The banned-claims
    # rows are a denylist that a rewording can slip past; these pin the new wording
    # itself, so removing or replacing it fails the suite whatever is written instead.
    # The Article 50 notice is versioned (art50_v1) and EU users are recorded as shown it, so,
    # as with consent version 2, it keeps the purpose it was published with ("kept separately
    # for auditing"); only its window changes (Traci, 2026-11-30).
    it 'keeps the published purpose and the 12-month every-account window in the English Article 50 notice copy' do
      expect(rails_locale).to include(
        %(retention_lingolinq_intro: "LingoLinq's own record of an AI request, kept separately for auditing:")
      )
      expect(rails_locale).to include(
        %(retention_window: "It is kept for %{months} months and then deleted, for every account.")
      )
    end

    # Version 2 was agreed to as "kept for auditing" (published 2026-11-19, in production
    # 2026-11-30). This PR shortens its window without a version bump, so the purpose
    # families agreed to must not change with it. Read from the parsed file: version 1 has
    # the same sentence, so a plain text search would pass even if version 2 changed.
    it 'keeps the purpose version 2 was agreed to ("kept for auditing")' do
      v2_copy = YAML.load_file(Rails.root.join('config/locales/en.yml'))['en']['ai_consent_disclosures']['v2']
      expect(v2_copy['retention_lingolinq_intro'])
        .to eq("LingoLinq's own copy of a summary of each AI request, kept for auditing:")
    end

    it 'keeps the 12-month every-account window in the English version 2 consent copy' do
      expect(rails_locale).to include(
        %(retention_window: "It is kept for 12 months and then deleted. This applies to every account and is already in effect today.")
      )
    end

    # es.yml carries no Spanish retention-window copy now, so Spanish readers fall
    # back to the English one-window sentences. A stale Spanish tier key would win
    # over that fallback and put the retired tiers back on the ?locale=es notice.
    it 'carries no stale tier or retention-intro keys in the Spanish notice copy' do
      %w[retention_general retention_children retention_eu retention_hipaa retention_lingolinq_intro].each do |key|
        expect(spanish_locale).not_to match(/^\s*#{key}\w*:/)
      end
    end

    it 'keeps the IP-address and account-deletion retention sentences in the Spanish notice copy' do
      expect(spanish_locale).to match(/^\s*retention_ip:/)
      expect(spanish_locale).to match(/^\s*retention_account_deletion:/)
    end
  end

  # Ties the surfaces back to the registry so they cannot diverge again: whatever
  # the registry says about eval narration, the rendered copy must agree. Turning
  # eval narration back on therefore fails here until the user-facing copy is
  # updated in the same change.
  describe 'consistency with the structured registry' do
    it 'keeps rendered eval-narration status aligned with the active vendor features' do
      active_features = LingoLinq::AiConsentDisclosures.metadata(1)['vendors']
                                                       .flat_map { |v| v['features'] || [] }.uniq

      if active_features.include?('eval_narrator')
        expect(rails_locale).not_to match(/what_we_send_item_eval:.*nothing is sent today/i)
      else
        expect(rails_locale).to match(/what_we_send_item_eval:.*nothing is sent today/i)
        expect(privacy_template).to match(/evaluation summaries are currently inactive/i)
      end
    end
  end
end
