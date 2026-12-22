# frozen_string_literal: true

require 'spec_helper'
require 'json'

# Pins privacy-policy keys whose non-English values must stay the `*** ` English
# fallback until a human-reviewed translation replaces them.
#
# WHY THIS EXISTS
#   PR #922 (2026-09-03) retracted the claim that children's data is deleted
#   automatically at 18 and set the 12 non-English values of
#   `privacy_security_retention_children` to `*** ` + the corrected English. On
#   2026-09-04 a merge of origin/staging into a long-lived feature branch
#   (1c2bb2333) resolved the conflict in the branch's favour, keeping the machine
#   translations of the RETRACTED claim. PR #963 squash-merged that branch into
#   develop on 2026-09-13 (4104b657b) and the claim reached staging and main. No
#   test noticed: the disclosure guard in
#   spec/lib/lingo_linq/ai_disclosure_surfaces_spec.rb matches English phrases,
#   and a translated claim matches none of them.
#
#   Two more keys on the same page had gone stale the same way: the English was
#   corrected on 2026-07-17 (#625), and a later machine-translation pass
#   translated the OLD English, which i18n_generator.rb had never refreshed.
#
# HOW THE VALUE IS READ
#   app/frontend/app/utils/i18n.js:448 ignores any locale value that starts with
#   `*** ` and renders the template's inline English default instead. For these
#   keys that default lives in app/frontend/app/templates/privacy.hbs. So the only
#   safe non-English shape is exactly `*** ` + the English value, and the English
#   value must match the template default, because that default is what
#   non-English visitors actually see.
#
# WHAT KEEPS IT PINNED
#   - i18n_generator.rb never overwrites an existing value (`json[key] ||
#     "*** ..."`), so a stale translation survives every regenerate. This spec is
#     the only thing that forces a change to the English to reach the other files.
#   - WordData.translate_locale_batch (the extras:translate_ui_locales rake)
#     machine-translates every `*** ` value, which is exactly the pinned shape, so
#     it skips WordData::ENGLISH_PINNED_LOCALE_KEYS. Do NOT remove a key from that
#     list to make the rake or this spec quiet.
#
# STRICTER THAN THE APP, ON PURPOSE: a locale file missing a pinned key would fall
# back safely at runtime (base-language file, then the template default), but this
# spec still fails it, so a new locale file is added with the pinned values.
#
# To ship a human-reviewed translation of a pinned key, remove the key from
# WordData::ENGLISH_PINNED_LOCALE_KEYS in the same PR and name the reviewer. Keep
# its PRIVACY_LOCALE_CONTENT_PINS entry: what the English says is checked whether
# or not the key is translated.
describe 'privacy locale English pins' do
  repo_root = File.expand_path('../..', __dir__)
  locale_dir = File.join(repo_root, 'public/locales')
  privacy_template_path = File.join(repo_root, 'app/frontend/app/templates/privacy.hbs')

  # The exact English each sentence must read, whether or not the key is still
  # pinned to the fallback. Exact, not a pattern: review of the first version
  # showed that a sentence can keep a required phrase while adding a clause that
  # restates the retracted claim. Changing one of these sentences therefore means
  # changing it here too, in a reviewed PR. Propagation alone is not enough:
  # restoring the retracted sentence in the template, en.json and every fallback
  # together would otherwise pass.
  PRIVACY_LOCALE_CONTENT_PINS = {
    'privacy_security_retention_active' =>
      'Active account data: retained until the account is deleted. An account can be deleted at your request, when a parent declines consent, after a verified parental deletion request, or through the inactivity process below. An organization that manages an account can also set a shorter retention period for its communication logs.',
    'privacy_security_retention_inactive' =>
      'Inactive accounts: when an account record has not been updated for 12 months, the account enters automatic deletion. If the account has a working email address, we try to send up to two warnings at least 3 weeks apart and then a final notice. The account is permanently deleted no sooner than 36 hours after that step unless it is used online first. An account on an expired trial or expired plan can enter the same process after about 4 weeks without an update. Some account settings exempt an account or delay this process.',
    'privacy_security_retention_children' =>
      'Children\'s data (users under 13): parent-controllable at any time; accounts and content are not automatically deleted solely because a user turns 18. Verified parental deletion requests are processed within 30 days.',
    'privacy_security_retention_ai_logs' =>
      'AI request logs: LingoLinq\'s own record of each AI request (a scrubbed summary, kept to show what was sent and when, to check that identifying details were filtered out, to find and fix errors, and to track usage and cost) is kept for 12 months and then deleted, for every account. IP addresses on those records are removed after 90 days, and an account\'s AI request records are deleted when the account is deleted.',
    'privacy_special_coppa_v2' =>
      'For a family-managed account belonging to a child under 13, LingoLinq obtains verifiable parental consent where COPPA requires it. When a school district provides and manages the account, the district may authorize LingoLinq, including its approved AI supports, for a school-authorized educational purpose and no other commercial purpose. That authorization is limited to the district-sponsored use and ends when the district releases the account or its license seat. The account then passes to the parent or guardian, with a notice sent to the account\'s email address if it has one, and AI features stay off until a parent or guardian gives consent. We do not use student information for advertising or to train general-purpose AI models. If we learn we collected a child\'s personal information without the authorization required for that deployment, we will delete it promptly.',
    'privacy_special_ai_consent_intro' =>
      'Because AI word prediction sends some information outside LingoLinq for processing, it requires an applicable authorization for that feature: the adult account holder\'s choice, a parent or guardian\'s consent for a family-managed child account, or valid district authorization for a school-sponsored educational use. AI-drafted evaluation summaries are currently inactive and send nothing to any AI company; that feature produces a draft on our own systems instead, and turning on live AI evaluation summaries would require an updated disclosure and fresh applicable authorization before anything is sent. You do not have to enable these AI features to use the rest of LingoLinq. See our',
    'privacy_special_ai_consent_outro' =>
      'for the full details and how to authorize, decline, or turn off these features.',
    'privacy_guarantee_thoughts' =>
      'By default LingoLinq does not keep transcripts of a communicator\'s conversations. There are two exceptions, which we would rather state plainly than bury. First, usage logging: this is off unless you turn it on, and turning it on takes a separate confirmation step, but while it is on we store the text of each utterance and the label of each button pressed, encrypted, and we produce reports and statistics from them. Second, AI word prediction: while it is on, each prediction request we send or try to send to the AI vendor is recorded, and that record includes up to 200 characters of the sentence being composed, with identifying details we can detect filtered out first; it is kept to show what was sent and when, to check that identifying details were filtered out, to find and fix errors, and to track usage and cost; requests we answer from our own cache are not recorded. Each of these can be switched off in your preferences. Apart from them, your thoughts and words are yours alone.',
    'privacy_use_ai_logs' =>
      'Keep a record of each AI request we send or try to send, for 12 months, as described in Section 7;',
    'privacy_summary_changes' =>
      '<strong>Summary of Changes:</strong> Section 7 now states when accounts are deleted, that an organization can set a shorter period for communication logs, and how long and why AI request logs are kept; Section 3 now lists that record; Section 1 now says a prediction request is recorded even if sending it fails, and that the record is also used to check that identifying details were filtered out, to find and fix errors, and to track usage and cost. Section 5 now states that when a school district releases a child\'s account, it passes to the parent or guardian, with a notice to the account\'s email address if it has one, and AI features stay off until a parent or guardian consents.',
  }.freeze

  english = JSON.parse(File.read(File.join(locale_dir, 'en.json')))
  other_locale_paths = Dir[File.join(locale_dir, '*.json')]
                       .reject { |path| File.basename(path) == 'en.json' }
                       .sort
                       .freeze

  it 'has non-English locale files to check' do
    expect(other_locale_paths).not_to be_empty
  end

  # The root cause, for every string on the privacy page, not only the pinned
  # ones: the English was corrected and a translation of the OLD English stayed
  # live. A translation records the English it came from after " [[ " (i18n.js
  # renders only the part before it). A `*** ` value always renders the
  # template's current English, so it is safe as it stands.
  it 'has no privacy.hbs translation made from English that has since changed' do
    template = File.read(privacy_template_path)
    keys = template.scan(/\{\{t\s+"(?:[^"\\]|\\.)*"\s+key=['"]([a-z0-9_]+)['"]/).flatten.uniq
    expect(keys.length).to be > 50, "found only #{keys.length} {{t}} calls in privacy.hbs; the pattern is stale"
    stale = other_locale_paths.flat_map do |path|
      values = JSON.parse(File.read(path))
      keys.filter_map do |key|
        value = values[key]
        next if value.is_a?(String) && value.start_with?('*** ')

        source = value.to_s.split(' [[ ', 2)[1]
        next if source && source == english[key]

        reason = if value.nil? then 'missing'
                 elsif source.nil? then 'translation with no recorded English source'
                 else 'translated from different English than en.json now has'
                 end
        "#{File.basename(path)} #{key}: #{reason}"
      end
    end
    expect(stale).to be_empty,
                     "re-translate these from the current English, or set them to \"*** \" + en.json:\n  " \
                     "#{stale.join("\n  ")}"
  end

  it 'has a content pin for every key pinned to the English fallback' do
    expect(WordData::ENGLISH_PINNED_LOCALE_KEYS - PRIVACY_LOCALE_CONTENT_PINS.keys).to be_empty
  end

  keys_to_check = (PRIVACY_LOCALE_CONTENT_PINS.keys | WordData::ENGLISH_PINNED_LOCALE_KEYS).freeze

  # GitHub #1050: the Terms repeated the withdrawn 10-day grace period. These keys
  # live in terms.hbs, so the privacy.hbs checks below cannot reach them.
  describe 'terms_termination_grace' do
    terms_template = File.read(File.join(repo_root, 'app/frontend/app/templates/terms.hbs'))
    reviewed = %q{You may terminate your account at any time via your account settings. If you terminate your account, it will be scheduled for permanent deletion no sooner than 36 hours later, unless the deletion is cancelled first. See our <a href="/privacy">Privacy Policy</a>.}

    it 'reads exactly the reviewed English in en.json and in terms.hbs' do
      expect(english.fetch('terms_termination_grace')).to eq(reviewed)
      default = terms_template[/\{\{t\s+"((?:[^"\\]|\\.)*)"\s+key=['"]terms_termination_grace['"]/, 1]
      expect(default.to_s.gsub('\\"', '"')).to eq(reviewed)
    end

    it 'stays the `*** ` English fallback in every non-English locale' do
      offenders = other_locale_paths.reject do |path|
        JSON.parse(File.read(path))['terms_termination_grace'] == "*** #{reviewed}"
      end
      expect(offenders.map { |path| File.basename(path) }).to be_empty
    end
  end

  keys_to_check.each do |key|
    describe key do
      let(:english_value) { english.fetch(key) }
      let(:template_default) do
        template = File.read(privacy_template_path)
        template[/\{\{t\s+"((?:[^"\\]|\\.)*)"\s+key=['"]#{Regexp.escape(key)}['"]/, 1]
      end

      it 'has an English value' do
        expect(english_value).to be_a(String)
        expect(english_value).not_to start_with('*** ')
      end

      it 'matches the inline default in privacy.hbs that non-English visitors see' do
        expect(template_default).not_to be_nil, "no {{t ... key='#{key}'}} call found in privacy.hbs"
        expect(template_default).to eq(english_value)
      end

      it 'reads exactly the reviewed English, in en.json and in the template' do
        pinned = PRIVACY_LOCALE_CONTENT_PINS.fetch(key)
        expect(english_value).to eq(pinned), "en.json #{key} differs from the reviewed English pinned in this spec"
        expect(template_default).to eq(pinned), "privacy.hbs #{key} differs from the reviewed English pinned in this spec"
      end

      next unless WordData::ENGLISH_PINNED_LOCALE_KEYS.include?(key)

      it 'stays the `*** ` English fallback in every non-English locale' do
        expected = "*** #{english_value}"
        offenders = other_locale_paths.filter_map do |path|
          value = JSON.parse(File.read(path))[key]
          next if value == expected

          "#{File.basename(path)}: #{value.nil? ? '(missing)' : value[0, 80].inspect}"
        end
        expect(offenders).to be_empty,
                             "#{key} must be \"*** \" + the en.json value in every non-English " \
                             "locale; these carry something else:\n  #{offenders.join("\n  ")}"
      end
    end
  end
end
