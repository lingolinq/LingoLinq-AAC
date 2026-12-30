require 'spec_helper'

# #1640 part 2: after 4 wrong passwords from one network address, sign-in to that account from that address is
# locked until the password changes or someone who supervises the account unlocks it. Other addresses are not
# affected. Design: docs/task-management/2026-12-29_password-lockout-1640.md.
describe "password lockout", type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:password) { 'seashell' }
  let(:user) do
    u = User.new(:user_name => 'lockfred')
    u.generate_password(password)
    u.save
    u
  end
  let(:address_a) { '203.0.113.10' }
  let(:address_b) { '203.0.113.20' }

  around(:each) do |example|
    real_store = Rack::Attack.cache.store
    Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
    travel_to(Time.at(1455925189)) { example.run }
  ensure
    Rack::Attack.cache.store = real_store
  end

  # Each try moves the clock past the 3 s rate windows, so only the lockout is being tested.
  def sign_in(name, pass, address)
    travel 4.seconds
    post_sign_in(name, pass, address)
  end

  def post_sign_in(name, pass, address)
    post '/token', params: {:grant_type => 'password', :client_id => 'browser', :client_secret => GoSecure.browser_token,
                            :username => name, :password => pass}, headers: {'REMOTE_ADDR' => address}
    JSON.parse(response.body) rescue {}
  end

  def wrong_tries(count, name = user.user_name, address = address_a)
    count.times { sign_in(name, 'not-the-password', address) }
  end

  it "refuses the right password from an address after 4 wrong ones there" do
    wrong_tries(4)
    json = sign_in(user.user_name, password, address_a)
    expect(response.status).to eq(400)
    expect(json['error']).to eq('account_locked')
    expect(json['access_token']).to eq(nil)
  end

  it "still lets the account sign in from another address" do
    wrong_tries(4)
    json = sign_in(user.user_name, password, address_b)
    expect(response).to be_successful
    expect(json['access_token']).not_to eq(nil)
  end

  it "warns when one try is left" do
    wrong_tries(2)
    json = sign_in(user.user_name, 'not-the-password', address_a)
    expect(json['error']).to eq('Invalid authentication attempt')
    expect(json['attempts_left']).to eq(1)
  end

  it "starts the count again after a right password" do
    wrong_tries(3)
    sign_in(user.user_name, password, address_a)
    expect(response).to be_successful
    wrong_tries(3)
    sign_in(user.user_name, password, address_a)
    expect(response).to be_successful
  end

  it "unlocks when the password changes" do
    wrong_tries(4)
    user.reload
    user.generate_password('newseashell')
    user.save
    sign_in(user.user_name, 'newseashell', address_a)
    expect(response).to be_successful
  end

  it "locks accounts reached by a shared email too" do
    user.settings['email'] = 'shared@example.com'
    user.save
    other = User.new(:user_name => 'lockfred2')
    other.generate_password('otherpass1')
    other.settings['email'] = 'shared@example.com'
    other.save
    expect(User.find_by_email('shared@example.com').count).to eq(2)
    wrong_tries(4, 'shared@example.com')
    sign_in('shared@example.com', password, address_a)
    expect(response.status).to eq(400)
    expect(JSON.parse(response.body)['error']).to eq('account_locked')
  end

  it "does not count a parent's sign-in to one shared-email account against the other" do
    user.settings['email'] = 'shared@example.com'
    user.save
    other = User.new(:user_name => 'lockfred2')
    other.generate_password('otherpass1')
    other.settings['email'] = 'shared@example.com'
    other.save
    expect(User.find_by_email('shared@example.com').count).to eq(2)
    5.times { sign_in('shared@example.com', password, address_a) }
    sign_in('shared@example.com', 'otherpass1', address_a)
    expect(response).to be_successful
  end

  it "says the account is locked on the 4th wrong password" do
    wrong_tries(3)
    json = sign_in(user.user_name, 'not-the-password', address_a)
    expect(response.status).to eq(400)
    expect(json['error']).to eq('account_locked')
  end

  it "counts nothing when the right password matches two accounts sharing an email" do
    user.settings['email'] = 'shared@example.com'
    user.save
    other = User.new(:user_name => 'lockfred2')
    other.generate_password(password)
    other.settings['email'] = 'shared@example.com'
    other.save
    5.times do
      json = sign_in('shared@example.com', password, address_a)
      expect(json['error']).to eq('Invalid authentication attempt')
    end
    sign_in(user.user_name, password, address_a)
    expect(response).to be_successful
  end

  it "lets one account sign in on many devices at once: right passwords do not count toward its limit" do
    8.times do |i|
      post_sign_in(user.user_name, password, "203.0.113.#{50 + i}")
      expect(response).to be_successful
    end
  end

  it "refuses a password check after 5 wrong ones on one account within 3 s, from any address" do
    5.times {|i| post_sign_in(user.user_name, 'not-the-password', "203.0.113.#{30 + i}") }
    json = post_sign_in(user.user_name, password, '203.0.113.40')
    expect(response.status).to eq(429)
    expect(json['error']).to eq('rate_limited')
    travel 4.seconds
    sign_in(user.user_name, password, '203.0.113.40')
    expect(response).to be_successful
  end

  it "lets sign-in work, uncounted, when Redis is down" do
    broken = Object.new
    def broken.method_missing(*args); raise Redis::CannotConnectError, 'down'; end
    def broken.respond_to_missing?(*args); true; end
    allow(PasswordAttempts).to receive(:redis).and_return(broken)
    wrong_tries(5)
    sign_in(user.user_name, password, address_a)
    expect(response).to be_successful
  end

  it "counts wrong passwords sent to the COPPA consent resend" do
    allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
    4.times do
      travel 4.seconds
      post '/api/v1/users/resend_parental_consent', params: {:client_id => 'browser', :client_secret => GoSecure.browser_token,
        :username => user.user_name, :password => 'not-the-password'}, headers: {'REMOTE_ADDR' => address_a}
      expect(JSON.parse(response.body)['error']).to eq('Invalid authentication attempt')
    end
    json = sign_in(user.user_name, password, address_a)
    expect(json['error']).to eq('account_locked')
  end

  it "counts wrong passwords sent to the Google link" do
    allow(GoogleOAuth).to receive(:enabled?).and_return(true)
    allow(GoogleOAuth).to receive(:fetch_link).and_return({'mode' => 'manual_link', 'sub' => 'google-sub-lock',
      'email' => 'google@example.com', 'name' => 'Google User', 'flow' => 'login', 'device_id' => 'dev1', 'app' => false})
    3.times do
      travel 4.seconds
      post '/auth/google/link', params: {:nonce => 'lock-nonce', :user_name => user.user_name, :password => 'not-the-password'},
        headers: {'REMOTE_ADDR' => address_a}
      expect(JSON.parse(response.body)['error']).to eq('invalid_password')
    end
    travel 4.seconds
    post '/auth/google/link', params: {:nonce => 'lock-nonce', :user_name => user.user_name, :password => 'not-the-password'},
      headers: {'REMOTE_ADDR' => address_a}
    expect(JSON.parse(response.body)['error']).to eq('account_locked')
    json = sign_in(user.user_name, password, address_a)
    expect(json['error']).to eq('account_locked')
  end

  it "tells someone who supervises the account that sign-in is locked" do
    supervisor = User.create
    User.link_supervisor_to_user(supervisor, user)
    expect(JsonApi::User.build_json(user.reload, :permissions => supervisor.reload)['sign_in_locked']).to eq(false)
    wrong_tries(4)
    expect(JsonApi::User.build_json(user.reload, :permissions => supervisor)['sign_in_locked']).to eq(true)
    expect(JsonApi::User.build_json(user, :permissions => User.create)['sign_in_locked']).to eq(nil)
  end

  # Accepted (task log, review round 2): a locked account's right password cannot be tested, so a sign-in by
  # shared email answers "locked", and each such try is also a wrong try on the other account it was tested on.
  # After four, the other account is locked on that network too. Answering "locked" without testing the other
  # account would refuse its own right password with a lock its supervisor cannot see.
  it "answers locked for a locked account's right password by shared email, and four such tries lock the other account there" do
    user.settings['email'] = 'shared@example.com'
    user.save
    other = User.new(:user_name => 'lockfred2')
    other.generate_password('otherpass1')
    other.settings['email'] = 'shared@example.com'
    other.save
    wrong_tries(4)
    4.times do
      json = sign_in('shared@example.com', password, address_a)
      expect(json['error']).to eq('account_locked')
    end
    json = sign_in('lockfred2', 'otherpass1', address_a)
    expect(json['error']).to eq('account_locked')
    sign_in('lockfred2', 'otherpass1', address_b)
    expect(response).to be_successful
  end

  # Accepted (task log, review round 2): with one of two same-password accounts locked, the email opens the other.
  it "opens the unlocked account when two accounts share an email and a password and one is locked" do
    user.settings['email'] = 'shared@example.com'
    user.save
    other = User.new(:user_name => 'lockfred2')
    other.generate_password(password)
    other.settings['email'] = 'shared@example.com'
    other.save
    wrong_tries(4)
    json = sign_in('shared@example.com', password, address_a)
    expect(response).to be_successful
    expect(json['user_name']).to eq('lockfred2')
  end

  def signed_in_headers(as_user)
    device = Device.create(:user => as_user, :device_key => 'lockout browser', :developer_key_id => 0)
    device.generate_token!(true)
    {'Authorization' => "Bearer #{device.settings['keys'][-1]['value']}", 'REMOTE_ADDR' => address_a}
  end

  it "counts wrong passwords sent to the OAuth sign-in form" do
    key = DeveloperKey.create(:redirect_uri => DeveloperKey.oob_uri)
    RedisInit.default.set('oauth_lockcode', {'scope' => 'something', 'redirect_uri' => key.redirect_uri}.to_json)
    4.times do
      travel 4.seconds
      post '/oauth2/token/login', params: {:code => 'lockcode', :username => user.user_name, :password => 'not-the-password'},
        headers: {'REMOTE_ADDR' => address_a}
    end
    json = sign_in(user.user_name, password, address_a)
    expect(json['error']).to eq('account_locked')
  end

  it "counts wrong passwords sent to a renamed user name" do
    OldKey.create(:type => 'user', :key => 'oldlockfred', :record_id => user.global_id)
    3.times { sign_in('oldlockfred', 'not-the-password', address_a) }
    json = sign_in('oldlockfred', 'not-the-password', address_a)
    expect(json['error']).to eq('account_locked')
    json = sign_in(user.user_name, password, address_a)
    expect(json['error']).to eq('account_locked')
  end

  it "counts wrong passwords sent to the COPPA parent-email form" do
    allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
    4.times do
      travel 4.seconds
      post '/api/v1/users/submit_parental_consent_email', params: {:client_id => 'browser', :client_secret => GoSecure.browser_token,
        :username => user.user_name, :password => 'not-the-password', :parent_email => 'parent@example.com'}, headers: {'REMOTE_ADDR' => address_a}
      expect(JSON.parse(response.body)['error']).to eq('Invalid authentication attempt')
    end
    json = sign_in(user.user_name, password, address_a)
    expect(json['error']).to eq('account_locked')
  end

  it "counts wrong passwords sent to an evaluation transfer" do
    evaluator = User.create
    allow_any_instance_of(User).to receive(:eval_account?).and_return(true)
    headers = signed_in_headers(evaluator)
    4.times do
      travel 4.seconds
      post "/api/v1/users/#{evaluator.global_id}/evals/transfer", params: {:user_name => user.user_name, :password => 'not-the-password'},
        headers: headers
      expect(JSON.parse(response.body)['error']).to eq('invalid_credentials')
    end
    json = sign_in(user.user_name, password, address_a)
    expect(json['error']).to eq('account_locked')
  end

  describe "unlocking" do
    def unlock(as_user)
      device = Device.create(:user => as_user, :device_key => 'unlock browser', :developer_key_id => 0)
      device.generate_token!(true)
      post "/api/v1/users/#{user.global_id}/unlock_sign_in", headers: {'Authorization' => "Bearer #{device.settings['keys'][-1]['value']}"}
    end

    it "lets a supervisor unlock sign-in without changing the password" do
      supervisor = User.create
      User.link_supervisor_to_user(supervisor, user)
      wrong_tries(4)
      unlock(supervisor.reload)
      expect(response).to be_successful
      sign_in(user.user_name, password, address_a)
      expect(response).to be_successful
    end

    it "clears the wrong-try counts as well as the lock" do
      supervisor = User.create
      User.link_supervisor_to_user(supervisor, user)
      wrong_tries(3)
      unlock(supervisor.reload)
      expect(response).to be_successful
      wrong_tries(1)
      sign_in(user.user_name, password, address_a)
      expect(response).to be_successful
    end

    it "writes an audit event without the address" do
      supervisor = User.create
      User.link_supervisor_to_user(supervisor, user)
      wrong_tries(4)
      expect { unlock(supervisor.reload) }.to change { AuditEvent.where(user_key: supervisor.global_id).count }.by(1)
      event = AuditEvent.where(user_key: supervisor.global_id).last
      expect(event.data['type']).to eq('sign_in_unlocked')
      expect(event.data['user_id']).to eq(user.global_id)
      expect(event.data.to_json).not_to include('203.0.113')
    end

    it "does not let someone unrelated unlock it" do
      wrong_tries(4)
      unlock(User.create)
      expect(response).not_to be_successful
      sign_in(user.user_name, password, address_a)
      expect(JSON.parse(response.body)['error']).to eq('account_locked')
    end
  end
end
