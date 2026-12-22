require 'spec_helper'
require 'zlib'
require 'stringio'

# The app compresses its own text responses (config/initializers/response_compression.rb): a board set's first
# /tree page is about 1.1 MB of JSON and about 160 KB gzipped. Rack::Deflater sits before Rack::ConditionalGet so the
# ETag is computed on the uncompressed body (Rack::ETag skips a streamed gzip body) and 304s keep working.
describe "Response compression", type: :request do
  let(:user) { User.create }
  let(:device) { Device.create(user: user, device_key: 'test browser') }
  let(:token) { device.generate_token!; device.tokens[0] }
  let(:auth) { { 'Authorization' => "Bearer #{token}" } }
  let(:path) { "/api/v1/users/#{user.global_id}/board_revisions" }

  def gunzip(body)
    Zlib::GzipReader.new(StringIO.new(body)).read
  end

  it "gzips a JSON API response for a client that accepts gzip" do
    get path, headers: auth
    plain = response.body
    expect(response.headers['content-encoding']).to eq(nil)

    get path, headers: auth.merge('Accept-Encoding' => 'gzip, deflate, br')
    expect(response.status).to eq(200)
    expect(response.headers['content-encoding']).to eq('gzip')
    expect(response.headers['vary'].to_s).to match(/Accept-Encoding/i)
    expect(gunzip(response.body)).to eq(plain)
  end

  it "still answers a conditional request with a 304" do
    get path, headers: auth.merge('Accept-Encoding' => 'gzip')
    etag = response.headers['etag']
    expect(etag).to be_present
    get path, headers: auth.merge('Accept-Encoding' => 'gzip', 'If-None-Match' => etag)
    expect(response.status).to eq(304)
  end

  it "computes the ETag before compressing, so it is the same with and without gzip" do
    get path, headers: auth
    plain_etag = response.headers['etag']
    get path, headers: auth.merge('Accept-Encoding' => 'gzip')
    expect(response.headers['content-encoding']).to eq('gzip')
    expect(response.headers['etag']).to eq(plain_etag)
  end

  it "does not compress a response from a credential path" do
    # A fresh throttle store, as spec/features/throttling_spec.rb does: earlier /token requests from the same test
    # address would otherwise get a text/plain 429 instead of the token endpoint's own answer.
    real_store = Rack::Attack.cache.store
    Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
    begin
      post '/token', params: { grant_type: 'password', username: 'nobody', password: 'wrong' }, headers: { 'Accept-Encoding' => 'gzip' }
      expect(response.media_type).to eq('application/json')
      expect(response.headers['content-encoding']).to eq(nil)
    ensure
      Rack::Attack.cache.store = real_store
    end
  end

  # The excluded sign-in, valet-credential and admin paths, and look-alikes that must still be compressed (including a
  # credential word in a later segment of an ordinary path, the board data this change is for).
  { '/token' => false, '/wait/token' => false, '/oauth2/token' => false, '/oauth2/token/login' => false,
    '/auth/google/start' => false, '/auth/lookup' => false, '/saml/consume' => false, '/saml/tmp_token' => false,
    '/api/v1/token/refresh' => false, '/api/v1/token_check' => false, '/api/v1/auth/admin' => false,
    '/api/v1/users/1_2/valet_credentials' => false, '/jobby' => false, '/jobby/overview' => false,
    '/api/v1/users/self' => true, '/api/v1/users/1_2/board_revisions' => true, '/api/v1/boards/a/b/tree' => true,
    '/tokens' => true, '/authors' => true, '/api/v1/tokenizer' => true, '/jobbyist' => true, '/sms_consent/abc' => true,
    '/api/v1/boards/example/token/tree' => true, '/api/v1/boards/example/auth/tree' => true, '/wait/tokens' => true,
    '/oauth2x' => true, '/samlx' => true, '/api/v1/token' => false, '/api/v1/users/1_2/x/valet_credentials' => true
  }.each do |path, compress|
    it "#{compress ? 'compresses' : 'does not compress'} #{path}" do
      expect(ResponseCompression.compress?('PATH_INFO' => path)).to eq(compress)
    end
  end

  it "reads the mount point too: a mounted app sees /jobby in SCRIPT_NAME, not in PATH_INFO" do
    expect(ResponseCompression.compress?('SCRIPT_NAME' => '/jobby', 'PATH_INFO' => '/overview')).to eq(false)
    expect(ResponseCompression.compress?('SCRIPT_NAME' => '', 'PATH_INFO' => '/overview')).to eq(true)
  end

  it "does not compress the Resque admin pages, served by the mounted app" do
    allow_any_instance_of(AdminConstraint).to receive(:matches?).and_return(true)
    host! 'lingolinq.test' # Sinatra checks the host when it runs as development (APP_ENV and RACK_ENV unset, as in this spec run)
    get '/jobby/overview', headers: { 'Accept-Encoding' => 'gzip' }
    expect(response.status).to eq(200)
    expect(response.media_type).to eq('text/html')
    expect(response.body).to include('<title>Resque</title>') # Resque answered, not the app's own page (which is also uncompressed HTML)
    expect(response.headers['content-encoding']).to eq(nil)
  end

  describe "configuration" do
    let(:entry) { Rails.application.middleware.middlewares.detect { |m| m.klass == Rack::Deflater } }

    it "runs before Rack::ConditionalGet and Rack::ETag" do
      names = Rails.application.middleware.middlewares.map(&:klass)
      expect(entry).to be_present
      expect(names.index(Rack::Deflater)).to be < names.index(Rack::ConditionalGet)
      expect(names.index(Rack::Deflater)).to be < names.index(Rack::ETag)
    end

    it "compresses text types only" do
      types = entry.args.first[:include]
      expect(types).to include('application/json', 'text/html')
      expect(types.grep(%r{\Aimage/(png|jpeg|gif|webp)|application/(pdf|zip|obf)|audio/|video/})).to eq([])
    end
  end
end
