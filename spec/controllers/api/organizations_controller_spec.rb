require 'spec_helper'

describe Api::OrganizationsController, :type => :controller do
  describe "index" do
    it "should require api token" do
      get :index
      assert_missing_token
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      token_user
      get :index
      assert_unauthorized
    end
    
    it "should return unauthorized for a non-admin manager" do
      o = Organization.create
      token_user
      o.add_manager(@user.user_name, true)
      
      get :index
      assert_unauthorized
    end
    
    it "should return a list of organizations for an admin manager" do
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)
      
      get :index
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['organization'].length).to eq(1)
      expect(json['organization'][0]['id']).to eq(o.global_id)
    end
    
    
    it "should return a list of organizations for an admin assistant" do
      o = Organization.create(:admin => true)
      o2 = Organization.create
      token_user
      o.add_manager(@user.user_name, false)
      
      get :index
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['organization'].length).to eq(2)
      expect(json['organization'][0]['id']).to eq(o2.global_id)
      expect(json['organization'][1]['id']).to eq(o.global_id)
    end
    
    it "should return a paginated list of results" do
      o = Organization.create(:admin => true)
      30.times do
        Organization.create
      end
      token_user
      o.add_manager(@user.user_name, true)
      
      get :index
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['organization'].length).to eq(15)
      expect(json['meta']['offset']).to eq(0)
      expect(json['meta']['more']).to eq(true)
    end
  end
  
  describe "update" do
    it "should require api token" do
      put :update, params: {:id => 1}
      assert_missing_token
    end
    
    it "should return not found unless organization exists" do
      token_user
      put :update, params: {:id => "1"}
      assert_not_found("1")
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      o = Organization.create
      token_user
      put :update, params: {:id => o.global_id}
      assert_unauthorized
    end
    
    it "should correctly update an organization" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      put :update, params: {:id => o.global_id, :organization => {:name => "my cool org"}}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['organization']['id']).to eq(o.global_id)
      expect(json['organization']['name']).to eq('my cool org')
    end

    it "should update name when parent_org is a partial hash without id (must not clear parent)" do
      token_user
      admin_o = Organization.create(:admin => true)
      admin_o.add_manager(@user.user_name, true)
      parent = Organization.create
      child = Organization.create
      child.parent_organization_id = parent.id
      child.save!
      child.add_manager(@user.user_name)
      expect(child.parent_organization_id).to eq(parent.id)
      put :update, params: {:id => child.global_id, :organization => {:name => "renamed child", :parent_org => {"name" => "Loading...", "pending" => true}}}
      expect(response.successful?).to eq(true)
      child.reload
      expect(child.parent_organization_id).to eq(parent.id)
      expect(child.settings['name']).to eq("renamed child")
    end

    it "should clear parent when parent_org id is explicitly blank" do
      token_user
      admin_o = Organization.create(:admin => true)
      admin_o.add_manager(@user.user_name, true)
      parent = Organization.create
      child = Organization.create
      child.parent_organization_id = parent.id
      child.save!
      child.add_manager(@user.user_name)
      put :update, params: {:id => child.global_id, :organization => {:parent_org => {"id" => ""}}}
      expect(response.successful?).to eq(true)
      child.reload
      expect(child.parent_organization_id).to eq(nil)
    end
    
    it "should not allow updating license count unless authorized" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      put :update, params: {:id => o.global_id, :organization => {:allotted_licenses => "7"}}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['organization']['id']).to eq(o.global_id)
      expect(json['organization']['allotted_licenses']).to eq(0)
    end
    
    it "should not allow updating license expiration unless authorized" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      put :update, params: {:id => o.global_id, :organization => {:licenses_expire => '2020-01-01'}}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['organization']['id']).to eq(o.global_id)
      expect(json['organization']['licenses_expire']).to eq(nil)
    end
    
    it "should allow updating license count if authorized" do
      token_user
      o = Organization.create(:admin => true)
      Organization.admin.add_manager(@user.user_name, true)
      put :update, params: {:id => o.global_id, :organization => {:allotted_licenses => "7"}}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['organization']['id']).to eq(o.global_id)
      expect(json['organization']['allotted_licenses']).to eq(7)
    end
    
    it "should allow updating license count if authorized" do
      token_user
      o = Organization.create(:admin => true)
      Organization.admin.add_manager(@user.user_name, true)
      put :update, params: {:id => o.global_id, :organization => {:licenses_expire => "2020-01-01"}}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['organization']['id']).to eq(o.global_id)
      expect(json['organization']['licenses_expire']).to eq(Time.parse("2020-01-01").iso8601)
    end
    
    describe "managing managers" do
      it "should allow adding a new manager" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name, true)
        u = User.create
        put :update, params: {:id => o.global_id, :organization => {:management_action => "add_manager-#{u.user_name}"}}
        expect(response.successful?).to eq(true)
        expect(o.managed_user?(u.reload)).to eq(false)
        expect(o.manager?(u.reload)).to eq(true)
        expect(o.assistant?(u.reload)).to eq(true)
      end
      
      it "should allow adding a new assistant" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name)
        u = User.create
        put :update, params: {:id => o.global_id, :organization => {:management_action => "add_assistant-#{u.user_name}"}}
        expect(response.successful?).to eq(true)
        expect(o.managed_user?(u.reload)).to eq(false)
        expect(o.assistant?(u.reload)).to eq(true)
        expect(o.manager?(u.reload)).to eq(false)
      end
      
      it "should fail gracefully when failing to add a manager" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "add_manager-bob"}}
        expect(response.successful?).to eq(false)
        json = JSON.parse(response.body)
        expect(json['error']).to eq('organization update failed')
        expect(json['errors']).to eq(['user management action failed: invalid user, bob'])
      end

      it "should allow removing a manager" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name, true)
        u = User.create
        o.add_manager(u.user_name, true)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "remove_manager-#{u.user_name}"}}
        expect(response.successful?).to eq(true)
        expect(o.managed_user?(u.reload)).to eq(false)
        expect(o.assistant?(u.reload)).to eq(false)
        expect(o.manager?(u.reload)).to eq(false)
      end
      
      it "should allow removing an assistant" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name)
        u = User.create
        o.add_manager(u.user_name)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "remove_assistant-#{u.user_name}"}}
        expect(response.successful?).to eq(true)
        expect(o.managed_user?(u.reload)).to eq(false)
        expect(o.assistant?(u.reload)).to eq(false)
        expect(o.manager?(u.reload)).to eq(false)
      end
      
      it "should fail gracefully when removing an assistant" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "remove_manager-bob"}}
        expect(response.successful?).to eq(false)
        json = JSON.parse(response.body)
        expect(json['error']).to eq('organization update failed')
        expect(json['errors']).to eq(['user management action failed: invalid user, bob'])
      end

      describe "only managers change managers" do
        def expect_manager_change_refused
          expect(response.successful?).to eq(false)
          json = JSON.parse(response.body)
          expect(json['error']).to eq('organization update failed')
          expect(json['errors']).to eq(['user management action failed: only managers can add or remove managers'])
        end

        it "should not let an assistant add a manager" do
          token_user
          o = Organization.create
          o.add_manager(@user.user_name)
          u = User.create
          put :update, params: {:id => o.global_id, :organization => {:management_action => "add_manager-#{u.user_name}"}}
          expect_manager_change_refused
          expect(o.assistant?(u.reload)).to eq(false)
          expect(o.manager?(u.reload)).to eq(false)
        end

        it "should not let an assistant make an assistant a manager" do
          token_user
          o = Organization.create
          o.add_manager(@user.user_name)
          u = User.create
          o.add_manager(u.user_name)
          put :update, params: {:id => o.global_id, :organization => {:management_action => "add_manager-#{u.user_name}"}}
          expect_manager_change_refused
          expect(o.assistant?(u.reload)).to eq(true)
          expect(o.manager?(u.reload)).to eq(false)
        end

        it "should not let an assistant make themselves a manager" do
          token_user
          o = Organization.create
          o.add_manager(@user.user_name)
          put :update, params: {:id => o.global_id, :organization => {:management_action => "add_manager-#{@user.user_name}"}}
          expect_manager_change_refused
          expect(o.manager?(@user.reload)).to eq(false)
          expect(o.assistant?(@user.reload)).to eq(true)
        end

        it "should not let an assistant remove a manager" do
          token_user
          o = Organization.create
          o.add_manager(@user.user_name)
          u = User.create
          o.add_manager(u.user_name, true)
          put :update, params: {:id => o.global_id, :organization => {:management_action => "remove_manager-#{u.user_name}"}}
          expect_manager_change_refused
          expect(o.manager?(u.reload)).to eq(true)
        end

        it "should not let an assistant remove a manager through remove_assistant" do
          token_user
          o = Organization.create
          o.add_manager(@user.user_name)
          u = User.create
          o.add_manager(u.user_name, true)
          put :update, params: {:id => o.global_id, :organization => {:management_action => "remove_assistant-#{u.user_name}"}}
          expect_manager_change_refused
          expect(o.manager?(u.reload)).to eq(true)
        end

        it "should still let an assistant remove an assistant through remove_manager" do
          token_user
          o = Organization.create
          o.add_manager(@user.user_name)
          u = User.create
          o.add_manager(u.user_name)
          put :update, params: {:id => o.global_id, :organization => {:management_action => "remove_manager-#{u.user_name}"}}
          expect(response.successful?).to eq(true)
          expect(o.assistant?(u.reload)).to eq(false)
        end

        it "should let a site admin add a manager to an organization they have no link to" do
          token_user
          Organization.create(:admin => true).add_manager(@user.user_name, true)
          o = Organization.create
          u = User.create
          put :update, params: {:id => o.global_id, :organization => {:management_action => "add_manager-#{u.user_name}"}}
          expect(response.successful?).to eq(true)
          expect(o.manager?(u.reload)).to eq(true)
        end

        it "should let a parent organization's manager add a manager" do
          token_user
          parent = Organization.create
          parent.add_manager(@user.user_name, true)
          child = Organization.create
          child.parent_organization_id = parent.id
          child.save!
          u = User.create
          put :update, params: {:id => child.global_id, :organization => {:management_action => "add_manager-#{u.user_name}"}}
          expect(response.successful?).to eq(true)
          expect(child.manager?(u.reload)).to eq(true)
        end

        it "should let a manager make an assistant a manager" do
          token_user
          o = Organization.create
          o.add_manager(@user.user_name, true)
          u = User.create
          o.add_manager(u.user_name)
          put :update, params: {:id => o.global_id, :organization => {:management_action => "add_manager-#{u.user_name}"}}
          expect(response.successful?).to eq(true)
          expect(o.manager?(u.reload)).to eq(true)
        end
      end
    end
    
    describe "managing supervisors" do
      it "should allow adding a new supervisor" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name)
        u = User.create
        put :update, params: {:id => o.global_id, :organization => {:management_action => "add_supervisor-#{u.user_name}"}}
        expect(response.successful?).to eq(true)
        expect(o.managed_user?(u.reload)).to eq(false)
        expect(o.supervisor?(u.reload)).to eq(true)
      end
      
      it "should fail gracefully when failing to add a supervisor" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "add_supervisor-bob"}}
        expect(response.successful?).to eq(false)
        json = JSON.parse(response.body)
        expect(json['error']).to eq('organization update failed')
        expect(json['errors']).to eq(['user management action failed: invalid user, bob'])
      end

      it "should allow removing a supervisor" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name)
        u = User.create
        o.add_supervisor(u.user_name, true)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "remove_supervisor-#{u.user_name}"}}
        o.reload
        expect(response.successful?).to eq(true)
        expect(o.managed_user?(u.reload)).to eq(false)
        expect(o.manager?(u.reload)).to eq(false)
        expect(o.supervisor?(u.reload)).to eq(false)
      end
      
      it "should fail gracefully when removing a supervisor" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "remove_supervisor-bob"}}
        expect(response.successful?).to eq(false)
        json = JSON.parse(response.body)
        expect(json['error']).to eq('organization update failed')
        expect(json['errors']).to eq(['user management action failed: invalid user, bob'])
      end
    end

    describe "managing users" do
      it "should allow adding a new user" do
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.add_manager(@user.user_name)
        u = User.create
        put :update, params: {:id => o.global_id, :organization => {:management_action => "add_user-#{u.user_name}"}}
        expect(response.successful?).to eq(true)
        json = JSON.parse(response.body)
        expect(o.managed_user?(u.reload)).to eq(true)
        expect(o.sponsored_user?(u.reload)).to eq(true)
        expect(o.pending_user?(u.reload)).to eq(true)
        expect(o.assistant?(u.reload)).to eq(false)
        expect(o.manager?(u.reload)).to eq(false)
      end
      
      it "should allow adding a new unsponsored user" do
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.add_manager(@user.user_name)
        u = User.create
        put :update, params: {:id => o.global_id, :organization => {:management_action => "add_unsponsored_user-#{u.user_name}"}}
        expect(response.successful?).to eq(true)
        json = JSON.parse(response.body)
        expect(o.managed_user?(u.reload)).to eq(true)
        expect(o.sponsored_user?(u.reload)).to eq(false)
        expect(o.assistant?(u.reload)).to eq(false)
        expect(o.manager?(u.reload)).to eq(false)
      end
      
      it "should fail gracefully when failing to add a user" do
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.add_manager(@user.user_name)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "add_user-bob"}}
        expect(response.successful?).to eq(false)
        json = JSON.parse(response.body)
        expect(json['error']).to eq('organization update failed')
        expect(json['errors']).to eq(['user management action failed: invalid user, bob'])
      end
      
      it "should fail gracefully when no available license for new user" do
        token_user
        u = User.create
        o = Organization.create(:settings => {'total_licenses' => 0})
        o.add_manager(@user.user_name)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "add_user-#{u.user_name}"}}
        expect(response.successful?).to eq(false)
        json = JSON.parse(response.body)
        expect(json['error']).to eq('organization update failed')
        expect(json['errors']).to eq(['user management action failed: no licenses available'])
      end
      
      it "should allow removing a user" do
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.add_manager(@user.user_name)
        u = User.create
        o.add_user(u.user_name, false)
        put :update, params: {
          :id => o.global_id,
          :organization => {
            :management_action => "remove_user-#{u.user_name}",
            :offboarding_birth_month => Time.now.utc.month,
            :offboarding_birth_year => Time.now.utc.year - 25
          }
        }
        expect(response.successful?).to eq(true)
        json = JSON.parse(response.body)
        expect(o.managed_user?(u.reload)).to eq(false)
        expect(o.assistant?(u.reload)).to eq(false)
        expect(o.manager?(u.reload)).to eq(false)
      end
      
      it "should fail greacfully when railing to remove a user" do
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.add_manager(@user.user_name)
        put :update, params: {:id => o.global_id, :organization => {:management_action => "remove_user-bob"}}
        expect(response.successful?).to eq(false)
        json = JSON.parse(response.body)
        expect(json['error']).to eq('organization update failed')
        expect(json['errors']).to eq(['user management action failed: invalid user, bob'])
      end
    end
  end
  
  describe "create" do
    it "should require api token" do
      post :create, params: {:organization => {:name => "bob"}}
      assert_missing_token
    end
    
    it "should require authorization" do
      token_user
      post :create, params: {:organization => {:name => "bob"}}
      assert_unauthorized
    end
    
    it "should properly create an org" do
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)
      post :create, params: {:organization => {:name => "bob", :jurisdiction => "US"}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['organization']).not_to eq(nil)
      expect(json['organization']['name']).to eq("bob")
      expect(json['organization']['jurisdiction']).to eq("US")
    end

    it "should require jurisdiction on create" do
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)
      post :create, params: {:organization => {:name => "no_jurisdiction"}}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['errors'].to_s).to match(/jurisdiction/i)
    end
  end
  
  describe "destroy" do
    it "should require api token" do
      delete :destroy, params: {:id => 1}
      assert_missing_token
    end
    
    it "should return not found unless organization exists" do
      token_user
      delete :destroy, params: {:id => "1"}
      assert_not_found("1")
    end
    
    it "should return unauthorized without permissions allowed" do
      o = Organization.create
      token_user
      delete :destroy, params: {:id => o.global_id}
      assert_unauthorized
      
      o.add_manager(@user.user_name, true)
      delete :destroy, params: {:id => o.global_id}
      assert_unauthorized
    end
    
    it "should properly delete an org" do
      o = Organization.create(:admin => true)
      o2 = Organization.create
      token_user
      o.add_manager(@user.user_name, true)
      
      delete :destroy, params: {:id => o2.global_id}
      expect(response).to be_successful
    end

    it "should not let anyone delete the admin org" do
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)
      
      delete :destroy, params: {:id => o.global_id}
      assert_unauthorized
    end
  end
  
  describe "show" do
    it "should require api token" do
      get :show, params: {:id => 1}
      assert_missing_token
    end
    
    it "should return not found unless organization exists" do
      token_user
      get :show, params: {:id => "1"}
      assert_not_found("1")
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      o = Organization.create
      token_user
      get :show, params: {:id => o.global_id}
      assert_unauthorized
    end
    
    it "should return organization details" do
      o = Organization.create
      token_user
      o.add_manager(@user.user_name, false)
      get :show, params: {:id => o.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['organization']['id']).to eq(o.global_id)
    end
  end
  
  describe "users" do
    it "should require api token" do
      get :users, params: {:organization_id => 1}
      assert_missing_token
    end
    
    it "should return not found unless organization exists" do
      token_user
      get :users, params: {:organization_id => "1"}
      assert_not_found("1")
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      o = Organization.create
      token_user
      get :users, params: {:organization_id => o.global_id}
      assert_unauthorized
    end
    
    it "should return a paginated list of users if authorized" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      30.times do |i|
        u = User.create
        o.add_user(u.user_name, false)
      end
      
      get :users, params: {:organization_id => o.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['meta']).not_to eq(nil)
      expect(json['user'].length).to eq(25)
      expect(json['meta']['next_url']).to eq("#{JsonApi::Json.current_host}/api/v1/organizations/#{o.global_id}/users?offset=#{JsonApi::User::DEFAULT_PAGE}&per_page=#{JsonApi::User::DEFAULT_PAGE}")
    end

    it "should filter users by filter param (user_name ILIKE)" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      u1 = User.create(user_name: 'alice_smith')
      u2 = User.create(user_name: 'bob_jones')
      u3 = User.create(user_name: 'alice_brown')
      [u1, u2, u3].each { |u| o.add_user(u.user_name, false) }

      get :users, params: {:organization_id => o.global_id, :filter => 'alice'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].length).to eq(2)
      expect(json['user'].map { |u| u['user_name'] }.sort).to eq(['alice_brown', 'alice_smith'])
    end

    it "should filter users by q param (alias for filter)" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      u1 = User.create(user_name: 'xavier_user')
      u2 = User.create(user_name: 'other_user')
      [u1, u2].each { |u| o.add_user(u.user_name, false) }

      get :users, params: {:organization_id => o.global_id, :q => 'xavier'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].length).to eq(1)
      expect(json['user'][0]['user_name']).to eq('xavier_user')
    end

    it "should sort users by user_name with sort_order asc" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      u1 = User.create(user_name: 'zebra_user')
      u2 = User.create(user_name: 'alpha_user')
      u3 = User.create(user_name: 'middle_user')
      [u1, u2, u3].each { |u| o.add_user(u.user_name, false) }

      get :users, params: {:organization_id => o.global_id, :sort_by => 'user_name', :sort_order => 'asc'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      names = json['user'].map { |u| u['user_name'] }
      expect(names).to eq(names.sort)
      expect(names.first).to eq('alpha_user')
    end

    it "should sort users by user_name with sort_order desc" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      u1 = User.create(user_name: 'alpha_user')
      u2 = User.create(user_name: 'zebra_user')
      [u1, u2].each { |u| o.add_user(u.user_name, false) }

      get :users, params: {:organization_id => o.global_id, :sort_by => 'user_name', :sort_order => 'desc'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      names = json['user'].map { |u| u['user_name'] }
      expect(names).to eq(names.sort.reverse)
      expect(names.first).to eq('zebra_user')
    end

    it "should sort users by joined (created_at) with sort_order asc" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      u1 = User.create(user_name: 'first_joined')
      u2 = User.create(user_name: 'second_joined')
      u3 = User.create(user_name: 'third_joined')
      [u1, u2, u3].each { |u| o.add_user(u.user_name, false) }

      get :users, params: {:organization_id => o.global_id, :sort_by => 'joined', :sort_order => 'asc'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      ids = json['user'].map { |u| u['id'] }
      expect(ids).to eq([u1.global_id, u2.global_id, u3.global_id])
    end

    it "should sort users by joined (created_at) with sort_order desc" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      u1 = User.create(user_name: 'first_joined')
      u2 = User.create(user_name: 'second_joined')
      u3 = User.create(user_name: 'third_joined')
      [u1, u2, u3].each { |u| o.add_user(u.user_name, false) }

      get :users, params: {:organization_id => o.global_id, :sort_by => 'joined', :sort_order => 'desc'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      ids = json['user'].map { |u| u['id'] }
      expect(ids).to eq([u3.global_id, u2.global_id, u1.global_id])
    end

    it "should order by id desc when recent param is present" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      u1 = User.create(user_name: 'oldest_user')
      u2 = User.create(user_name: 'newest_user')
      [u1, u2].each { |u| o.add_user(u.user_name, false) }

      get :users, params: {:organization_id => o.global_id, :recent => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      ids = json['user'].map { |u| u['id'] }
      expect(ids.first).to eq(u2.global_id)
    end

    it "should respect offset and per_page for paging" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      10.times do |i|
        u = User.create
        o.add_user(u.user_name, false)
      end

      get :users, params: {:organization_id => o.global_id, :offset => 2, :per_page => 3}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].length).to eq(3)
      expect(json['meta']['offset']).to eq(2)
      expect(json['meta']['per_page']).to eq(3)
      expect(json['meta']['next_offset']).to eq(5)
    end

    # The roster rows carry each user's own protected symbol libraries for the set-as-home dialog
    # (docs/task-management/2026-12-07_lessonpix-own-account.md), and only for a viewer the
    # action already admits: org edit.
    describe "enabled_protected_sources on roster rows" do
      def roster_org
        o = Organization.create(:settings => {'total_licenses' => 100})
        lpx = User.create
        lpx.settings['extras_disabled'] = true
        lpx.save
        o.add_user(lpx.user_name, false)
        none = User.create
        none.settings['extras_disabled'] = true
        none.save
        o.add_user(none.user_name, false)
        allow(Uploader).to receive(:lessonpix_credentials) { |u| (u.is_a?(User) && u.id == lpx.id) ? {'username' => 'spec'} : nil }
        [o, lpx, none]
      end

      it "reports each roster user's own libraries to an org editor" do
        o, lpx, none = roster_org
        token_user
        o.add_manager(@user.user_name)
        get :users, params: {:organization_id => o.global_id}
        expect(response).to be_successful
        rows = JSON.parse(response.body)['user']
        expect(rows.detect{|r| r['id'] == lpx.global_id }['enabled_protected_sources']).to eq(['lessonpix'])
        expect(rows.detect{|r| r['id'] == none.global_id }['enabled_protected_sources']).to eq([])
      end

      it "sends nothing to a viewer without org edit" do
        o, lpx, none = roster_org
        token_user
        get :users, params: {:organization_id => o.global_id}
        assert_unauthorized
        expect(response.body).not_to include('enabled_protected_sources')
      end
    end
  end
  
  describe "managers" do
    it "should require api token" do
      get :managers, params: {:organization_id => 1}
      assert_missing_token
    end
    
    it "should return not found unless organization exists" do
      token_user
      get :managers, params: {:organization_id => "1"}
      assert_not_found("1")
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      o = Organization.create
      token_user
      get :managers, params: {:organization_id => o.global_id}
      assert_unauthorized
    end
    
    it "should return a paginated list of managers if authorized" do
      o = Organization.create
      token_user
      u = User.create
      o.add_manager(@user.user_name, true)
      o.add_manager(u.user_name, false)
      
      get :managers, params: {:organization_id => o.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['meta']).not_to eq(nil)
      expect(json['user'].length).to eq(2)
      expect(json['user'][1]['id']).to eq(u.global_id)
      expect(json['user'][1]['org_manager']).to eq(false)
      expect(json['user'][1]['org_assistant']).to eq(true)
      expect(json['user'][0]['id']).to eq(@user.global_id)
      expect(json['user'][0]['org_manager']).to eq(true)
      expect(json['user'][0]['org_assistant']).to eq(true)
    end
  end

  describe "supervisors" do
    it "should require api token" do
      get :supervisors, params: {:organization_id => 1}
      assert_missing_token
    end
    
    it "should return not found unless organization exists" do
      token_user
      get :supervisors, params: {:organization_id => "1"}
      assert_not_found("1")
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      o = Organization.create
      token_user
      get :supervisors, params: {:organization_id => o.global_id}
      assert_unauthorized
    end
    
    it "should return a paginated list of supervisors if authorized" do
      o = Organization.create
      token_user
      u = User.create
      u2 = User.create
      o.add_manager(@user.user_name, true)
      o.add_supervisor(u.user_name, false)
      o.add_supervisor(u2.user_name, true)
      
      get :supervisors, params: {:organization_id => o.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['meta']).not_to eq(nil)
      expect(json['user'].length).to eq(2)
      expect(json['user'][0]['id']).to eq(u.global_id)
      expect(json['user'][0]['org_manager']).to eq(nil)
      expect(json['user'][0]['org_assistant']).to eq(nil)
      expect(json['user'][0]['org_supervision_pending']).to eq(false)      
      expect(json['user'][1]['id']).to eq(u2.global_id)
      expect(json['user'][1]['org_manager']).to eq(nil)
      expect(json['user'][1]['org_assistant']).to eq(nil)
      expect(json['user'][1]['org_supervision_pending']).to eq(true)
    end
  end

  describe "licenses" do
    it "should require api token" do
      get :licenses, params: {:organization_id => 1}
      assert_missing_token
    end

    it "should return unauthorized unless edit permissions allowed" do
      o = Organization.create
      token_user
      get :licenses, params: {:organization_id => o.global_id}
      assert_unauthorized
    end

    it "should not expose external_reference to an org assistant with only edit permission (LL-55baae6d40)" do
      o = Organization.create
      token_user
      o.add_manager(@user.user_name, false) # assistant: view+edit, not manage
      License.create!(organization: o, seat_type: 'student', status: 'active', external_reference: 'cus_stripe_hidden')

      get :licenses, params: {:organization_id => o.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['license'].length).to eq(1)
      expect(json['license'][0]).to_not have_key('external_reference')
      expect(json['license'][0]['seat_type']).to eq('student')
      expect(json['license'][0]['status']).to eq('active')
    end
  end

  describe "claim_user" do
    it "should require api token" do
      post :claim_user, params: {:organization_id => 1}
      assert_missing_token
    end

    it "should return unauthorized unless manage permissions allowed" do
      o = Organization.create
      token_user
      post :claim_user, params: {:organization_id => o.global_id}
      assert_unauthorized
    end

    it "should not expose external_reference when a license is claimed for a user (LL-55baae6d40)" do
      o = Organization.create
      token_user
      o.add_manager(@user.user_name, true) # full manager: has manage permission
      u = User.create
      # An account this organization created, so the claim needs no separate family approval.
      u.settings['authored_organization_id'] = o.global_id
      u.save
      License.create!(organization: o, seat_type: 'student', status: 'active', external_reference: 'PO-hidden-99')

      post :claim_user, params: {:organization_id => o.global_id, :user_id => u.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['success']).to eq(true)
      expect(json['license']).to_not have_key('external_reference')
      expect(json['license']['user_id']).to eq(u.global_id)
      expect(json['license']['user_name']).to eq(u.user_name)
    end
  end

  describe "logs" do
    it "should require api token" do
      get :logs, params: {:organization_id => 1}
      assert_missing_token
    end
    
    it "should return not found unless organization exists" do
      token_user
      get :logs, params: {:organization_id => "1"}
      assert_not_found("1")
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      o = Organization.create
      token_user
      get :logs, params: {:organization_id => o.global_id}
      assert_unauthorized
    end
    
    it "should return unauthorized for assistants" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      token_user
      u = User.create
      o.add_manager(@user.user_name)
      o.add_user(u.user_name, false)
      
      get :logs, params: {:organization_id => o.global_id}
      assert_unauthorized
    end
    
    it "should return a paginated list of logs if authorized" do
      o = Organization.create(:settings => {'total_licenses' => 100})
      token_user
      o.add_manager(@user.user_name, true)
      15.times do |i|
        u = User.create
        o.add_user(u.user_name, false)
        d = Device.create(:user => u)
        LogSession.process_new({
          :events => [
            {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
            {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
          ]
        }, {:user => u, :device => d, :author => u})
      end
      
      get :logs, params: {:organization_id => o.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['meta']).not_to eq(nil)
      expect(json['log'].length).to eq(10)
      expect(json['meta']['next_url']).to eq("#{JsonApi::Json.current_host}/api/v1/organizations/#{o.global_id}/logs?offset=#{JsonApi::Log::DEFAULT_PAGE}&per_page=#{JsonApi::Log::DEFAULT_PAGE}")
    end
  end
  
  describe "update_data_policy" do
    it "returns a validation error for a non-numeric retention_months" do
      o = Organization.create
      token_user
      o.add_manager(@user.user_name, true)
      o.reload.update_data_policy({'retention_months' => 12}, @user)
      o.save

      put :update_data_policy, params: {organization_id: o.global_id, data_policy: {retention_months: 'abc'}}

      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['errors'].join(' ')).to match(/retention_months/)
      expect(o.reload.data_policy['retention_months']).to eq(12)
    end
  end

  describe "stats" do
    it "should require api token" do
      get :stats, params: {:organization_id => '1_1234'}
      assert_missing_token
    end
    
    it "should return not found unless org exists" do
      token_user
      get :stats, params: {:organization_id => '1_1234'}
      assert_not_found("1_1234")
    end
    
    it "should return unauthorized unless permissions allowed" do
      token_user
      o = Organization.create
      get :stats, params: {:organization_id => o.global_id}
      assert_unauthorized
    end
    
    it "should return expected stats" do
      token_user
      user = User.create
      d = Device.create(:user => user)
      o = Organization.create
      o.add_manager(@user.user_name, false)
      o.add_user(user.user_name, true, false)
      expect(o.reload.approved_users.length).to eq(0)
      get :stats, params: {:organization_id => o.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'weeks' => [], 
        'user_counts' => {"goal_recently_logged"=>0, "goal_set"=>0, "modeled_word_counts"=>[], "recent_session_count"=>0, "recent_session_hours"=>0.0, "recent_session_seconds"=>0.0, "recent_session_total_users"=>0, "recent_session_user_count"=>0, "total_models"=>0, "total_seconds"=>0, "total_sessions"=>0, "total_user_weeks"=>0, "total_users"=>0, "total_words"=>0, "word_counts"=>[]}
      })
      
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => user, :device => d, :author => user})
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.weeks.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 4.weeks.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => user, :device => d, :author => user})
      Worker.process_queues
      get :stats, params: {:organization_id => o.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'weeks' => [], 
        'user_counts' => {"goal_recently_logged"=>0, "goal_set"=>0, "modeled_word_counts"=>[], "recent_session_count"=>0, "recent_session_hours"=>0.0, "recent_session_seconds"=>0.0, "recent_session_total_users"=>0, "recent_session_user_count"=>0, "total_models"=>0, "total_seconds"=>0, "total_sessions"=>0, "total_user_weeks"=>0, "total_users"=>0, "total_words"=>0, "word_counts"=>[]}
      })
      
      o.add_user(user.user_name, false, false)
      expect(o.reload.approved_users.length).to eq(1)
      get :stats, params: {:organization_id => o.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)['weeks']
      expect(json.length).to eq(2)
      expect(json[0]['sessions']).to eq(1)
      expect(json[0]['timestamp']).to be > 0
      expect(json[1]['sessions']).to eq(1)
      expect(json[1]['timestamp']).to be > 0
    end
    
    # THE ORG PAGE'S "RECENT SESSIONS" PIE subtracts recent users from a total, so the two must count
    # the same people (2026-10-02). On the site-admin org the recent count is system-wide (the
    # `org.admin?` bypass below), so its total is too; everywhere else both are the approved users.
    # The pie read the org's own link count instead, and drew "Negative values are invalid for a
    # pie chart" on the admin org (3 users, 90 recent).
    it "should count recent sessions against a total of the same users" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      outsider = User.create
      d = Device.create(:user => outsider)
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => outsider, :device => d, :author => outsider})
      Worker.process_queues
      get :stats, params: {:organization_id => o.global_id}
      expect(response).to be_successful
      counts = JSON.parse(response.body)['user_counts']
      expect(counts['recent_session_user_count']).to be >= 1
      expect(counts['recent_session_total_users']).to eq(User.count)
      expect(counts['recent_session_total_users']).to be >= counts['recent_session_user_count']
    end

    it "should count an ordinary org's recent sessions against its approved users" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, true)
      user = User.create
      o.add_user(user.user_name, false, false)
      get :stats, params: {:organization_id => o.global_id}
      expect(response).to be_successful
      counts = JSON.parse(response.body)['user_counts']
      expect(counts['recent_session_total_users']).to eq(o.reload.approved_users(false).count)
      expect(counts['recent_session_total_users']).to eq(counts['total_users'])
    end

    it "should include goal stats" do
      token_user
      user = User.create
      user.settings['primary_goal'] = {
        'id' => 'asdf',
        'last_tracked' => Time.now.iso8601
      }
      user.save
      d = Device.create(:user => user)
      o = Organization.create
      o.add_manager(@user.user_name, false)
      o.add_user(user.user_name, true, false)
      expect(o.reload.approved_users.length).to eq(0)
      get :stats, params: {:organization_id => o.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'weeks' => [], 
        'user_counts' => {"goal_recently_logged"=>0, "goal_set"=>0, "modeled_word_counts"=>[], "recent_session_count"=>0, "recent_session_hours"=>0.0, "recent_session_seconds"=>0.0, "recent_session_total_users"=>0, "recent_session_user_count"=>0, "total_models"=>0, "total_seconds"=>0, "total_sessions"=>0, "total_user_weeks"=>0, "total_users"=>0, "total_words"=>0, "word_counts"=>[]}
      })
      
      get :stats, params: {:organization_id => o.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user_counts']).to eq({
        'goal_set' => 0,
        'goal_recently_logged' => 0, 
        'recent_session_count' => 0, 
        'recent_session_user_count' => 0, 
        'recent_session_seconds' => 0.0,
        "modeled_word_counts" => [],
        "total_models" => 0,
        "total_seconds" => 0,
        "total_sessions" => 0,
        "total_user_weeks" => 0,
        "total_words" => 0,
        "word_counts" => [],
        'recent_session_hours' => 0.0,
        'recent_session_total_users' => 0,
        'total_users' => 0
      })
      
      o.add_user(user.user_name, false, false)
      expect(o.reload.approved_users.length).to eq(1)
      get :stats, params: {:organization_id => o.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user_counts']).to eq({
        'goal_set' => 1,
        'goal_recently_logged' => 1, 
        'recent_session_count' => 0, 
        'recent_session_user_count' => 0,
        'recent_session_seconds' => 0.0,
        "modeled_word_counts" => [],
        "total_models" => 0,
        "total_seconds" => 0,
        "total_sessions" => 0,
        "total_user_weeks" => 0,
        "total_words" => 0,
        "word_counts" => [],
        'recent_session_hours' => 0.0,
        'recent_session_total_users' => 1,
        'total_users' => 1
      })
    end
  end
  
  describe "admin_reports" do
    it "should require api token" do
      get :admin_reports, params: {:organization_id => '1_1234'}
      assert_missing_token
    end
    
    it "should return not found unless org exists" do
      token_user
      get :admin_reports, params: {:organization_id => '1_1234'}
      assert_not_found("1_1234")
    end
    
    it "should return unauthorized unless permissions allowed" do
      token_user
      o = Organization.create
      get :admin_reports, params: {:organization_id => o.global_id}
      assert_unauthorized
    end
    
    it "should require a report parameter" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('report parameter required')
    end
    
    it "should error on an unrecognized report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "good bacon"}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('unrecognized report: good bacon')
    end
    
    it "should generate a report for premium_voices" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      ae1 = AuditEvent.create(:event_type => 'voice_added', :data => {'voice_id' => 'asd', 'system' => 'Android'})
      ae2 = AuditEvent.create(:data => {'voice_id' => 'asd'})
      ae3 = AuditEvent.create(:event_type => 'voice_added', :data => {'voice_id' => 'asd'})
      ae4 = AuditEvent.create(:event_type => 'voice_added', :data => {'voice_id' => 'asdf'})
      get :admin_reports, params: {:organization_id => o.global_id, :report => "premium_voices"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      # Derive the expected month from each event's own created_at (what the report groups by)
      # rather than a second Time.now read, so the suite can't flake across a month boundary.
      expect(json['stats']).to eq({
        "#{ae3.created_at.strftime('%m-%Y')} asd iOS" => 1,
        "#{ae1.created_at.strftime('%m-%Y')} asd Android" => 1,
        "#{ae4.created_at.strftime('%m-%Y')} asdf iOS" => 1
      })
    end
    
    it "should not work on non-admin orgs" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      
      get :admin_reports, params: {:organization_id => o.global_id, :report => 'premium_voices'}
      assert_unauthorized
    end
    
    it "should work on non-admin orgs for approved reports" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      
      get :admin_reports, params: {:organization_id => o.global_id, :report => 'logged_2'}
      expect(response).to be_successful
    end
    
    it "should generate unused_ report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "unused_3"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']).to eq([])
      expect(json['meta']).to be_present
    end
    
    it "should generate setup_but_expired report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "setup_but_expired"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']).to eq([])
      expect(json['meta']).to be_present
    end
    
    it "should generate current_but_expired report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "current_but_expired"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']).to eq([])
      expect(json['meta']).to be_present
    end
    
    it "should generate free_supervisor_without_supervisees report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "free_supervisor_without_supervisees"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']).to eq([])
      expect(json['meta']).to be_present
    end
    
    # it "should generate free_supervisor_with_supervisors report" do
    #   token_user
    #   o = Organization.create(:admin => true)
    #   o.add_manager(@user.user_name, false)
    #   get :admin_reports, params: {:organization_id => o.global_id, :report => "free_supervisor_with_supervisors"}
    #   expect(response).to be_successful
    #   json = JSON.parse(response.body)
    #   expect(json).to eq({'user' => []})
    # end
    
    it "should generate active_free_supervisor_without_supervisees_or_org report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "active_free_supervisor_without_supervisees_or_org"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']).to eq([])
      expect(json['meta']).to be_present
    end
    
    it "should generate eval_accounts report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "eval_accounts"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']).to eq([])
      expect(json['meta']).to be_present
    end
    
    # it "should generate recent_ report" do
    #   token_user
    #   o = Organization.create(:admin => true)
    #   o.add_manager(@user.user_name, false)
    #   get :admin_reports, params: {:organization_id => o.global_id, :report => "recent_"}
    #   expect(response).to be_successful
    #   json = JSON.parse(response.body)
    #   expect(json).to eq({'user' => []})
    # end

    it "should generate extras report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      ae1 = AuditEvent.create(:event_type => 'extras_added', :data => {'source' => 'asd'})
      ae2 = AuditEvent.create(:data => {'source' => 'asd'})
      ae3 = AuditEvent.create(:event_type => 'extras_added', :data => {'source' => 'asd'})
      ae4 = AuditEvent.create(:event_type => 'extras_added', :data => {'source' => 'asdf'})
      get :admin_reports, params: {:organization_id => o.global_id, :report => "extras"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      # Derive the expected month from each event's own created_at (what the report groups by)
      # rather than a second Time.now read, so the suite can't flake across a month boundary.
      expect(json['stats']).to eq({
        "#{ae1.created_at.strftime('%m-%Y')} asd" => 2,
        "#{ae4.created_at.strftime('%m-%Y')} asdf" => 1
      })
    end
    
    it "should generate new_users report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "new_users"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].map { |u| u['id'] }).to include(@user.global_id)
    end
    
    it "should generate logged_ report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "logged_3"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']).to eq([])
      expect(json['meta']).to be_present
    end
    
    it "should generate not_logged_ report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "not_logged_3"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']).to eq([])
      expect(json['meta']).to be_present
    end
    
    it "should generate missing_words report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "missing_words"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['stats']).to_not eq(nil)
    end
    
    it "should generate missing_symbols report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "missing_symbols"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['stats']).to_not eq(nil)
    end
    
    it "should generate home_boards report" do
      token_user
      b = Board.create(user: @user)
      @user.process({'preferences' => {'home_board' => {'key' => b.key, 'id' => b.global_id}}})
      Worker.process_queues
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "home_boards"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['stats']).to_not eq(nil)
    end
    
    it "should generate recent home boards report" do
      token_user
      b = Board.create(user: @user)
      @user.process({'preferences' => {'home_board' => {'key' => b.key, 'id' => b.global_id}}})
      Worker.process_queues
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "recent_home_boards"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['stats']).to_not eq(nil)
    end

    ['status-home_boards', 'status-recent_home_boards', 'access-home_boards', 'device-home_boards', 'vocab-home_boards', 'grid-home_boards'].each do |report_name|
      it "should not return system-wide home board keys to a non-admin org via #{report_name}" do
        token_user
        o = Organization.create
        o.add_manager(@user.user_name, false)
        owner = User.create
        other = User.create
        b = Board.create(user: owner)
        UserBoardConnection.create(user_id: owner.id, board_id: b.id, home: true)
        UserBoardConnection.create(user_id: other.id, board_id: b.id, home: true)
        foreign_org = Organization.create
        foreign_org.add_user(other.user_name, false, false)

        get :admin_reports, params: {:organization_id => o.global_id, :report => report_name}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['stats']).to eq(nil)
        expect(json['user']).to eq([])
        expect(response.body).not_to include(b.key)
      end
    end

    it "should limit prefixed reports for a non-admin org to its own users" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      member = User.create
      o.add_user(member.user_name, false, false)
      foreign_org = Organization.create
      outsider = User.create
      foreign_org.add_user(outsider.user_name, false, false)

      get :admin_reports, params: {:organization_id => o.global_id, :report => 'status-unchecked'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].map { |u| u['id'] }).to eq([member.global_id])
    end

    it "should not let a line break smuggle an admin-only report name past the non-admin allowlist" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      member = User.create
      o.add_user(member.user_name, false, false)

      get :admin_reports, params: {:organization_id => o.global_id, :report => "home_boards\nstatus-unchecked"}
      assert_unauthorized
    end

    it "should count shared home boards and limit recent_home_boards to the last 3 months for an admin org" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      users = 4.times.map { User.create }
      current_board = Board.create(user: users[0])
      old_board = Board.create(user: users[0])
      UserBoardConnection.create(user_id: users[0].id, board_id: current_board.id, home: true)
      UserBoardConnection.create(user_id: users[1].id, board_id: current_board.id, home: true)
      [users[2], users[3]].each do |u|
        ubc = UserBoardConnection.create(user_id: u.id, board_id: old_board.id, home: true)
        ubc.update_columns(updated_at: 4.months.ago)
      end

      get :admin_reports, params: {:organization_id => o.global_id, :report => 'home_boards'}
      expect(response).to be_successful
      expect(JSON.parse(response.body)['stats']).to eq({current_board.key => 2, old_board.key => 2})

      get :admin_reports, params: {:organization_id => o.global_id, :report => 'recent_home_boards'}
      expect(response).to be_successful
      expect(JSON.parse(response.body)['stats']).to eq({current_board.key => 2})
    end

    it "should list members without recent logs in not_logged_2 for a non-admin org" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      member = User.create
      o.add_user(member.user_name, false, false)

      get :admin_reports, params: {:organization_id => o.global_id, :report => 'not_logged_2'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].map { |u| u['id'] }).to eq([member.global_id])
    end

    it "should omit communicators with recent logs from not_logged_2" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      active = User.create
      inactive = User.create
      o.add_user(active.user_name, false, false)
      o.add_user(inactive.user_name, false, false)
      device = Device.create(:user => active)
      session = LogSession.create!(:user => active, :author => active, :device => device, :log_type => 'session')
      expect(session).to be_persisted

      get :admin_reports, params: {:organization_id => o.global_id, :report => 'not_logged_2'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].map { |u| u['id'] }).to eq([inactive.global_id])
    end

    it "should list a communicator whose last log is older than 2 weeks in not_logged_2" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      stale = User.create
      o.add_user(stale.user_name, false, false)
      device = Device.create(:user => stale)
      session = LogSession.create!(:user => stale, :author => stale, :device => device, :log_type => 'session')
      expect(session).to be_persisted
      # One day outside the 2-week window, away from the boundary the report computes.
      logged_at = 15.days.ago
      session.update_columns(:created_at => logged_at, :updated_at => logged_at)

      get :admin_reports, params: {:organization_id => o.global_id, :report => 'not_logged_2'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].map { |u| u['id'] }).to eq([stale.global_id])
    end

    it "should omit a communicator whose last log is just inside 2 weeks from not_logged_2" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      recent = User.create
      inactive = User.create
      o.add_user(recent.user_name, false, false)
      o.add_user(inactive.user_name, false, false)
      device = Device.create(:user => recent)
      session = LogSession.create!(:user => recent, :author => recent, :device => device, :log_type => 'session')
      expect(session).to be_persisted
      # One day inside the 2-week window, away from the boundary the report computes.
      logged_at = 13.days.ago
      session.update_columns(:created_at => logged_at, :updated_at => logged_at)

      get :admin_reports, params: {:organization_id => o.global_id, :report => 'not_logged_2'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].map { |u| u['id'] }).to eq([inactive.global_id])
    end

    it "should reject a report parameter that is not a string" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)

      get :admin_reports, params: {:organization_id => o.global_id, :report => ['home_boards']}
      assert_error("report parameter required", 400)
    end
    
    it "should generate subscriptions report" do
      token_user
      u = User.create
      u.subscription_override('never_expires')
      Worker.process_queues
      expect(u.reload.full_premium?).to eq(true)
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "subscriptions"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['stats']).to_not eq(nil)
    end
    
    it "should generate overridden_parts_of_speech report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "overridden_parts_of_speech"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['stats']).to_not eq(nil)
    end
    
    # it "should generate multiple_emails report" do
    #   token_user
    #   o = Organization.create(:admin => true)
    #   o.add_manager(@user.user_name, false)
    #   get :admin_reports, params: {:organization_id => o.global_id, :report => "multiple_emails"}
    #   expect(response).to be_successful
    #   json = JSON.parse(response.body)
    #   expect(json).to eq({'user' => [], 'stats' => {}})
    # end
    
    it "should generate premium_voices report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "premium_voices"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'stats' => {}})
    end
    
    it "should generate feature_flags report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "feature_flags"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['stats']).to_not eq(nil)
    end
    
    it "should generate totals report" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, false)
      get :admin_reports, params: {:organization_id => o.global_id, :report => "totals"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['stats']).to_not eq(nil)
    end
  end
  
  describe "blocked_emails" do
    it 'should require api token' do
      get 'blocked_emails', :params => {'organization_id' => 'asdf'}
      assert_missing_token
    end
    
    it 'should require a valid org' do
      token_user
      get 'blocked_emails', :params => {'organization_id' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it 'should require an admin org' do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, true)
      get 'blocked_emails', :params => {'organization_id' => o.global_id}
      assert_unauthorized
    end
    
    it 'should require admin permission' do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name)
      get 'blocked_emails', :params => {'organization_id' => o.global_id}
      assert_unauthorized
    end
    
    it 'should return a list of blocked emails' do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      Setting.block_email!('fred@example.com')
      Setting.block_email!('alice@example.com')
      get 'blocked_emails', :params => {'organization_id' => o.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'emails' => ['alice@example.com', 'fred@example.com']})
    end
  end
  
  describe "extra_action" do
    it 'should require api token' do
      post 'extra_action', :params => {'organization_id' => 'asdf'}
      assert_missing_token
    end

    it 'should require a valid org' do
      token_user
      post 'extra_action', :params => {'organization_id' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it 'should require an admin org' do
      token_user
      o = Organization.create()
      o.add_manager(@user.user_name, true)
      post 'extra_action', :params => {'organization_id' => o.global_id, 'extra_action' => 'block_email', 'email' => 'susan@example.com'}
    end
    
    it 'should require admin permission' do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name)
      post 'extra_action', :params => {'organization_id' => o.global_id}
      assert_unauthorized
    end
    
    it 'should return success when succeeded' do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      post 'extra_action', :params => {'organization_id' => o.global_id, 'extra_action' => 'block_email', 'email' => 'susan@example.com'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['success']).to eq(true)
    end
    
    it 'should block an email address' do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      post 'extra_action', :params => {'organization_id' => o.global_id, 'extra_action' => 'block_email', 'email' => 'susan@example.com'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['success']).to eq(true)
      expect(Setting.blocked_email?('SUSAN@example.com')).to eq(true)
    end
    
    it 'should return false when not succeeded' do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      post 'extra_action', :params => {'organization_id' => o.global_id, 'extra_action' => 'something_else', 'email' => 'susan@example.com'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['success']).to eq(false)
    end
    
    it 'should add a sentence suggestions' do
      token_user
      WordData.create!(word: 'bacon', locale: 'en', data: {}) unless WordData.find_by(word: 'bacon', locale: 'en')
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      post 'extra_action', :params => {'organization_id' => o.global_id, 'extra_action' => 'add_sentence_suggestion', 'word' => 'bacon', 'sentence' => 'I like me some bacon'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['success']).to eq(true)
      w = WordData.find_word('bacon')
      expect(w).to_not eq(nil)
      expect(w['sentences']).to eq([{'sentence' => 'I like me some bacon', 'approved' => true}])
    end
    
    it 'should not succeeed without correct sentence suggestion parameters' do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      post 'extra_action', :params => {'organization_id' => o.global_id, 'extra_action' => 'add_sentence_suggestion', 'word' => 'bacon'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['success']).to eq(false)
      
      post 'extra_action', :params => {'organization_id' => o.global_id, 'extra_action' => 'add_sentence_suggestion', 'sentence' => 'bacon'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['success']).to eq(false)
    end
  end
  
  describe "evals" do
    it "should require api token" do
      get :evals, params: {:organization_id => 1}
      assert_missing_token
    end
    
    it "should return not found unless organization exists" do
      token_user
      get :evals, params: {:organization_id => "1"}
      assert_not_found("1")
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      o = Organization.create
      token_user
      get :evals, params: {:organization_id => o.global_id}
      assert_unauthorized
    end
    
    it "should return a paginated list of eval users if authorized" do
      o = Organization.create(:settings => {'total_eval_licenses' => 100})
      token_user
      o.add_manager(@user.user_name)
      30.times do |i|
        u = User.create
        o.add_user(u.user_name, false, true, true)
      end
      
      get :evals, params: {:organization_id => o.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['meta']).not_to eq(nil)
      expect(json['user'].length).to eq(25)
      expect(json['meta']['next_url']).to eq("#{JsonApi::Json.current_host}/api/v1/organizations/#{o.global_id}/evals?offset=#{JsonApi::User::DEFAULT_PAGE}&per_page=#{JsonApi::User::DEFAULT_PAGE}")
    end
  end

  describe "extras" do
    it "should require api token" do
      get :extras, params: {:organization_id => 1}
      assert_missing_token
    end
    
    it "should return not found unless organization exists" do
      token_user
      get :extras, params: {:organization_id => "1"}
      assert_not_found("1")
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      o = Organization.create
      token_user
      get :extras, params: {:organization_id => o.global_id}
      assert_unauthorized
    end
    
    it "should return a paginated (above default max) list of extras users if authorized" do
      o = Organization.create(:settings => {'total_licenses' => 200, 'total_extras' => 100})
      token_user
      o.add_manager(@user.user_name)
      100.times do |i|
        u = User.create
        o.add_user(u.user_name, false)
        o.reload
        o.add_extras_to_user(u.user_name)
      end
      
      get :extras, params: {:organization_id => o.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['meta']).not_to eq(nil)
      expect(json['user'].length).to eq(100)
      expect(json['meta']['next_url']).to eq(nil)
    end
  end

  describe "alias" do
    it "should require a valid token" do
      post 'alias', params: {organization_id: '1_1'}
      assert_missing_token
    end

    it "should require authorization" do
      token_user
      o = Organization.create
      post 'alias', params: {organization_id: o.global_id}
      assert_unauthorized
    end

    it "should require a valid user on the org" do
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)
      u = User.create
      post 'alias', params: {organization_id: o.global_id, user_id: u.global_id}
      assert_not_found(u.global_id)
    end

    it "should require a valid user on the org" do
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)
      u = User.create
      post 'alias', params: {organization_id: o.global_id, user_id: u.global_id}
      assert_not_found(u.global_id)
    end

    it "should require an alias" do
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)
      post 'alias', params: {organization_id: o.global_id, user_id: @user.global_id}
      assert_error('invalid alias')
    end

    it "should require a minimum-length alias" do
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)
      post 'alias', params: {organization_id: o.global_id, user_id: @user.global_id, alias: 'a'}
      assert_error('invalid alias')
    end

    it "should link the alias for an admin" do
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)
      post 'alias', params: {organization_id: o.global_id, user_id: @user.global_id, alias: 'clementine'}
      assert_error('org not configured for external auth')
    end

    it "should link the alias for an admin" do
      o = Organization.create(:admin => true)
      o.settings['saml_metadata_url'] = 'whatever'
      o.save
      token_user
      o.add_manager(@user.user_name, true)
      post 'alias', params: {organization_id: o.global_id, user_id: @user.global_id, alias: 'clementine'}
      json = assert_success_json
      expect(json).to eq({'linked' => true, 'alias' => 'clementine', 'user_id' => @user.global_id})
      link = UserLink.links_for(@user.reload).detect{|l| l['type'] == 'saml_alias'}
      expect(link).to_not eq(nil)
      expect(link['state']['alias']).to eq('clementine')
      expect(link['state']['org_id']).to eq(o.global_id)
    end
  end
  
  describe "set_status" do
    it "should require an api token" do
      post 'set_status', params: {organization_id: 'asdf', user_id: 'qwer'}
      assert_missing_token
    end

    it "should require a valid org" do
      token_user
      post 'set_status', params: {organization_id: 'asdf', user_id: 'qwer'}
      assert_not_found('asdf')
    end

    it "should require supervisor or manager access" do
      token_user
      o = Organization.create(:settings => {'total_licenses' => 1})
      post 'set_status', params: {organization_id: o.global_id, user_id: 'qwer'}
      assert_unauthorized
    end

    it "should require a valid org user" do
      token_user
      o = Organization.create(:settings => {'total_licenses' => 1})
      o.add_supervisor(@user.user_name, false)
      post 'set_status', params: {organization_id: o.global_id, user_id: 'qwer'}
      assert_not_found('qwer')
    end

    it "should require supervision permission on the specific user" do
      token_user
      u = User.create
      o = Organization.create(:settings => {'total_licenses' => 1})
      o.add_supervisor(@user.user_name, false)
      o.add_user(u.user_name, false)
      post 'set_status', params: {organization_id: o.global_id, user_id: u.global_id}
      assert_unauthorized
    end

    it "should update user state" do
      token_user
      u = User.create
      o = Organization.create(:settings => {'total_licenses' => 1})
      o.add_supervisor(@user.user_name, false)
      o.add_user(u.user_name, false)
      User.link_supervisor_to_user(@user.reload, u.reload)
      post 'set_status', params: {organization_id: o.global_id, user_id: u.global_id, status: {'state' => 'bacon', 'note' => 'no way'}}
      json = assert_success_json
      expect(json['status']['state']).to eq('bacon')
      expect(json['status']['note']).to eq('no way')
      expect(json['status']['date']).to be_within(15).of(Time.now.to_i)
    end

    it "should record a log message on update" do
      token_user
      u = User.create
      o = Organization.create(:settings => {'total_licenses' => 1})
      o.add_supervisor(@user.user_name, false)
      o.add_user(u.user_name, false)
      User.link_supervisor_to_user(@user.reload, u.reload)
      post 'set_status', params: {organization_id: o.global_id, user_id: u.global_id, status: {'state' => 'bacon', 'note' => 'no way'}}
      json = assert_success_json
      expect(json['status']['state']).to eq('bacon')
      expect(json['status']['note']).to eq('no way')
      expect(json['status']['date']).to be_within(15).of(Time.now.to_i)
      l = LogSession.last
      expect(l).to_not eq(nil)
      expect(l.user).to eq(u)
      expect(l.author).to eq(@user)
      expect(l.data['note']['text']).to eq("Status set to bacon - no way")
    end
  end

  describe "start_code_lookup" do
    it "should not require a token" do
      org = Organization.create
      code = Organization.activation_code(org, {})
      codes = Organization.start_codes(org.reload)
      get 'start_code_lookup', params: {code: code, v: codes[0][:v]}
      json = assert_success_json
    end

    it "should require a verifier" do
      org = Organization.create
      code = Organization.activation_code(org, {})
      codes = Organization.start_codes(org.reload)
      get 'start_code_lookup', params: {code: code}
      assert_error('invalid code')
    end

    it "should not require a verifier for an admin" do
      org = Organization.create
      token_user
      org.add_manager(@user.user_name)
      code = Organization.activation_code(org, {})
      codes = Organization.start_codes(org.reload)
      get 'start_code_lookup', params: {code: code}
      json = assert_success_json
    end

    it "should not require a verifier for supervisor" do
      token_user
      code = Organization.activation_code(@user, {})
      codes = Organization.start_codes(@user.reload)
      get 'start_code_lookup', params: {code: code}
      json = assert_success_json
    end

    it "should return token details" do
      token_user
      code = Organization.activation_code(@user, {})
      codes = Organization.start_codes(@user.reload)
      get 'start_code_lookup', params: {code: code}
      json = assert_success_json
      expect(json['code']).to eq(code)
      expect(json['image_url']).to_not eq(nil)
      expect(json['supervisor']).to eq(true)
      expect(json['valid']).to eq(true)
      expect(json['name']).to eq(@user.obfuscated_display_name)
    end

    it "should return the supervisor's real name when they have one" do
      token_user
      @user.settings['name'] = 'Alex Rivera'
      @user.save!
      code = Organization.activation_code(@user, {})
      Organization.start_codes(@user.reload)
      get 'start_code_lookup', params: {code: code}
      json = assert_success_json
      expect(json['name']).to eq('Alex Rivera')
    end

    it "should obfuscate the handle rather than leak it when the supervisor has no name" do
      token_user
      expect(@user.settings['name']).to eq(nil)
      code = Organization.activation_code(@user, {})
      Organization.start_codes(@user.reload)
      get 'start_code_lookup', params: {code: code}
      json = assert_success_json
      # This action skips require_api_token, and user_name is accepted as a
      # login credential by session_controller -- it must never appear here.
      expect(json['user_name']).to eq(nil)
      expect(json.to_json).to_not match(/#{Regexp.escape(@user.user_name)}/)
      expect(json['name']).to eq(@user.obfuscated_name)
      expect(json['name']).to_not eq(@user.user_name)
    end

    it "should still resolve the legacy \"No name\" placeholder to an obfuscated handle" do
      token_user
      @user.settings['name'] = 'No name'
      @user.save!
      code = Organization.activation_code(@user, {})
      Organization.start_codes(@user.reload)
      get 'start_code_lookup', params: {code: code}
      json = assert_success_json
      expect(json['name']).to eq(@user.obfuscated_name)
    end

    it "should return an organization's name unobfuscated and no handle" do
      token_user
      o = Organization.create(:settings => {'name' => 'Springfield Schools'})
      o.add_manager(@user.user_name, true)
      code = Organization.activation_code(o, {})
      Organization.start_codes(o.reload)
      get 'start_code_lookup', params: {code: code}
      json = assert_success_json
      expect(json['name']).to eq('Springfield Schools')
      expect(json['user_name']).to eq(nil)
    end
  end

  describe "generate_start_code" do
    it "should require a token" do
      post 'start_code', params: {organization_id: 'whatever'}
      assert_missing_token
    end

    it "should require a valid org" do
      token_user
      post 'start_code', params: {organization_id: 'none'}
      assert_not_found('none')
    end

    it "should require edit permission" do
      token_user
      o = Organization.create
      post 'start_code', params: {organization_id: o.global_id}
      assert_unauthorized
    end

    it "should return an activation code" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      post 'start_code', params: {organization_id: o.global_id}
      json = assert_success_json
      expect(json['code']).to_not eq(nil)
      pre, rnd, verifier = json['code'].split(/\s/)
      type = pre[0]
      id = pre[1..-1]
      expect(type).to eq('1')
      expect(id).to eq(o.global_id.sub(/_/, '0'))
      o.reload
      expect(o.settings['activation_settings']["#{type}#{rnd}"]).to_not eq(nil)
      expect(o.settings['activation_settings']["#{type}#{rnd}"]).to eq({
      })
    end

    it "should record settings" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      ts = 4.weeks.from_now.to_i
      post 'start_code', params: {organization_id: o.global_id, overrides: {
        'supervisors' => ['a', 'b'],
        'limit' => 5,
        'locale' => 'fr',
        'symbol_library' => 'symbolstix',
        'premium' => true,
        'expires' => ts
      }}
      json = assert_success_json
      expect(json['code']).to_not eq(nil)
      pre, rnd, verifier = json['code'].split(/\s/)
      type = pre[0]
      id = pre[1..-1]
      expect(type).to eq('1')
      expect(id).to eq(o.global_id.sub(/_/, '0'))
      o.reload
      expect(o.settings['activation_settings']["#{type}#{rnd}"]).to_not eq(nil)
      expect(o.settings['activation_settings']["#{type}#{rnd}"]).to eq({
        'limit' => 5,
        'expires' => ts,
        'locale' => 'fr',
        'supervisors' => ['a', 'b'],
        'premium' => true,
        'symbol_library' => 'symbolstix'
      })
      res = Organization.parse_activation_code(json['code'])
      expect(res).to_not eq(false)
      expect(res[:target]).to eq(o)
      expect(res[:disabled]).to eq(false)
      expect(res[:key]).to eq("1#{rnd}")
      expect(res[:overrides]).to eq({"locale"=>"fr", "premium"=>true, "supervisors"=>["a", "b"], "symbol_library"=>"symbolstix"})

      list = Organization.start_codes(o)
      expect(list).to_not eq(nil)
      expect(list.length).to eq(1)
      expect(list[0][:code]).to eq(json['code'])
    end

    it "should allow a custom start code" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      post 'start_code', params: {organization_id: o.global_id, overrides: {
        'proposed_code' => 'asdfasdf'
      }}
      json = assert_success_json
      expect(json['code']).to eq('asdfasdf')
    end

    it "should error on taken custom code" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      Organization.activation_code(o, {'proposed_code' => 'asdfasdf'})
      post 'start_code', params: {organization_id: o.global_id, overrides: {
        'proposed_code' => 'asdfasdf'
      }}
      assert_error('code is taken')
    end

    it "should error on too-short code" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      post 'start_code', params: {organization_id: o.global_id, overrides: {
        'proposed_code' => 'asdf'
      }}
      assert_error('code is too short')
    end

    it "should allow deleting a custom code" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      Organization.activation_code(o, {'proposed_code' => 'asdfasdf'})
      post 'start_code', params: {organization_id: o.global_id,
        'delete' => true,
        'code' => 'asdfasdf'
      }
      json = assert_success_json
      expect(json).to eq({'code' => 'asdfasdf', 'deleted' => true})
    end 

    it "should allow deleting a default code" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      code = Organization.activation_code(o, {})
      post 'start_code', params: {organization_id: o.global_id, 
        'delete' => true,
        'code' => code
      }
      json = assert_success_json
      expect(json).to eq({'code' => code, 'deleted' => true})
    end 

    it "should error on missing code deletion" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name)
      code = Organization.activation_code(@user, {})
      post 'start_code', params: {organization_id: o.global_id, 
        'delete' => true,
        'code' => "whatever"
      }
      assert_error('code not found')
    end
  end

  describe "update external auth settings" do
    let(:sso_params) {
      {
        :saml_metadata_url => 'https://idp.example.com/metadata',
        :saml_sso_url => 'https://idp.example.com/sso',
        :saml_enforced => true,
        :external_auth_shortcut => 'shortcut-value'
      }
    }

    def expect_external_auth_unchanged(org)
      org.reload
      expect(org.settings['saml_metadata_url']).to eq(nil)
      expect(org.settings['saml_sso_url']).to eq(nil)
      expect(org.settings['saml_enforced']).to eq(nil)
      expect(org.settings['external_auth_shortcut']).to eq(nil)
      expect(org.external_auth_key).to eq(nil)
      expect(org.external_auth_shortcut).to eq(nil)
    end

    it "does not let an org assistant change external auth settings" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      put :update, params: {:id => o.global_id, :organization => sso_params.merge(:name => 'renamed')}
      expect(response.successful?).to eq(true)
      expect(o.reload.settings['name']).to eq('renamed')
      expect_external_auth_unchanged(o)
    end

    it "does not let an org full manager change external auth settings" do
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, true)
      put :update, params: {:id => o.global_id, :organization => sso_params}
      expect(response.successful?).to eq(true)
      expect_external_auth_unchanged(o)
    end

    it "does not let a parent-org manager change a child org's external auth settings" do
      token_user
      parent = Organization.create
      parent.add_manager(@user.user_name, true)
      o = Organization.create(:parent_organization_id => parent.id)
      put :update, params: {:id => o.global_id, :organization => sso_params}
      expect(response.successful?).to eq(true)
      expect_external_auth_unchanged(o)
    end

    it "does not let an admin-org assistant change external auth settings" do
      token_user
      admin_o = Organization.create(:admin => true)
      admin_o.add_manager(@user.user_name, false)
      o = Organization.create
      o.add_manager(@user.user_name, true)
      put :update, params: {:id => o.global_id, :organization => sso_params}
      expect(response.successful?).to eq(true)
      expect_external_auth_unchanged(o)
    end

    it "does not let an org manager clear external auth settings a site admin set" do
      token_user
      o = Organization.create
      o.settings['saml_metadata_url'] = 'https://idp.example.com/metadata'
      o.save
      key = o.external_auth_key
      expect(key).to_not eq(nil)
      o.add_manager(@user.user_name, true)
      put :update, params: {:id => o.global_id, :organization => {:saml_metadata_url => '', :saml_enforced => false}}
      expect(response.successful?).to eq(true)
      o.reload
      expect(o.settings['saml_metadata_url']).to eq('https://idp.example.com/metadata')
      expect(o.settings['saml_enforced']).to eq(nil)
      expect(o.external_auth_key).to eq(key)
    end

    it "lets a site admin change external auth settings" do
      token_user
      admin_o = Organization.create(:admin => true)
      admin_o.add_manager(@user.user_name, true)
      o = Organization.create
      put :update, params: {:id => o.global_id, :organization => sso_params}
      expect(response.successful?).to eq(true)
      o.reload
      expect(o.settings['saml_metadata_url']).to eq('https://idp.example.com/metadata')
      expect(o.settings['saml_sso_url']).to eq('https://idp.example.com/sso')
      expect(o.settings['saml_enforced']).to be_truthy
      expect(o.settings['external_auth_shortcut']).to eq('shortcut-value')
      expect(o.external_auth_key).to_not eq(nil)
      expect(o.external_auth_shortcut).to_not eq(nil)
    end
  end
end
