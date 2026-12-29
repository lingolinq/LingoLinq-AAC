require 'spec_helper'

# #1640 part 2. The request-level behaviour is in spec/requests/password_lockout_spec.rb; these pin the storage.
describe PasswordAttempts do
  include ActiveSupport::Testing::TimeHelpers

  let(:user) do
    u = User.new(:user_name => 'lockstore')
    u.generate_password('seashell')
    u.save
    u
  end

  around(:each) do |example|
    travel_to(Time.at(1455925189)) { example.run }
  end

  def lock_from(address)
    4.times do
      travel 4.seconds
      PasswordAttempts.check(user, 'not-the-password', address)
    end
  end

  it "locks with the 4th wrong password and keeps the lock without an expiry" do
    lock_from('203.0.113.10')
    expect(PasswordAttempts.check(user, 'seashell', '203.0.113.10').status).to eq(:locked)
    expect(PasswordAttempts.redis.ttl("password_locks:#{user.global_id}")).to eq(-1)
  end

  it "stores no network address" do
    lock_from('203.0.113.10')
    keys = PasswordAttempts.redis.keys("password_*#{user.global_id}*")
    expect(keys).not_to be_empty
    keys.each do |key|
      expect(key).not_to include('203.0.113')
      stored = PasswordAttempts.redis.type(key) == 'hash' ? PasswordAttempts.redis.hgetall(key).to_json : PasswordAttempts.redis.get(key).to_s
      expect(stored).not_to include('203.0.113')
    end
  end

  it "puts locks past the cap in an expiring hash, and still honours them" do
    stub_const('PasswordAttempts::LOCK_CAP', 1)
    lock_from('203.0.113.10')
    lock_from('203.0.113.20')
    expect(PasswordAttempts.redis.hlen("password_locks:#{user.global_id}")).to eq(1)
    expect(PasswordAttempts.redis.ttl("password_locks_overflow:#{user.global_id}")).to be > 0
    travel 4.seconds
    expect(PasswordAttempts.check(user, 'seashell', '203.0.113.20').status).to eq(:locked)
    travel 4.seconds
    expect(PasswordAttempts.check(user, 'seashell', '203.0.113.30').status).to eq(:ok)
  end

  it "drops a lock left from before a password change" do
    lock_from('203.0.113.10')
    user.reload.generate_password('newseashell')
    user.save
    travel 4.seconds
    expect(PasswordAttempts.check(user, 'newseashell', '203.0.113.10').status).to eq(:ok)
    expect(PasswordAttempts.redis.hlen("password_locks:#{user.global_id}")).to eq(0)
  end

  it "does not count a valet (modeling) sign-in" do
    expect(user).to receive(:valet_mode?).at_least(:once).and_return(true)
    expect(user).to receive(:valid_password?).and_return(false)
    expect(PasswordAttempts.check(user, 'not-the-password', '203.0.113.10').status).to eq(:wrong)
    expect(PasswordAttempts.redis.exists?("password_attempts:#{user.global_id}")).to eq(false)
  end
end
