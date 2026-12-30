require 'spec_helper'

describe SessionController, :type => :controller do
  # The oauth flow here is 
  # 1. A user comes to :oauth, we render the login page
  # 2. A user puts in their credentials, this gets POSTed to :oauth_login
  # 3. If the login succeeds, we redirect to the success page
  #    (either on their server, or :oauth_local)
  # 3.1 If the user rejects, we redirect the same way
  # 4. The server makes a call to :oauth_token to exchange the code for a real token
  
  describe "oauth" do
    it "should not require api token" do
      k = DeveloperKey.create(:redirect_uri => DeveloperKey.oob_uri)
      post :oauth, params: {:client_id => k.key, :redirect_uri => DeveloperKey.oob_uri}
      expect(response).to be_successful
    end
    
    it "should error if the redirect_uri isn't valid" do
      k = DeveloperKey.create(:redirect_uri => DeveloperKey.oob_uri)
      post :oauth, params: {:client_id => k.key, :redirect_uri => "http://www.example.com"}
      expect(response).to be_successful
      expect(assigns[:error]).to eq("bad_redirect_uri")
    end
    
    it "should error if the developer key is invalid" do
      post :oauth, params: {:client_id => "abcdef"}
      expect(response).to be_successful
      expect(assigns[:error]).to eq("invalid_key")
    end
    
    it "should stash to redis and render the login page if correct" do
      k = DeveloperKey.create(:redirect_uri => DeveloperKey.oob_uri)
      post :oauth, params: {:client_id => k.key, :redirect_uri => DeveloperKey.oob_uri, :scope => 'bacon'}
      expect(assigns[:app_name]).to eq("the application")
      expect(assigns[:app_icon]).not_to eq(nil)
      expect(assigns[:code]).not_to eq(nil)
      expect(response).to be_successful
      str = RedisInit.default.get("oauth_#{assigns[:code]}")
      expect(str).not_to eq(nil)
      json = JSON.parse(str)
      expect(json['app_name']).to eq('the application')
      expect(json['scope']).to eq('bacon')
      expect(json['user_id']).to eq(nil)
    end

    it "should not allow setting the scope to full" do
      k = DeveloperKey.create(:redirect_uri => DeveloperKey.oob_uri)
      post :oauth, params: {:client_id => k.key, :redirect_uri => DeveloperKey.oob_uri, :scope => 'full'}
      expect(assigns[:app_name]).to eq("the application")
      expect(assigns[:app_icon]).not_to eq(nil)
      expect(assigns[:code]).not_to eq(nil)
      expect(response).to be_successful
      str = RedisInit.default.get("oauth_#{assigns[:code]}")
      expect(str).not_to eq(nil)
      json = JSON.parse(str)
      expect(json['app_name']).to eq('the application')
      expect(json['scope']).to eq('')
      expect(json['user_id']).to eq(nil)
    end
    
    it "should allow requesting multiple valid scopes" do
      k = DeveloperKey.create(:redirect_uri => DeveloperKey.oob_uri)
      post :oauth, params: {:client_id => k.key, :redirect_uri => DeveloperKey.oob_uri, :scope => 'read_profile:basic_supervision'}
      expect(assigns[:app_name]).to eq("the application")
      expect(assigns[:app_icon]).not_to eq(nil)
      expect(assigns[:code]).not_to eq(nil)
      expect(response).to be_successful
      str = RedisInit.default.get("oauth_#{assigns[:code]}")
      expect(str).not_to eq(nil)
      json = JSON.parse(str)
      expect(json['app_name']).to eq('the application')
      expect(json['scope']).to eq('read_profile:basic_supervision')
      expect(json['user_id']).to eq(nil)
    end

    describe "rendered token_check request" do
      render_views

      it "sends a stored token on the Authorization header, not in the token_check URL" do
        k = DeveloperKey.create(:redirect_uri => DeveloperKey.oob_uri)
        post :oauth, params: {:client_id => k.key, :redirect_uri => DeveloperKey.oob_uri}
        expect(response).to be_successful
        expect(response.body).to include("id='oauth_login'")
        expect(response.body).not_to include('token_check?access_token=')
        expect(response.body).to include("setRequestHeader('Authorization', 'Bearer ' + auth.access_token)")
      end
    end

    it "should restore params from a SAML redirect" do
      k = DeveloperKey.create(:redirect_uri => DeveloperKey.oob_uri)
      RedisInit.default.setex("token_tmp_abcdef", 1.hour.to_i, '229yaot8t24ty9')
      RedisInit.default.setex("oauth_qwerty", 1.hour.to_i, {
        'client_id' => k.key,
        'scope' => 'read_profile',
        'redirect_uri' => DeveloperKey.oob_uri,
        'device_key' => 'a',
        'device_name' => 'b',
        'app_name' => "good app",
        'app_icon' => "http://www.example.com/icon.png"
      }.to_json) rescue nil
      get :oauth, params: {tmp_token: 'abcdef', oauth_code: 'qwerty'}
      expect(assigns[:error]).to eq(nil)
      expect(assigns[:code]).to_not eq(nil)
      expect(assigns[:code]).to_not eq('qwerty')
      expect(assigns[:config]).to eq({
        'client_id' => k.key,
        'scope' => 'read_profile',
        'redirect_uri' => DeveloperKey.oob_uri,
        'device_key' => 'a',
        "authorized_user_id" => nil,
        'device_name' => 'b',
        'app_name' => "the application",
        'app_icon' => "https://opensymbols.s3.amazonaws.com/libraries/arasaac/friends_3.png"        
      })
    end
  end
  
  def key_with_stash(user=nil, redirect_uri=nil)
    @key = DeveloperKey.create(:redirect_uri => (redirect_uri || DeveloperKey.oob_uri))
    @config = {
      'scope' => 'something',
      'redirect_uri' => @key.redirect_uri
    }
    if user
      @config['user_id'] = user.id.to_s
    end
    @code = "abcdefg"
    RedisInit.default.set("oauth_#{@code}", @config.to_json)
  end
  
  describe "oauth_login" do
    it "should not require api token" do
      key_with_stash
      post :oauth_login, params: {:code => @code, :reject => true}
      expect(response).to be_redirect
    end
    
    it "should error when nothing found in redis" do
      post :oauth_login, params: {:code => "abc"}
      expect(response).not_to be_successful
      expect(assigns[:error]).to eq('code_not_found')
    end
    
    it "should error when password is invalid" do
      key_with_stash
      post :oauth_login, params: {:code => @code, :username => "bob", :password => "bob"}
      expect(response).not_to be_successful
      expect(assigns[:error]).to eq('invalid_login')
    end

    it "errors when COPPA parental consent is still pending" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      JsonApi::Json.load_domain('test.host')
      u = User.process_new({
        'user_name' => 'coppa_oauth_kid',
        'name' => 'COPPA OAuth Kid',
        'email' => 'child_coppa_oauth@example.com',
        'password' => 'bacon123',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_coppa_oauth@example.com'
      }, {:pending => true})
      expect(u).to be_persisted
      expect(u.coppa_parental_consent_pending?).to eq(true)

      key_with_stash
      post :oauth_login, params: {:code => @code, :username => 'coppa_oauth_kid', :password => 'bacon123'}
      expect(response).not_to be_successful
      expect(assigns[:error]).to eq('awaiting_parental_consent')
      str = RedisInit.default.get("oauth_#{@code}")
      json = JSON.parse(str)
      expect(json['user_id']).to eq(nil)
    end
    
    it "should redirect to redirect_uri for the developer on reject" do
      key_with_stash
      post :oauth_login, params: {:code => @code, :reject => true}
      expect(response).to be_redirect
      expect(response.location).to match(/\/oauth2\/token\/status\?error=access_denied/)

      key_with_stash(nil, "http://www.example.com/oauth")
      post :oauth_login, params: {:code => @code, :reject => true}
      expect(response).to be_redirect
      expect(response.location).to match(/http:\/\/www\.example\.com\/oauth\?error=access_denied/)

      key_with_stash(nil, "http://www.example.com/oauth?a=bcd")
      post :oauth_login, params: {:code => @code, :reject => true}
      expect(response).to be_redirect
      expect(response.location).to match(/http:\/\/www\.example\.com\/oauth\?a=bcd&error=access_denied/)
    end
    
    it "should update redis stash to include the user on success" do
      key_with_stash
      u = User.new
      u.generate_password("bacon")
      u.save
      post :oauth_login, params: {:code => @code, :username => u.user_name, :password => "bacon"}
      expect(response).to be_redirect
      
      str = RedisInit.default.get("oauth_#{@code}")
      expect(str).not_to eq(nil)
      json = JSON.parse(str)
      expect(json['user_id']).to eq(u.id.to_s)
    end
    
    it "should redirect to redirect_uri for the developer on success" do
      u = User.new
      u.generate_password("bacon")
      u.save

      key_with_stash
      post :oauth_login, params: {:code => @code, :username => u.user_name, :password => "bacon"}
      expect(response).to be_redirect
      expect(response.location).to match(/\/oauth2\/token\/status\?code=\w+/)

      key_with_stash(nil, "http://www.example.com/oauth")
      post :oauth_login, params: {:code => @code, :username => u.user_name, :password => "bacon"}
      expect(response).to be_redirect
      expect(response.location).to match(/http:\/\/www\.example\.com\/oauth\?code=\w+/)

      key_with_stash(nil, "http://www.example.com/oauth?a=bcde")
      post :oauth_login, params: {:code => @code, :username => u.user_name, :password => "bacon"}
      expect(response).to be_redirect
      expect(response.location).to match(/http:\/\/www\.example\.com\/oauth\?a=bcde&code=\w+/)
    end
    
    it "should update the device scopes" do
      u = User.new
      u.generate_password("bacon")
      u.save

      key_with_stash
      post :oauth_login, params: {:code => @code, :username => u.user_name, :password => "bacon"}
      expect(response).to be_redirect
      expect(response.location).to match(/\/oauth2\/token\/status\?code=\w+/)

      str = RedisInit.default.get("oauth_#{@code}")
      expect(str).not_to eq(nil)
      json = JSON.parse(str)
      expect(json['scope']).to eq('something')
      expect(json['user_id']).to eq(u.id.to_s)
    end

    it "should allow authorizing with an approve token from an existing user session" do
      u = User.new
      u.generate_password("bacon")
      u.save

      key_with_stash

      d = Device.create(:user => u, :developer_key_id => 0, :device_key => 'asdf')
      token = d.tokens[0]

      post :oauth_login, params: {:code => @code, :username => u.user_name, :approve_token => token}
      expect(response).to be_redirect
      expect(response.location).to match(/\/oauth2\/token\/status\?code=\w+/)
    end

    it "should redirect to oauth flow if required for user" do
      o = Organization.create
      o.settings['saml_metadata_url'] = 'http://www.example.com/saml/meta'
      o.settings['saml_enforced'] = true
      o.save
      u = User.new
      u.generate_password("bacon")
      u.save
      o.add_user(u.user_name, false, false)
      o.reload
      link = o.link_saml_user(u, {external_id: 'nid-oauth-redirect'})
      SamlLoginPolicy.record_link!(link, u)
      expect(Organization.external_auth_for(u)).to eq(o)

      key_with_stash
      post :oauth_login, params: {:code => @code, :username => u.user_name, :password => "bacon"}
      expect(response).to be_redirect
      expect(response.location).to eq("http://test.host/saml/init?org_id=#{o.global_id}&device_id=saml_auth&embed=1&oauth_code=abcdefg")
    end
  end
  
  describe "oauth_token" do
    it "should not require api token"
    
    it "should fail on invalid developer key" do
      post :oauth_token
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('invalid_key')
    end
    
    it "should fail on invalid developer secret" do
      u = User.create
      key_with_stash(u)
      post :oauth_token, params: {:client_id => @key.key}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('invalid_secret')
    end
    
    it "should fail when token flow not persisted to redis" do
      @key = DeveloperKey.create(:redirect_uri => DeveloperKey.oob_uri)
      post :oauth_token, params: {:client_id => @key.key, :client_secret => @key.secret}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('code_not_found')
    end
    
    it "should fail when user is missing from redis stash" do
      key_with_stash
      post :oauth_token, params: {:code => @code, :client_id => @key.key, :client_secret => @key.secret}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('token_not_ready')
    end

    it "should generate a new token for the user's device and return a json response" do
      u = User.create
      key_with_stash(u)
      post :oauth_token, params: {:code => @code, :client_id => @key.key, :client_secret => @key.secret}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user_name']).to eq(u.user_name)
      d = Device.find_by_global_id(json['access_token'])
      expect(d).not_to eq(nil)
      expect(d.developer_key).to eq(@key)
      expect(d.user).to eq(u)
    end
    
    it "should create a device for the user if not there yet" do
      u = User.create
      key_with_stash(u)
      expect(Device.count).to eq(0)
      post :oauth_token, params: {:code => @code, :client_id => @key.key, :client_secret => @key.secret}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user_name']).to eq(u.user_name)
      d = Device.find_by_global_id(json['access_token'])
      expect(d).not_to eq(nil)
      expect(d.developer_key).to eq(@key)
      expect(d.user).to eq(u)
    end
    
    it "should clear the data from redis on token exchange to prevent replay attacks" do
      u = User.create
      key_with_stash(u)
      expect(Device.count).to eq(0)
      post :oauth_token, params: {:code => @code, :client_id => @key.key, :client_secret => @key.secret}
      expect(response).to be_successful
      expect(RedisInit.default.get("oauth_#{@code}")).to eq(nil)
    end
    
    it "should set specified scopes for the device" do
      u = User.create
      key_with_stash(u)
      @config['scope'] = 'read_profile'
      RedisInit.default.set("oauth_#{@code}", @config.to_json)

      expect(Device.count).to eq(0)
      post :oauth_token, params: {:code => @code, :client_id => @key.key, :client_secret => @key.secret}
      expect(response).to be_successful
      expect(RedisInit.default.get("oauth_#{@code}")).to eq(nil)
      expect(Device.count).to eq(1)
      d = Device.last
      expect(d.permission_scopes).to eq(['read_profile'])
    end
    
    it "should allow settings multiple whitelisted scopes" do
      u = User.create
      key_with_stash(u)
      @config['scope'] = 'read_profile:basic_supervision'
      RedisInit.default.set("oauth_#{@code}", @config.to_json)

      expect(Device.count).to eq(0)
      post :oauth_token, params: {:code => @code, :client_id => @key.key, :client_secret => @key.secret}
      expect(response).to be_successful
      expect(RedisInit.default.get("oauth_#{@code}")).to eq(nil)
      expect(Device.count).to eq(1)
      d = Device.last
      expect(d.permission_scopes).to eq(['read_profile', 'basic_supervision'])
    end

    it "should not set non-whitelisted scopes for the device" do
      u = User.create
      key_with_stash(u)

      expect(Device.count).to eq(0)
      post :oauth_token, params: {:code => @code, :client_id => @key.key, :client_secret => @key.secret}
      expect(response).to be_successful
      expect(RedisInit.default.get("oauth_#{@code}")).to eq(nil)
      expect(Device.count).to eq(1)
      d = Device.last
      expect(d.permission_scopes).to eq([])
    end

    it "should not automatically approve 2fa-required token" do
      u = User.create
      u.assert_2fa!
      u.save
      o = Organization.create(admin: true)
      o.add_manager(u.user_name, true)
      key_with_stash(u)
      @config['scope'] = 'read_profile:basic_supervision'
      RedisInit.default.set("oauth_#{@code}", @config.to_json)

      expect(Device.count).to eq(0)
      post :oauth_token, params: {:code => @code, :client_id => @key.key, :client_secret => @key.secret}
      expect(response).to be_successful
      expect(RedisInit.default.get("oauth_#{@code}")).to eq(nil)
      expect(Device.count).to eq(1)
      d = Device.last
      expect(d.permission_scopes).to eq(['none'])
    end

    it "should approve 2fa-required token if already confirmed" do
      u = User.create
      o = Organization.create(admin: true)
      o.add_manager(u.user_name, true)
      key_with_stash(u)
      @config['scope'] = 'read_profile:basic_supervision'
      @config['approved_2fa'] = true
      RedisInit.default.set("oauth_#{@code}", @config.to_json)

      expect(Device.count).to eq(0)
      post :oauth_token, params: {:code => @code, :client_id => @key.key, :client_secret => @key.secret}
      expect(response).to be_successful
      expect(RedisInit.default.get("oauth_#{@code}")).to eq(nil)
      expect(Device.count).to eq(1)
      d = Device.last
      expect(d.permission_scopes).to eq(['read_profile', 'basic_supervision'])
    end
  end

  describe "oauth_token_refresh" do
    it "should ask for refresh on old tokens" do
      token_user
      @device.settings['keys'][-1]['last_timestamp'] = 6.months.ago.to_i  
      @device.save!
      get :token_check, params: {:access_token => @device.tokens[0]}
      json = assert_success_json
      expect(json['authenticated']).to eq(false)
      expect(json['expired']).to eq(true)
      expect(json['can_refresh']).to eq(true)
    end

    it "should allow refreshing an integration token" do
      token_user
      k = DeveloperKey.create
      @device.developer_key_id = k.id
      @device.save!
      token, refresh = @device.tokens
      post :oauth_token_refresh, params: {'access_token' => token, 'refresh_token' => refresh, 'client_id' => k.key, 'client_secret' => k.secret}
      json = assert_success_json
      expect(json['access_token']).to_not eq(token)
      expect(json['refresh_token']).to eq(refresh)
      expect(@device.reload.settings['keys'].length).to eq(2)
      expect(@device.settings['keys'][0]['timestamp']).to eq(@device.settings['keys'][1]['timestamp'])
      expect(@device.settings['keys'][0]['expire_at']).to be > Time.now.to_i
      expect(@device.settings['keys'][0]['expire_at']).to be < 10.minutes.from_now.to_i
    end

    it "should not allow refreshing a non-integration token" do
      token_user
      k = DeveloperKey.create
      token, refresh = @device.tokens
      post :oauth_token_refresh, params: {'access_token' => token, 'refresh_token' => refresh, 'client_id' => k.key, 'client_secret' => k.secret}
      assert_error('invalid_token')
    end

    it "should error on invalid token" do
      token_user
      k = DeveloperKey.create
      token, refresh = @device.tokens
      post :oauth_token_refresh, params: {'access_token' => 'asdf', 'refresh_token' => refresh, 'client_id' => k.key, 'client_secret' => k.secret}

      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error'] == "Missing user" || json['error'] == "Invalid token").to eq(true)
    end

    it "should error on invalid refresh token" do
      token_user
      k = DeveloperKey.create
      @device.developer_key_id = k.id
      @device.save!
      token, refresh = @device.tokens
      post :oauth_token_refresh, params: {'access_token' => token, 'refresh_token' => 'whatever', 'client_id' => k.key, 'client_secret' => k.secret}
      assert_error('Invalid refresh token')
    end

    it "should error on invalid developer key" do
      token_user
      k = DeveloperKey.create
      @device.developer_key_id = k.id
      @device.save!
      token, refresh = @device.tokens
      post :oauth_token_refresh, params: {'access_token' => token, 'refresh_token' => refresh, 'client_id' => 'xxx', 'client_secret' => k.secret}
      assert_error('invalid_key')
    end

    it "should error on invalid developer secret" do
      token_user
      k = DeveloperKey.create
      @device.developer_key_id = k.id
      @device.save!
      token, refresh = @device.tokens
      post :oauth_token_refresh, params: {'access_token' => token, 'refresh_token' => refresh, 'client_id' => k.key, 'client_secret' => 'secret'}
      assert_error('invalid_secret')
    end

    it "should error on mismatched developer key id" do
      token_user
      k = DeveloperKey.create
      token, refresh = @device.tokens
      post :oauth_token_refresh, params: {'access_token' => token, 'refresh_token' => refresh, 'client_id' => k.key, 'client_secret' => k.secret}
      assert_error('invalid_token')
    end
  end

  describe "oauth_logout" do
    it "should require api token" do
      post :oauth_logout
      assert_missing_token
    end
    it "should log out the device" do
      token_user
      post :oauth_logout
      expect(response).to be_successful
      expect(response.body).to eq({logout: true}.to_json)
      expect(@device.reload.settings['keys']).to eq([])
    end
  end

  describe "oauth_local" do
    it "should not require api token" do
      get :oauth_local
      expect(response).to be_successful
    end
  end

  describe "token" do
    it "should not require api token" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to be_successful
    end
    
    it "should set browser token header" do
      post :token
      expect(response.headers['BROWSER_TOKEN']).not_to eq(nil)
    end
    
    it "should allow logging in with username and password only when browser_token is provided" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user_name']).to eq('fred')
      expect(json['token_type']).to eq('bearer')
      expect(json['access_token']).not_to eq(nil)
      d = Device.find_by_global_id(json['access_token'])
      expect(d).not_to eq(nil)
      expect(d.developer_key_id).to eq(0)
      expect(d.user).to eq(u)
    end

    it "rejects password token when COPPA parental consent is still pending" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      JsonApi::Json.load_domain('test.host')
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_login_kid',
        'name' => 'COPPA Login Kid',
        'email' => 'child_coppa_token@example.com',
        'password' => 'seashell',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_coppa_token@example.com'
      }, {:pending => true})
      expect(u).to be_persisted
      expect(u.coppa_parental_consent_pending?).to eq(true)

      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'coppa_login_kid', :password => 'seashell'}
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('awaiting parental consent')
      expect(json['coppa_parental_consent_pending']).to eq(true)
      expect(json['access_token']).to eq(nil)
    end

    it "rejects password token when COPPA parent email is still required after offboarding" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      JsonApi::Json.load_domain('test.host')
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_need_email_kid',
        'name' => 'COPPA Need Email Kid',
        'email' => 'child_coppa_need_email@example.com',
        'password' => 'seashell',
        'terms_agree' => true
      })
      u.settings['school_authorization'] = {
        'basis' => 'school_official',
        'organization_id' => '1_1',
        'authorized_at' => Time.now.utc.iso8601
      }
      u.save!
      seed_legacy_offboarding_consent!(u)
      expect(u.reload.coppa_needs_parent_email?).to eq(true)

      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'coppa_need_email_kid', :password => 'seashell'}
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('parent email required')
      expect(json['coppa_parent_email_required']).to eq(true)
      expect(json['access_token']).to eq(nil)
    end

    it "rejects password token when COPPA parental consent was revoked" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      JsonApi::Json.load_domain('test.host')
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_revoked_kid',
        'name' => 'COPPA Revoked Kid',
        'email' => 'child_coppa_revoked@example.com',
        'password' => 'seashell',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_coppa_revoked@example.com'
      }, {:pending => true})
      expect(u.grant_parental_consent!(u.settings['coppa']['parent_consent_token'])).to eq(true)
      expect(u.revoke_parental_consent!(u.settings['coppa']['parent_consent_revoke_token'])).to eq(true)

      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'coppa_revoked_kid', :password => 'seashell'}
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('parental consent revoked')
      expect(json['coppa_parental_consent_revoked']).to eq(true)
      expect(json['access_token']).to eq(nil)
    end

    it "rejects password token when COPPA parental consent was declined" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      JsonApi::Json.load_domain('test.host')
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_declined_kid',
        'name' => 'COPPA Declined Kid',
        'email' => 'child_coppa_declined@example.com',
        'password' => 'seashell',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_coppa_declined@example.com'
      }, {:pending => true})
      expect(u.decline_parental_consent!(u.settings['coppa']['parent_consent_token'])).to eq(true)

      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'coppa_declined_kid', :password => 'seashell'}
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('parental consent declined')
      expect(json['coppa_parental_consent_declined']).to eq(true)
      expect(json['access_token']).to eq(nil)
    end
    
#     it "should not respect expired browser token" do
#       token = 15.days.ago.strftime('%Y%j')
#       token += '-' + GoSecure.sha512(token, 'browser_token')
#       expect(GoSecure.valid_browser_token_signature?(token)).to eq(true)
#       expect(GoSecure.valid_browser_token?(token)).to eq(false)
#       u = User.new(:user_name => "fred")
#       u.generate_password("seashell")
#       u.save
#       post :token, :grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'
#       expect(response).not_to be_successful
#       json = JSON.parse(response.body)
#       expect(json['error']).to eq('Invalid authentication attempt')
#     end
    
    it "should error on invalid login attempt" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashells'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid authentication attempt')

      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fredx', :password => 'seashell'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid authentication attempt')
    end
    
    it "should return a json response" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user_name']).to eq('fred')
    end
    
    it "should match on accidental capitalization" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'Fred', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user_name']).to eq('fred')
    end
    
    it "should match on email address" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => 'fred@example.com'})
      u.generate_password("seashell")
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred@example.com', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user_name']).to eq('fred')
    end
    
    it "should not match on email address if more than one user has the same email" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => "fred@example.com"})
      u.generate_password("seashell")
      u.save
      u2 = User.create(:user_name => "fred2", :settings => {:email => "fred@example.com"})
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred@example.com', :password => 'seashells'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid authentication attempt')
    end
    
    it "should create a browser device for the user if not already defined" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      expect(Device.count).to eq(0)
      request.headers['X-INSTALLED-LINGOLINQ'] = 'false'
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['access_token']).not_to eq(nil)
      expect(Device.count).to eq(1)
      d = Device.find_by_global_id(json['access_token'])
      expect(d).not_to eq(nil)
      expect(d.token_type).to eq(:browser)
      expect(d.developer_key_id).to eq(0)
      expect(d.default_device?).to eq(true)
      expect(d.user).to eq(u)
    end
    
    it "should use provided ip address and mobile flag" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      expect(Device.count).to eq(0)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell', :mobile => 'true'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['access_token']).not_to eq(nil)
      expect(Device.count).to eq(1)
      d = Device.find_by_global_id(json['access_token'])
      expect(d).not_to eq(nil)
      expect(d.developer_key_id).to eq(0)
      expect(d.default_device?).to eq(true)
      expect(d.user).to eq(u)
      expect(d.settings['ip_address']).to eq('0.0.0.0')
      expect(d.settings['mobile']).to eq(true)
    end
    
    it "should create a new browser device for the user if specified" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      expect(Device.count).to eq(0)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell', :device_id => "1.235532 Cool Browser"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['access_token']).not_to eq(nil)
      expect(Device.count).to eq(1)
      d = Device.find_by_global_id(json['access_token'])
      expect(d).not_to eq(nil)
      expect(d.developer_key_id).to eq(0)
      expect(d.user).to eq(u)
      expect(d.settings['name']).to eq("Cool Browser")
      expect(d.default_device?).to eq(false)
      expect(d.system_generated?).to eq(true)
    end
    
    it "should use the existing browser device for the user if already defined" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      d = Device.create(:user => u, :device_key => 'default', :developer_key_id => 0)
      d.generate_token!
      expect(Device.count).to eq(1)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['access_token']).not_to eq(nil)
      expect(Device.count).to eq(1)
      d2 = Device.find_by_global_id(json['access_token'])
      expect(d2).to eq(d)
    end

    it "should handle long_token for browser" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      d = Device.create(:user => u, :device_key => 'default', :developer_key_id => 0)
      d.generate_token!
      expect(Device.count).to eq(1)
      request.headers['X-INSTALLED-LINGOLINQ'] = 'false'
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :long_token => true, :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['access_token']).not_to eq(nil)
      expect(Device.count).to eq(1)
      d2 = Device.find_by_global_id(json['access_token'])
      expect(d2).to eq(d)
      expect(d.reload.token_type).to eq(:browser)
      expect(d.settings['long_token']).to eq(true)
      expect(d.settings['long_token_set']).to eq(nil)
    end

    it "should handle no long_token for browser" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      d = Device.create(:user => u, :device_key => 'default', :developer_key_id => 0)
      d.settings['browser'] = true
      d.generate_token!
      expect(Device.count).to eq(1)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['access_token']).not_to eq(nil)
      expect(Device.count).to eq(1)
      d2 = Device.find_by_global_id(json['access_token'])
      expect(d2).to eq(d)
      expect(d.reload.token_type).to eq(:browser)
      expect(d.settings['long_token']).to eq(nil)
      expect(d.settings['long_token_set']).to eq(nil)
    end

    it "header overrides params when conflicting" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "hdrwins")
      u.generate_password("seashell")
      u.save
      request.headers['X-INSTALLED-LINGOLINQ'] = 'false'
      post :token, params: {grant_type: 'password', client_id: 'browser', client_secret: token, username: 'hdrwins', password: 'seashell', installed_app: 'true'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      device = Device.find_by_global_id(json['access_token'])
      expect(device.token_type).to eq(:browser)
      expect(device.settings['browser']).to eq(true)
      expect(device.settings['app']).to be_nil
    end

    it "sets browser from installed_app param when header is absent" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "parambrowser")
      u.generate_password("seashell")
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'parambrowser', :password => 'seashell', :installed_app => 'false'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      d = Device.find_by_global_id(json['access_token'])
      expect(d.token_type).to eq(:browser)
      expect(d.settings['browser']).to eq(true)
      expect(d.settings['app']).to eq(nil)
    end

    it "ignores non-canonical header and uses installed_app param for app on token" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "garbagehdrapp")
      u.generate_password("seashell")
      u.save
      request.headers['X-INSTALLED-LINGOLINQ'] = 'maybe'
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'garbagehdrapp', :password => 'seashell', :installed_app => 'true'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      d = Device.find_by_global_id(json['access_token'])
      expect(d.token_type).to eq(:app)
      expect(d.settings['app']).to eq(true)
      expect(d.settings['browser']).to eq(nil)
    end

    it "clears stale browser flag when same device logs in as app" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "stalebrowser")
      u.generate_password("seashell")
      u.save
      d = Device.create(:user => u, :device_key => 'default', :developer_key_id => 0)
      d.settings['browser'] = true
      d.save!
      request.headers['X-INSTALLED-LINGOLINQ'] = 'true'
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'stalebrowser', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      d2 = Device.find_by_global_id(json['access_token'])
      expect(d2).to eq(d)
      d.reload
      expect(d.settings['browser']).to eq(nil)
      expect(d.settings['app']).to eq(true)
      expect(d.token_type).to eq(:app)
    end

    it "clears stale app flag when same device logs in as browser" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "staleapp")
      u.generate_password("seashell")
      u.save
      d = Device.create(:user => u, :device_key => 'default', :developer_key_id => 0)
      d.settings['app'] = true
      d.save!
      request.headers['X-INSTALLED-LINGOLINQ'] = 'false'
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'staleapp', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      d2 = Device.find_by_global_id(json['access_token'])
      expect(d2).to eq(d)
      d.reload
      expect(d.settings['app']).to eq(nil)
      expect(d.settings['browser']).to eq(true)
      expect(d.token_type).to eq(:browser)
    end

    it "should handle long_token for app" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      d = Device.create(:user => u, :device_key => 'default', :developer_key_id => 0)
      d.generate_token!
      expect(Device.count).to eq(1)
      request.headers['X-INSTALLED-LINGOLINQ'] = 'true'
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :long_token => true, :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['access_token']).not_to eq(nil)
      expect(Device.count).to eq(1)
      d2 = Device.find_by_global_id(json['access_token'])
      expect(d2).to eq(d)
      expect(d.reload.token_type).to eq(:app)
      expect(d.settings['long_token']).to eq(true)
      expect(d.settings['long_token_set']).to eq(nil)
    end

    it "should handle no long_token for app" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      d = Device.create(:user => u, :device_key => 'default', :developer_key_id => 0)
      d.settings['app'] = true
      d.generate_token!
      expect(Device.count).to eq(1)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['access_token']).not_to eq(nil)
      expect(Device.count).to eq(1)
      d2 = Device.find_by_global_id(json['access_token'])
      expect(d2).to eq(d)
      expect(d.reload.token_type).to eq(:app)
      expect(d.settings['long_token']).to eq(nil)
      expect(d.settings['long_token_set']).to eq(nil)
    end

    it "should note a user name change if the password is correct" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.rename_to('freddy')
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}
      expect(response).to_not be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('User name was changed')
      expect(json['user_name']).to eq('freddy')
    end
    
    it "should not note a user name change if the password is incorrect" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.rename_to('freddy')
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashells'}
      expect(response.code).to_not eq(200)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid authentication attempt')
    end
    
    it "should throttle to prevent brute force attacks" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      10.times do 
        post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['user_name']).to eq('fred')
      end
    end
    
    it "should include permissions scopes in the response" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => 'fred@example.com'})
      u.generate_password("seashell")
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred@example.com', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['scopes']).to eq(['full'])
      expect(json['modeling_session']).to eq(false)
    end

    it "should make a valid token for an eval login" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => 'fred@example.com'})
      u.subscription_override('eval')
      u.generate_password("seashell")
      u.save
      expect(u.billing_state).to eq(:eval_communicator)
      post :token, params: {:device_id => 'asdf1', :grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred@example.com', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['token_type']).to eq('bearer')
    end

    it "should make a temporary token for a second eval login" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => 'fred@example.com'})
      u.subscription_override('eval')
      u.generate_password("seashell")
      u.save
      expect(u.billing_state).to eq(:eval_communicator)
      post :token, params: {:device_id => 'asdf1', 'installed_app' => 'true', :grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred@example.com', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['token_type']).to eq('bearer')
      d = Device.last
      expect(d.token_type).to eq(:app)

      post :token, params: {:device_id => 'asdf2', 'installed_app' => 'true', :grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred@example.com', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['temporary_device']).to eq(true)
    end

    it "should not count temporary tokens when checking if already logged-in for an eval login" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => 'fred@example.com'})
      u.subscription_override('eval')
      u.generate_password("seashell")
      u.save
      expect(u.billing_state).to eq(:eval_communicator)
      post :token, params: {:device_id => 'asdf1', 'installed_app' => 'true', :grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred@example.com', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['token_type']).to eq('bearer')
      d = Device.last
      expect(d.token_type).to eq(:app)

      post :token, params: {:device_id => 'asdf2', 'installed_app' => 'true', :grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred@example.com', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['temporary_device']).to eq(true)

      d.destroy
      post :token, params: {:device_id => 'asdf3', 'installed_app' => 'true', :grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred@example.com', :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['temporary_device']).to_not eq(true)
    end

    it "should log in correctly with a valet login" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => 'fred@example.com'})
      u.generate_password("seashell")
      u.process({valet_login: true, valet_password: 'baconator'}, {updater: u})
      u.save
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => "model@#{u.global_id.sub(/_/, '.')}", :password => 'baconator'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['scopes']).to eq(['full', 'modeling'])
      expect(json['modeling_session']).to eq(true)
    end

    it "should mark when a valet login is used, and notify the user" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => 'fred@example.com'})
      u.generate_password("seashell")
      u.process({valet_login: true, valet_password: 'baconator'}, {updater: u})
      u.save
      expect(u.reload.settings['valet_password_at']).to eq(nil)
      expect(UserMailer).to receive(:schedule_delivery).with(:valet_password_used, u.global_id)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => "model@#{u.global_id.sub(/_/, '.')}", :password => 'baconator'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['scopes']).to eq(['full', 'modeling'])
      expect(json['modeling_session']).to eq(true)
      expect(u.reload.settings['valet_password_at']).to_not eq(nil)
      expect(u.reload.settings['valet_password_at']).to be > Time.now.to_i - 5
    end

    it "should disable a used valet login when the regular login is used" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => 'fred@example.com'})
      u.generate_password("seashell")
      u.process({valet_login: true, valet_password: 'baconator'}, {updater: u})
      u.save
      expect(u.valet_allowed?).to eq(true)
      expect(u.reload.settings['valet_password_at']).to eq(nil)
      expect(UserMailer).to receive(:schedule_delivery).with(:valet_password_used, u.global_id)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => "model@#{u.global_id.sub(/_/, '.')}", :password => 'baconator'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['scopes']).to eq(['full', 'modeling'])
      expect(json['modeling_session']).to eq(true)
      expect(u.reload.settings['valet_password_at']).to_not eq(nil)
      expect(u.reload.settings['valet_password_at']).to be > Time.now.to_i - 5
      expect(u.reload.settings['valet_password_disabled']).to eq(nil)

      expect(u.valet_allowed?).to eq(true)
      expect(UserMailer).to_not receive(:schedule_delivery).with(:valet_password_used, u.global_id)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => "model@#{u.global_id.sub(/_/, '.')}", :password => 'baconator'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['scopes']).to eq(['full', 'modeling'])
      expect(json['modeling_session']).to eq(true)
      expect(u.reload.settings['valet_password_at']).to_not eq(nil)
      expect(u.reload.settings['valet_password_at']).to be > Time.now.to_i - 5
      expect(u.reload.settings['valet_password_disabled']).to eq(nil)

      expect(u.valet_allowed?).to eq(true)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => "fred@example.com", :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['token_type']).to eq('bearer')
      expect(json['scopes']).to eq(['full'])
      expect(u.reload.settings['valet_password_at']).to eq(nil)
      expect(u.reload.settings['valet_password_disabled']).to_not eq(nil)
      expect(u.reload.settings['valet_password_disabled']).to be > Time.now.to_i - 5

      expect(u.valet_allowed?).to eq(false)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => "model@#{u.global_id.sub(/_/, '.')}", :password => 'baconator'}
      expect(response).to_not be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid authentication attempt')
    end

    it "should not disable an unused valet login when the regular login is used" do
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred", :settings => {'email' => 'fred@example.com'})
      u.generate_password("seashell")
      u.process({valet_login: true, valet_password: 'baconator'}, {updater: u})
      u.save
      expect(u.valet_allowed?).to eq(true)
      expect(u.reload.settings['valet_password_at']).to eq(nil)

      expect(u.valet_allowed?).to eq(true)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => "fred@example.com", :password => 'seashell'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['token_type']).to eq('bearer')
      expect(json['scopes']).to eq(['full'])
      expect(u.reload.settings['valet_password_at']).to eq(nil)
      expect(u.reload.settings['valet_password_disabled']).to eq(nil)
      
      expect(UserMailer).to receive(:schedule_delivery).with(:valet_password_used, u.global_id)
      post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => "model@#{u.global_id.sub(/_/, '.')}", :password => 'baconator'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['scopes']).to eq(['full', 'modeling'])
      expect(json['modeling_session']).to eq(true)
      expect(u.reload.settings['valet_password_at']).to_not eq(nil)
      expect(u.reload.settings['valet_password_at']).to be > Time.now.to_i - 5
      expect(u.reload.settings['valet_password_disabled']).to eq(nil)
    end
  end

  describe "token_check" do
    it "should not require api token" do
      get :token_check
      expect(response).to be_successful
    end
    
    it "should set the browser token header" do
      get :token_check
      expect(response.headers['BROWSER_TOKEN']).not_to eq(nil)
    end
    
    it "should check for a valid api token and respond accordingly" do
      get :token_check
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['authenticated']).to eq(false)
      
      token_user
      get :token_check, params: {:access_token => @device.tokens[0]}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['authenticated']).to eq(true)
      expect(json['user_name']).to eq(@user.user_name)
      
      device = Device.find(@device.id)
      expect(device.settings).not_to eq(nil)
      expect(device.settings).not_to eq("null")
      expect(device.settings['keys'][0]['value']).to eq(@device.tokens[0])
    end

    it "authenticates from the Authorization header when the query has no access_token" do
      token_user
      request.headers['Authorization'] = "Bearer #{@device.tokens[0]}"
      get :token_check, params: { rnd: '1' }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['authenticated']).to eq(true)
      expect(json['user_name']).to eq(@user.user_name)
      expect(json['user_id']).to eq(@user.global_id)
    end

    it "does not authenticate a header token when the query says access_token=none" do
      token_user
      request.headers['Authorization'] = "Bearer #{@device.tokens[0]}"
      get :token_check, params: { access_token: 'none', rnd: '1' }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['authenticated']).to eq(false)
    end

    it "checks the query token, not a different header token, when both are sent" do
      token_user
      other_device = Device.create(:user => User.create, :developer_key_id => 0, :device_key => 'other')
      request.headers['Authorization'] = "Bearer #{other_device.tokens[0]}"
      get :token_check, params: { access_token: @device.tokens[0], rnd: '1' }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['authenticated']).to eq(true)
      expect(json['user_id']).to eq(@user.global_id)
    end

    it "should error correctly (honor skip_on_token_check) on expired or invalid tokens" do
      token_user
      d = @user.devices[0]
      d.settings['disabled'] = true
      d.save
      get :token_check, params: {:access_token => @device.tokens[0]}
      expect(response).to be_successful
      expect(assigns[:cached]).to eq(nil)
      json = JSON.parse(response.body)
      expect(json['authenticated']).to eq(false)
    end

    it "should used cached values on repeat requests" do
      token_user
      get :token_check, params: {:access_token => @device.tokens[0]}
      expect(response).to be_successful
      expect(assigns[:cached]).to eq(nil)
      json = JSON.parse(response.body)
      expect(json['authenticated']).to eq(true)
      expect(json['user_name']).to eq(@user.user_name)

      get :token_check, params: {:access_token => @device.tokens[0]}
      expect(assigns[:cached]).to eq(true)
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['authenticated']).to eq(true)
      expect(json['user_name']).to eq(@user.user_name)
    end

    it "should notify if the token is expired" do
      token_user
      token = @device.tokens[0]
      @device.settings['keys'][-1]['timestamp'] = 10.years.ago.to_i  
      @device.settings['long_token'] = false
      @device.save!
      expect(@device.token_timeout).to eq(28.days.to_i)
      get :token_check, params: {:access_token => token}
      json = assert_success_json
      expect(json['authenticated']).to eq(false)
      expect(json['expired']).to eq(true)
      expect(json['can_refresh']).to eq(nil)
    end

    it "should notify if the token has been inactive too long" do
      token_user
      @device.settings['keys'][-1]['last_timestamp'] = 6.months.ago.to_i  
      @device.save!
      get :token_check, params: {:access_token => @device.tokens[0]}
      json = assert_success_json
      expect(json['authenticated']).to eq(false)
      expect(json['expired']).to eq(true)
      expect(json['can_refresh']).to eq(true)
    end

    it "should respond correctly for a valet token" do
      token_user
      @device.settings['valet'] = true
      @device.save!
      get :token_check, params: {:access_token => @device.tokens[0]}
      json = assert_success_json
      expect(json['authenticated']).to eq(true)
      expect(json['scopes']).to eq(['full', 'modeling'])
      expect(json['modeling_session']).to eq(true)
    end

    it "should retrieve a tmp_token correctly" do
      @tmp_token = true
      token_user
      token = RedisInit.default.setex("token_tmp_2387yt78iy78tay24", 10.minutes.to_i, @device.tokens[0])
      get :token_check, params: {:tmp_token => '2387yt78iy78tay24'}
      json = assert_success_json
      expect(json['authenticated']).to eq(true)
      expect(json['scopes']).to eq(['full'])
    end

    it "should send the 2fa URI if 2fa is required but not yet confirmed" do
      token_user
      @user.assert_2fa!
      expect(@user.reload.state_2fa).to eq({required: true, verified: false})
      @device.generate_token!(true)
      get :token_check, params: {:access_token => @device.tokens[0], '2fa_code' => 'abcdefg', :include_token => true}
      expect(response).to have_http_status(401)
      json = JSON.parse(response.body)
      expect(json['authenticated']).to eq(false)
      expect(json['scopes']).to eq(nil)
      expect(json['valid_2fa']).to eq(false)
      expect(json['token']).to_not eq(nil)
      expect(json['token']['set_2fa']).to eq("otpauth://totp/LingoLinq:#{@user.user_name}:?secret=#{@user.settings['2fa']['secret']}&issuer=LingoLinq")
      expect(json['token']['missing_2fa']).to eq(true)

      totp = ROTP::TOTP.new(@user.settings['2fa']['secret'], issuer: 'LingoLinq')
      code = totp.at(Time.now)
      get :token_check, params: {:access_token => @device.tokens[0], '2fa_code' => code, :include_token => true}
      json = assert_success_json
      expect(json['authenticated']).to eq(true)
      expect(json['valid_2fa']).to eq(true)
      expect(@device.reload.missing_2fa?).to eq(false)
      expect(json['scopes']).to eq(['full'])
      expect(json['token']).to_not eq(nil)
      expect(json['token']['set_2fa']).to eq(nil)
      # The frontend saves this token as the session only when it no longer says missing_2fa
      # (app/frontend/app/services/session.js confirm_authentication, #1403).
      expect(json['token']['missing_2fa']).to eq(nil)
    end
  end

  describe "auth_admin" do
    it "should require an api tokne" do
      post :auth_admin
      json = assert_success_json
      expect(json['success']).to eq(false)
    end

    it "should require admin role" do
      token_user
      post :auth_admin
      json = assert_success_json
      expect(json['success']).to eq(false)
    end

    it "should set a cookie and return success" do
      token_user
      @user.settings['admin'] = true
      @user.save
      post :auth_admin
      json = assert_success_json
      expect(json['success']).to eq(true)
      expect(response.cookies['admin_token']).to_not eq(nil)
      user_id = Permissable.permissions_redis.get("/admin/auth/#{response.cookies['admin_token']}")
      expect(user_id).to eq(@user.global_id)
    end
  end

  describe "saml" do
    # SAML workflow
    # 1a. A user tries to authenticate, but saml is required so redirect
    # 1b. A user enters a saml-configured user name or shortcut, and is redirected
    # 2. SAML provider POSTs back to /consume with issuer and user identity info
    # 3. We validate the signature, find the org-issuer and user in that org
    # 4a. For auth, we generate an auth token and either redirect or window.parent.postMessage
    # 4b. For linking, we make the connection and redirect to the user's profile page

    describe "auth_lookup" do
      it "should error on no result" do
        o = Organization.create
        o.settings['saml_metadata_url'] = "assdf"
        o.settings['saml_enforced'] = true
        o.save
        u = User.create
        u.settings['email'] = 'bob@yahoo.com'
        u.save
        o.add_user(u.user_name, false, false)
        o.reload
        expect(o.external_auth_key).to_not eq(nil)
        expect(Organization.external_auth_for(u)).to eq(o)
        post :auth_lookup, params: {ref: 'bobx@yahoo.com'}
        json = assert_error("no result found")
      end

      it "should return an org url by issuer" do
        o = Organization.create
        o.settings['saml_metadata_url'] = "assdf"
        o.settings['saml_enforced'] = true
        o.save
        post :auth_lookup, params: {ref: 'assdf'}
        json = assert_success_json
        expect(json['url']).to eq("http://test.host/saml/init?org_id=#{o.global_id}&device_id=saml_auth")
      end

      it "should return an org url by issuer shortcut" do
        o = Organization.create
        o.settings['saml_metadata_url'] = "assdf"
        o.settings['saml_enforced'] = true
        o.save
        o.process({external_auth_shortcut: 'bacon', 'saml_metadata_url' => 'aassdf'}, {updater: User.create})
        expect(Organization.find_by_saml_issuer('bacon')).to eq(o)
        post :auth_lookup, params: {ref: 'bacon'}
        json = assert_success_json
        expect(json['url']).to eq("http://test.host/saml/init?org_id=#{o.global_id}&device_id=saml_auth")
      end

      it "should return an org url by global id" do
        o = Organization.create
        o.settings['saml_metadata_url'] = "assdf"
        o.settings['saml_enforced'] = true
        o.save
        post :auth_lookup, params: {ref: o.global_id}
        json = assert_success_json
        expect(json['url']).to eq("http://test.host/saml/init?org_id=#{o.global_id}&device_id=saml_auth")
      end

      it "should error on org without config" do
        o = Organization.create
        post :auth_lookup, params: {ref: o.global_id}
        assert_error("no result found")
      end

      it "should return an org url by user name" do
        o = Organization.create
        o.settings['saml_metadata_url'] = "assdf"
        o.settings['saml_enforced'] = true
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload
        expect(o.external_auth_key).to_not eq(nil)
        expect(Organization.external_auth_for(u)).to eq(o)
        post :auth_lookup, params: {ref: u.user_name}
        json = assert_success_json
        expect(json['url']).to eq("http://test.host/saml/init?org_id=#{o.global_id}&device_id=saml_auth")
      end

      it "should require a valid user to connect" do
        o = Organization.create
        o.settings['saml_metadata_url'] = "assdf"
        o.settings['saml_enforced'] = true
        o.save
        post :auth_lookup, params: {ref: o.global_id, user_id: 'asdf'}
        assert_not_found('asdf')
      end

      it "should require auth to connect to a user" do
        o = Organization.create
        o.settings['saml_metadata_url'] = "assdf"
        o.settings['saml_enforced'] = true
        o.save
        u = User.create
        post :auth_lookup, params: {ref: o.global_id, user_id: u.global_id}
        assert_unauthorized
      end

      it "should pass a temporary token to allow connecting to a user" do
        token_user
        o = Organization.create
        o.settings['saml_metadata_url'] = "assdf"
        o.settings['saml_enforced'] = true
        o.save
        expect(GoSecure).to receive(:nonce).with('saml_tmp_token').and_return('abcdefg')
        post :auth_lookup, params: {ref: o.global_id, user_id: @user.global_id}
        json = assert_success_json
        expect(json['url']).to eq("http://test.host/saml/init?org_id=#{o.global_id}&device_id=saml_auth&user_id=#{@user.global_id}&tmp_token=abcdefg")
      end

      it "should return an org url by user email" do
        o = Organization.create
        o.settings['saml_metadata_url'] = "assdf"
        o.settings['saml_enforced'] = true
        o.save
        u = User.create
        u.settings['email'] = 'bob@yahoo.com'
        u.save
        o.add_user(u.user_name, false, false)
        o.reload
        expect(o.external_auth_key).to_not eq(nil)
        expect(Organization.external_auth_for(u)).to eq(o)
        post :auth_lookup, params: {ref: 'bob@yahoo.com'}
        json = assert_success_json
        expect(json['url']).to eq("http://test.host/saml/init?org_id=#{o.global_id}&device_id=saml_auth")
      end
    end

    describe "saml_start" do
      it "should error without invalid org" do
        get 'saml_start', params: {}
        expect(response.body).to eq('Org missing')
      end

      it "should error without configured org" do
        o = Organization.create
        get 'saml_start', params: {org_id: o.global_id}
        expect(response.body).to eq('Org not set up for external auth')
      end

      it "should error if invalid user passed" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        get 'saml_start', params: {org_id: o.global_id, user_id: 'asdf'}
        expect(response.body).to eq('Could not connect external login to user account')
      end

      it "should error if not allowed to link for user" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        get 'saml_start', params: {org_id: o.global_id, user_id: u.global_id}
        expect(response.body).to eq('Could not connect external login to user account')
      end

      it "should redirect on success" do
        token_user
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        RedisInit.default.setex("token_tmp_abcdefg", 15.minutes.to_i, @device.tokens[0])
        expect(GoSecure).to receive(:nonce).with('saml_session_code').and_return('baconator')
        expect_any_instance_of(SessionController).to receive(:saml_settings).and_return("saml_stuff")
        expect_any_instance_of(OneLogin::RubySaml::Authrequest).to receive(:create).with("saml_stuff", :RelayState => 'baconator').and_return("https://www.example.com/saml/auth")
        get 'saml_start', params: {org_id: o.global_id, user_id: @user.global_id, tmp_token: 'abcdefg'}        
        expect(response).to be_redirect
        expect(response.location).to eq("https://www.example.com/saml/auth")
        expect(assigns[:saml_code]).to_not eq(nil)
        config = JSON.parse(RedisInit.default.get("saml_#{assigns[:saml_code]}"))
        expect(config).to_not eq(nil)
        expect(config).to eq({
          "device_id" => "unnamed device",
          "org_id" => o.global_id,
          "auth_user_id" => @user.global_id,
          "user_id" => @user.global_id,
          "app" => false,
        })
      end

      it "should store configuration for retrieval" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        expect_any_instance_of(SessionController).to receive(:saml_settings).and_return("saml_stuff")
        expect(GoSecure).to receive(:nonce).with('saml_session_code').and_return('baconator')
        expect_any_instance_of(OneLogin::RubySaml::Authrequest).to receive(:create).with("saml_stuff", :RelayState => 'baconator').and_return("https://www.example.com/saml/auth")
        get 'saml_start', params: {org_id: o.global_id, app: '1', embed: '1', oauth_code: 'asdfjkl', device_id: 'my-device'}
        expect(response).to be_redirect
        expect(response.location).to eq("https://www.example.com/saml/auth")
        expect(assigns[:saml_code]).to_not eq(nil)
        config = JSON.parse(RedisInit.default.get("saml_#{assigns[:saml_code]}"))
        expect(config).to_not eq(nil)
        expect(config).to eq({
          "device_id" => "my-device",
          "org_id" => o.global_id,
          'app' => true,
          'embed' => true,
          'oauth_code' => 'asdfjkl'
        })
      end

      it "does not treat 'false' string as true for app param" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        expect_any_instance_of(SessionController).to receive(:saml_settings).and_return("saml_stuff")
        expect(GoSecure).to receive(:nonce).with('saml_session_code').and_return('baconator')
        expect_any_instance_of(OneLogin::RubySaml::Authrequest).to receive(:create).with("saml_stuff", :RelayState => 'baconator').and_return("https://www.example.com/saml/auth")
        get 'saml_start', params: {org_id: o.global_id, app: 'false'}
        expect(response).to be_redirect
        stored = JSON.parse(RedisInit.default.get("saml_#{assigns[:saml_code]}"))
        expect(stored['app']).to eq(false)
      end

      it "should include popout_id if defined" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        expect_any_instance_of(SessionController).to receive(:saml_settings).and_return("saml_stuff")
        expect(GoSecure).to receive(:nonce).with('saml_session_code').and_return('baconator')
        expect_any_instance_of(OneLogin::RubySaml::Authrequest).to receive(:create).with("saml_stuff", :RelayState => 'baconator').and_return("https://www.example.com/saml/auth")
        get 'saml_start', params: {org_id: o.global_id, app: '1', popout_id: 'baconator', device_id: 'my-device'}
        expect(response).to be_redirect
        expect(response.location).to eq("https://www.example.com/saml/auth")
        expect(assigns[:saml_code]).to_not eq(nil)
        config = JSON.parse(RedisInit.default.get("saml_#{assigns[:saml_code]}"))
        expect(config).to_not eq(nil)
        expect(config).to eq({
          "device_id" => "my-device",
          "org_id" => o.global_id,
          'popout_id' => 'baconator',
          'app' => true,
        })
      end
      
    end

    describe "saml_metadata" do
      it "should error without org_id" do
        get 'saml_metadata'
        expect(response.body).to eq("Error: no org specified")
      end

      it "should error without configured org" do
        org = Organization.create
        get 'saml_metadata', params: {org_id: org.global_id}
        expect(response.body).to eq("Error: org not configured")
      end

      it "should return valid xml" do
        org = Organization.create
        org.settings['saml_metadata_url'] = 'whatever'
        org.save

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('whatever', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
    
        get 'saml_metadata', params: {org_id: org.global_id}
        xml = Nokogiri(response.body)
        expect(xml.css('mdui|DisplayName')[0].content).to eq('LingoLinq')
        expect(xml.css('md|AssertionConsumerService')[0]['Location']).to eq("http://test.host/saml/consume?org_id=#{org.global_id}")
      end
    end
    
    describe "saml_consume" do
      it "should error without valid config code" do
        RedisInit.default.del("saml_watermelon")
        post 'saml_consume', params: {}
        expect(assigns[:error]).to eq('Missing auth session code')

        post 'saml_consume', params: {RelayState: 'watermelon'}
        expect(assigns[:error]).to eq('Auth session lost')
      end

      it "should require an org that matches the config and issuer" do
        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon'}
        expect(assigns[:error]).to eq('Provider not found in the system')

        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('user_name')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '',
          issuers: ['http://test.host/saml/meta'],
        })
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        expect(assigns[:error]).to eq('Org mismatch')
      end

      it "should error if trying to connect via unauthorized user" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        u2 = User.create
        o.add_user(u.user_name, false, false)
        o.reload

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('user_name')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id, user_id: u.global_id, auth_user_id: u2.global_id}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        expect(assigns[:error]).to eq('Mismatched user connection')
      end

      it "should link user if explicitly set and authorized to do so" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('user_name')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id, user_id: u.global_id, auth_user_id: u.global_id}.to_json)

        links = UserLink.links_for(u.reload)
        expect(links.detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        links = UserLink.links_for(u.reload)
        expect(links.detect{|l| l['type'] == 'saml_auth' }).to_not eq(nil)
        expect(assigns[:error]).to eq(nil)
      end


      it "should error if no lingolinq user matches" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('user_name')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        expect(assigns[:error]).to eq("User not found in the system, please have your account admin connect your accounts (user_name)")
      end
      
      it "should not sign in or link by a matching user name" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return(u.user_name)
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id}.to_json)
        links = UserLink.links_for(u.reload)
        expect(links.detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        links = UserLink.links_for(u.reload)
        expect(links.detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
        expect(response).to_not be_redirect
        expect(assigns[:temp_token]).to eq(nil)
        expect(assigns[:error]).to match(/^User not found in the system/)
      end

      it "should not sign in or link by a matching email" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        u.settings['email'] = 'nunya@example.com'
        u.save
        o.add_user(u.user_name, false, false)
        o.reload

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('myname')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id}.to_json)
        links = UserLink.links_for(u.reload)
        expect(links.detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        links = UserLink.links_for(u.reload)
        expect(links.detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
        expect(response).to_not be_redirect
        expect(assigns[:temp_token]).to eq(nil)
        expect(assigns[:error]).to match(/^User not found in the system/)
      end

      it "should error on invalid signature" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload
        o.link_saml_user(u, {external_id: '123456'})

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(false)
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        expect(assigns[:error]).to eq('Authenticator signature failed')
      end

      it "should redirect to oauth flow (with tmp_token correctly set) if specified" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        u.settings['email'] = 'nunya@example.com'
        u.save
        o.add_user(u.user_name, false, false)
        o.reload
        link = o.link_saml_user(u, {external_id: '123456'})
        SamlLoginPolicy.record_link!(link, u)

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('myname')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id, oauth_code: 'abcd'}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        expect(assigns[:temp_token]).to_not eq(nil)
        expect(response).to be_redirect
        expect(response.location).to eq("http://test.host/oauth2/token?oauth_code=abcd&tmp_token=#{assigns[:temp_token]}&user_name=#{u.user_name}")
      end

      it "should render inline success if specified" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        u.settings['email'] = 'nunya@example.com'
        u.save
        o.add_user(u.user_name, false, false)
        o.reload
        link = o.link_saml_user(u, {external_id: '123456'})
        SamlLoginPolicy.record_link!(link, u)

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('myname')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id, embed: true}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        expect(response).to_not be_redirect
        expect(assigns[:authenticated_user]).to eq(u)
        expect(assigns[:saml_data]).to eq({
          :email => "nunya@example.com",
          :external_id => "123456",
          :issuer => "https://www.example.com/saml/meta",
          :roles => [],
          :user_name => "myname",          
        })
      end

      it "clears stale app flag on SAML consume when stored config denies app" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        u.settings['email'] = 'nunya@example.com'
        u.save
        o.add_user(u.user_name, false, false)
        o.reload
        link = o.link_saml_user(u, {external_id: '123456'})
        SamlLoginPolicy.record_link!(link, u)

        d = Device.find_or_create_by!(user_id: u.id, developer_key_id: 0, device_key: 'unnamed device')
        d.settings['app'] = true
        d.save!

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('myname')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id, embed: true, 'app' => false, device_id: 'unnamed device'}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        expect(response).to_not be_redirect
        d.reload
        expect(d.settings.key?('app')).to eq(false)
      end

      it "should redirect to the profile page if specified" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('user_name')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id, user_id: u.global_id, auth_user_id: u.global_id}.to_json)

        links = UserLink.links_for(u.reload)
        expect(links.detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        links = UserLink.links_for(u.reload)
        expect(links.detect{|l| l['type'] == 'saml_auth' }).to_not eq(nil)
        expect(assigns[:error]).to eq(nil)
        expect(response).to be_redirect
        expect(response.location).to eq("http://test.host/#{u.user_name}")
      end

      it "should redirect to the login page (with tmp_token correctly set) by default" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        u.settings['email'] = 'nunya@example.com'
        u.save
        o.add_user(u.user_name, false, false)
        o.reload
        link = o.link_saml_user(u, {external_id: '123456'})
        SamlLoginPolicy.record_link!(link, u)

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('myname')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        expect(response).to be_redirect
        expect(response.location).to eq("http://test.host/login?auth-#{assigns[:temp_token]}_#{u.user_name}")
      end

      it "should handle requests with popout_id defined" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml/meta'
        o.save
        u = User.create
        u.settings['email'] = 'nunya@example.com'
        u.save
        o.add_user(u.user_name, false, false)
        o.reload
        link = o.link_saml_user(u, {external_id: '123456'})
        SamlLoginPolicy.record_link!(link, u)

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('https://www.example.com/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)
        attrs = {}
        expect(attrs).to receive(:fetch).with('email').and_return('nunya@example.com')
        expect(attrs).to receive(:fetch).with('uid').and_return('myname')
        expect(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({
          attributes: attrs,
          name_id: '123456',
          issuers: ['https://www.example.com/saml/meta'],
        })
        expect(obj).to receive(:is_valid?).and_return(true).at_least(1).times
        expect(OneLogin::RubySaml::Response).to receive(:new).with('ressy', :settings => settings).and_return(obj)

        RedisInit.default.setex("saml_watermelon", 1.hour.to_i, {org_id: o.global_id, popout_id: 'a1b2'}.to_json)
        post 'saml_consume', params: {RelayState: 'watermelon', SAMLResponse: "ressy"}
        expect(response).to_not be_redirect
        expect(assigns[:authenticated_user]).to eq(u)
        expect(assigns[:no_parent]).to eq(true)
        expect(assigns[:saml_data]).to eq({
          :email => "nunya@example.com",
          :external_id => "123456",
          :issuer => "https://www.example.com/saml/meta",
          :roles => [],
          :user_name => "myname",          
        })
        device = u.devices.last
        expect(device.settings['used_for_saml']).to eq(true)
      end
    end
  
    describe "saml_consume account restrictions" do
      def sso_org
        o = Organization.create
        o.settings['saml_metadata_url'] = "https://idp.example.com/#{SecureRandom.hex(6)}/meta"
        o.save
        o
      end

      def stub_assertion(org, name_id, uid, email)
        allow_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).and_return(OneLogin::RubySaml::Settings.new)
        attrs = {}
        allow(attrs).to receive(:fetch).with('email').and_return(email)
        allow(attrs).to receive(:fetch).with('uid').and_return(uid)
        allow(attrs).to receive(:multi).with(:role).and_return([])
        obj = OpenStruct.new({attributes: attrs, name_id: name_id, issuers: [org.settings['saml_metadata_url']]})
        allow(obj).to receive(:is_valid?).and_return(true)
        allow(OneLogin::RubySaml::Response).to receive(:new).and_return(obj)
      end

      def consume(org, config={})
        code = "c#{SecureRandom.hex(6)}"
        RedisInit.default.setex("saml_#{code}", 1.hour.to_i, {org_id: org.global_id}.merge(config).to_json)
        post 'saml_consume', params: {RelayState: code, SAMLResponse: 'ressy'}
      end

      # The link state the deliberate linking step records.
      def deliberate_link(org, user, linker, name_id)
        link = org.link_saml_user(user, {external_id: name_id})
        link.data['state']['link_method'] = 'deliberate'
        link.data['state']['linked_by'] = linker.global_id
        link.data['state']['linked_at'] = Time.now.iso8601
        link.save!
        link
      end

      def accepted_member(org)
        u = User.create
        org.add_user(u.user_name, false, false)
        u.reload
      end

      def expect_signed_in(user)
        expect(assigns[:error]).to eq(nil)
        expect(response).to be_redirect
        expect(response.location).to eq("http://test.host/login?auth-#{assigns[:temp_token]}_#{user.user_name}")
      end

      def expect_not_signed_in(user)
        expect(assigns[:error]).to_not eq(nil)
        expect(assigns[:temp_token]).to eq(nil)
        expect(response).to_not be_redirect
        expect(Device.where(user_id: user.id).count).to eq(0)
      end

      it "signs in an accepted member through a link the account holder made" do
        o = sso_org
        u = accepted_member(o)
        stub_assertion(o, 'nid-holder', 'whatever', 'whatever@example.com')
        consume(o, {user_id: u.global_id, auth_user_id: u.global_id})
        expect(response.location).to eq("http://test.host/#{u.user_name}")
        consume(o)
        expect_signed_in(u)
      end

      it "refuses an account whose user name matches the asserted uid but has no link" do
        o = sso_org
        u = accepted_member(o)
        stub_assertion(o, 'nid-uid-only', u.user_name, 'nobody@example.com')
        consume(o)
        expect_not_signed_in(u)
        expect(UserLink.links_for(u.reload).detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
      end

      it "refuses an account whose email matches the asserted email but has no link" do
        o = sso_org
        u = accepted_member(o)
        u.settings['email'] = 'member@example.com'
        u.save
        stub_assertion(o, 'nid-email-only', 'someone-else', 'member@example.com')
        consume(o)
        expect_not_signed_in(u)
        expect(UserLink.links_for(u.reload).detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
      end

      it "refuses a link that was not made through the deliberate linking step" do
        o = sso_org
        u = accepted_member(o)
        o.link_saml_user(u, {external_id: 'nid-unrecorded'})
        stub_assertion(o, 'nid-unrecorded', 'whatever', 'whatever@example.com')
        consume(o)
        expect_not_signed_in(u)
      end

      it "refuses a match on an org-set alias" do
        o = sso_org
        u = accepted_member(o)
        o.link_saml_alias(u, 'alias-value')
        stub_assertion(o, 'nid-alias', 'alias-value', 'alias-value')
        consume(o)
        expect_not_signed_in(u)
      end

      it "refuses a site-admin account" do
        o = sso_org
        u = accepted_member(o)
        u.settings['admin'] = true
        u.save
        deliberate_link(o, u, u, 'nid-site-admin')
        stub_assertion(o, 'nid-site-admin', 'whatever', 'whatever@example.com')
        consume(o)
        expect_not_signed_in(u)
      end

      it "refuses a LingoLinq team account" do
        admin_o = Organization.create(:admin => true)
        o = sso_org
        u = accepted_member(o)
        admin_o.add_manager(u.user_name, false)
        deliberate_link(o, u, u, 'nid-team')
        stub_assertion(o, 'nid-team', 'whatever', 'whatever@example.com')
        consume(o)
        expect_not_signed_in(u)
      end

      it "refuses an account that has not accepted the org" do
        o = sso_org
        u = User.create
        o.add_user(u.user_name, true, false)
        u.reload
        deliberate_link(o, u, u, 'nid-pending')
        stub_assertion(o, 'nid-pending', 'whatever', 'whatever@example.com')
        consume(o)
        expect_not_signed_in(u)
      end

      it "refuses an account attached with no acceptance state" do
        o = sso_org
        u = User.create
        UserLink.generate(u, o, 'org_user', {'sponsored' => true}).save!
        deliberate_link(o, u, u, 'nid-no-state')
        stub_assertion(o, 'nid-no-state', 'whatever', 'whatever@example.com')
        consume(o)
        expect_not_signed_in(u)
      end

      it "refuses an org-created account that is no longer attached to the org" do
        o = sso_org
        u = accepted_member(o)
        u.settings['authored_organization_id'] = o.global_id
        u.save
        deliberate_link(o, u, u, 'nid-removed')
        UserLink.remove(u, o, 'org_user')
        stub_assertion(o, 'nid-removed', 'whatever', 'whatever@example.com')
        consume(o)
        expect_not_signed_in(u)
      end

      it "refuses an account awaiting parental consent" do
        o = sso_org
        u = accepted_member(o)
        u.settings['coppa'] = {'pending_parent_consent' => true}
        u.save
        deliberate_link(o, u, u, 'nid-coppa')
        stub_assertion(o, 'nid-coppa', 'whatever', 'whatever@example.com')
        consume(o)
        expect_not_signed_in(u)
      end

      it "does not let an org manager link an existing member's account, and never signs anyone in" do
        o = sso_org
        u = accepted_member(o)
        m = User.create
        o.add_manager(m.user_name, true)
        expect(u.reload.allows?(m.reload, 'link_auth')).to eq(true)
        stub_assertion(o, 'nid-manager-link', 'whatever', 'whatever@example.com')
        consume(o, {user_id: u.global_id, auth_user_id: m.global_id, embed: true})
        expect(assigns[:error]).to_not eq(nil)
        expect(assigns[:authenticated_user]).to eq(nil)
        expect(Device.where(user_id: u.id).count).to eq(0)
        expect(UserLink.links_for(u.reload).detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
      end

      it "lets a full manager of the creating org link an org-created account without signing anyone in" do
        o = sso_org
        u = accepted_member(o)
        u.settings['authored_organization_id'] = o.global_id
        u.save
        m = User.create
        o.add_manager(m.user_name, true)
        stub_assertion(o, 'nid-org-created', 'whatever', 'whatever@example.com')
        consume(o, {user_id: u.global_id, auth_user_id: m.global_id, embed: true})
        expect(assigns[:authenticated_user]).to eq(nil)
        expect(assigns[:temp_token]).to eq(nil)
        expect(response.location).to eq("http://test.host/#{u.user_name}")
        expect(Device.where(user_id: u.id).count).to eq(0)
        consume(o)
        expect_signed_in(u)
      end

      it "lets a site admin link an org-created account without signing anyone in" do
        admin_o = Organization.create(:admin => true)
        o = sso_org
        u = accepted_member(o)
        u.settings['authored_organization_id'] = o.global_id
        u.save
        a = User.create
        admin_o.add_manager(a.user_name, true)
        stub_assertion(o, 'nid-admin-link', 'whatever', 'whatever@example.com')
        RedisInit.default.del("token_popout_popout-1")
        consume(o, {user_id: u.global_id, auth_user_id: a.global_id, popout_id: 'popout-1'})
        expect(assigns[:authenticated_user]).to eq(nil)
        expect(RedisInit.default.get("token_popout_popout-1")).to eq(nil)
        expect(response.location).to eq("http://test.host/#{u.user_name}")
        consume(o)
        expect_signed_in(u)
      end

      it "stops signing in through a manager-made link once that manager leaves the org" do
        o = sso_org
        u = accepted_member(o)
        u.settings['authored_organization_id'] = o.global_id
        u.save
        m = User.create
        o.add_manager(m.user_name, true)
        stub_assertion(o, 'nid-former-manager', 'whatever', 'whatever@example.com')
        consume(o, {user_id: u.global_id, auth_user_id: m.global_id})
        expect(response.location).to eq("http://test.host/#{u.user_name}")
        o.remove_manager(m.user_name)
        consume(o)
        expect_not_signed_in(u)
      end

      it "does not move an identity that is already linked to another account" do
        o = sso_org
        first = accepted_member(o)
        deliberate_link(o, first, first, 'nid-taken')
        second = accepted_member(o)
        stub_assertion(o, 'nid-taken', 'whatever', 'whatever@example.com')
        consume(o, {user_id: second.global_id, auth_user_id: second.global_id})
        expect(assigns[:error]).to_not eq(nil)
        expect(UserLink.links_for(second.reload).detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
        consume(o)
        expect_signed_in(first)
      end

      it "asks the identity provider to authenticate again for a link request" do
        token_user
        o = sso_org
        o.add_user(@user.user_name, false, false)
        allow_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote) { OneLogin::RubySaml::Settings.new }
        forced = {}
        allow_any_instance_of(OneLogin::RubySaml::Authrequest).to receive(:create) do |req, settings, opts|
          forced[:value] = settings.force_authn
          "https://idp.example.com/auth"
        end
        get 'saml_start', params: {org_id: o.global_id, user_id: @user.global_id}
        expect(response.location).to eq("https://idp.example.com/auth")
        expect(forced[:value]).to eq(true)
        get 'saml_start', params: {org_id: o.global_id}
        expect(forced[:value]).to eq(nil)
      end

      it "does not sign in through a link recorded for a different org" do
        o = sso_org
        other = sso_org
        u = accepted_member(o)
        other.add_user(u.user_name, false, false)
        deliberate_link(other, u, u, 'nid-other-org')
        stub_assertion(o, 'nid-other-org', 'whatever', 'whatever@example.com')
        consume(o)
        expect_not_signed_in(u)
      end

      it "does not let a parent-org manager or an org assistant link an org-created account" do
        parent = Organization.create
        o = sso_org
        o.parent_organization_id = parent.id
        o.save
        u = accepted_member(o)
        u.settings['authored_organization_id'] = o.global_id
        u.save
        upstream = User.create
        parent.add_manager(upstream.user_name, true)
        assistant = User.create
        o.add_manager(assistant.user_name, false)
        stub_assertion(o, 'nid-not-allowed', 'whatever', 'whatever@example.com')
        [upstream, assistant].each do |linker|
          consume(o, {user_id: u.global_id, auth_user_id: linker.global_id})
          expect(assigns[:error]).to_not eq(nil)
          expect(UserLink.links_for(u.reload).detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
        end
      end

      it "does not let an account that has not accepted the org link itself" do
        o = sso_org
        u = User.create
        o.add_user(u.user_name, true, false)
        stub_assertion(o, 'nid-pending-link', 'whatever', 'whatever@example.com')
        consume(o, {user_id: u.global_id, auth_user_id: u.global_id})
        expect(assigns[:error]).to_not eq(nil)
        expect(UserLink.links_for(u.reload).detect{|l| l['type'] == 'saml_auth' }).to eq(nil)
      end

      it "refuses accounts whose parental consent was revoked or declined, or that need a parent email" do
        [
          {'parent_consent_revoked_at' => Time.now.iso8601},
          {'parent_consent_declined_at' => Time.now.iso8601},
          {'pending_parent_consent' => true, 'needs_parent_email' => true}
        ].each_with_index do |coppa, idx|
          o = sso_org
          u = accepted_member(o)
          u.settings['coppa'] = coppa
          u.save
          deliberate_link(o, u, u, "nid-coppa-#{idx}")
          stub_assertion(o, "nid-coppa-#{idx}", 'whatever', 'whatever@example.com')
          consume(o)
          expect_not_signed_in(u)
        end
      end

      it "refuses when the identity is linked to more than one account in the org" do
        o = sso_org
        first = accepted_member(o)
        second = accepted_member(o)
        record_code = GoSecure.sha512('nid-duplicate', 'external_auth_user_id')
        [first, second].each do |u|
          link = UserLink.generate_external(u, record_code, 'saml_auth', {'org_id' => o.global_id, 'external_id' => 'nid-duplicate'})
          SamlLoginPolicy.record_link!(link, u)
        end
        stub_assertion(o, 'nid-duplicate', 'whatever', 'whatever@example.com')
        consume(o)
        expect(assigns[:error]).to_not eq(nil)
        expect(assigns[:temp_token]).to eq(nil)
        expect(Device.where(user_id: [first.id, second.id]).count).to eq(0)
      end

      it "checks for an existing link and writes the new one while holding the org lock" do
        o = sso_org
        u = accepted_member(o)
        stub_assertion(o, 'nid-locked', 'whatever', 'whatever@example.com')
        locked = false
        seen = {}
        allow_any_instance_of(Organization).to receive(:with_lock).and_wrap_original do |m, *args, &blk|
          locked = true
          begin
            m.call(*args, &blk)
          ensure
            locked = false
          end
        end
        allow(SamlLoginPolicy).to receive(:identity_linked_elsewhere?).and_wrap_original do |m, *args|
          seen[:check] = locked
          m.call(*args)
        end
        allow_any_instance_of(Organization).to receive(:link_saml_user).and_wrap_original do |m, *args|
          seen[:write] = locked
          m.call(*args)
        end
        allow(SamlLoginPolicy).to receive(:record_link!).and_wrap_original do |m, *args|
          seen[:record] = locked
          m.call(*args)
        end
        consume(o, {user_id: u.global_id, auth_user_id: u.global_id})
        expect(response.location).to eq("http://test.host/#{u.user_name}")
        expect(seen).to eq({check: true, write: true, record: true})
        consume(o)
        expect_signed_in(u)
      end

      it "lets an account link an identity whose existing link could not sign anyone in" do
        o = sso_org
        stale = accepted_member(o)
        o.link_saml_user(stale, {external_id: 'nid-stale'})
        u = accepted_member(o)
        stub_assertion(o, 'nid-stale', 'whatever', 'whatever@example.com')
        consume(o, {user_id: u.global_id, auth_user_id: u.global_id})
        expect(assigns[:error]).to eq(nil)
        expect(response.location).to eq("http://test.host/#{u.user_name}")
        consume(o)
        expect_signed_in(u)
      end
    end

    describe "enforced external auth" do
      def enforced_org
        o = Organization.create
        o.settings['saml_metadata_url'] = "https://idp.example.com/#{SecureRandom.hex(6)}/meta"
        o.settings['saml_enforced'] = true
        o.save
        o
      end

      def password_user(name)
        u = User.new(:user_name => name)
        u.generate_password('seashell')
        u.save
        u
      end

      def password_login(u)
        post :token, params: {:grant_type => 'password', :client_id => 'browser', :client_secret => GoSecure.browser_token, :username => u.user_name, :password => 'seashell'}
        JSON.parse(response.body)
      end

      it "does not send a LingoLinq team account to the org's identity provider" do
        admin_o = Organization.create(:admin => true)
        o = enforced_org
        u = password_user("team#{SecureRandom.hex(3)}")
        o.add_user(u.user_name, false, false)
        admin_o.add_manager(u.user_name, false)
        expect(Organization.external_auth_for(u.reload)).to eq(o)
        json = password_login(u)
        expect(json['auth_redirect']).to eq(nil)
        expect(json['access_token']).to_not eq(nil)
        expect(u.reload.google_sso_blocked?).to eq(false)
      end

      it "does not send an account with only a manager link to the org's identity provider" do
        o = enforced_org
        u = password_user("mgr#{SecureRandom.hex(3)}")
        o.add_manager(u.user_name, true)
        expect(Organization.external_auth_for(u.reload)).to eq(o)
        json = password_login(u)
        expect(json['auth_redirect']).to eq(nil)
        expect(json['access_token']).to_not eq(nil)
      end

      it "sends an account to a later enforced org where it is eligible" do
        first_org = enforced_org
        later_org = enforced_org
        expect(first_org.id).to be < later_org.id
        u = password_user("multi#{SecureRandom.hex(3)}")
        first_org.add_manager(u.user_name, true)
        later_org.add_user(u.user_name, false, false)
        link = later_org.link_saml_user(u.reload, {external_id: 'nid-later-org'})
        SamlLoginPolicy.record_link!(link, u)
        json = password_login(u.reload)
        expect(json['auth_redirect']).to match(/saml\/init\?org_id=#{later_org.global_id}/)
        expect(u.google_sso_blocked?).to eq(true)
      end

      it "lets an accepted member who has not linked yet keep password sign-in" do
        o = enforced_org
        u = password_user("unlinked#{SecureRandom.hex(3)}")
        o.add_user(u.user_name, false, false)
        json = password_login(u.reload)
        expect(json['auth_redirect']).to eq(nil)
        expect(json['access_token']).to_not eq(nil)
        expect(u.google_sso_blocked?).to eq(false)
      end

      it "still sends a linked member to the org's identity provider" do
        o = enforced_org
        u = password_user("member#{SecureRandom.hex(3)}")
        o.add_user(u.user_name, false, false)
        link = o.link_saml_user(u.reload, {external_id: 'nid-linked-member'})
        SamlLoginPolicy.record_link!(link, u)
        json = password_login(u.reload)
        expect(json['auth_redirect']).to match(/saml\/init\?org_id=#{o.global_id}/)
        expect(u.google_sso_blocked?).to eq(true)
      end
    end

    describe "saml_idp_logout_request" do
      it "should error on invalid signature" do
        get 'saml_idp_logout_request', params: {SAMLRequest: 'abc', RelayState: 'qwer'}
        expect(response.body).to eq("Error: Invalid logout request")
      end

      it "should redirect to the correct endpoint" do
        org = Organization.create
        org.settings['saml_metadata_url'] = 'http://test.host/saml/meta'
        org.save

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('http://test.host/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)


        obj = {}
        expect(OneLogin::RubySaml::SloLogoutrequest).to receive(:new).with('abc').and_return(obj)
        expect(obj).to receive(:is_valid?).and_return(true)
        expect(obj).to receive(:id).and_return('zyxwv')
        expect(obj).to receive(:issuer).and_return('http://test.host/saml/meta').at_least(1).times
        expect(obj).to receive(:name_id).and_return('bob').at_least(1).times
        expect_any_instance_of(OneLogin::RubySaml::SloLogoutresponse).to receive(:create).with(settings, 'zyxwv', nil, :RelayState => 'qwer').and_return("https://www.example.com/saml/logout")
        get 'saml_idp_logout_request', params: {SAMLRequest: 'abc', RelayState: 'qwer'}
        expect(response).to be_redirect
        expect(response.location).to eq("https://www.example.com/saml/logout")
      end

      it "should clear only saml device tokens" do
        org = Organization.create
        org.settings['saml_metadata_url'] = 'http://test.host/saml/meta'
        org.save
        u = User.create
        org.add_user(u.user_name, false, false)
        expect(org.link_saml_user(u, {external_id: 'bob'})).to_not eq(false)
        d1 = u.devices.create
        d1.generate_token!
        d2 = u.devices.create
        d2.settings['used_for_saml'] = true
        d2.save
        d2.generate_token!
        d3 = u.devices.create
        d3.generate_token!
        d4 = u.devices.create
        d4.settings['used_for_saml'] = true
        d4.save
        d4.generate_token!

        settings = OneLogin::RubySaml::Settings.new
        settings.assertion_consumer_service_url = "http://test.host/saml/consume"
        settings.sp_entity_id                   = "http://test.host/saml/metadata"
        settings.idp_sso_service_url             = "https://app.example.com/saml/signon"
        settings.name_identifier_format         = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        expect_any_instance_of(OneLogin::RubySaml::IdpMetadataParser).to receive(:parse_remote).with('http://test.host/saml/meta', {:slo_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"], :sso_binding=>["urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"]}).and_return(settings)


        obj = {}
        expect(OneLogin::RubySaml::SloLogoutrequest).to receive(:new).with('abc').and_return(obj)
        expect(obj).to receive(:is_valid?).and_return(true)
        expect(obj).to receive(:id).and_return('zyxwv')
        expect(obj).to receive(:issuer).and_return('http://test.host/saml/meta').at_least(1).times
        expect(obj).to receive(:name_id).and_return('bob').at_least(1).times
        expect_any_instance_of(OneLogin::RubySaml::SloLogoutresponse).to receive(:create).with(settings, 'zyxwv', nil, :RelayState => 'qwer').and_return("https://www.example.com/saml/logout")
        get 'saml_idp_logout_request', params: {SAMLRequest: 'abc', RelayState: 'qwer'}
        expect(response).to be_redirect
        expect(response.location).to eq("https://www.example.com/saml/logout")

        expect(d1.reload.settings['keys'].length).to eq(1)
        expect(d2.reload.settings['keys'].length).to eq(0)
        expect(d3.reload.settings['keys'].length).to eq(1)
        expect(d4.reload.settings['keys'].length).to eq(0)
      end
    end
  end

  describe "saml_tmp_token" do
    it "should require an active session" do
      post 'saml_tmp_token'
      assert_error('no token available')
    end
    
    it "should generate a temp token and map it to the session token" do
      token_user
      post 'saml_tmp_token'
      json = assert_success_json
      expect(json['tmp_token']).to_not eq(nil)
      expect(json['tmp_token']).to_not eq(@device.tokens[0])
      expect(RedisInit.default.get("token_tmp_#{json['tmp_token']}")).to eq(@device.tokens[0])
    end
  end

  describe "token_wait" do
    # The examples below count Redis reads exactly. A request on a host that is
    # not known also reads the custom-domain list (json.rb trusted_origin), so
    # make the request's host the configured one.
    around(:each) do |example|
      prior = ENV['DEFAULT_HOST']
      ENV['DEFAULT_HOST'] = 'test.host'
      example.run
    ensure
      ENV['DEFAULT_HOST'] = prior
    end

    it "should require popout_id" do
      post 'token_wait'
      assert_error('popout_id required')
    end

    it "should return not found by default" do
      post 'token_wait', params: {popout_id: 'bacon'}
      json = assert_success_json
      expect(json).to eq({'error' => 'not found'})
    end

    it "should return found token if found" do
      u = User.create
      d = Device.create(user: u)
      expect(RedisInit.default).to receive(:get).and_return(nil)
      expect(RedisInit.default).to receive(:get).with("token_popout_bacon").and_return({
        user_id: u.global_id,
        device_id: d.global_id
      }.to_json)
      expect(JsonApi::Token).to receive(:as_json).with(u, d).and_return({a: 1})
      post 'token_wait', params: {popout_id: 'bacon'}
      json = assert_success_json
      expect(json).to eq({'a' => 1})
    end

    it "should delete the reference once found" do
      u = User.create
      d = Device.create(user: u)
      expect(RedisInit.default).to receive(:get).and_return(nil)
      expect(RedisInit.default).to receive(:get).with("token_popout_bacon").and_return({
        user_id: u.global_id,
        device_id: d.global_id
      }.to_json)
      expect(RedisInit.default).to receive(:del).with("token_popout_bacon")
      expect(JsonApi::Token).to receive(:as_json).with(u, d).and_return({a: 1})
      post 'token_wait', params: {popout_id: 'bacon'}
      json = assert_success_json
      expect(json).to eq({'a' => 1})
    end
  end

  describe "status" do
    it "should return active" do
      post 'status'
      json = assert_success_json
      expect(json).to eq({'active' => true})
    end
    
    describe "heartbeat" do
      it "should return active" do
        get 'heartbeat'
        json = assert_success_json
        expect(json).to eq({'active' => true})
      end
    end

  end

  describe "google auth" do
    let(:google_profile) do
      { sub: 'google-sub-abc', email: 'google@example.com', email_verified: true, name: 'Google User' }
    end
    let(:adult_google_birth) do
      { 'birth_month' => 1, 'birth_year' => Time.now.utc.year - 20 }
    end

    before do
      allow(GoogleOAuth).to receive(:enabled?).and_return(true)
      allow(GoogleOAuth).to receive(:client_id).and_return('test-client-id')
      allow(GoogleOAuth).to receive(:client_secret).and_return('test-secret')
    end

    it "sends a sign-in whose Google ID token has expired back to login with auth_failed" do
      key = OpenSSL::PKey::RSA.new(2048)
      key_info = Google::Auth::IDTokens::KeyInfo.new(id: 'spec-kid', key: key.public_key, algorithm: 'RS256')
      allow(Google::Auth::IDTokens).to receive(:oidc_key_source).and_return(Google::Auth::IDTokens::StaticKeySource.new([key_info]))
      allow(GoogleOAuth).to receive(:fetch_state).and_return({
        'flow' => 'login',
        'device_id' => 'dev1',
        'return_origin' => 'http://localhost:8184'
      })
      allow(GoogleOAuth).to receive(:clear_state)
      now = Time.now.to_i
      id_token = JWT.encode({
        'iss' => 'https://accounts.google.com',
        'aud' => 'test-client-id',
        'sub' => google_profile[:sub],
        'email' => google_profile[:email],
        'iat' => now - 7200,
        'exp' => now - 3600
      }, key, 'RS256', {kid: 'spec-kid'})
      token_request = stub_request(:post, 'https://oauth2.googleapis.com/token')
        .to_return(status: 200, body: {id_token: id_token}.to_json, headers: {'Content-Type' => 'application/json'})
      get :google_callback, params: { state: 'abc', code: 'xyz' }
      expect(token_request).to have_been_made.once
      expect(response).to redirect_to('http://localhost:8184/login?google_error=auth_failed')
    end

    it "stores return_origin and redirects to Google on start" do
      expect(GoogleOAuth).to receive(:store_state) do |_code, config|
        expect(config['return_origin']).to eq('http://localhost:8184')
        expect(config['flow']).to eq('login')
      end
      expect(GoogleOAuth).to receive(:authorization_url).and_return('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
      get :google_start, params: { flow: 'login', device_id: 'my-device', return_origin: 'http://localhost:8184' }
      expect(response).to redirect_to('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
    end

    it "finishes login when Google sub matches one linked user despite other email matches" do
      linked = User.process_new({
        'user_name' => 'linked_google_user',
        'name' => 'Linked Google User',
        'email' => 'google@example.com',
        'password' => 'secret123',
        'terms_agree' => true
      }, { pending: true })
      linked.link_google!(google_profile[:sub], email: google_profile[:email], name: google_profile[:name])
      unlinked = User.process_new({
        'user_name' => 'unlinked_email_match',
        'name' => 'Unlinked Email Match',
        'email' => 'google@example.com',
        'password' => 'secret456',
        'terms_agree' => true
      }, { pending: true })
      allow(GoogleOAuth).to receive(:fetch_state).and_return({
        'flow' => 'login',
        'device_id' => 'dev1',
        'return_origin' => 'http://localhost:8184'
      })
      allow(GoogleOAuth).to receive(:clear_state)
      allow(GoogleOAuth).to receive(:exchange_code).and_return({
        'sub' => google_profile[:sub],
        'email' => google_profile[:email],
        'email_verified' => true,
        'name' => google_profile[:name]
      })
      allow(User).to receive(:find_all_by_google_sub).with(google_profile[:sub]).and_return([linked])
      allow(User).to receive(:users_by_verified_email).with(google_profile[:email]).and_return([linked, unlinked])
      expect(GoogleOAuth).not_to receive(:store_link)
      get :google_callback, params: { state: 'abc', code: 'xyz' }
      expect(response.location).to match(%r{http://localhost:8184/login\?auth-})
      expect(response.location).not_to include('google_link')
    end

    it "keeps register flow on signup_complete even when the Google account matches existing users" do
      linked = User.process_new({
        'user_name' => 'linked_register_google_user',
        'name' => 'Linked Register Google User',
        'email' => 'google@example.com',
        'password' => 'secret123',
        'terms_agree' => true
      }, { pending: true })
      linked.link_google!(google_profile[:sub], email: google_profile[:email], name: google_profile[:name])
      email_match = User.process_new({
        'user_name' => 'register_email_match',
        'name' => 'Register Email Match',
        'email' => 'google@example.com',
        'password' => 'secret456',
        'terms_agree' => true
      }, { pending: true })
      allow(GoogleOAuth).to receive(:fetch_state).and_return({
        'flow' => 'register',
        'device_id' => 'dev1',
        'return_origin' => 'http://localhost:8184',
        'registration_type' => 'teacher',
        'user_name' => 'new_google_username',
        'terms_agree' => true,
        'product_improvement_opt_in' => true
      })
      allow(GoogleOAuth).to receive(:clear_state)
      allow(GoogleOAuth).to receive(:exchange_code).and_return({
        'sub' => google_profile[:sub],
        'email' => google_profile[:email],
        'email_verified' => true,
        'name' => google_profile[:name]
      })
      expect(GoogleOAuth).to receive(:store_link) do |_nonce, link|
        expect(link['mode']).to eq('signup_complete')
        expect(link['user_name']).to eq('new_google_username')
        expect(link['registration_type']).to eq('teacher')
        expect(link['candidate_user_ids']).to eq([])
      end

      get :google_callback, params: { state: 'abc', code: 'xyz' }
      expect(response.location).to match(%r{http://localhost:8184/register\?google_signup=})
      expect(response.location).not_to include('/login?google_link=')
    end

    it "redirects zero-candidate login to manual_link on the frontend origin" do
      allow(GoogleOAuth).to receive(:fetch_state).and_return({
        'flow' => 'login',
        'device_id' => 'dev1',
        'return_origin' => 'http://localhost:8184'
      })
      allow(GoogleOAuth).to receive(:clear_state)
      allow(GoogleOAuth).to receive(:exchange_code).and_return({
        'sub' => google_profile[:sub],
        'email' => google_profile[:email],
        'email_verified' => true,
        'name' => google_profile[:name]
      })
      allow(User).to receive(:find_by_google_sub).and_return(nil)
      allow(User).to receive(:find_all_by_google_sub).and_return([])
      allow(User).to receive(:users_by_verified_email).and_return([])
      expect(GoogleOAuth).to receive(:store_link) do |_nonce, link|
        expect(link['mode']).to eq('manual_link')
        expect(link['email']).to eq('google@example.com')
      end
      get :google_callback, params: { state: 'abc', code: 'xyz' }
      expect(response.location).to match(%r{http://localhost:8184/login\?google_link=})
    end

    it "returns stored candidates for email_match link sessions" do
      link = {
        'mode' => 'email_match',
        'sub' => 'google-sub-email',
        'email' => 'google@example.com',
        'name' => 'Google User',
        'candidate_user_ids' => ['1_2'],
        'candidates' => [{'user_name' => 'matched_user', 'display_name' => 'Matched User', 'user_id' => '1_2'}],
        'single_candidate' => true
      }
      allow(GoogleOAuth).to receive(:fetch_link).with('link-nonce').and_return(link)
      get :google_link_candidates, params: { nonce: 'link-nonce' }
      json = assert_success_json
      expect(json['mode']).to eq('email_match')
      expect(json['email']).to eq('google@example.com')
      expect(json['candidates'].length).to eq(1)
      expect(json['candidates'][0]['user_name']).to eq('matched_user')
      expect(json['selected_user_name']).to eq('matched_user')
    end

    it "returns unlinked candidates and manual link option for account_select" do
      link = {
        'mode' => 'account_select',
        'sub' => 'google-sub-multi',
        'email' => 'google@example.com',
        'name' => 'Google User',
        'candidate_user_ids' => ['1_2', '1_3'],
        'candidates' => [
          {'user_name' => 'linked_one', 'display_name' => 'Linked One', 'user_id' => '1_2'},
          {'user_name' => 'linked_two', 'display_name' => 'Linked Two', 'user_id' => '1_3'}
        ],
        'unlinked_candidate_user_ids' => ['1_4'],
        'unlinked_candidates' => [
          {'user_name' => 'unlinked_one', 'display_name' => 'Unlinked One', 'user_id' => '1_4'}
        ],
        'allow_manual_link' => true
      }
      allow(GoogleOAuth).to receive(:fetch_link).with('multi-nonce').and_return(link)
      get :google_link_candidates, params: { nonce: 'multi-nonce' }
      json = assert_success_json
      expect(json['mode']).to eq('account_select')
      expect(json['candidates'].length).to eq(2)
      expect(json['unlinked_candidates'].length).to eq(1)
      expect(json['unlinked_candidates'][0]['user_name']).to eq('unlinked_one')
      expect(json['allow_manual_link']).to eq(true)
    end

    it "links a new account from account_select via manual link" do
      linked = User.process_new({
        'user_name' => 'linked_user',
        'name' => 'Linked User',
        'email' => 'google@example.com',
        'password' => 'secret123',
        'terms_agree' => true
      }, { pending: true })
      linked.link_google!('google-sub-multi', email: 'google@example.com', name: 'Google User')
      new_user = User.process_new({
        'user_name' => 'another_user',
        'name' => 'Another User',
        'email' => 'other@example.com',
        'password' => 'secret456',
        'terms_agree' => true
      }, { pending: true })
      link = {
        'mode' => 'account_select',
        'sub' => 'google-sub-multi',
        'email' => 'google@example.com',
        'name' => 'Google User',
        'candidate_user_ids' => [linked.global_id],
        'allow_manual_link' => true,
        'flow' => 'login',
        'device_id' => 'dev1',
        'app' => false
      }
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      expect(GoogleOAuth).to receive(:clear_link).with('multi-nonce')
      post :google_link_complete, params: {
        nonce: 'multi-nonce',
        user_name: 'another_user',
        password: 'secret456'
      }
      json = assert_success_json
      expect(json['token']).not_to eq(nil)
      expect(new_user.reload.google_linked?).to eq(true)
    end

    it "rejects google_link_complete for a link nonce that was never stored or has expired" do
      expect(GoogleOAuth).not_to receive(:clear_link)
      post :google_link_complete, params: { nonce: 'spec-expired-nonce', user_name: 'nobody', password: 'secret123' }
      assert_error('session_expired', 400)
    end

    it "links manual_link accounts by username and password" do
      u = User.process_new({
        'user_name' => 'google_link_user',
        'name' => 'Google Link User',
        'email' => 'other@example.com',
        'password' => 'secret123',
        'terms_agree' => true
      }, { pending: true })
      link = {
        'mode' => 'manual_link',
        'sub' => 'google-sub-manual',
        'email' => 'google@example.com',
        'name' => 'Google User',
        'flow' => 'login',
        'device_id' => 'dev1',
        'app' => false
      }
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      expect(GoogleOAuth).to receive(:clear_link).with('nonce123')
      post :google_link_complete, params: { nonce: 'nonce123', user_name: 'google_link_user', password: 'secret123' }
      json = assert_success_json
      expect(json['token']).not_to eq(nil)
      expect(u.reload.google_linked?).to eq(true)
    end

    it "creates accounts from signup_complete with username and terms" do
      link = {
        'mode' => 'signup_complete',
        'sub' => 'google-sub-signup',
        'email' => 'signup@gmail.com',
        'name' => 'Signup User',
        'flow' => 'register',
        'device_id' => 'dev1',
        'app' => false,
        'terms_agree' => true
      }.merge(adult_google_birth)
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      expect(GoogleOAuth).to receive(:clear_link).with('signup-nonce')
      post :google_signup_complete, params: {
        nonce: 'signup-nonce',
        user_name: 'google_signup_user',
        registration_type: 'individual',
        terms_agree: 'true'
      }
      json = assert_success_json
      expect(json['token']).not_to eq(nil)
      user = User.find_by(user_name: 'google_signup_user')
      expect(user).not_to eq(nil)
      expect(user.google_linked?).to eq(true)
    end

    it "creates accounts from signup_complete with the username stored before Google redirect" do
      link = {
        'mode' => 'signup_complete',
        'sub' => 'google-sub-generated-signup',
        'email' => 'generated-signup@gmail.com',
        'name' => 'Generated Signup',
        'flow' => 'register',
        'device_id' => 'dev1',
        'app' => false,
        'user_name' => 'chosen_google_signup',
        'registration_type' => 'teacher',
        'terms_agree' => true,
        'product_improvement_opt_in' => true
      }.merge(adult_google_birth)
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      expect(GoogleOAuth).to receive(:clear_link).with('signup-generated-nonce')
      post :google_signup_complete, params: {
        nonce: 'signup-generated-nonce',
        terms_agree: 'true'
      }
      json = assert_success_json
      expect(json['token']).not_to eq(nil)
      user = User.find_by(user_name: 'chosen_google_signup')
      expect(user).not_to eq(nil)
      expect(user.settings['preferences']['registration_type']).to eq('teacher')
      expect(user.settings['preferences']['role']).to eq('supporter')
      expect(user.settings['preferences']['cookies']).to eq(true)
      expect(user.settings['preferences']['telemetry_opt_in']).to eq(true)
      expect(user.settings['preferences']['comms_log_opt_in']).to eq(true)
      expect(user.google_linked?).to eq(true)
    end

    it "writes the account-creation audit event for a Google signup" do
      link = {
        'mode' => 'signup_complete', 'sub' => 'google-sub-audit', 'email' => 'audit-signup@example.com',
        'name' => 'Audit Signup', 'flow' => 'register', 'device_id' => 'dev1', 'app' => false,
        'user_name' => 'google_audit_signup', 'registration_type' => 'teacher', 'terms_agree' => true
      }.merge(adult_google_birth)
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      allow(GoogleOAuth).to receive(:clear_link)
      post :google_signup_complete, params: { nonce: 'audit-nonce', terms_agree: 'true' }
      assert_success_json
      user = User.find_by(user_name: 'google_audit_signup')
      ev = AuditEvent.where(user_key: user.global_id, event_type: 'user_creation').last
      expect(ev).not_to eq(nil)
      expect(ev.data['via_start_code']).to eq(false)
      expect(ev.data['author']).to eq(nil)
    end

    it "requires a username for signup_complete" do
      link = {
        'mode' => 'signup_complete',
        'sub' => 'google-sub-blank-username',
        'email' => 'blank-google-signup@gmail.com',
        'name' => 'Blank Google Signup',
        'flow' => 'register',
        'device_id' => 'dev1',
        'app' => false,
        'registration_type' => 'teacher',
        'terms_agree' => true
      }.merge(adult_google_birth)
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      post :google_signup_complete, params: {
        nonce: 'signup-blank-username',
        user_name: '',
        terms_agree: 'true'
      }
      assert_error('username_required', 400)
    end

    it "requires terms for signup_complete" do
      link = {
        'mode' => 'signup_complete',
        'sub' => 'google-sub-signup',
        'email' => 'signup@gmail.com',
        'name' => 'Signup User',
        'flow' => 'register',
        'device_id' => 'dev1',
        'app' => false
      }
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      post :google_signup_complete, params: {
        nonce: 'signup-nonce',
        user_name: 'google_signup_user2',
        registration_type: 'individual',
        terms_agree: 'false'
      }
      assert_error('terms_required', 400)
    end

    it "rejects signup_complete when OAuth start did not attest terms" do
      link = {
        'mode' => 'signup_complete',
        'sub' => 'google-sub-signup',
        'email' => 'signup@gmail.com',
        'name' => 'Signup User',
        'flow' => 'register',
        'device_id' => 'dev1',
        'app' => false,
        'terms_agree' => false
      }
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      post :google_signup_complete, params: {
        nonce: 'signup-nonce',
        user_name: 'google_signup_user3',
        registration_type: 'individual',
        terms_agree: 'true'
      }
      assert_error('terms_required', 400)
    end

    it "rejects register google_start without terms attestation" do
      expect(GoogleOAuth).not_to receive(:store_state)
      post :google_start, params: {
        flow: 'register',
        device_id: 'dev1',
        return_origin: 'http://localhost:8184',
        terms_agree: 'false',
        birth_month: adult_google_birth['birth_month'],
        birth_year: adult_google_birth['birth_year']
      }
      expect(response).to redirect_to('http://localhost:8184/register?google_error=terms_required')
    end

    it "stores locale, under_16, and birth on register google_start POST and ignores name" do
      expect(GoogleOAuth).to receive(:store_state) do |_code, config|
        expect(config['signup_name']).to eq(nil)
        expect(config['locale']).to eq('es')
        expect(config['under_16']).to eq(true)
        expect(config['birth_month']).to eq(adult_google_birth['birth_month'])
        expect(config['birth_year']).to eq(adult_google_birth['birth_year'])
      end
      expect(GoogleOAuth).to receive(:authorization_url).and_return('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
      post :google_start, params: {
        flow: 'register',
        device_id: 'dev1',
        return_origin: 'http://localhost:8184',
        terms_agree: 'true',
        name: 'Ada Lovelace',
        locale: 'es',
        under_16: 'true',
        birth_month: adult_google_birth['birth_month'],
        birth_year: adult_google_birth['birth_year']
      }
      expect(response).to redirect_to('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
    end

    # The finish screen after Google follows the signup form: no product-improvement
    # opt-in for anyone under 16, wherever they are.
    it "hides the product-improvement opt-in on the Google finish screen for any under-16" do
      allow(GoogleOAuth).to receive(:fetch_link).and_return({
        'mode' => 'signup_complete', 'email' => 'teen@example.com', 'user_name' => 'teen',
        'terms_agree' => true, 'country' => 'US', 'under_16' => true,
        'product_improvement_opt_in' => true
      })
      get :google_signup_candidates, params: { nonce: 'n1' }
      json = assert_success_json
      expect(json['show_product_improvement_opt_in']).to eq(false)
      expect(json['product_improvement_opt_in']).to eq(false)
    end

    it "still offers the product-improvement opt-in on the Google finish screen at 16 and over" do
      allow(GoogleOAuth).to receive(:fetch_link).and_return({
        'mode' => 'signup_complete', 'email' => 'adult@example.com', 'user_name' => 'adult',
        'terms_agree' => true, 'country' => 'DE', 'under_16' => false,
        'product_improvement_opt_in' => true
      })
      get :google_signup_candidates, params: { nonce: 'n2' }
      json = assert_success_json
      expect(json['show_product_improvement_opt_in']).to eq(true)
      expect(json['product_improvement_opt_in']).to eq(true)
    end

    it "keeps a register country the form sends over the request's" do
      request.headers['X-Client-Region'] = 'FR'
      expect(GoogleOAuth).to receive(:store_state) do |_code, config|
        expect(config['country']).to eq('US')
      end
      expect(GoogleOAuth).to receive(:authorization_url).and_return('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
      post :google_start, params: {
        flow: 'register',
        device_id: 'dev1',
        return_origin: 'http://localhost:8184',
        terms_agree: 'true',
        country: 'US',
        birth_month: adult_google_birth['birth_month'],
        birth_year: adult_google_birth['birth_year']
      }
    end

    # A start code on Google sign-up (it used to be dropped: google_start read none).
    describe "with a start code" do
      let(:start_org) { Organization.create }
      let(:start_code) { Organization.activation_code(start_org, {'user_type' => 'communicator'}) }

      def google_register_start(extra = {})
        post :google_start, params: {
          flow: 'register', device_id: 'dev1', return_origin: 'http://localhost:8184',
          terms_agree: 'true',
          birth_month: adult_google_birth['birth_month'], birth_year: adult_google_birth['birth_year']
        }.merge(extra)
      end

      it "refuses an invalid start code before sending the person to Google" do
        expect(GoogleOAuth).not_to receive(:store_state)
        google_register_start(start_code: 'asdf')
        expect(response).to redirect_to('http://localhost:8184/register?google_error=start_code')
      end

      it "refuses a disabled start code before sending the person to Google" do
        code = start_code
        Organization.remove_start_code(start_org, code)
        expect(GoogleOAuth).not_to receive(:store_state)
        google_register_start(start_code: code)
        expect(response).to redirect_to('http://localhost:8184/register?google_error=start_code')
      end

      it "carries a valid start code through Google start" do
        code = start_code
        state = nil
        expect(GoogleOAuth).to receive(:store_state) do |c, config|
          state = c
          expect(config['start_code']).to eq(code)
        end
        # The OAuth state sent to Google stays the random nonce: never the start-code
        # lookup (which holds the organization and the accounts that used the code).
        expect(GoogleOAuth).to receive(:authorization_url) do |_req, c, _config|
          expect(c).to be_a(String)
          expect(c).to eq(state)
          'https://accounts.google.com/o/oauth2/v2/auth?state=abc'
        end
        google_register_start(start_code: code)
        expect(response).to redirect_to('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
      end

      it "ignores a blank start code" do
        expect(GoogleOAuth).to receive(:store_state) do |_c, config|
          expect(config['start_code']).to eq(nil)
        end
        expect(GoogleOAuth).to receive(:authorization_url).and_return('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
        google_register_start(start_code: '  ')
      end

      it "keeps the start code on the signup link" do
        link = controller.send(:google_link_config, google_profile, {'flow' => 'register', 'start_code' => 'abc123'}, [], 'signup_complete')
        expect(link['start_code']).to eq('abc123')
      end

      def google_complete_with_code(code, user_name)
        link = {
          'mode' => 'signup_complete', 'sub' => "google-sub-#{user_name}", 'email' => "#{user_name}@example.com",
          'name' => 'Start Code', 'flow' => 'register', 'device_id' => 'dev1', 'app' => false,
          'user_name' => user_name, 'registration_type' => 'communicator',
          'terms_agree' => true, 'start_code' => code
        }.merge(adult_google_birth)
        allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
        expect(GoogleOAuth).to receive(:clear_link)
        post :google_signup_complete, params: {
          nonce: "nonce-#{user_name}", terms_agree: 'true',
          ai_disclosure_version: LingoLinq::AiConsentDisclosures::CURRENT_VERSION.to_s
        }
        User.find_by(user_name: user_name)
      end

      it "attaches the new Google account to the start code's organization" do
        user = google_complete_with_code(start_code, 'google_start_code_user')
        assert_success_json
        expect(user).not_to eq(nil)
        expect(start_org.reload.user?(user)).to eq(true)
        # As on email signup: the organization's authorization covers it, not a self-signup consent.
        expect(user.settings['ai_consent']).to eq(nil)
        ev = AuditEvent.where(user_key: user.global_id, event_type: 'user_creation').last
        expect(ev).not_to eq(nil)
        expect(ev.data['via_start_code']).to eq(true)
        expect(ev.data['organization_id']).to eq(start_org.global_id)
      end

      # A supporter code attaches the account as a supervisor. No organization's authorization
      # covers a supervisor (Organization.ai_consent_orgs_for: "those adults consent for
      # themselves"), so the consent the person agreed to at signup is recorded. Spec reversed
      # 2026-12-29 with Traci's OK, from the dual review of #1682.
      it "records the self-signup consent when a supporter start code attached the account" do
        code = Organization.activation_code(start_org, {'user_type' => 'supporter'})
        user = google_complete_with_code(code, 'google_supporter_code_user')
        assert_success_json
        expect(start_org.reload.supervisor?(user)).to eq(true)
        expect(user.reload.settings['ai_consent']).not_to eq(nil)
      end

      # A code a person owns links them as a supervisor and attaches no organization.
      it "records the self-signup consent for a start code a person owns" do
        owner = User.create
        code = Organization.activation_code(owner, {'user_type' => 'communicator'})
        user = google_complete_with_code(code, 'google_user_code_user')
        assert_success_json
        expect(user.reload.settings['ai_consent']).not_to eq(nil)
      end

      it "records the self-signup consent when the code stopped working before Google returned" do
        code = start_code
        Organization.remove_start_code(start_org, code)
        user = google_complete_with_code(code, 'google_code_went_stale')
        assert_success_json
        expect(start_org.reload.user?(user)).to eq(false)
        expect(user.settings['ai_consent']).not_to eq(nil)
        ev = AuditEvent.where(user_key: user.global_id, event_type: 'user_creation').last
        expect(ev.data['organization_id']).to eq(nil)
      end

      # Codex review of #1682: a code with a home board and no library schedules a shallow copy and
      # hands back its Progress. Email signup waits on it (routes/register.js, start_progress); the
      # Google finish dropped it, so the person could land before the copy, pick a board, and have the
      # copy overwrite it. RED before the fix.
      it "hands the Google finish the start code's home board job, as email signup gets it" do
        s = User.create
        b = Board.create(user: s, public: true)
        start_org.process({:home_board_key => b.key}, {updater: s})
        code = Organization.activation_code(start_org, {'user_type' => 'communicator', 'home_board_key' => b.key})
        google_complete_with_code(code, 'google_code_home_board')
        json = assert_success_json
        expect(json['token']).not_to eq(nil)
        expect(json['start_progress']).not_to eq(nil)
        expect(json['start_progress']['status_url']).not_to eq(nil)
      end

      # A full-library copy does not hold signup (decision H3, as users#create): no start_progress.
      it "does not hold the Google finish for a start code's full-library copy" do
        s = User.create
        b = Board.create(user: s, public: true)
        start_org.process({:home_board_key => b.key}, {updater: s})
        code = Organization.activation_code(start_org, {'user_type' => 'communicator', 'symbol_library' => 'arasaac', 'home_board_key' => b.key})
        google_complete_with_code(code, 'google_code_full_copy')
        json = assert_success_json
        expect(json['token']).not_to eq(nil)
        expect(json['start_progress']).to eq(nil)
      end

      it "still finishes the Google signup when the code cannot be applied (no seats left)" do
        premium_code = Organization.activation_code(start_org, {'user_type' => 'communicator', 'premium' => true})
        start_org.settings['total_licenses'] = 0
        start_org.save
        user = google_complete_with_code(premium_code, 'google_code_no_seats')
        json = assert_success_json
        expect(json['token']).not_to eq(nil)
        expect(user).not_to eq(nil)
        expect(start_org.reload.user?(user)).to eq(false)
        expect(user.settings['ai_consent']).not_to eq(nil)
      end
    end

    it "takes the register country from the request when the form sends none" do
      request.headers['X-Client-Region'] = 'FR'
      expect(GoogleOAuth).to receive(:store_state) do |_code, config|
        expect(config['country']).to eq('FR')
      end
      expect(GoogleOAuth).to receive(:authorization_url).and_return('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
      post :google_start, params: {
        flow: 'register',
        device_id: 'dev1',
        return_origin: 'http://localhost:8184',
        terms_agree: 'true',
        birth_month: adult_google_birth['birth_month'],
        birth_year: adult_google_birth['birth_year']
      }
      expect(response).to redirect_to('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
    end

    it "rejects Google register start without a classifiable birth when COPPA is enabled" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      post :google_start, params: {
        flow: 'register',
        device_id: 'dev1',
        return_origin: 'http://localhost:8184',
        terms_agree: 'true'
      }
      expect(response).to redirect_to('http://localhost:8184/register?google_error=birthdate_required')
    end

    it "ignores birth month/year on GET register start when COPPA is enabled" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      get :google_start, params: {
        flow: 'register',
        device_id: 'dev1',
        return_origin: 'http://localhost:8184',
        terms_agree: 'true',
        birth_month: 1,
        birth_year: Time.now.utc.year - 20
      }
      expect(response).to redirect_to('http://localhost:8184/register?google_error=birthdate_required')
    end

    it "rejects Google register start when birth month/year is under 13" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      post :google_start, params: {
        flow: 'register',
        device_id: 'dev1',
        return_origin: 'http://localhost:8184',
        terms_agree: 'true',
        birth_month: Time.now.utc.month,
        birth_year: Time.now.utc.year
      }
      expect(response).to redirect_to('http://localhost:8184/register?google_error=coppa_age')
    end

    it "stores a classifiable over-13 birth on Google register start when COPPA is enabled" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      expect(GoogleOAuth).to receive(:store_state) do |_code, config|
        expect(config['birth_month']).to eq(1)
        expect(config['birth_year']).to eq(Time.now.utc.year - 20)
      end
      expect(GoogleOAuth).to receive(:authorization_url).and_return('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
      post :google_start, params: {
        flow: 'register',
        device_id: 'dev1',
        return_origin: 'http://localhost:8184',
        terms_agree: 'true',
        birth_month: 1,
        birth_year: Time.now.utc.year - 20
      }
      expect(response).to redirect_to('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
    end

    it "defaults an invalid register locale to en and drops a blank signup name" do
      expect(GoogleOAuth).to receive(:store_state) do |_code, config|
        expect(config['locale']).to eq('en')
        expect(config['signup_name']).to eq(nil)
      end
      expect(GoogleOAuth).to receive(:authorization_url).and_return('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
      post :google_start, params: {
        flow: 'register',
        device_id: 'dev1',
        return_origin: 'http://localhost:8184',
        terms_agree: 'true',
        name: '   ',
        locale: '../etc/passwd',
        birth_month: adult_google_birth['birth_month'],
        birth_year: adult_google_birth['birth_year']
      }
      expect(response).to redirect_to('https://accounts.google.com/o/oauth2/v2/auth?state=abc')
    end

    it "applies stored signup name and locale when completing Google signup" do
      link = {
        'mode' => 'signup_complete',
        'sub' => 'google-sub-named-signup',
        'email' => 'named-signup@gmail.com',
        'name' => 'Google Profile Name',
        'flow' => 'register',
        'device_id' => 'dev1',
        'app' => false,
        'user_name' => 'named_google_signup',
        'registration_type' => 'teacher',
        'terms_agree' => true,
        'signup_name' => nil,
        'locale' => 'es',
        'country' => 'DE',
        'under_16' => true,
        'birth_month' => 1,
        'birth_year' => Time.now.utc.year - 14
      }
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      expect(GoogleOAuth).to receive(:clear_link).with('signup-named-nonce')
      post :google_signup_complete, params: {
        nonce: 'signup-named-nonce',
        terms_agree: 'true',
        signup_name: 'Ada Teacher'
      }
      json = assert_success_json
      expect(json['token']).not_to eq(nil)
      user = User.find_by(user_name: 'named_google_signup')
      expect(user).not_to eq(nil)
      expect(user.settings['name']).to eq('Ada Teacher')
      expect(user.settings['preferences']['locale']).to eq('es')
      expect(user.settings['preferences']['role']).to eq('supporter')
      expect(user.settings['registration']['under_16']).to eq(true)
      expect(user.settings['registration']['eu_under_16']).to eq(true)
    end

    it "refuses Google signup complete when the stored birth is under 13" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      link = {
        'mode' => 'signup_complete',
        'sub' => 'google-sub-coppa-block',
        'email' => 'kid-google@gmail.com',
        'name' => 'Kid Google',
        'flow' => 'register',
        'device_id' => 'dev1',
        'app' => false,
        'user_name' => 'kid_google_signup',
        'registration_type' => 'communicator',
        'terms_agree' => true,
        'birth_month' => Time.now.utc.month,
        'birth_year' => Time.now.utc.year
      }
      allow(GoogleOAuth).to receive(:fetch_link).and_return(link)
      post :google_signup_complete, params: {
        nonce: 'signup-coppa-nonce',
        terms_agree: 'true'
      }
      expect(response.status).to eq(400)
      expect(JSON.parse(response.body)['error']).to eq('coppa_age')
      expect(User.find_by(user_name: 'kid_google_signup')).to eq(nil)
    end

    it "redirects declined-consent Google login to /login?coppa_declined=1" do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      JsonApi::Json.load_domain('test.host')
      declined = User.process_new({
        'user_name' => "declined_google_#{SecureRandom.hex(4)}",
        'name' => 'Declined Google Kid',
        'email' => 'google@example.com',
        'password' => 'secret123',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_declined_google@example.com'
      }, { pending: true })
      declined.link_google!(google_profile[:sub], email: google_profile[:email], name: google_profile[:name])
      expect(declined.decline_parental_consent!(declined.settings['coppa']['parent_consent_token'])).to eq(true)
      allow(GoogleOAuth).to receive(:fetch_state).and_return({
        'flow' => 'login',
        'device_id' => 'dev1',
        'return_origin' => 'http://localhost:8184'
      })
      allow(GoogleOAuth).to receive(:clear_state)
      allow(GoogleOAuth).to receive(:exchange_code).and_return({
        'sub' => google_profile[:sub],
        'email' => google_profile[:email],
        'email_verified' => true,
        'name' => google_profile[:name]
      })
      allow(User).to receive(:find_all_by_google_sub).with(google_profile[:sub]).and_return([declined])
      get :google_callback, params: { state: 'abc', code: 'xyz' }
      expect(response.location).to include('/login?coppa_declined=1')
    end
  end

  describe "auth_admin sign-in" do
    LimitedSignInHelpers::KINDS.each do |kind, wording|
      it "should not set the admin cookie for an admin whose sign-in #{wording}" do
        limited_admin_token(kind)
        post :auth_admin
        json = assert_success_json
        expect(json['success']).to eq(false)
        expect(response.cookies['admin_token']).to eq(nil)
      end
    end
  end
end
