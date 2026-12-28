# frozen_string_literal: true

require 'spec_helper'
require 'json'

# The language picker (components/choose-locale.js) lists i18n.locales_translated, which is written by
# hand. de, ga and zh_TW had complete files in public/locales for months, but nobody could pick them
# because they were missing from that list, and pl was shown without the auto-translated label.
describe 'UI language picker' do
  source = File.read(Rails.root.join('app/frontend/app/utils/i18n.js'))
  listed = source[/^  locales_translated: \[(.*?)\]/m, 1].to_s.scan(/'([^']+)'/).flatten
  names = source[/^  locales_localized: \{(.*?)^  \}/m, 1].to_s.scan(/^\s*(\w+): "([^"]*)"/).to_h
  files = Dir[Rails.root.join('public/locales/*.json')].map { |f| File.basename(f, '.json') }.sort

  it 'finds the picker list, the native names and the locale files' do
    expect(listed).to include('en')
    expect(names).to include('en' => 'English')
    expect(files).to include('en', 'es')
  end

  it 'lists every locale file once, and nothing else but the backwards test language' do
    expect(listed.map { |l| l.delete('*') }.sort).to eq((files + ['backwards']).sort)
  end

  it 'marks every language with machine-translated strings as auto-translated' do
    machine = files.select { |l| File.read(Rails.root.join("public/locales/#{l}.json")).include?(' [[ ') }
    expect(machine).to include('pl')
    expect(machine - listed.select { |l| l.end_with?('*') }.map { |l| l.delete('*') }).to eq([])
  end

  it 'has a native name for every listed language' do
    expect(listed.map { |l| l.delete('*') } - names.keys).to eq([])
    expect(names.values_at('de', 'ja', 'uk')).to eq(['Deutsch', '日本語', 'Українська'])
  end
end
