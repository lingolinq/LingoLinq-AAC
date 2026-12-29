require 'spec_helper'

# #1640 part 2: after 4 wrong passwords from one network address, sign-in to that account from that address is
# locked until the password changes or someone who supervises the account unlocks it. Other addresses are not
# affected. Design: docs/task-management/2026-12-28_signup-rate-limit-1640.md ("Revised design").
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

    it "does not let someone unrelated unlock it" do
      wrong_tries(4)
      unlock(User.create)
      expect(response).not_to be_successful
      sign_in(user.user_name, password, address_a)
      expect(JSON.parse(response.body)['error']).to eq('account_locked')
    end
  end
end
