# frozen_string_literal: true

require 'spec_helper'
require 'json'

# Pins the structure of `no_home_board_set` in the 8 languages this change
# retranslates. It does not judge translation meaning.
#
# WHY THIS EXISTS
#   Issue #1525 item 2: de, es, ga, ja, ru, uk, zh and zh_TW still showed a
#   machine translation of the old heading "No Home Board Set". That text
#   reads as nonsense (Spanish: "No Home   Juego de tablero"; Russian:
#   "Нет дома   Набор досок"). Current English is a full sentence about setting a
#   home board in user settings. The recorded English after " [[ " was still
#   the old heading, including a <br/> that is not in the current English.
#
# HOW THE VALUE IS READ
#   board-detail.js:7815 and 7824 pass the key to i18n.t and show the result
#   with modal.notice. i18n.js:447-449 uses the locale value when it does not
#   start with "*** ", and renders only the part before a " [[ " translator
#   note. Extra HTML or "{{" in a translation would be shown or interpreted
#   depending on the flash path; this spec allows only the markup and
#   placeholders that current English itself contains (none).
#
# French, Polish and Portuguese are omitted: issue #1525 says those three
# translations are already usable. Arabic is omitted: #1392 and #1393 change
# ar.json.
#
# Constants live in this module, not in the `describe` block: a constant
# assigned inside a block is defined at the TOP LEVEL, shared by every spec
# in the run.
module NoHomeBoardSetLocaleSpec
  LOCALES = %w[de es ga ja ru uk zh zh_TW].freeze
  ENGLISH = "You haven't selected a home board yet. You can set one in your user settings."
  OLD_DISPLAY = {
    'de' => 'No Home Tafelset',
    'es' => 'No Home   Juego de tablero',
    'ga' => 'Gan Baile Tacar Boird',
    'ja' => 'ホームなしボードセット',
    'ru' => 'Нет дома   Набор досок',
    'uk' => 'Немає домашнього Набору дошки',
    'zh' => '没有家板套件',
    'zh_TW' => '無家板組'
  }.freeze
end

describe 'no_home_board_set locale strings' do
  locale_dir = File.expand_path('../../public/locales', __dir__)
  english = JSON.parse(File.read(File.join(locale_dir, 'en.json')))

  def displayed(value)
    value.to_s.split(' [[ ', 2)[0]
  end

  def recorded_english(value)
    parts = value.to_s.split(' [[ ', 2)
    parts.length == 2 ? parts[1] : nil
  end

  def english_markup_and_placeholders(text)
    tags = text.to_s.scan(/<[^>]+>/)
    braces = text.to_s.scan(/%\{[^}]+\}/)
    percents = text.to_s.scan(/%[A-Za-z0-9_]+%/)
    (tags + braces + percents).sort
  end

  it 'keeps the current English no_home_board_set' do
    expect(english['no_home_board_set']).to eq(NoHomeBoardSetLocaleSpec::ENGLISH)
  end

  it 'uses the same German home board word as de home_board' do
    german = JSON.parse(File.read(File.join(locale_dir, 'de.json')))
    home_board_word = displayed(german['home_board'])
    expect(home_board_word).not_to be_empty
    expect(displayed(german['no_home_board_set'])).to include(home_board_word)
  end

  NoHomeBoardSetLocaleSpec::LOCALES.each do |locale|
    describe locale do
      let(:value) { JSON.parse(File.read(File.join(locale_dir, "#{locale}.json")))['no_home_board_set'] }
      let(:translation) { displayed(value) }

      it 'is a translated string with a recorded English source' do
        expect(value).to be_a(String)
        expect(value).not_to start_with('*** ')
        expect(value).to include(' [[ ')
      end

      it 'is not the old nonsense translation' do
        expect(translation).not_to eq(NoHomeBoardSetLocaleSpec::OLD_DISPLAY.fetch(locale))
      end

      it 'has a non-empty translation that is not the English source' do
        expect(translation.to_s.strip).not_to be_empty
        expect(translation).not_to eq(english['no_home_board_set'])
      end

      it 'records the current English after " [[ "' do
        expect(recorded_english(value)).to eq(english['no_home_board_set'])
        expect(recorded_english(value)).to eq(NoHomeBoardSetLocaleSpec::ENGLISH)
      end

      it 'keeps English markup and placeholders and has no other HTML or {{' do
        expect(english_markup_and_placeholders(translation)).to eq(
          english_markup_and_placeholders(english['no_home_board_set'])
        )
        remainder = translation.dup
        english_markup_and_placeholders(english['no_home_board_set']).each do |token|
          remainder = remainder.sub(token, '')
        end
        expect(remainder).not_to match(/<[^>]*>/)
        expect(remainder).not_to include('<')
        expect(remainder).not_to include('>')
        expect(remainder).not_to include('{{')
      end
    end
  end
end
