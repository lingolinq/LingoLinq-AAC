# frozen_string_literal: true

require 'spec_helper'
require 'json'

# A translated value is stored as "translation [[ English". The app shows the part before the separator, and
# splits only where there is whitespace on both sides (app/frontend/app/utils/i18n.js, `t`). A value missing
# either space shows the brackets and the English text to the user, as two Polish labels did.
describe 'locale value separator' do
  Dir[Rails.root.join('public/locales/*.json')].sort.each do |path|
    it "has a space on both sides of [[ in #{File.basename(path)}" do
      broken = JSON.parse(File.read(path)).select { |_key, value| value.to_s.match?(/\S\[\[|\[\[\S/) }
      expect(broken.keys).to eq([])
    end
  end
end
