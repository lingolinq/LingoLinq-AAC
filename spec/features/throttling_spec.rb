require 'spec_helper'
require 'rack/test'

describe "throttling URLs" do
  include  Rack::Test::Methods
  
  def app
    LingoLinq::Application
  end
  
  def response
    last_response
  end
  
  class ThrottleStore
    def init
      @lookups = {}
    end
    
    def lookups
      @lookups
    end
    
    def read(key)
      @lookups[key]
    end
    
    def write(key, val, args)
      @lookups[key] = val
    end
    
    def delete(key)
      @lookups.delete(key)
    end
    
    def increment(key, cnt, args)
      total = (read(key) || 0) + cnt
      write(key, total, nil)
      total
    end
  end
  
  before(:each) do
    mem_store = ThrottleStore.new
    mem_store.init
    Rack::Attack.cache.store = mem_store
  end

  
  def aggressive_throttle_check(request, success)
    (Throttling::PROTECTED_CUTOFF + 10).times do |i|
      request.call
      if i < Throttling::PROTECTED_CUTOFF - 2
        success.call
      elsif i > Throttling::PROTECTED_CUTOFF + 2
        expect(response.status).to eq(429)
        expect(response.body).to eq("Retry later\n")
      end
    end
  end
  
  def medium_throttle_check(request, success)
    (Throttling::TOKEN_CUTOFF + 20).times do |i|
      request.call
      if i < Throttling::TOKEN_CUTOFF - 2
        success.call
      elsif i > Throttling::TOKEN_CUTOFF + 2
        expect(response.status).to eq(429)
        expect(response.body).to eq("Retry later\n")
      end
    end
  end
  
  def conservative_throttle_check(request, success)
    (Throttling::NORMAL_CUTOFF + 50).times do |i|
      request.call
      if i < Throttling::NORMAL_CUTOFF - 2
        success.call
      elsif i > Throttling::NORMAL_CUTOFF + 2
        expect(response.status).to eq(429)
        expect(response.body).to eq("Retry later\n")
      end
    end
  end
  
  describe "/" do
    it "should throttle conservatively" do
      expect(Time).to receive(:now).and_return(Time.at(1455925189)).at_least(10).times
      conservative_throttle_check(->{
        get "/"
      }, ->{
        expect(response.status).to eq(200)
        expect(response.body).to match(/LingoLinq/)
      })
    end
  end
  
  describe "POST /token" do
    it "should throttle aggressively" do
      expect(Time).to receive(:now).and_return(Time.at(1455925189)).at_least(10).times
      token = GoSecure.browser_token
      u = User.new(:user_name => "fred")
      u.generate_password("seashell")
      u.save
      medium_throttle_check(->{
        post "/token", {:grant_type => 'password', :client_id => 'browser', :client_secret => token, :username => 'fred', :password => 'seashell'}, 'REMOTE_ADDR' => '1.2.3.4'
      }, ->{
        expect(response.status).to eq(200)
        json = JSON.parse(response.body)
        expect(json['user_name']).to eq('fred')
      })
    end
  end
  
  describe "POST /api/v1/boards/\w+/download" do
    it "should throttle aggressiely" do
      expect(Time).to receive(:now).and_return(Time.at(1455925189)).at_least(10).times
      u = User.create
      b = Board.create(:user => u, :public => true)
      aggressive_throttle_check(->{
        post "/api/v1/boards/#{b.key}/download", {:board_id => b.global_id}, {'REMOTE_ADDR' => '1.2.3.4'}
      }, ->{
        expect(response.status).to eq(200)
        json = JSON.parse(response.body)
        expect(json['progress']['id']).not_to eq(nil)
      })
    end
  end
  
  describe "POST /api/v1/purchase_gift" do
    it "should throttle aggressively" do
      expect(Time).to receive(:now).and_return(Time.at(1455925189)).at_least(10).times
      @user = User.create
      @device = Device.create(:user => @user, :developer_key_id => 1, :device_key => 'hippo')
      p = Progress.create
      expect(Progress).to receive(:schedule).with(GiftPurchase, :process_subscription_token, {'id' => 'abc'}, {'type' => 'long_term_200', 'email' => nil, 'user_id' => @user.global_id, 'code' => nil, 'extras' => false, 'supporters' => 0, 'donate' => false}, for_user: @user).and_return(p).exactly(10).times
      aggressive_throttle_check(->{
        header 'Authorization', "Bearer #{@device.tokens[0]}"
        header 'Check-Token', 'true'
        post "/api/v1/purchase_gift", {:token => {'id' => 'abc'}, :type => 'long_term_200'}, {'REMOTE_ADDR' => '1.2.3.4'}
      }, ->{
        expect(response.status).to eq(200)
        json = JSON.parse(response.body)
        expect(json['progress']).not_to eq(nil)
      })
    end
  end

  describe "POST /api/v1/logs/code_check" do
    it "should throttle aggressively" do
      expect(Time).to receive(:now).and_return(Time.at(1455925189)).at_least(10).times
      @user = User.create
      @device = Device.create(:user => @user)
      aggressive_throttle_check(->{
        header 'Authorization', "Bearer #{@device.tokens[0]}"
        header 'Check-Token', 'true'
        post "/api/v1/logs/code_check", {:user_id => @user.global_id, :code => 'asdf'}, {'REMOTE_ADDR' => '1.2.3.4'}
      }, ->{
        expect(response.status).to eq(200)
        json = JSON.parse(response.body)
        expect(json['valid']).not_to eq(nil)
      })
    end
  end

  # On Cloud Run every request reaches the app from the same link-local REMOTE_ADDR, and the real client is in
  # X-Forwarded-For (measured on staging 2026-12-13, docs/task-management/2026-12-13_web-memory-and-overload.md).
  describe "behind Cloud Run's front end" do
    def start_code_from(forwarded_for, extra_env = {})
      get "/api/v1/start_code", {:code => 'nope'}, {'REMOTE_ADDR' => '169.254.8.1', 'HTTP_X_FORWARDED_FOR' => forwarded_for}.merge(extra_env)
    end

    before(:each) do
      allow(Time).to receive(:now).and_return(Time.at(1455925189)) # one throttle window for the whole example
    end

    it "gives each client its own bucket" do
      (Throttling::PROTECTED_CUTOFF + 2).times { start_code_from('203.0.113.10') }
      expect(response.status).to eq(429)
      start_code_from('203.0.113.20')
      expect(response.status).not_to eq(429)
    end

    it "keeps a throttled client throttled when it adds an address of its choosing" do
      (Throttling::PROTECTED_CUTOFF + 2).times { start_code_from('203.0.113.10') }
      start_code_from('198.51.100.7, 203.0.113.10')
      expect(response.status).to eq(429)
    end

    it "does not fail a request whose Client-IP header disagrees with X-Forwarded-For" do
      start_code_from('203.0.113.10', 'HTTP_CLIENT_IP' => '198.51.100.9')
      expect(response.status).not_to eq(500)
    end

    it "keeps a throttled client throttled when it sends a Client-IP header" do
      (Throttling::PROTECTED_CUTOFF + 2).times { start_code_from('203.0.113.10') }
      start_code_from('203.0.113.10', 'HTTP_CLIENT_IP' => '198.51.100.9')
      expect(response.status).to eq(429)
    end

    # Production adds the load balancer (lingolinq-lb-ip, docs/INFRASTRUCTURE.md) as the last forwarded address.
    it "gives each client behind the production load balancer its own bucket" do
      (Throttling::PROTECTED_CUTOFF + 2).times { start_code_from('203.0.113.10, 136.68.41.122') }
      expect(response.status).to eq(429)
      start_code_from('203.0.113.20, 136.68.41.122')
      expect(response.status).not_to eq(429)
    end

    it "keeps a throttled client behind the load balancer throttled when it adds an address of its choosing" do
      (Throttling::PROTECTED_CUTOFF + 2).times { start_code_from('203.0.113.10, 136.68.41.122') }
      start_code_from('198.51.100.7, 203.0.113.10, 136.68.41.122')
      expect(response.status).to eq(429)
    end

    # A request straight to the *.run.app URL that names the load balancer still ends with the address Cloud Run saw.
    it "keeps a throttled client throttled when it reaches Cloud Run directly and names the load balancer" do
      (Throttling::PROTECTED_CUTOFF + 2).times { start_code_from('203.0.113.10') }
      start_code_from('198.51.100.7, 136.68.41.122, 203.0.113.10')
      expect(response.status).to eq(429)
    end

    it "keeps a throttled client throttled when it adds a private address" do
      (Throttling::PROTECTED_CUTOFF + 2).times { start_code_from('203.0.113.10') }
      start_code_from('198.51.100.7, 10.0.0.1, 203.0.113.10')
      expect(response.status).to eq(429)
    end

    it "puts IPv6 addresses in one /64 in one bucket" do
      (Throttling::PROTECTED_CUTOFF + 2).times { start_code_from('2001:db8:1:1::10') }
      start_code_from('2001:db8:1:1::20')
      expect(response.status).to eq(429)
      start_code_from('2001:db8:1:2::10')
      expect(response.status).not_to eq(429)
    end

    it "keeps IPv4 clients written as IPv6 in separate buckets" do
      (Throttling::PROTECTED_CUTOFF + 2).times { start_code_from('::ffff:203.0.113.10') }
      expect(response.status).to eq(429)
      start_code_from('::ffff:203.0.113.20')
      expect(response.status).not_to eq(429)
    end
  end

  # #1640: a sign-up was refused because the same client's other requests filled the counter it is compared
  # against. The strict paths are counted on their own; every request still counts toward the general limit.
  describe "counting the strict paths apart from other requests" do
    def ordinary_request
      get "/api/v1/users/self", {}, {'REMOTE_ADDR' => '1.2.3.4'}
    end

    def sign_up
      post "/api/v1/users", {}, {'REMOTE_ADDR' => '1.2.3.4'}
    end

    def start_code
      get "/api/v1/start_code", {:code => 'nope'}, {'REMOTE_ADDR' => '1.2.3.4'}
    end

    before(:each) do
      allow(Time).to receive(:now).and_return(Time.at(1455925189)) # one throttle window for the whole example
    end

    it "does not refuse a sign-up because the same client made other requests" do
      (Throttling::PROTECTED_CUTOFF + 5).times { ordinary_request }
      expect(response.status).not_to eq(429)
      sign_up
      expect(response.status).not_to eq(429)
      expect(last_request.env['rack.attack.throttle_data']['protected'][:count]).to eq(1)
    end

    it "counts every strict path in one counter per client" do
      (Throttling::PROTECTED_CUTOFF / 2 + 1).times { start_code }
      expect(response.status).not_to eq(429)
      (Throttling::PROTECTED_CUTOFF / 2 + 1).times { sign_up }
      expect(response.status).to eq(429)
    end

    it "counts password sign-ins at /token and /oauth2/token in the same counter" do
      (Throttling::PROTECTED_CUTOFF + 1).times { post "/token", {}, {'REMOTE_ADDR' => '1.2.3.4'} }
      expect(response.status).not_to eq(429)
      post "/oauth2/token", {}, {'REMOTE_ADDR' => '1.2.3.4'}
      expect(response.status).to eq(429)
    end

    # The number is the decision itself (Traci, 2026-12-28): a school behind one address signs in together.
    it "allows 50 password sign-ins per window from one address, and refuses the 51st" do
      50.times { post "/token", {}, {'REMOTE_ADDR' => '1.2.3.4'} }
      expect(response.status).not_to eq(429)
      post "/token", {}, {'REMOTE_ADDR' => '1.2.3.4'}
      expect(response.status).to eq(429)
    end

    it "still refuses a strict path once the client passes the general limit" do
      (Throttling::NORMAL_CUTOFF + 1).times { ordinary_request }
      expect(response.status).to eq(429)
      start_code
      expect(response.status).to eq(429)
    end
  end
end
