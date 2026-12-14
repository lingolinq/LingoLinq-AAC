# frozen_string_literal: true

require 'spec_helper'
require 'json'

# Pins the small set of clearly wrong Spanish UI strings corrected in
# public/locales/es.json. Displayed text is the part before " [[ "
# (app/frontend/app/utils/i18n.js:449). A Spanish speaker has not reviewed
# these replacements; strings that already recorded the English source keep that suffix.
#
# Constants live in this module, not in the `describe` block: a constant assigned inside a
# block is defined at the TOP LEVEL, shared by every spec in the run.
module SpanishLocaleClearErrorsSpec
  EXPECTED_DISPLAY = {
    'back' => 'Atrás',
    'home' => 'Inicio',
    'motor_map_cell' => 'Celda',
    'evq_access_cell_aria' => 'Celda',
    'categorize_soon_motor_title' => 'Diseñado para la planificación motora',
    'targeted_motor_map_title' => 'Mapa motor',
    'report_targeted_motor_map' => 'Mapa motor',
    'saved_eval_motor_map' => 'Mapa motor',
    'report_targeted_library' => 'Comparación de bibliotecas',
    'saved_eval_targeted_library' => 'Comparación de bibliotecas',
    'n_users' => '0 usuarios || 1 usuario || %{n} usuarios',
    'n_errors_lower' => '0 errores || 1 error || %{n} errores',
    'n_templates' => '0 Plantillas || 1 Plantilla || %{n} Plantillas',
    'n_goals' => '0 objetivos || 1 objetivo || %{n} objetivos',
    'month_may' => 'Mayo',
    'am' => 'a. m.',
    'pin_label' => 'PIN',
    'empty_goals' => 'Aún no hay objetivos',
    'goal_video' => 'Vídeo del objetivo',
    'add_goal_with_badge' => 'Agregar objetivo con insignia',
    'paint_color_custom' => 'Personalizado',
    'end_time' => 'Hora de finalización',
    'workbook_saving' => 'Guardando…',
    'library_open_symbols_short' => 'opensymbols.org',
    'classic_short_logging' => 'Registro',
    'classic_short_rooms' => 'Salas',
    'rooms_lc' => 'salas',
    'trial_ending3' => 'No ha comprado una licencia %app_name% a largo plazo y no tiene una suscripción activa. Actualmente estás realizando una prueba gratuita. Esperamos que estés aprendiendo mucho y entusiasmado por lo que %app_name% puede hacer. Tu prueba terminará',
    'full_feature_display' => 'Capacidad de visualización y cuadrícula',
    'quick_core' => 'Quick Core',
    'sequoia' => 'Sequoia',
    'vocal_flair' => 'Vocal Flair'
  }.freeze

  UNMARKED_KEYS = %w[back home].freeze
end

describe 'Spanish locale clear errors' do
  def spanish_locale
    @spanish_locale ||= JSON.parse(File.read(File.expand_path('../../public/locales/es.json', __dir__)))
  end

  def english_locale
    @english_locale ||= JSON.parse(File.read(File.expand_path('../../public/locales/en.json', __dir__)))
  end

  def displayed(value)
    value.to_s.split(/\s\[\[\s/, 2)[0]
  end

  def placeholder_set(value)
    text = value.to_s
    text.scan(/%\{[^}]+\}/).sort + text.scan(/%app_name(?:_upper)?%/).sort
  end

  def english_source(key, spanish_value)
    return english_locale[key] if english_locale.key?(key)

    spanish_value.to_s.split(' [[ ', 2)[1]
  end

  it 'has the expected displayed Spanish for each corrected key' do
    mismatches = SpanishLocaleClearErrorsSpec::EXPECTED_DISPLAY.filter_map do |key, expected|
      actual = displayed(spanish_locale[key])
      next if actual == expected

      "#{key}: expected #{expected.inspect}, got #{actual.inspect}"
    end
    expect(mismatches).to be_empty, mismatches.join("\n")
  end

  it 'keeps the recorded English source on corrected strings that already had one' do
    missing_marker = SpanishLocaleClearErrorsSpec::EXPECTED_DISPLAY.keys.reject { |key| SpanishLocaleClearErrorsSpec::UNMARKED_KEYS.include?(key) }.filter_map do |key|
      value = spanish_locale[key].to_s
      next if value.include?(' [[ ')

      "#{key}: #{value.inspect}"
    end
    expect(missing_marker).to be_empty, missing_marker.join("\n")
  end

  it 'keeps the same %{...} and %app_name% placeholders as the English source for each corrected key' do
    mismatches = SpanishLocaleClearErrorsSpec::EXPECTED_DISPLAY.keys.filter_map do |key|
      spanish_value = spanish_locale[key]
      source = english_source(key, spanish_value)
      spanish_set = placeholder_set(displayed(spanish_value))
      english_set = placeholder_set(source)
      next if spanish_set == english_set

      "#{key}: Spanish #{spanish_set.inspect} != English #{english_set.inspect}"
    end
    expect(mismatches).to be_empty, mismatches.join("\n")
  end

  it 'keeps the three plural forms separated by ||' do
    %w[n_users n_errors_lower n_templates n_goals].each do |key|
      forms = displayed(spanish_locale[key]).split(/\s*\|\|\s*/)
      expect(forms.length).to eq(3), "#{key} should keep three forms, got #{forms.inspect}"
      expect(forms[2]).to include('%{n}')
    end
  end
end
