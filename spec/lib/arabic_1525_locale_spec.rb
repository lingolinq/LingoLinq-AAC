# frozen_string_literal: true

require 'spec_helper'
require 'json'

# Pins the structure of the three Arabic strings in issue #1525 items 1, 2
# and 4. It does not judge translation meaning; a native speaker still needs
# to read the displayed strings.
#
# WHY THIS EXISTS
#   Arabic was left out of the earlier #1525 locale PRs. #1660 later
#   retranslated Arabic share_warning and no_home_board_set from the current
#   English. On develop, share_warning already used اللوحة and kept
#   <b>%{board_key}</b>, but still said المرتبطة بها, which narrows English
#   "any of your linked boards". no_home_board_set on develop said لوحة
#   رئيسية rather than اللوحة الرئيسية, the home-board term in ar.json and
#   the Arabic glossary. The toast names the preferences screen. The Arabic
#   account rail labels that screen التفضيلات (preferences_lower,
#   account-rail.hbs:87), and the page heading is التفضيلات العامة.
#   Board-detail's sidebar item is إعدادات (nav_preferences); the toast uses
#   the rail label for the destination. On develop, landing_feature_ai_desc
#   omitted opt-in and the training sentence, and recorded the older English.
#   This spec pins those displayed claims as well as the recorded English
#   when a translator note is present.
#
# HOW THE VALUE IS READ
#   approve-board-share.hbs:17 passes key="share_warning" to {{t}}.
#   template_helpers.js:255-256 returns htmlSafe(i18n.t(...)), so the locale
#   text is inserted as HTML and is not escaped.
#   board-detail.js:7815 and 7824 pass no_home_board_set to i18n.t and show
#   the result with modal.notice. modal.js:527-534 routes a simple notice to
#   app_state.show_toast; app-toast.hbs:14 renders {{this.app_state.toast.message}}
#   as text, so leftover HTML would show as tags. The fallback flash-message
#   path in templates/flash-message.hbs:19 also renders {{this.message}} as text.
#   features.hbs:21 and landing-alt-page.hbs:166 pass landing_feature_ai_desc
#   to {{t}}.
#   i18n.js:447-449 uses the locale value when it does not start with "*** ",
#   and renders only the part before a " [[ " translator note.
#   i18n.js:14-21, 469 and 480 escape the interpolated board_key, not the
#   surrounding translation. Extra HTML or "{{" in a translation would
#   therefore render on the share modal and the Features page.
#
# Constants live in this module, not in the `describe` block: a constant
# assigned inside a block is defined at the TOP LEVEL, shared by every spec
# in the run.
module Arabic1525LocaleSpec
  KEYS = %w[share_warning no_home_board_set landing_feature_ai_desc].freeze
  BOLD_BOARD_KEY = '<b>%{board_key}</b>'
  FORBIDDEN_BOARD_WORDS = %w[المنتدى سبورة].freeze
  ENGLISH = {
    'share_warning' =>
      'Someone has shared the board <b>%{board_key}</b> with you. Accepting will give them access to any of your linked boards at the same share level.',
    'no_home_board_set' =>
      "You haven't selected a home board yet. You can set one in your user settings.",
    'landing_feature_ai_desc' =>
      "Describe a topic and LingoLinq's opt-in AI builds communication boards automatically — what used to take hours now takes minutes. Your content is never used to train AI models."
  }.freeze
  OLD_DISPLAY = {
    'share_warning' =>
      'شارك أحد الأشخاص اللوحة <b>%{board_key}</b> معك. إذا وافقت، فسيتمكن من الوصول إلى أيٍّ من لوحاتك المرتبطة بها بمستوى المشاركة نفسه.',
    'no_home_board_set' =>
      'لم تختر لوحة رئيسية بعد. يمكنك تعيينها من تفضيلات حسابك.',
    'landing_feature_ai_desc' =>
      'صف موضوعًا، وسيقوم LingoLinq بإنشاء لوحات تواصل تلقائيًا. ما كان يستغرق ساعات أصبح يستغرق دقائق.'
  }.freeze
  HOME_BOARD_TERM = 'اللوحة الرئيسية'
  PREFERENCES_TERM = 'التفضيلات'
  OPT_IN_TERM = 'تفعيل'
  ONLY_AFTER_TERM = 'إلا بعد'
end

describe 'Arabic locale strings for issue 1525 items 1, 2 and 4' do
  locale_dir = File.expand_path('../../public/locales', __dir__)
  english = JSON.parse(File.read(File.join(locale_dir, 'en.json')))
  arabic = JSON.parse(File.read(File.join(locale_dir, 'ar.json')))

  def displayed(value)
    value.to_s.split(' [[ ', 2)[0]
  end

  def recorded_english(value)
    parts = value.to_s.split(' [[ ', 2)
    parts.length == 2 ? parts[1] : nil
  end

  Arabic1525LocaleSpec::KEYS.each do |key|
    it "keeps the current English #{key}" do
      expect(english[key]).to eq(Arabic1525LocaleSpec::ENGLISH.fetch(key))
    end
  end

  Arabic1525LocaleSpec::KEYS.each do |key|
    describe key do
      let(:value) { arabic[key] }
      let(:translation) { displayed(value) }

      it 'is a translated string with a recorded English source' do
        expect(value).to be_a(String)
        expect(value).not_to start_with('*** ')
        expect(value).to include(' [[ ')
      end

      it 'records the current English after " [[ " when that note is present' do
        if value.to_s.include?(' [[ ')
          expect(recorded_english(value)).to eq(english[key])
          expect(recorded_english(value)).to eq(Arabic1525LocaleSpec::ENGLISH.fetch(key))
        end
      end

      it 'does not use المنتدى or سبورة for board' do
        Arabic1525LocaleSpec::FORBIDDEN_BOARD_WORDS.each do |word|
          expect(translation).not_to include(word)
        end
      end

      it 'has no {{ in the displayed translation' do
        expect(translation).not_to include('{{')
      end

      it 'has a non-empty translation that is not the English source' do
        expect(translation.to_s.strip).not_to be_empty
        expect(translation).not_to eq(english[key])
      end

      it 'is not the develop displayed sentence' do
        expect(translation).not_to eq(Arabic1525LocaleSpec::OLD_DISPLAY.fetch(key))
      end
    end
  end

  describe 'no_home_board_set' do
    let(:translation) { displayed(arabic['no_home_board_set']) }

    it 'uses the home board term اللوحة الرئيسية' do
      expect(translation).to include(Arabic1525LocaleSpec::HOME_BOARD_TERM)
    end

    it 'names Preferences with the Arabic UI label التفضيلات' do
      expect(translation).to include(Arabic1525LocaleSpec::PREFERENCES_TERM)
    end
  end

  describe 'landing_feature_ai_desc' do
    let(:translation) { displayed(arabic['landing_feature_ai_desc']) }

    it 'states that the AI works only after it is turned on and that content is not used for training' do
      expect(translation).to include(Arabic1525LocaleSpec::OPT_IN_TERM)
      expect(translation).to include(Arabic1525LocaleSpec::ONLY_AFTER_TERM)
      expect(translation).to include('لا يُستخدم')
      expect(translation).to include('أبدًا')
      expect(translation).to include('تدريب')
      expect(translation).to include('ساعات')
      expect(translation).to include('دقائق')
    end
  end

  describe 'share_warning' do
    let(:value) { arabic['share_warning'] }
    let(:translation) { displayed(value) }

    it 'keeps <b>%{board_key}</b> in the displayed translation' do
      expect(translation).to include(Arabic1525LocaleSpec::BOLD_BOARD_KEY)
      expect(translation).to include('%{board_key}')
    end

    it 'does not narrow linked boards with بها' do
      expect(translation).not_to include('المرتبطة بها')
      expect(translation).to include('لوحاتك المرتبطة')
    end

    it 'has no other HTML in the displayed translation' do
      remainder = translation.gsub(Arabic1525LocaleSpec::BOLD_BOARD_KEY, '')
      expect(remainder).not_to match(/<[^>]*>/)
      expect(remainder).not_to include('<')
      expect(remainder).not_to include('>')
      expect(translation.scan(/<b>/).length).to eq(1)
      expect(translation.scan(/<\/b>/).length).to eq(1)
    end
  end

  %w[no_home_board_set landing_feature_ai_desc].each do |key|
    describe key do
      let(:translation) { displayed(arabic[key]) }

      it 'has no HTML in the displayed translation' do
        expect(translation).not_to match(/<[^>]*>/)
        expect(translation).not_to include('<')
        expect(translation).not_to include('>')
      end
    end
  end
end
