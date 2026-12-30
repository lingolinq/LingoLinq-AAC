require 'spec_helper'

# A sign-in must hand its token only to the browser that finished it. The pop-out hand-back stored the finished
# sign-in under a name the starter chose (`popout_id`) and gave it to anyone who sent that name to /wait/token, so
# whoever started the sign-in could collect another person's token (GHSA-37gc-v2h9-89qq, #1644 section 1).
describe 'sign-in pop-out hand-back', type: :request do
  # The sign-in paths share a 10-per-3-seconds limit (config/initializers/throttling.rb) whose counts live in Redis
  # outside the namespaces cleared between examples, so give each example its own count, as
  # spec/requests/response_compression_spec.rb does.
  around(:each) do |example|
    real_store = Rack::Attack.cache.store
    Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
    example.run
  ensure
    Rack::Attack.cache.store = real_store
  end

  def popout_keys
    RedisInit.default.keys('token_popout_*')
  end

  # Collecting must give no token, whether /wait/token answers "not found" or no longer exists.
  def expect_nothing_collectable(popout_id)
    begin
      post '/wait/token', params: { popout_id: popout_id }
      expect(response.body).not_to include('access_token')
    rescue ActionController::RoutingError
      # The endpoint is gone; nothing can be collected.
    end
  end

  describe 'Google' do
    before(:each) do
      allow(GoogleOAuth).to receive(:enabled?).and_return(true)
      allow(GoogleOAuth).to receive(:client_id).and_return('test-client-id.apps.googleusercontent.com')
      allow(GoogleOAuth).to receive(:client_secret).and_return('test-secret')
    end

    def linked_user(name, sub)
      u = User.process_new({ 'user_name' => name, 'name' => 'Test Student', 'email' => "#{name}@example.com",
                             'password' => 'secret123', 'terms_agree' => true }, { pending: false })
      u.link_google!(sub, email: "#{name}@example.com", name: 'Test Student')
      u
    end

    def state_from_start
      expect(response.status).to eq(302)
      google_url = URI(response.location)
      expect(google_url.host).to eq('accounts.google.com')
      URI.decode_www_form(google_url.query).to_h['state']
    end

    def finish_at_google(state, user, sub)
      allow(GoogleOAuth).to receive(:exchange_code).and_return({
        'sub' => sub, 'email' => "#{user.user_name}@example.com", 'email_verified' => true, 'name' => 'Test Student'
      })
      get '/auth/google/callback', params: { state: state, code: 'code-from-google' }
    end

    [:get, :post].each do |verb|
      it "gives a sign-in started with a popout_id (#{verb}) only to the browser that finished it" do
        user = linked_user("popout_#{verb}_user", "google-sub-popout-#{verb}")
        send(verb, '/auth/google/start', params: { flow: 'login', popout_id: 'chosen-by-starter' })
        state = state_from_start

        reset!
        finish_at_google(state, user, "google-sub-popout-#{verb}")
        expect(response.status).to eq(302)
        expect(response.location).to match(%r{/login\?auth-[^_]+_#{user.user_name}\z})
        expect(response.location).not_to include('google_popout')
        expect(popout_keys).to eq([])

        reset!
        expect_nothing_collectable('chosen-by-starter')
      end
    end

    it 'does not make a long-idle app device from a plain link with app=true' do
      user = linked_user('popout_app_link_user', 'google-sub-popout-app')
      # installed_app too: installed_app? falls back to that param (application_controller.rb), so a start that read it
      # would bring the long-idle device back the same way.
      get '/auth/google/start', params: { flow: 'login', popout_id: 'from-a-link', app: 'true', installed_app: 'true' }
      state = state_from_start
      finish_at_google(state, user, 'google-sub-popout-app')
      expect(response.location).to match(%r{/login\?auth-[^_]+_#{user.user_name}\z})
      expect(popout_keys).to eq([])

      device = user.reload.devices.last
      expect(device.settings['long_token']).not_to eq(true)
      expect(device.inactivity_timeout).to eq(12.hours.to_i)

      reset!
      expect_nothing_collectable('from-a-link')
    end
  end

  describe 'SAML' do
    def sso_member
      org = Organization.create
      org.settings['saml_metadata_url'] = "https://idp.example.com/#{SecureRandom.hex(6)}/meta"
      org.save
      user = User.create
      user.settings['email'] = 'saml_member@example.com'
      user.save
      org.add_user(user.user_name, false, false)
      org.reload
      link = org.link_saml_user(user, { external_id: 'nid-popout' })
      SamlLoginPolicy.record_link!(link, user)

      allow_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).and_return(OneLogin::RubySaml::Settings.new)
      attrs = {}
      allow(attrs).to receive(:fetch).with('email').and_return('saml_member@example.com')
      allow(attrs).to receive(:fetch).with('uid').and_return('whatever')
      allow(attrs).to receive(:multi).with(:role).and_return([])
      assertion = OpenStruct.new({ attributes: attrs, name_id: 'nid-popout', issuers: [org.settings['saml_metadata_url']] })
      allow(assertion).to receive(:is_valid?).and_return(true)
      allow(OneLogin::RubySaml::Response).to receive(:new).and_return(assertion)
      [org, user]
    end

    def consume(org, config = {})
      code = "c#{SecureRandom.hex(6)}"
      RedisInit.default.setex("saml_#{code}", 1.hour.to_i, { org_id: org.global_id }.merge(config).to_json)
      post '/saml/consume', params: { RelayState: code, SAMLResponse: 'ressy' }
    end

    it 'gives a sign-in whose stored config has a popout_id only to the browser that finished it' do
      org, user = sso_member
      consume(org, { popout_id: 'chosen-by-starter' })
      expect(popout_keys).to eq([])
      expect(response.status).to eq(302)
      expect(response.location).to match(%r{/login\?auth-[^_]+_#{user.user_name}\z})

      reset!
      expect_nothing_collectable('chosen-by-starter')
    end

    it 'keeps the normal SAML sign-in in a browser' do
      org, user = sso_member
      consume(org)
      expect(response.status).to eq(302)
      expect(response.location).to match(%r{/login\?auth-[^_]+_#{user.user_name}\z})
    end

    it 'does not store a popout_id when SAML sign-in starts' do
      org, _user = sso_member
      allow_any_instance_of(SessionController).to receive(:saml_settings).and_return('saml_stuff')
      allow_any_instance_of(OneLogin::RubySaml::Authrequest).to receive(:create).and_return('https://idp.example.com/auth')
      get '/saml/init', params: { org_id: org.global_id, app: '1', popout_id: 'chosen-by-starter' }
      expect(response.status).to eq(302)
      stored = RedisInit.default.keys('saml_*').map { |k| JSON.parse(RedisInit.default.get(k)) }
      expect(stored.length).to eq(1)
      expect(stored[0]).not_to have_key('popout_id')
    end
  end
end
