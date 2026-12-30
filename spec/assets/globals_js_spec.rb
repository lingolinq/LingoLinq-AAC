require 'spec_helper'
require 'tmpdir'

# app/assets/javascripts/globals.js.erb is compiled by Sprockets the first time a page that includes
# it renders (layouts/application.html.erb). In the test environment that compile must not reload
# the env files: spec_helper.rb loads them once, and spec/support/outside_services.rb then removes
# OPENSYMBOLS_SECRET. A reload in the middle of the run puts a real secret from a local .env back,
# and the specs after it that save boards ask OpenSymbols for a token (#1607).
describe 'globals.js.erb' do
  let(:template) { Rails.root.join('app', 'assets', 'javascripts', 'globals.js.erb') }
  let(:probe) { 'LINGOLINQ_GLOBALS_DOTENV_PROBE' }

  it 'does not load a .env file while it compiles in the test environment' do
    ENV.delete(probe)
    # Also catch a reload that names its file (Dotenv.load(Rails.root.join('.env'))), which the tmp-dir
    # probe below would miss.
    expect(Dotenv).not_to receive(:load)
    expect(Dotenv).not_to receive(:overload)
    Dir.mktmpdir do |dir|
      File.write(File.join(dir, '.env'), "#{probe}=from-dotenv\n")
      Dir.chdir(dir) { ERB.new(File.read(template)).result(binding) }
    end
    expect(ENV[probe]).to eq(nil)
  ensure
    ENV.delete(probe)
  end
end
