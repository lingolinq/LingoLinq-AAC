require 'spec_helper'

describe ApplicationController, :type => :controller do
  controller do
    def index; render :plain => "ok"; end
  end
  
  describe "set_host" do
    it "should set the host for API responses" do
      # The request's host is kept only when it is a known one, here DEFAULT_HOST
      # (json.rb trusted_origin). Specs otherwise load localhost:3000 from
      # .env.op.template.
      prior = ENV['DEFAULT_HOST']
      ENV['DEFAULT_HOST'] = 'test.host'
      get :index
      expect(JsonApi::Json.current_host).to eq("http://test.host")
    ensure
      ENV['DEFAULT_HOST'] = prior
    end

    it "should not keep a host the request supplied that is not known" do
      request.headers['X-Forwarded-Host'] = 'attacker.example'
      get :index
      expect(JsonApi::Json.current_host).not_to include('attacker.example')
      expect(JsonApi::Json.current_host).to match(/\Ahttps?:\/\//)
    end
  end
  
  describe "check_api_token" do
    it "should find by user and device for the specified token" do
      u = User.create
      d = Device.create(:user => u)
      get :index, params: {:access_token => d.tokens[0], :check_token => true}
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(assigns[:api_user]).to eq(u)
      expect(response).to be_successful
    end
    
    it "should set correct whodunnit" do
      u = User.create
      d = Device.create(:user => u)
      get :index, params: {:access_token => d.tokens[0], :check_token => true}
      expect(PaperTrail.request.whodunnit).to eq("user:#{u.global_id}.anonymous.index")
    end
    
    it "should check for the token as a query parameter" do
      u = User.create
      d = Device.create(:user => u)
      get :index, params: {:access_token => d.tokens[0], :check_token => true}
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(assigns[:api_user]).to eq(u)
      expect(response).to be_successful
    end
    
    it "should check for the token as an http header" do
      u = User.create
      d = Device.create(:user => u)
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
      get :index, params: {:check_token => true}
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(assigns[:api_user]).to eq(u)
      expect(response).to be_successful
    end
    
    it "should return an error if a token is provided but invalid" do
      get :index, params: {:access_token => "abcdef", :check_token => true}
      expect(assigns[:api_device_id]).to eq(nil)
      expect(assigns[:api_user]).to eq(nil)
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid token')
      expect(json['token']).to be_nil
    end
    
    it "should not error if no token parameter is sent" do
      get :index, params: {:check_token => true}
      expect(assigns[:api_device_id]).to eq(nil)
      expect(assigns[:api_user]).to eq(nil)
      expect(response).to be_successful
    end
    
    it "should set user from as_user_id if org admin" do
      o = Organization.create(:admin => true)
      u = User.create
      u2 = User.create
      o.add_manager(u.user_name, true)
      d = Device.create(:user => u)
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
      get :index, params: {:check_token => true, :as_user_id => u2.global_id}
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(assigns[:api_user]).to eq(u2)
      expect(assigns[:true_user]).to eq(u)
      expect(response).to be_successful
    end

    it "should allow masquerading as a user if a global manager" do
      o = Organization.create(:admin => true)
      u = User.create
      u2 = User.create
      o.add_manager(u.user_name, true)
      d = Device.create(:user => u)
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
      get :index, params: {:check_token => true, :as_user_id => u2.global_id}
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(assigns[:api_user]).to eq(u2)
      expect(assigns[:true_user]).to eq(u)
      expect(response).to be_successful
    end

    it "should allow an org manager to masquerade as users in their org" do
      o = Organization.create()
      u = User.create
      u2 = User.create
      o.add_manager(u.user_name, true)
      o.add_user(u2.user_name, false, false)
      d = Device.create(:user => u)
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
      get :index, params: {:check_token => true, :as_user_id => u2.global_id}
      expect(response).to be_successful
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(assigns[:api_user]).to eq(u2)
      expect(assigns[:true_user]).to eq(u)
    end

    it "should not allow an org manager to masquerade as users not in their org" do
      o = Organization.create()
      u = User.create
      u2 = User.create
      o.add_manager(u.user_name, true)
      d = Device.create(:user => u)
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
      get :index, params: {:check_token => true, :as_user_id => u2.global_id}
      assert_error("Invalid masquerade attempt")
    end

    it "should not allow an org manager to masquerade as pending users in their org" do
      o = Organization.create()
      u = User.create
      u2 = User.create
      o.add_manager(u.user_name, true)
      o.add_user(u2.user_name, true, false)
      d = Device.create(:user => u)
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
      get :index, params: {:check_token => true, :as_user_id => u2.global_id}
      assert_error("Invalid masquerade attempt")
    end

    it "should not allow an org manager to masquerade as users not in their org via cache lookup" do
      u = User.create
      u2 = User.create
      RedisInit.default.setex("masq/#{u.global_id}/#{u.updated_at.to_i}/#{u2.global_id}/#{u2.updated_at.to_i}", 5.minutes.to_i, "true")
      d = Device.create(:user => u)
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
      get :index, params: {:check_token => true, :as_user_id => u2.global_id}
      expect(response).to be_successful
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(assigns[:api_user]).to eq(u2)
      expect(assigns[:true_user]).to eq(u)
    end

    describe "org-manager masquerade never targets an admin" do
      it "refuses an org manager acting as an admin-org manager who supervises in their org" do
        ao = Organization.create(:admin => true)
        o = Organization.create
        u = User.create
        admin = User.create
        ao.add_manager(admin.user_name, true)
        o.add_manager(u.user_name, true)
        o.add_supervisor(admin.user_name, false)
        expect(admin.reload.admin?).to eq(true)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
        expect {
          get :index, params: {:check_token => true, :as_user_id => admin.global_id}
        }.not_to change { AuditEvent.count }
        assert_error("Invalid masquerade attempt", 400)
        expect(assigns[:true_user]).to eq(nil)
        expect(assigns[:api_user]).to eq(u)
      end

      it "refuses an org manager acting as a site admin who is a user in their org" do
        o = Organization.create
        u = User.create
        admin = User.create
        admin.settings['admin'] = true
        admin.save
        o.add_manager(u.user_name, true)
        o.add_user(admin.user_name, false, false)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
        get :index, params: {:check_token => true, :as_user_id => admin.global_id}
        assert_error("Invalid masquerade attempt", 400)
        expect(assigns[:true_user]).to eq(nil)
      end

      it "refuses an org manager acting as an admin even when an earlier approval is cached" do
        u = User.create
        admin = User.create
        admin.settings['admin'] = true
        admin.save
        RedisInit.default.setex("masq/#{u.global_id}/#{u.updated_at.to_i}/#{admin.global_id}/#{admin.updated_at.to_i}", 5.minutes.to_i, "true")
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
        get :index, params: {:check_token => true, :as_user_id => admin.global_id}
        assert_error("Invalid masquerade attempt", 400)
        expect(assigns[:true_user]).to eq(nil)
      end

      it "refuses an org manager acting as an admin through X-As-User-Id" do
        o = Organization.create
        u = User.create
        admin = User.create
        admin.settings['admin'] = true
        admin.save
        o.add_manager(u.user_name, true)
        o.add_user(admin.user_name, false, false)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
        request.headers['X-As-User-Id'] = admin.global_id
        get :index, params: {:check_token => true}
        assert_error("Invalid masquerade attempt", 400)
        expect(assigns[:true_user]).to eq(nil)
      end

      it "still lets an admin-org manager masquerade as another admin" do
        ao = Organization.create(:admin => true)
        u = User.create
        admin = User.create
        ao.add_manager(u.user_name, true)
        ao.add_manager(admin.user_name, true)
        expect(admin.reload.admin?).to eq(true)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
        get :index, params: {:check_token => true, :as_user_id => admin.global_id}
        expect(response).to be_successful
        expect(assigns[:true_user]).to eq(u)
        expect(assigns[:api_user]).to eq(admin)
      end
    end

    it "should allow tmp_token for specific routes" do
      u = User.create
      d = Device.create(:user => u)
      token = RedisInit.default.setex("token_tmp_qwerty", 1.hour.to_i, d.tokens[0])
      get :index, params: {:tmp_token => "qwerty", :check_token => true}
      expect(assigns[:tmp_token]).to eq(true)
      expect(assigns[:token]).to eq(d.tokens[0])
      expect(assigns[:api_user]).to eq(u)
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(response).to be_successful
    end
    
    it "should set user from X-As-User-Id if org admin" do
      o = Organization.create(:admin => true)
      u = User.create
      u2 = User.create
      o.add_manager(u.user_name, true)
      d = Device.create(:user => u)
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
      request.headers['X-As-User-Id'] = u2.global_id
      get :index, params: {:check_token => true}
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(assigns[:api_user]).to eq(u2)
      expect(assigns[:true_user]).to eq(u)
      expect(response).to be_successful
    end

    describe "masquerade AuditEvent disclosure" do
      after(:each) { AuditEvent.delete_all }

      it "writes an AuditEvent for a site-admin masquerade" do
        o = Organization.create(:admin => true)
        u = User.create
        u2 = User.create
        o.add_manager(u.user_name, true)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"

        expect {
          get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        }.to change { AuditEvent.count }.by(1)
        expect(response).to be_successful
        event = AuditEvent.last
        expect(event.user_key).to eq(u.global_id)
        expect(event.data['type']).to eq('masquerade')
        expect(event.data['command']).to eq('authorize')
        expect(event.data['acting_as']).to eq(u2.global_id)
        expect(event.data['branch']).to eq('site_admin')
      end

      it "writes an AuditEvent for an org-manager masquerade" do
        o = Organization.create()
        u = User.create
        u2 = User.create
        o.add_manager(u.user_name, true)
        o.add_user(u2.user_name, false, false)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"

        expect {
          get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        }.to change { AuditEvent.count }.by(1)
        expect(response).to be_successful
        event = AuditEvent.last
        expect(event.user_key).to eq(u.global_id)
        expect(event.data['acting_as']).to eq(u2.global_id)
        expect(event.data['branch']).to eq('org_manager')
      end

      it "writes an AuditEvent when masquerading via X-As-User-Id" do
        o = Organization.create(:admin => true)
        u = User.create
        u2 = User.create
        o.add_manager(u.user_name, true)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
        request.headers['X-As-User-Id'] = u2.global_id

        expect {
          get :index, params: {:check_token => true}
        }.to change { AuditEvent.count }.by(1)
        expect(response).to be_successful
        event = AuditEvent.last
        expect(event.user_key).to eq(u.global_id)
        expect(event.data['acting_as']).to eq(u2.global_id)
        expect(event.data['branch']).to eq('site_admin')
      end

      it "deduplicates AuditEvents per operator/target within the Redis window" do
        o = Organization.create(:admin => true)
        u = User.create
        u2 = User.create
        o.add_manager(u.user_name, true)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"

        get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        expect(response).to be_successful
        expect(AuditEvent.count).to eq(1)

        expect {
          get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        }.not_to change { AuditEvent.count }
        expect(response).to be_successful
        expect(assigns[:true_user]).to eq(u)
        expect(assigns[:api_user]).to eq(u2)
      end

      it "does not write an AuditEvent for a denied org-manager masquerade" do
        o = Organization.create()
        u = User.create
        u2 = User.create
        o.add_manager(u.user_name, true)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"

        expect {
          get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        }.not_to change { AuditEvent.count }
        assert_error("Invalid masquerade attempt")
      end

      it "refuses masquerade when the audit write does not persist (fail-closed)" do
        o = Organization.create(:admin => true)
        u = User.create
        u2 = User.create
        o.add_manager(u.user_name, true)
        d = Device.create(:user => u)
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
        allow(AuditEvent).to receive(:log_command).and_return(AuditEvent.new)

        get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        expect(response.status).to eq(503)
        json = JSON.parse(response.body)
        expect(json['error']).to eq('Audit log write failed; masquerade refused')
        expect(assigns[:true_user]).to eq(nil)
        expect(assigns[:api_user]).to eq(u)
      end
    end

    describe "masquerade requires a full sign-in" do
      after(:each) { AuditEvent.where(user_key: @operator.global_id).delete_all if @operator }

      it "refuses a site-admin masquerade from a modeling (valet) sign-in" do
        o = Organization.create(:admin => true)
        @operator = User.create
        u2 = User.create
        o.add_manager(@operator.user_name, true)
        d = Device.create(:user => @operator, :settings => {'valet' => true})
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"

        expect {
          get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        }.not_to change { AuditEvent.where(user_key: @operator.global_id).count }
        assert_error("Invalid masquerade attempt", 400)
        expect(assigns[:true_user]).to eq(nil)
        expect(assigns[:api_user]).to eq(@operator)
      end

      it "refuses an org-manager masquerade from a modeling (valet) sign-in" do
        o = Organization.create()
        @operator = User.create
        u2 = User.create
        o.add_manager(@operator.user_name, true)
        o.add_user(u2.user_name, false, false)
        d = Device.create(:user => @operator, :settings => {'valet' => true})
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"

        expect {
          get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        }.not_to change { AuditEvent.where(user_key: @operator.global_id).count }
        assert_error("Invalid masquerade attempt", 400)
        expect(assigns[:true_user]).to eq(nil)
        expect(assigns[:api_user]).to eq(@operator)
      end

      it "refuses a site-admin masquerade through X-As-User-Id from a sign-in that has not entered its code" do
        o = Organization.create(:admin => true)
        @operator = User.create
        u2 = User.create
        o.add_manager(@operator.user_name, true)
        @operator.reload
        @operator.assert_2fa!
        d = Device.create(:user => @operator, :settings => {'2fa' => {'pending' => true}})
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
        request.headers['X-As-User-Id'] = u2.global_id

        expect {
          get :index, params: {:check_token => true}
        }.not_to change { AuditEvent.where(user_key: @operator.global_id).count }
        assert_error("Invalid masquerade attempt", 400)
        expect(assigns[:true_user]).to eq(nil)
        expect(assigns[:api_user]).to eq(@operator)
      end

      it "refuses a site-admin masquerade from a developer key sign-in" do
        o = Organization.create(:admin => true)
        @operator = User.create
        u2 = User.create
        o.add_manager(@operator.user_name, true)
        d = Device.create(:user => @operator, :developer_key_id => 1, :device_key => 'bacon')
        d.settings['permission_scopes'] = ['full']
        d.save
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"

        expect {
          get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        }.not_to change { AuditEvent.where(user_key: @operator.global_id).count }
        assert_error("Invalid masquerade attempt", 400)
        expect(assigns[:true_user]).to eq(nil)
        expect(assigns[:api_user]).to eq(@operator)
      end

      it "refuses an org-manager masquerade from a developer key sign-in" do
        o = Organization.create()
        @operator = User.create
        u2 = User.create
        o.add_manager(@operator.user_name, true)
        o.add_user(u2.user_name, false, false)
        d = Device.create(:user => @operator, :developer_key_id => 1, :device_key => 'bacon')
        d.settings['permission_scopes'] = ['full']
        d.save
        request.headers['Authorization'] = "Bearer #{d.tokens[0]}"

        expect {
          get :index, params: {:check_token => true, :as_user_id => u2.global_id}
        }.not_to change { AuditEvent.where(user_key: @operator.global_id).count }
        assert_error("Invalid masquerade attempt", 400)
        expect(assigns[:true_user]).to eq(nil)
        expect(assigns[:api_user]).to eq(@operator)
      end
    end
    
    it "should not allow disabled tokens" do
      u = User.create
      d = Device.create(:user => u, :settings => {'disabled' => true})
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}"
      get :index, params: {:check_token => true}
      expect(assigns[:api_device_id]).to eq(nil)
      expect(assigns[:api_user]).to eq(nil)
      expect(response).to_not be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Disabled token')
    end

    it "should not allow invalid tokens" do
      u = User.create
      d = Device.create(:user => u)
      request.headers['Authorization'] = "Bearer #{d.tokens[0]}9"
      get :index, params: {:check_token => true}
      expect(assigns[:api_device_id]).to eq(nil)
      expect(assigns[:api_user]).to eq(nil)
      expect(response).to_not be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid token')
    end

    it "should not allow expired tokens" do
      u = User.create
      d = Device.create(:user => u)
      d.generate_token!
      key = d.settings['keys'][0]
      key['timestamp'] = 200.months.ago.to_i
      key['last_timestamp'] = 200.months.ago.to_i
      d.settings['keys'] = [key]
      d.save!
      request.headers['Authorization'] = "Bearer #{d.settings['keys'][0]['value']}"
      get :index, params: {:check_token => true}
      expect(assigns[:api_device_id]).to eq(nil)
      expect(assigns[:api_user]).to eq(nil)
      expect(response).to_not be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Expired token')
    end
  end
  
  describe "log_api_call" do
    it "should log the event" do
      expect(ApiCall).to receive(:log) do |token, user, request, response, time|
        expect(token).to eq(nil)
        expect(user).to eq(nil)
        expect(request.path).not_to eq(nil)
        expect(response.code).to eq('200')
        expect(time).to eq(nil)
      end
      get :index
      
      token_user
      expect(ApiCall).to receive(:log) do |token, user, request, response, time|
        expect(token).to eq(@device.tokens[0])
        expect(user).to eq(@user)
        expect(request.path).not_to eq(nil)
        expect(response.code).to eq('200')
        expect(time).not_to eq(nil)
        expect(time).to be < 1000
      end
      get :index
    end
  end
  
  describe "user_for_paper_trail" do
    it "should return user information if there is a user" do
      u = User.create
      d = Device.create(:user => u)
      get :index, params: {:access_token => d.tokens[0], :check_token => true}
      expect(controller.user_for_paper_trail).to eq("user:#{u.global_id}.anonymous.index")
    end
    
    it "should return ip address if no user" do
      get :index
      expect(controller.user_for_paper_trail).to eq("unauthenticated:0.0.0.0.anonymous.index")
    end
  end
  
  describe "replace_helper_params" do
    it "should replace self with user id only if there's a user" do
      get :index, params: {:id => 'self', :user_id => 'self', :author_id => 'self'}
      expect(controller.params['id']).to eq('self')
      expect(controller.params['user_id']).to eq('self')
      expect(controller.params['author_id']).to eq('self')
      
      u = User.create
      d = Device.create(:user => u)
      get :index, params: {:id => 'self', :user_id => 'self', :author_id => 'self', :access_token => d.tokens[0], :check_token => true}
      expect(assigns[:api_user]).to eq(u)
      expect(controller.params['id']).to eq(u.global_id)
      expect(controller.params['user_id']).to eq(u.global_id)
      expect(controller.params['author_id']).to eq(u.global_id)
    end

    it "should replace my_org with user's managed org id only if there's a user" do
      o = Organization.create
      get :index, params: {:id => 'my_org', :user_id => 'my_org', :author_id => 'my_org'}
      expect(controller.params['id']).to eq('my_org')
      expect(controller.params['user_id']).to eq('my_org')
      expect(controller.params['author_id']).to eq('my_org')
      
      u = User.create
      d = Device.create(:user => u.reload)
      u.settings['manager_for'] = {'9' => {'full_manager' => true}}
      get :index, params: {:id => 'my_org', :user_id => 'my_org', :author_id => 'my_org', :access_token => d.tokens[0], :check_token => true}
      expect(assigns[:api_user]).to eq(u)
      expect(controller.params['id']).to eq('my_org')
      expect(controller.params['user_id']).to eq('my_org')
      expect(controller.params['author_id']).to eq('my_org')

      u = User.create
      o.add_manager(u.user_name, true)
      d = Device.create(:user => u.reload)
      get :index, params: {:id => 'my_org', :user_id => 'my_org', :author_id => 'my_org', :access_token => d.tokens[0], :check_token => true}
      expect(assigns[:api_user]).to eq(u)
      expect(controller.params['id']).to eq(o.global_id)
      expect(controller.params['user_id']).to eq(o.global_id)
      expect(controller.params['author_id']).to eq(o.global_id)
    end
  end
  
  describe "require_api_token" do
    controller do
      before_action :require_api_token, :only => [:index]
      def index; render :plain => "ok"; end
    end
    it "should error if no token parameter is sent" do
      get :index, params: {:check_token => true}
      expect(assigns[:api_device_id]).to eq(nil)
      expect(assigns[:api_user]).to eq(nil)
      assert_missing_token
    end
    
    it "should not error if token is sent" do
      u = User.create
      d = Device.create(:user => u)
      get :index, params: {:access_token => d.tokens[0], :check_token => true}
      expect(assigns[:api_device_id]).to eq(d.global_id)
      expect(assigns[:api_user]).to eq(u)
      expect(response).to be_successful
    end
  end
  
  describe "api_error" do
    controller do
      before_action :require_api_token, :only => [:index]
      def index; render :text => "ok"; end
    end
    it "should return a correct status code by default" do
      get :index, params: {:check_token => true}
      expect(response).not_to be_successful
      expect(response.code).to eq("400")
      json = JSON.parse(response.body)
      expect(json['status']).to eq(400)
    end
    
    it "should return a success code if X-Has-AppCache header is set" do
      request.headers['X-Has-AppCache'] = "true"
      get :index, params: {:check_token => true}
      expect(response).to be_successful
      expect(response.code).to eq("200")
      json = JSON.parse(response.body)
      expect(json['status']).to eq(400)
    end
    
    it "should return a success code if nocache=1 is set" do
      get :index, params: {:check_token => true, :nocache => 1}
      expect(response).to be_successful
      expect(response.code).to eq("200")
      json = JSON.parse(response.body)
      expect(json['status']).to eq(400)
    end
    
  end

  describe "allowed?" do
    controller do
      def index; 
        @user = User.find_by(:id => params[:id])
        return unless allowed?(@user, 'edit')
        render :plain => "ok"; 
      end
    end
    
    it "should not intercept if permission succeeds" do
      u = User.create
      d = Device.create(:user => u)
      get :index, params: {:id => u.id, :access_token => d.tokens[0], :check_token => true}
      expect(response).to be_successful
    end
    
    it "should error gracefully if permission fails" do
      u = User.create
      u2 = User.create
      d = Device.create(:user => u)
      get :index, params: {:id => u2.id, :access_token => d.tokens[0], :check_token => true}
      assert_unauthorized
      json = JSON.parse(response.body)
      expect(json['permission']).to eq('edit')
      expect(json['effective_scopes']).to eq(['full'])
      expect(json['resource_class']).to eq('User')
    end
    
    it "should error gracefully with nil object" do
      u = User.create
      d = Device.create(:user => u)
      get :index, params: {:id => u.id + 1, :access_token => d.tokens[0], :check_token => true}
      assert_unauthorized
    end
    
    it "should honor scope permissions" do
      u = User.create
      d = Device.create(:user => u, :user_integration_id => 1, :settings => {'permission_scopes' => ['read_profile']})
      get :index, params: {:id => u.id, :access_token => d.tokens[0], :check_token => true}
      assert_unauthorized
    end
    
    it "should notify the user if permission rejected due to api token scope" do
      u = User.create
      d = Device.create(:user => u, :user_integration_id => 1, :settings => {'permission_scopes' => ['read_profile']})
      get :index, params: {:id => u.id, :access_token => d.tokens[0], :check_token => true}
      expect(response).to_not be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Not authorized')
      expect(json['scope_limited']).to eq(true)
    end
  end

  describe "exists?" do
    controller do
      def index; 
        @user = User.find_by(:id => params[:id])
        return unless exists?(@user, params[:ref_id])
        render :plain => "ok"; 
      end
    end
    
    it "should not intercept if permission succeeds" do
      u = User.create
      get :index, params: {:id => u.id}
      expect(response).to be_successful
    end
    
    it "should error gracefully if not found" do
      u = User.create
      get :index, params: {:id => u.id + 1}
      assert_not_found
    end
    
    it "should error include ref id if provided" do
      u = User.create
      get :index, params: {:id => u.id + 1, :ref_id => "bacon"}
      assert_not_found("bacon")
    end
  end
  
  describe "set_browser_token_header" do
    controller do
      def index 
        set_browser_token_header
        render :plain => "ok"
      end
    end
    
    it "should set a valid token header" do
      get :index
      expect(response.headers['BROWSER_TOKEN']).not_to eq(nil)
      expect(GoSecure.valid_browser_token?(response.headers['BROWSER_TOKEN'])).to eq(true)
    end
  end

  describe "log_installed_client_signal" do
    controller do
      def index
        log_installed_client_signal('test')
        render plain: 'ok'
      end
    end

    it "should truncate a long X-INSTALLED-LINGOLINQ header to 64 chars in the log" do
      long_header = 'x' * 200
      request.headers['X-INSTALLED-LINGOLINQ'] = long_header
      logged = []
      allow(Rails.logger).to receive(:info) { |msg| logged << msg }
      get :index
      installed_log = logged.find { |m| m.include?('[INSTALLED_HEADER]') }
      expect(installed_log).to be_present
      expect(installed_log).to include('x' * 64)
      expect(installed_log).not_to include('x' * 65)
    end

    it "should truncate a long installed_app String param to 64 chars in the log" do
      long_param = 'y' * 200
      request.headers['X-INSTALLED-LINGOLINQ'] = 'true'
      logged = []
      allow(Rails.logger).to receive(:info) { |msg| logged << msg }
      get :index, params: { 'installed_app' => long_param }
      installed_log = logged.find { |m| m.include?('[INSTALLED_HEADER]') }
      expect(installed_log).to be_present
      expect(installed_log).to include('y' * 64)
      expect(installed_log).not_to include('y' * 65)
    end

    it "should preserve nil in the log when installed_app param value is nil" do
      request.headers['X-INSTALLED-LINGOLINQ'] = 'true'
      logged = []
      allow(Rails.logger).to receive(:info) { |msg| logged << msg }
      get :index, params: { 'installed_app' => nil }
      installed_log = logged.find { |m| m.include?('[INSTALLED_HEADER]') }
      expect(installed_log).to be_present
      expect(installed_log).to include('params=nil')
    end

    it "should log class name instead of serializing a non-String installed_app param" do
      request.headers['X-INSTALLED-LINGOLINQ'] = 'true'
      logged = []
      allow(Rails.logger).to receive(:info) { |msg| logged << msg }
      get :index, params: { 'installed_app' => { 'foo' => 'bar' } }
      installed_log = logged.find { |m| m.include?('[INSTALLED_HEADER]') }
      expect(installed_log).to be_present
      expect(installed_log).to include('#<Hash>')
      expect(installed_log).not_to include('foo')
    end
  end

  describe "load_domains" do
    it "should load the domain-override settings" do
      get :index
      expect(assigns[:domain_overrides]).to_not eq(nil)
      expect(assigns[:domain_overrides]['host']).to eq('test.host')
      expect(assigns[:domain_overrides]['settings']['app_name']).to eq('LingoLinq')
      expect(assigns[:domain_overrides]['settings']['company_name']).to eq('Lingolinq')
    end

    it "should load org-set settings" do
      o = Organization.create(custom_domain: true)
      o.settings['hosts'] = ['bacon.com']
      o.settings['host_settings'] = {
        'css_url' => 'asdf',
        'app_name' => 'bacon'
      }
      o.save
      request.host = "bacon.com"
      get :index
      expect(assigns[:domain_overrides]).to_not eq(nil)
      expect(assigns[:domain_overrides]['host']).to eq('bacon.com')
      expect(assigns[:domain_overrides]['css']).to eq('asdf')
      expect(assigns[:domain_overrides]['settings']['app_name']).to eq('bacon')
      expect(assigns[:domain_overrides]['settings']['company_name']).to eq('Lingolinq')
    end
  end

  describe 'COPPA Sentry request user stashing' do
    before do
      RequestStore.clear!
      allow(Sentry).to receive(:initialized?).and_return(true)
      allow(Sentry).to receive(:set_user)
    end

    after { RequestStore.clear! }

    it 'stashes @api_user into RequestStore during set_sentry_user' do
      u = User.create
      d = Device.create(user: u)
      get :index, params: { access_token: d.tokens[0], check_token: true }
      expect(RequestStore.store[CoppaSentryScrub::REQUEST_STORE_KEY]).to eq(u)
    end

    it 'resolves the parental consent subject from params when @api_user is absent' do
      u = User.create
      controller = ParentalConsentsController.new
      allow(controller).to receive(:params).and_return(ActionController::Parameters.new(user_id: u.global_id))
      allow(controller).to receive(:controller_path).and_return('parental_consents')
      expect(controller.send(:coppa_sentry_subject_user)).to eq(u)
    end
  end

  describe "admin_sign_in?" do
    def sign_in_with(user, device, true_user: nil)
      controller.instance_variable_set(:@api_user, user)
      controller.instance_variable_set(:@api_device_id, device && device.global_id)
      controller.instance_variable_set(:@true_user, true_user)
    end

    def admin_and_device(device_settings: {}, developer_key_id: 0)
      user = User.create
      user.settings['admin'] = true
      user.save!
      device = Device.create(user: user, developer_key_id: developer_key_id, device_key: 'admin-check')
      device.settings.merge!(device_settings)
      device.save!
      [user, device]
    end

    it "accepts an admin on the app's own sign-in when the account does not use 2FA" do
      user, device = admin_and_device
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(true)
    end

    it "accepts an admin with 2FA whose sign-in entered a code" do
      user, device = admin_and_device(device_settings: {'2fa' => {'last_otp' => Time.now.to_i}})
      user.assert_2fa!
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(true)
    end

    it "refuses an account that is not an admin" do
      user, device = admin_and_device
      user.settings.delete('admin')
      user.save!
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "refuses when the request has no device" do
      user, device = admin_and_device
      sign_in_with(user, nil)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "refuses a device that belongs to another account" do
      user, device = admin_and_device
      other, other_device = admin_and_device
      sign_in_with(user, other_device)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "refuses a sign-in that has not entered its code" do
      user, device = admin_and_device(device_settings: {'2fa' => {'pending' => true}})
      user.assert_2fa!
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "refuses a sign-in made before the account turned on 2FA" do
      user, device = admin_and_device
      user.assert_2fa!
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "refuses a token issued to another app" do
      user, device = admin_and_device(developer_key_id: 1)
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "refuses a token issued to a connected integration" do
      user, device = admin_and_device
      device.user_integration_id = 1
      device.save!
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "refuses a modeling (valet) device" do
      user, device = admin_and_device(device_settings: {'valet' => true})
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "refuses an account signed in for modeling (valet)" do
      user, device = admin_and_device
      user.assert_valet_mode!
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "refuses a disabled device" do
      user, device = admin_and_device(device_settings: {'disabled' => true})
      sign_in_with(user, device)
      expect(controller.send(:admin_sign_in?, user)).to eq(false)
    end

    it "checks the sign-in of the person acting, not the account being viewed" do
      operator, operator_device = admin_and_device(device_settings: {'2fa' => {'pending' => true}})
      operator.assert_2fa!
      target, target_device = admin_and_device
      sign_in_with(target, operator_device, true_user: operator)
      expect(controller.send(:admin_sign_in?, target)).to eq(false)
    end

    it "accepts an admin acting as another admin through a full sign-in" do
      operator, operator_device = admin_and_device
      target, target_device = admin_and_device
      sign_in_with(target, operator_device, true_user: operator)
      expect(controller.send(:admin_sign_in?, target)).to eq(true)
    end

    it "checks the role of the person acting, not only the account being viewed" do
      operator, operator_device = admin_and_device
      operator.settings.delete('admin')
      operator.save!
      target, target_device = admin_and_device
      sign_in_with(target, operator_device, true_user: operator)
      expect(controller.send(:admin_sign_in?, target)).to eq(false)
    end
  end
end
