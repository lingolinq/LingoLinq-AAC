require 'spec_helper'
require 'json'

# `count` is not an ordinary placeholder: passing it to i18n.t (app/frontend/app/utils/i18n.js) puts the number
# in front of the string, and i18n_generator.rb writes a zero/one/many string for it. A sentence that shows its
# own number has to take it under another name, such as %{num}, or the number appears twice.
RSpec.describe 'count placeholder in UI strings' do
  Dir[Rails.root.join('public/locales/*.json')].sort.each do |path|
    it "is not used by #{File.basename(path)}" do
      keys = JSON.parse(File.read(path)).select { |_, value| value.to_s.include?('%{count}') }.keys
      expect(keys).to eq([])
    end
  end

  it 'is not used by the frontend source' do
    files = Dir[Rails.root.join('app/frontend/app/**/*.{js,hbs}')]
    expect(files).not_to be_empty
    expect(files.select { |path| File.read(path).include?('%{count}') }).to eq([])
  end
end
