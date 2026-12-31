# frozen_string_literal: true

require 'spec_helper'
require 'json'

# A translated value is stored as "translation [[ English". The app shows the part before the separator, and
# splits only where there is whitespace on both sides (app/frontend/app/utils/i18n.js, `t`). A value with a
# missing space or no separator at all shows the English text to the user, as four Polish labels did.
# The second check skips one-word English: a name such as "Tawasol" can rightly end a translation.
describe 'locale value separator' do
  english = JSON.parse(File.read(Rails.root.join('public/locales/en.json')))

  Dir[Rails.root.join('public/locales/*.json')].sort.each do |path|
    next if File.basename(path) == 'en.json'

    values = JSON.parse(File.read(path)).select { |_key, value| value.is_a?(String) && !value.start_with?('*** ') }

    it "has a space on both sides of [[ in #{File.basename(path)}" do
      broken = values.select { |_key, value| value.match?(/\S\[\[|\[\[\S/) }
      expect(broken.keys).to eq([])
    end

    it "does not run the English onto the translation in #{File.basename(path)}" do
      broken = values.select do |key, value|
        source = english[key].to_s
        source.include?(' ') && !value.include?('[[') && value != source && value.end_with?(" #{source}")
      end
      expect(broken.keys).to eq([])
    end

    # A browser reads "</ b>" as a comment, so the bold or colour it should end runs on to the end of the text.
    it "has no space inside a closing tag in #{File.basename(path)}" do
      broken = values.select { |_key, value| value.match?(%r{</\s}) }
      expect(broken.keys).to eq([])
    end

    it "closes every <b> in #{File.basename(path)}" do
      translations = values.transform_values { |value| value.split(' [[ ').first.to_s }
      broken = translations.select { |_key, text| text.scan('<b>').length != text.scan('</b>').length }
      expect(broken.keys).to eq([])
    end
  end
end
