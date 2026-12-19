# frozen_string_literal: true

require 'spec_helper'
require 'json'

# Pins the structure of the board-share warning in the 11 languages this PR
# retranslates. It does not judge translation meaning; a native speaker still
# needs to read the displayed strings.
#
# WHY THIS EXISTS
#   Issue #1525 item 1: the translations of `share_warning` were made from older
#   English. They asked whether to accept the share and said people at the same
#   share level could SEE the recipient's linked boards. Current English says
#   accepting gives the sharer ACCESS to those boards at the same share level.
#   The recorded English after " [[ " was also still the old sentence.
#
# HOW THE VALUE IS READ
#   approve-board-share.hbs:17 passes key="share_warning" to {{t}}.
#   template_helpers.js:255-256 returns htmlSafe(i18n.t(...)), so the locale
#   text is inserted as HTML and is not escaped.
#   i18n.js:447-449 uses the locale value when it does not start with "*** ",
#   and renders only the part before a " [[ " translator note.
#   i18n.js:14-21, 469 and 480 escape the interpolated board_key, not the
#   surrounding translation. Extra HTML or "{{" in a translation would therefore
#   render.
#
# Arabic is omitted on purpose: #1392 and #1393 change ar.json.
#
# Constants live in this module, not in the `describe` block: a constant assigned
# inside a block is defined at the TOP LEVEL, shared by every spec in the run.
module ShareWarningLocaleSpec
  LOCALES = %w[de es fr ga ja pl pt ru uk zh zh_TW].freeze
  BOLD_BOARD_KEY = '<b>%{board_key}</b>'
  ENGLISH = 'Someone has shared the board <b>%{board_key}</b> with you. Accepting will give them access to any of your linked boards at the same share level.'
end

describe 'share_warning locale strings' do
  locale_dir = File.expand_path('../../public/locales', __dir__)
  english = JSON.parse(File.read(File.join(locale_dir, 'en.json')))

  def displayed(value)
    value.to_s.split(' [[ ', 2)[0]
  end

  def recorded_english(value)
    parts = value.to_s.split(' [[ ', 2)
    parts.length == 2 ? parts[1] : nil
  end

  it 'keeps the current English share_warning, including the bold board key' do
    expect(english['share_warning']).to eq(ShareWarningLocaleSpec::ENGLISH)
  end

  ShareWarningLocaleSpec::LOCALES.each do |locale|
    describe locale do
      let(:value) { JSON.parse(File.read(File.join(locale_dir, "#{locale}.json")))['share_warning'] }
      let(:translation) { displayed(value) }

      it 'is a translated string with a recorded English source' do
        expect(value).to be_a(String)
        expect(value).not_to start_with('*** ')
        expect(value).to include(' [[ ')
      end

      it 'keeps <b>%{board_key}</b> in the displayed translation' do
        expect(translation).to include(ShareWarningLocaleSpec::BOLD_BOARD_KEY)
        expect(translation).to include('%{board_key}')
      end

      it 'records the current English after " [[ "' do
        expect(recorded_english(value)).to eq(english['share_warning'])
        expect(recorded_english(value)).to eq(ShareWarningLocaleSpec::ENGLISH)
      end

      it 'has no other HTML or {{ in the displayed translation' do
        remainder = translation.gsub(ShareWarningLocaleSpec::BOLD_BOARD_KEY, '')
        expect(remainder).not_to match(/<[^>]*>/)
        expect(remainder).not_to include('<')
        expect(remainder).not_to include('>')
        expect(remainder).not_to include('{{')
        expect(translation.scan(/<b>/).length).to eq(1)
        expect(translation.scan(/<\/b>/).length).to eq(1)
      end
    end
  end
end
