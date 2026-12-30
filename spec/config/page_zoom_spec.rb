require 'spec_helper'

# People with low vision pinch to zoom, and browsers such as Chrome on Android obey a page that forbids it.
# app/frontend/app/instance-initializers/ios-field-zoom.js has the one exception, for Safari on iPhone and iPad.
describe 'pinch to zoom' do
  ['app/views/layouts/application.html.erb', 'app/frontend/app/index.html'].each do |page|
    it "is not turned off by #{page}" do
      viewport = File.read(Rails.root.join(page))[/<meta name="viewport"[^>]*>/]
      expect(viewport).to include('width=device-width')
      expect(viewport).not_to match(/user-scalable|maximum-scale/)
    end
  end
end
