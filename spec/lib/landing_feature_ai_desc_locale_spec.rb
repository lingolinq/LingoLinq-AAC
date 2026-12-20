# frozen_string_literal: true

require 'spec_helper'
require 'json'

# Pins the structure of `landing_feature_ai_desc` in the 11 languages this
# change retranslates. It does not judge translation meaning; a native speaker
# still needs to read the displayed strings.
#
# WHY THIS EXISTS
#   Issue #1525 item 4: the translations of `landing_feature_ai_desc` were made
#   from older English. They omitted that the AI is opt-in and that content is
#   never used to train AI models. The recorded English after " [[ " was also
#   still the old sentence, which ended at "takes minutes."
#
# HOW THE VALUE IS READ
#   features.hbs:21 and landing-alt-page.hbs:166 pass key="landing_feature_ai_desc"
#   to {{t}}. template_helpers.js:255-256 returns htmlSafe(i18n.t(...)), so the
#   locale text is inserted as HTML and is not escaped.
#   i18n.js:447-449 uses the locale value when it does not start with "*** ",
#   and renders only the part before a " [[ " translator note.
#   Extra HTML or "{{" in a translation would therefore render. Current English
#   contains no tags or placeholders.
#
# Arabic is omitted on purpose: this change leaves ar.json unchanged.
# #1392 and #1393 are closed without merging; their Arabic work landed as
# #1530 and #1531.
#
# Constants live in this module, not in the `describe` block: a constant
# assigned inside a block is defined at the TOP LEVEL, shared by every spec
# in the run.
module LandingFeatureAiDescLocaleSpec
  LOCALES = %w[de es fr ga ja pl pt ru uk zh zh_TW].freeze
  ENGLISH = "Describe a topic and LingoLinq's opt-in AI builds communication boards automatically — what used to take hours now takes minutes. Your content is never used to train AI models."
  OLD_DISPLAY = {
    'de' => 'Beschreiben Sie ein Thema, und LingoLinq erstellt automatisch Kommunikationsboards. Was früher Stunden dauerte, dauert jetzt nur noch Minuten.',
    'es' => 'Describe un tema y LingoLinq crea automáticamente tableros de comunicación. Lo que antes llevaba horas, ahora lleva minutos.',
    'fr' => 'Décrivez un sujet et LingoLinq crée automatiquement des tableaux de communication. Ce qui prenait des heures auparavant ne prend plus que quelques minutes.',
    'ga' => 'Déan cur síos ar thopaic agus tógfaidh LingoLinq boird chumarsáide go huathoibríoch. Tógann sé nóiméid anois rud a thógfadh uaireanta.',
    'ja' => 'トピックを説明するだけで、LingoLinqが自動的にコミュニケーションボードを作成します。以前は数時間かかっていた作業が、今では数分で完了します。',
    'pl' => 'Opisz temat, a LingoLinq automatycznie zbuduje tablice komunikacyjne. To, co kiedyś zajmowało godziny, teraz zajmuje minuty.',
    'pt' => 'Descreva um tópico e o LingoLinq cria pranchas de comunicação automaticamente. O que antes levava horas, agora leva minutos.',
    'ru' => 'Опишите тему, и LingoLinq автоматически создаст коммуникационные доски. То, что раньше занимало часы, теперь занимает минуты.',
    'uk' => 'Опишіть тему, і LingoLinq автоматично створює дошки для спілкування. Те, що раніше займало години, тепер займає хвилини.',
    'zh' => '只需描述一个主题，LingoLinq 即可自动构建沟通板。过去需要数小时才能完成的工作，现在只需几分钟。',
    'zh_TW' => '只要描述一個主題，LingoLinq 即可自動建立溝通板。過去需要數小時才能完成的工作，現在只需幾分鐘。'
  }.freeze
end

describe 'landing_feature_ai_desc locale strings' do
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

  it 'keeps the current English landing_feature_ai_desc' do
    expect(english['landing_feature_ai_desc']).to eq(LandingFeatureAiDescLocaleSpec::ENGLISH)
  end

  LandingFeatureAiDescLocaleSpec::LOCALES.each do |locale|
    describe locale do
      let(:value) { JSON.parse(File.read(File.join(locale_dir, "#{locale}.json")))['landing_feature_ai_desc'] }
      let(:translation) { displayed(value) }

      it 'is a translated string with a recorded English source' do
        expect(value).to be_a(String)
        expect(value).not_to start_with('*** ')
        expect(value).to include(' [[ ')
      end

      it 'is not the old translation of the previous English' do
        expect(translation).not_to eq(LandingFeatureAiDescLocaleSpec::OLD_DISPLAY.fetch(locale))
      end

      it 'has a non-empty translation that is not the English source' do
        expect(translation.to_s.strip).not_to be_empty
        expect(translation).not_to eq(english['landing_feature_ai_desc'])
      end

      it 'records the current English after " [[ "' do
        expect(recorded_english(value)).to eq(english['landing_feature_ai_desc'])
        expect(recorded_english(value)).to eq(LandingFeatureAiDescLocaleSpec::ENGLISH)
      end

      it 'keeps English markup and placeholders and has no other HTML or {{' do
        expect(english_markup_and_placeholders(translation)).to eq(
          english_markup_and_placeholders(english['landing_feature_ai_desc'])
        )
        remainder = translation.dup
        english_markup_and_placeholders(english['landing_feature_ai_desc']).each do |token|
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
