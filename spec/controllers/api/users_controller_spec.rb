require 'spec_helper'

describe Api::UsersController, :type => :controller do
  describe "show" do
    it "should not require api token" do
      u = User.create
      get :show, params: {:id => u.global_id}
      expect(response).to be_successful
    end
    
    it "should require a valid record" do
      get :show, params: {:id => "asdf"}
      assert_not_found('asdf');
    end

    it "should not allow looking up supervisees in valet mode" do
      valet_token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      get :show, params: {:id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(@user.global_id)
      expect(json['user']['permissions']['model']).to eq(true)
      expect(json['user']['permissions']['supervise']).to eq(nil)
      expect(json['user']['user_token']).to_not eq(nil)

      get :show, params: {:id => u.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(u.global_id)
      expect(json['user']['permissions']['model']).to eq(nil)
      expect(json['user']['permissions']['supervise']).to eq(nil)
      expect(json['user']['user_token']).to eq(nil)
    end

    it "should allow org managers to look up basic info on pending users" do
      token_user
      u = User.create
      o = Organization.create(:settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      o.add_user(u.user_name, true, false)
      u.reload
      @user.reload
      expect(Organization.manager_for?(@user, u, true)).to eq(false)

      perms = u.reload.permissions_for(@user.reload)
      expect(perms['edit']).to eq(nil)
      expect(perms['supervise']).to eq(nil)
      expect(perms['model']).to eq(nil)
      get :show,  params: {:id => u.user_name}
      json = assert_success_json
      expect(json['user']['id']).to eq(u.global_id)
      expect(json['user']['user_name']).to eq(u.user_name)
    end

    it "should return a valid object" do
      u = User.create
      get :show, params: {:id => u.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(u.global_id)
      expect(json['user']['subscription']).to eq(nil)
      expect(json['user']['user_token']).to eq(nil)
    end
    
    it "should allow access with a confirmation code" do
      u = User.create
      get :show, params: {:id => u.global_id, :confirmation => u.registration_code}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(u.global_id)
      expect(json['user']['subscription']).to_not eq(nil)
      expect(json['user']['user_token']).to eq(nil)
    end
    
    it "should return restricted information with only a confirmation code" do
      u = User.create
      get :show, params: {:id => u.global_id, :confirmation => u.registration_code}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(u.global_id)
      expect(json['user']['subscription']).to_not eq(nil)
      expect(json['user']['user_token']).to eq(nil)
    end
    
    it "should return full information if authorized, while also having a confirmation code" do
      token_user
      get :show, params: {:id => @user.global_id, :confirmation => @user.registration_code}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(@user.global_id)
      expect(json['user']['subscription']).to_not eq(nil)
      expect(json['user']['permissions']['edit']).to eq(true)
      expect(json['user']['user_token']).to_not eq(nil)
    end
    
    it "should mark a site admin's own record with site_admin, which System Settings reads" do
      token_user
      @user.settings['admin'] = true
      @user.save
      get :show, params: {:id => 'self'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['site_admin']).to eq(true)
    end

    it "should send site_admin false on a non-admin's own record" do
      token_user
      get :show, params: {:id => 'self'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['site_admin']).to eq(false)
    end

    it "should not send site_admin when someone else reads a site admin's record" do
      token_user
      admin = User.create
      admin.settings['admin'] = true
      admin.save
      get :show, params: {:id => admin.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].key?('site_admin')).to eq(false)
    end

    it "should mark an admin's own record with admin" do
      token_user
      @user.settings['admin'] = true
      @user.save
      get :show, params: {:id => 'self'}
      json = assert_success_json
      expect(json['user']['admin']).to eq(true)
    end

    it "should not send admin when a signed-out caller reads an admin's record" do
      admin = User.create
      admin.settings['admin'] = true
      admin.save
      get :show, params: {:id => admin.global_id}
      json = assert_success_json
      expect(json['user']['id']).to eq(admin.global_id)
      expect(json['user'].key?('admin')).to eq(false)
    end

    it "should not send admin when another signed-in user reads an admin's record" do
      token_user
      admin = User.create
      admin.settings['admin'] = true
      admin.save
      get :show, params: {:id => admin.global_id}
      json = assert_success_json
      expect(json['user']['id']).to eq(admin.global_id)
      expect(json['user'].key?('admin')).to eq(false)
    end

    it "should return self information with a limited api scope" do
      token_user
      @device.developer_key_id = 1
      @device.settings['permission_scopes'] = ['read_profile']
      @device.save
      expect(@device.permission_scopes).to eq(['read_profile'])
      get :show, params: {:id => 'self'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(@user.global_id)
      expect(json['user']['preferences']).to eq(nil)
      expect(json['user']['permissions']['edit']).to eq(false)
    end
    
    it "should not return supervisee information with a limited api scope" do
      token_user
      @device.developer_key_id = 1
      @device.settings['permission_scopes'] = ['read_profile']
      @device.save
      u = User.create
      u.permission_scopes = @device.permission_scopes
      
      User.link_supervisor_to_user(@user, u)
      expect(u.permission_scopes).to eq(['read_profile'])
      expect(u.permissions_for(u, u.permission_scopes)).to eq({
        "user_id"=>u.global_id, 
        "view_existence"=>true, 
        "view_detailed"=>true,
        "view_deleted_boards"=>true, 
        'link_auth' => false,
        'view_word_map' => true,
        "supervise"=>false, 
        "model"=>false,
        "edit"=>false, 
        'edit_boards' => false,
        "manage_supervision"=>false, 
        'set_goals' => true,
        "delete"=>false
      })

      get :show, params: {:id => 'self'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(@user.global_id)
      expect(json['user']['supervisees']).to eq(nil)
    end
    
    it "should not return any information with a 2fa-missing api scope" do
      token_user
      @device.developer_key_id = 1
      @device.settings['permission_scopes'] = ['none']
      @device.save
      u = User.create
      u.permission_scopes = @device.permission_scopes
      
      User.link_supervisor_to_user(@user, u)
      expect(u.permission_scopes).to eq(['none'])
      expect(u.permissions_for(u, [])).to eq({
        "user_id"=>u.global_id, 
        "view_existence"=>true, 
        "view_detailed"=>true,
        "view_deleted_boards"=>true, 
        'link_auth' => false,
        'view_word_map' => true,
        "supervise"=>false, 
        "model"=>false,
        "edit"=>false, 
        'edit_boards' => false,
        "manage_supervision"=>false, 
        'set_goals' => false,
        "delete"=>false
      })
      expect(u.permissions_for(u, ['full'])).to eq({
        "user_id"=>u.global_id, 
        "view_existence"=>true, 
        "view_detailed"=>true,
        "view_deleted_boards"=>true, 
        'link_auth' => true,
        'view_word_map' => true,
        "supervise"=>true, 
        "model"=>true,
        "edit"=>true, 
        'edit_boards' => true,
        "manage_supervision"=>true, 
        'set_goals' => true,
        "delete"=>true
      })
      expect(u.permissions_for(u, u.permission_scopes)).to eq({
        "user_id"=>u.global_id, 
        "view_existence"=>true, 
        "view_detailed"=>false,
        "view_deleted_boards"=>false, 
        'link_auth' => false,
        'view_word_map' => false,
        "supervise"=>false, 
        "model"=>false,
        "edit"=>false, 
        'edit_boards' => false,
        "manage_supervision"=>false, 
        'set_goals' => false,
        "delete"=>false
      })

      get :show, params: {:id => 'self'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(@user.global_id)
      expect(json['user']['supervisees']).to eq(nil)
    end

    it "should not allow looking up supervisees with a limited api scope" do
      token_user
      @device.developer_key_id = 1
      @device.settings['permission_scopes'] = ['read_profile']
      @device.save
      u = User.create
      User.link_supervisor_to_user(@user, u)
      get :show, params: {:id => u.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to eq(u.global_id)
      expect(json['user']['supervisees']).to eq(nil)
      expect(json['user']['preferences']).to eq(nil)
    end

    it "should allow looking up supervisees with a full api scope" do
      token_user
      @device.developer_key_id = 1
      @device.settings['permission_scopes'] = ['full']
      @device.save
      u = User.create
      u.permission_scopes = @device.permission_scopes
      expect(u.permission_scopes).to eq(['full'])

      User.link_supervisor_to_user(@user, u)
      expect(u.permissions_for(@user)).to eq({
        'user_id' => @user.global_id,
        "view_existence"=>true, 
        "edit"=>true, 
        'edit_boards' => true,
        "manage_supervision"=>true, 
        "model"=>true,
        "view_deleted_boards"=>true, 
        "view_detailed"=>true, 
        'view_word_map' => true,
        'set_goals' => true,
        "supervise"=>true
      })
      
      get :show, params: {:id => u.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['permissions']).to eq({
        'user_id' => @user.global_id,
        "view_existence"=>true, 
        "edit"=>true, 
        "model"=>true,
        'edit_boards' => true, 
        "manage_supervision"=>true, 
        "view_deleted_boards"=>true, 
        "view_detailed"=>true, 
        'view_word_map' => true,
        'set_goals' => true,
        "supervise"=>true
      })
      expect(json['user']['id']).to eq(u.global_id)
      expect(json['user']['preferences']).to_not eq(nil)
    end

    it "should not nest supervisees the caller has no relationship with" do
      token_user
      supporter = User.create
      outside = User.create
      User.link_supervisor_to_user(supporter, outside)
      User.link_supervisor_to_user(@user, supporter)

      get :show, params: {:id => supporter.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect((json['user']['supervisees'] || []).map { |s| s['id'] }).to_not include(outside.global_id)
    end

    it "should nest supervisees the caller independently supervises" do
      token_user
      supporter = User.create
      shared = User.create
      User.link_supervisor_to_user(supporter, shared)
      User.link_supervisor_to_user(@user, shared)
      User.link_supervisor_to_user(@user, supporter)

      get :show, params: {:id => supporter.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect((json['user']['supervisees'] || []).map { |s| s['id'] }).to eq([shared.global_id])
    end

    it "should not nest a district manager's therapist's out-of-org caseload" do
      token_user
      supporter = User.create
      inside = User.create
      outside = User.create
      o = Organization.create(:settings => {'total_licenses' => 4})
      o.add_manager(@user.user_name, true)
      o.add_supervisor(supporter.user_name, false)
      o.add_user(inside.user_name, false)
      User.link_supervisor_to_user(supporter, inside)
      User.link_supervisor_to_user(supporter, outside)
      @user.reload
      supporter.reload

      get :show, params: {:id => supporter.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      ids = (json['user']['supervisees'] || []).map { |s| s['id'] }
      expect(ids).to include(inside.global_id)
      expect(ids).to_not include(outside.global_id)
    end
  end
  
  describe "index" do
    it "should require api token" do
      get :index
      assert_missing_token
    end
    
    it "should require admin manager position" do
      token_user
      get :index
      assert_error 'admins only'
    end
    
    it "should require a query parameter" do
      token_user
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      get :index
      assert_error ('q parameter required')
    end
    
    it "should return results" do
      u = User.create(:user_name => 'bob')
      u2 = User.create(:user_name => 'bobby')

      token_user
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      get :index, params: {:q => 'bo'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['user'].length).to eq(2)
      expect(json['user'][0]['id']).to eq(u.global_id)
      expect(json['user'][1]['id']).to eq(u2.global_id)
    end
    
    it "should return email results for an email query" do
      u = User.create(:user_name => 'bob@example.com')
      u2 = User.create(:user_name => 'boby', :settings => {'email' => 'bob@example.com'})
      u3 = User.create(:user_name => 'bobby', :settings => {'email' => 'bob@example.com'})

      token_user
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      get :index, params: {:q => 'bob@example.com'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['user'].length).to eq(2)
      expect(json['user'][0]['id']).to eq(u3.global_id)
      expect(json['user'][1]['id']).to eq(u2.global_id)

      get :index, params: {:q => 'bob@'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['user'].length).to eq(0)
    end
    
    it "should return a single result if perfect match on user_name" do
      u = User.create(:user_name => 'bob')
      u2 = User.create(:user_name => 'bobby')

      token_user
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      get :index, params: {:q => 'bob'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['user'].length).to eq(1)
      expect(json['user'][0]['id']).to eq(u.global_id)
    end
    
    it "should paginate results" do
      us = []
      30.times do |i|
        us << User.create(:user_name => "betsy#{i}")
      end
      
      token_user
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      get :index, params: {:q => 'betsy'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['user'].length).to eq(25)
      expect(json['user'][0]['id']).to eq(us[0].global_id)
      expect(json['user'][1]['id']).to eq(us[1].global_id)
      expect(json['user'][2]['id']).to eq(us[10].global_id)
      expect(json['user'][3]['id']).to eq(us[11].global_id)
      expect(json['user'][4]['id']).to eq(us[12].global_id)
    end

    it "should allow org admins to search their own orgs" do
      u1 = User.create(:user_name => 'bob@example.com')
      u2 = User.create(:user_name => 'franny', :settings => {'email' => 'fran@example.com'})
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      o.add_user(u1.user_name, false, false)
      o.add_supervisor(u2.user_name, false, false)
      get :index, params: {org_id: o.global_id, q: 'bob'}
      json = assert_success_json
      expect(json['user'].length).to eq(1)
      expect(json['user'][0]['id']).to eq(u1.global_id)

      get :index, params: {org_id: o.global_id, q: 'fran@example.com'}
      json = assert_success_json
      expect(json['user'].length).to eq(1)
      expect(json['user'][0]['id']).to eq(u2.global_id)
    end

    it "should not allow org admins to search outisde their orgs" do
      u1 = User.create(:user_name => 'bob@example.com')
      u2 = User.create(:user_name => 'franny', :settings => {'email' => 'fran@example.com'})
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      get :index, params: {org_id: o.global_id, q: 'bob'}
      json = assert_success_json
      expect(json['user'].length).to eq(0)

      get :index, params: {org_id: o.global_id, q: 'fran@example.com'}
      json = assert_success_json
      expect(json['user'].length).to eq(0)
    end

    it "should not allow non-org-admins to search an org" do
      u1 = User.create(:user_name => 'bob@example.com')
      u2 = User.create(:user_name => 'franny', :settings => {'email' => 'fran@example.com'})
      token_user
      o = Organization.create
      o.add_user(u1.user_name, false, false)
      o.add_supervisor(u2.user_name, false, false)
      get :index, params: {org_id: o.global_id, q: 'bob'}
      assert_unauthorized

      get :index, params: {org_id: o.global_id, q: 'fran@example.com'}
      assert_unauthorized
    end

    it "should allow searching an org by email" do
      u1 = User.create(:user_name => 'bob@example.com')
      u2 = User.create(:user_name => 'franny', :settings => {'email' => 'fran@example.com'})
      token_user
      o = Organization.create
      o.add_manager(@user.user_name, false)
      get :index, params: {org_id: o.global_id, q: 'fran@example.com'}
      json = assert_success_json
      expect(json['user'].length).to eq(0)
    end

    it "should allow searching an org by saml alias" do
      u1 = User.create(:user_name => 'bob@example.com')
      u2 = User.create(:user_name => 'franny', :settings => {'email' => 'fran@example.com'})
      token_user
      o = Organization.create
      o.settings['saml_metadata_url'] = 'whatever'
      o.save
      o.add_manager(@user.user_name, false)
      o.reload
      @user.reload
      o.link_saml_alias(@user, 'broadly')
      get :index, params: {org_id: o.global_id, q: 'broadly'}
      json = assert_success_json
      expect(json['user'].length).to eq(1)
      expect(json['user'][0]['id']).to eq(@user.global_id)
    end
  end
  
  describe "update" do
    it "should not require api token" do
      post :update, params: {:id => 123}
      expect(response).not_to be_successful
      expect(response.body).not_to match(/Access token required/)
    end
    
    it "should error if neither reset token nor authorized api token" do
      u = User.create
      token_user
      post :update, params: {:id => u.global_id, :user => {'name' => 'bob'}}
      assert_unauthorized
    end
    
    it "should only allow for resetting passwords if there's an active reset token" do
      u = User.create
      u.generate_password_reset
      code = u.password_reset_code
      token = u.reset_token_for_code(code)
      expect(u.reload.valid_reset_token?(token)).to eq(true)
      post :update, params: {:id => u.global_id, :reset_token => token, :user => {'password' => '12345678'}}
      expect(response).to be_successful
      expect(u.reload.valid_password?('12345678')).to eq(true)

      post :update, params: {:id => u.global_id, :reset_token => "abcdefg", :user => {'password' => '98765432'}}
      assert_unauthorized

      post :update, params: {:id => u.global_id, :reset_token => token, :user => {'password' => '98765432'}}
      assert_unauthorized
    end

    # The org home-board copy with a non-default library runs as a Progress job
    # (docs/task-management/2026-12-07_org-home-board-library.md). The PUT answers with that job, the
    # way start codes answer with `start_progress` (users_controller.rb update), so the client can
    # follow it (edit_manager.js copy_board, org branch).
    it "answers an org home board pick with a non-default library with the copy job's progress" do
      token_user
      o = Organization.create
      manager = User.create
      o.add_manager(manager.user_name)
      o.add_user(@user.user_name, false, false)
      b1 = Board.create(user: manager, public: true)
      o.process({'home_board_keys' => [b1.key]}, {'updater' => manager})
      post :update, params: {:id => @user.global_id, :user => {'preferences' => {'home_board' => {
        'id' => b1.global_id, 'key' => b1.key, 'symbol_library' => 'arasaac',
        'shallow' => true, 'copy' => true, 'copy_from_org' => o.global_id
      }}}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['home_board_progress']).to_not eq(nil)
      expect(json['user']['home_board_progress']['status_url']).to match(/\/api\/v1\/progress\//)
      progress = Progress.find_by_global_id(json['user']['home_board_progress']['id'])
      expect(progress.settings['method']).to eq('copy_to_home_board')
      expect(progress.settings['for_user_global_id']).to eq(@user.global_id)
    end

    it "should reject a short password on reset (LL-5617f4e17d)" do
      u = User.create
      u.generate_password('oldpass1')
      u.save
      u.generate_password_reset
      token = u.reset_token_for_code(u.password_reset_code)
      post :update, params: {:id => u.global_id, :reset_token => token, :user => {'password' => '1234567'}}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['errors']).to include("password too short")
      expect(u.reload.valid_password?('oldpass1')).to eq(true)
    end
    
    it "should let admins reset passwords for users" do
      token_user
      u = User.create
      o = Organization.create(:settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      o.add_user(u.user_name, false)
      
      post :update, params: {:id => u.global_id, :reset_token => 'admin', :user => {'name' => 'fred', 'password' => '23456540'}}
      expect(response).to be_successful
      expect(u.reload.valid_password?('23456540')).to eq(true)
      # The reset path must ignore the other params it was sent, so `name`
      # stays as it was -- unset, since signup never collected one.
      expect(u.settings['name']).to eq(nil)
    end
    
    it "should not let non-admins reset passwords for users" do
      token_user
      u = User.create
      o = Organization.create(:settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, false)
      o.add_user(u.user_name, false)
      
      post :update, params: {:id => u.global_id, :reset_token => 'admin', :user => {'name' => 'fred', 'password' => '2345654'}}
      assert_unauthorized
    end
    
    it "should not let admins that aren't over a user reset that user's password" do
      token_user
      u = User.create
      o = Organization.create(:settings => {'total_licenses' => 1})
      o2 = Organization.create(:settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      o2.add_user(u.user_name, false)
      
      post :update, params: {:id => u.global_id, :reset_token => 'admin', :user => {'name' => 'fred', 'password' => '2345654'}}
      assert_unauthorized
    end
    
    it "should update parameters if allowed" do
      token_user
      post :update, params: {:id => @user.global_id, :user => {:name => 'bob'}}
      expect(response).to be_successful
      expect(@user.reload.settings['name']).to eq('bob')
    end
    
    it "should not be allowed in valet mode" do
      valet_token_user
      post :update, params: {:id => @user.global_id, :user => {:name => 'bob'}}
      assert_unauthorized
    end

    it "should update device-specific settings if for the current user" do
      token_user
      post :update, params: {:id => @user.global_id, :user => {:name => 'bob', :preferences => {:device => {:a => 1}}}}
      expect(response).to be_successful
      @user.reload
      expect(@user.settings['name']).to eq('bob')
      expect(@user.settings['preferences']['devices']).not_to eq(nil)
      expect(@user.settings['preferences']['devices'][@device.unique_device_key]['a']).to eq('1')
    end
    
    it "should not update device-specific settings if not for the current user" do
      token_user
      @user2 = User.create
      User.link_supervisor_to_user(@user, @user2, nil, true)
      expect(@user.supervisor_for?(@user2)).to eq(true)
      post :update, params: {:id => @user2.global_id, :user => {:name => 'bob', :preferences => {:device => {:a => 1}}}}
      expect(response).to be_successful
      @user2.reload
      expect(@user2.settings['name']).to eq('bob')
      expect(@user2.settings['preferences']['devices']).not_to eq(nil)
      expect(@user2.settings['preferences']['devices'][@device.unique_device_key]).to eq(nil)
      expect(@user2.settings['preferences']['devices']['default']['a']).to eq('1')
    end
    
    it "should fail gracefully on user update fail" do
      token_user
      expect_any_instance_of(User).to receive(:process_params){|u| u.add_processing_error("bacon") }.and_return(false)
      post :update, params: {:id => @user.global_id, :user => {:name => 'bob', :preferences => {:device => {:a => 1}}}}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq("update failed")
      expect(json['errors']).to eq(["bacon"])
    end
    
    it "should allow an edit supervisor to change the home board for the current user" do
      token_user
      u2 = User.create
      b = Board.create(:user => u2)
      User.link_supervisor_to_user(@user, u2, nil, true)
      put :update, params: {:id => u2.global_id, :user => {:preferences => {:home_board => {:id => b.global_id, :key => b.key}}}}
      expect(response).to be_successful
      expect(u2.reload.settings['preferences']['home_board']['id']).to eq(b.global_id)
    end
    
    it "should allow an edit supervisor to set the home board to one of the supervisor's private boards" do
      token_user
      u2 = User.create
      b = Board.create(:user => @user)
      User.link_supervisor_to_user(@user, u2, nil, true)
      put :update, params: {:id => u2.global_id, :user => {:preferences => {:home_board => {:id => b.global_id, :key => b.key}}}}
      expect(response).to be_successful
      expect(u2.reload.settings['preferences']['home_board']['id']).to eq(b.global_id)
      expect(b.reload.shared_with?(u2)).to eq(true)
    end
    
    it "should now allow an edit supervisor to set the home board to one they don't have sharing permissions for" do
      token_user
      u2 = User.create
      u3 = User.create
      b = Board.create(:user => u3)
      expect(b.allows?(@user, 'view')).to eq(false)
      expect(b.allows?(u2, 'view')).to eq(false)
      expect(b.allows?(u3, 'view')).to eq(true)
      
      User.link_supervisor_to_user(@user, u2, nil, true)
      put :update, params: {:id => u2.global_id, :user => {:preferences => {:home_board => {:id => b.global_id, :key => b.key}}}}
      expect(response).to be_successful
      expect(u2.reload.settings['preferences']['home_board']).to eq(nil)
      expect(b.reload.shared_with?(u2)).to eq(false)
    end

    # Ember's user.save() serializes the WHOLE record, not just the dirty attribute —
    # verified against the running app, a real supervisor pick PUTs user_name,
    # user_token, link, name, email, description and ~20 more keys alongside
    # preferences. Keep this payload realistic: an earlier guard required the payload
    # to contain ONLY preferences, which passed a preferences-only spec while every
    # real pick 400'd.
    it "should allow a supervise-only supervisor to set home board from a full user payload" do
      token_user
      u2 = User.create
      b = Board.create(:user => u2)
      User.link_supervisor_to_user(@user, u2, nil, false)
      put :update, params: {:id => u2.global_id, :user => {
        :user_name => u2.user_name,
        :name => 'Hannah Lee',
        :email => 'someone@example.com',
        :description => 'AAC user',
        :public => false,
        :preferences => {
          :home_board => {:id => b.global_id, :key => b.key},
          :skin => 'default',
          :progress => {:setup_done => true}
        }
      }}
      expect(response).to be_successful
      expect(u2.reload.settings['preferences']['home_board']['id']).to eq(b.global_id)
    end

    it "should not let a supervise-only supervisor change anything but the home board" do
      token_user
      u2 = User.create
      b = Board.create(:user => u2)
      original_name = u2.settings['name']
      User.link_supervisor_to_user(@user, u2, nil, false)
      put :update, params: {:id => u2.global_id, :user => {
        :name => 'Hijacked Name',
        :email => 'attacker@example.com',
        :preferences => {:home_board => {:id => b.global_id, :key => b.key}}
      }}
      expect(response).to be_successful
      u2.reload
      expect(u2.settings['preferences']['home_board']['id']).to eq(b.global_id)
      expect(u2.settings['name']).to eq(original_name)
      expect(u2.settings['email']).to_not eq('attacker@example.com')
    end

    it "should not allow a supervise-only supervisor to update without a home board in preferences" do
      token_user
      u2 = User.create
      User.link_supervisor_to_user(@user, u2, nil, false)
      put :update, params: {:id => u2.global_id, :user => {:preferences => {:skin => 'default'}}}
      expect(response).not_to be_successful
    end

    it "should not accept an empty home_board hash from a supervise-only supervisor" do
      token_user
      u2 = User.create
      User.link_supervisor_to_user(@user, u2, nil, false)
      put :update, params: {:id => u2.global_id, :user => {:preferences => {:home_board => {}}}}
      expect(response).not_to be_successful
      expect(u2.reload.settings['preferences']['home_board']).to eq(nil)
    end

    it "should allow updating token timeouts for the current device" do
      token_user
      expect(@device.settings['long_token']).to eq(nil)
      expect(@device.inactivity_timeout).to eq(12.hours.to_i)
      
      put :update, params: {:id => @user.global_id, :user => {:preferences => {:device => {:long_token => true}}}}
      expect(response).to be_successful
      expect(@device.reload.settings['long_token']).to eq(true)
      expect(@device.inactivity_timeout).to eq(14.days.to_i)
    end

    it "keeps a session signed in past the organization idle timeout once the person trusts the device" do
      token_user
      o = Organization.create
      o.settings['inactivity_timeout'] = 20
      o.save
      o.add_manager(@user.user_name)
      @device.settings['browser'] = true
      @device.save
      @device.generate_token!(false)
      key = @device.settings['keys'].last
      expect(key['timeout']).to eq(20.minutes.to_i)
      request.headers['Authorization'] = "Bearer #{key['value']}"

      put :update, params: {:id => @user.global_id, :user => {:preferences => {:device => {:long_token => true, :asserted => true, :long_token_chosen_at => Time.now.to_i}}}} # the person's own answer carries its stamp (utils/trust_choice.js; User#process_device)
      expect(response).to be_successful

      d = Device.find(@device.id)
      expect(d.settings['long_token']).to eq(true)
      idx = d.settings['keys'].index { |k| k['value'] == key['value'] }
      d.settings['keys'][idx]['timestamp'] = 21.minutes.ago.to_i
      d.settings['keys'][idx]['last_timestamp'] = 21.minutes.ago.to_i
      expect(d.valid_token?(key['value'])).to eq(true)
    end

    # `PUT /api/v1/users/self` is the hottest Ember Data write in the app, and
    # Ember serializes the WHOLE record on every save. As of 6df5b1bbc the body
    # is JSON again rather than form-encoded, so preference scalars arrive with
    # their real types.
    #
    # A raw `body:` is required to cover this: Rails' controller-test harness
    # stringifies `params:` scalars, so every other spec in this block asserts
    # against the old form-encoded shape. User#process_params converts the
    # strings "true"/"false" back to booleans, but does NOT convert numeric
    # strings — so a numeric preference is the sharpest probe of the contract.
    describe "update with a raw JSON body" do
      it "should store numeric preferences as numbers, not numeric strings" do
        token_user
        request.headers['Content-Type'] = 'application/json'
        put :update, params: {:id => @user.global_id}, body: {
          :user => {:preferences => {:scanning_interval => 750, :activation_minimum => 100}}
        }.to_json
        expect(response).to be_successful
        prefs = @user.reload.settings['preferences']
        expect(prefs['scanning_interval']).to eq(750)
        expect(prefs['scanning_interval']).to be_a(Integer)
        expect(prefs['activation_minimum']).to eq(100)
        expect(prefs['activation_minimum']).to be_a(Integer)
      end

      it "should store boolean preferences as booleans" do
        token_user
        request.headers['Content-Type'] = 'application/json'
        put :update, params: {:id => @user.global_id}, body: {
          :user => {:preferences => {:vocalize_buttons => false, :clear_on_vocalize => true}}
        }.to_json
        expect(response).to be_successful
        prefs = @user.reload.settings['preferences']
        expect(prefs['vocalize_buttons']).to eq(false)
        expect(prefs['vocalize_buttons']).to be_a(FalseClass)
        expect(prefs['clear_on_vocalize']).to eq(true)
        expect(prefs['clear_on_vocalize']).to be_a(TrueClass)
      end

      it "should not clobber an existing preference when the client omits it" do
        # An attribute the client never set serializes to null (or is omitted)
        # rather than to "". PREFERENCE_PARAMS is guarded by `!= nil`, so under
        # the form-encoded shape every unset preference arrived as "" and passed
        # that guard, overwriting the stored value on every save. Under JSON the
        # guard correctly skips it.
        token_user
        @user.settings['preferences']['scanning_interval'] = 750
        @user.save
        request.headers['Content-Type'] = 'application/json'
        put :update, params: {:id => @user.global_id}, body: {
          :user => {:preferences => {:scanning_interval => nil, :vocalize_buttons => true}}
        }.to_json
        expect(response).to be_successful
        prefs = @user.reload.settings['preferences']
        expect(prefs['vocalize_buttons']).to eq(true)
        expect(prefs['scanning_interval']).to eq(750)
      end

      # `settings['public']` is a VISIBILITY control, and user.rb:2549 sets it
      # with `!!params['public']`, not `process_boolean`. That distinction is the
      # whole point: process_boolean maps the strings 'true'/'1' to true and
      # everything else to false, so it is safe under either encoding, whereas
      # `!!` treats ANY non-empty string as true — including "false". The three
      # specs below pin the flag in the direction that actually matters, which is
      # a user NOT becoming publicly visible when the client said not to.
      it "should keep public false rather than coercing the string \"false\" to true" do
        token_user
        @user.settings['public'] = false
        @user.save
        request.headers['Content-Type'] = 'application/json'
        put :update, params: {:id => @user.global_id}, body: {
          :user => {:public => false}
        }.to_json
        expect(response).to be_successful
        expect(@user.reload.settings['public']).to eq(false)
        expect(@user.settings['public']).to be_a(FalseClass)
      end

      it "should set public true when sent as a real boolean" do
        token_user
        @user.settings['public'] = false
        @user.save
        request.headers['Content-Type'] = 'application/json'
        put :update, params: {:id => @user.global_id}, body: {
          :user => {:public => true}
        }.to_json
        expect(response).to be_successful
        expect(@user.reload.settings['public']).to eq(true)
      end

      it "should not change public when the client omits it" do
        # The `!= nil` guard is what protects an omitted flag. Under the
        # form-encoded shape an unset `public` arrived as "", which passed that
        # guard and then `!!""` is false — so a public profile was silently made
        # private on an unrelated save. Under JSON it arrives as null and is
        # skipped.
        token_user
        @user.settings['public'] = true
        @user.save
        request.headers['Content-Type'] = 'application/json'
        put :update, params: {:id => @user.global_id}, body: {
          :user => {:public => nil, :preferences => {:vocalize_buttons => true}}
        }.to_json
        expect(response).to be_successful
        expect(@user.reload.settings['public']).to eq(true)
        expect(@user.settings['preferences']['vocalize_buttons']).to eq(true)
      end
    end
  end
  
  describe "create" do
    def adult_birth_params(extra = {})
      {'birth_month' => 1, 'birth_year' => Time.now.utc.year - 20}.merge(extra)
    end

    it "should not require api token" do
      post :create, params: {:user => adult_birth_params('name' => 'fred')}
      expect(response).to be_successful
    end

    # The signup form no longer asks for a country (#two-step-signup): the server
    # takes it from the request so the EU under-16 flags still get a country.
    it "takes the signup country from the request when the form sends none" do
      request.headers['X-Client-Region'] = 'DE'
      post :create, params: {:user => {'name' => 'fred', 'birth_month' => 1, 'birth_year' => Time.now.utc.year - 14}}
      expect(response).to be_successful
      user = User.find_by_global_id(JSON.parse(response.body)['user']['id'])
      expect(user.settings['country']).to eq('DE')
      expect(user.settings['registration']['eu_under_16']).to eq(true)
    end

    it "falls back to the browser's language region when there is no region header" do
      request.headers['Accept-Language'] = 'pl-PL,pl;q=0.9,en;q=0.8'
      post :create, params: {:user => adult_birth_params('name' => 'fred')}
      expect(response).to be_successful
      user = User.find_by_global_id(JSON.parse(response.body)['user']['id'])
      expect(user.settings['country']).to eq('PL')
    end

    it "does not take the request's country when a supporter creates the account" do
      token_user
      request.headers['X-Client-Region'] = 'DE'
      post :create, params: {:user => adult_birth_params('name' => 'fred')}
      expect(response).to be_successful
      user = User.find_by_global_id(JSON.parse(response.body)['user']['id'])
      expect(user.settings['country']).to eq(nil)
    end

    it "keeps a country the client sends over the request's" do
      request.headers['X-Client-Region'] = 'DE'
      post :create, params: {:user => adult_birth_params('name' => 'fred', 'country' => 'US')}
      expect(response).to be_successful
      user = User.find_by_global_id(JSON.parse(response.body)['user']['id'])
      expect(user.settings['country']).to eq('US')
    end

    it "should reject a short password on create (LL-5617f4e17d)" do
      post :create, params: {:user => adult_birth_params('name' => 'fred', 'password' => '1234567')}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['errors']).to include("password too short")
    end

    it "should provision default library boards on signup when enabled" do
      expect(UserBoardProvisioner).to receive(:provision_for).and_return([])
      post :create, params: {:user => adult_birth_params('name' => 'fred')}
      expect(response).to be_successful
    end
    
    it "should schedule delivery of a welcome message" do
      expect(UserMailer).to receive(:schedule_delivery).exactly(2).times
      post :create, params: {:user => adult_birth_params('name' => 'fred')}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['name']).to eq('fred')
    end
    
    it "should not allow  blank user name" do
      post :create, params: {:user => adult_birth_params('user_name' => '')}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      # This asserted on `name` and only ever passed because generate_defaults
      # seeded the 7-character placeholder "No name" -- an accident, in a test
      # whose subject is the USER NAME. Assert what it means: a blank user_name
      # is replaced by a generated handle (see Processable#generate_user_name).
      expect(json['user']['user_name']).to_not eq(nil)
      expect(json['user']['user_name']).to_not eq('')
      expect(json['user']['user_name'].length).to be > 5
    end

    it "should include access token information" do
      post :create, params: {:user => adult_birth_params('name' => 'fred')}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['meta']['access_token']).not_to be_nil
    end
    
    it "should have correct defaults" do
      post :create, params: {:user => adult_birth_params('name' => 'fred')}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      user = json['user']
      expect(user).not_to eq(nil)
      expect(user['preferences']).not_to eq(nil)
      expect(user['preferences']['auto_home_return']).to eq(false)
      expect(user['preferences']['clear_on_vocalize']).to eq(true)
      expect(user['preferences']['logging']).to eq(false)
    end
    
    it "should error gracefully on user create fail" do
      expect_any_instance_of(User).to receive(:process_params){|u| u.add_processing_error("bacon") }.and_return(false)
      post :create, params: {:user => adult_birth_params('name' => 'fred')}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq("user creation failed")
      expect(json['errors']).to eq(["bacon"])
    end
    
    it "should track the new user externally" do
      expect(ExternalTracker).to receive(:track_new_user)
      post :create, params: {:user => adult_birth_params('name' => 'fred')}
      expect(response).to be_successful
    end

    describe "user_creation audit trail" do
      it "records a user_creation AuditEvent for plain self-registration" do
        post :create, params: {:user => adult_birth_params('name' => 'fred')}
        json = assert_success_json
        u = User.find_by_path(json['user']['id'])
        ev = AuditEvent.where(:event_type => 'user_creation').where("user_key = ?", u.global_id).first
        expect(ev).to be_present
        expect(ev.data['author']).to eq(nil)
        expect(ev.data['via_start_code']).to eq(false)
        expect(ev.data['organization_id']).to eq(nil)
      end

      it "records the authoring organization when created via a valid start code" do
        o = Organization.create
        code = Organization.activation_code(o, {'user_type' => 'communicator'})
        post :create, params: {:user => adult_birth_params('name' => 'fred', 'start_code' => code)}
        json = assert_success_json
        u = User.find_by_path(json['user']['id'])
        ev = AuditEvent.where(:event_type => 'user_creation', :record_id => o.global_id).first
        expect(ev).to be_present
        expect(ev.user_key).to eq(u.global_id)
        expect(ev.data['via_start_code']).to eq(true)
        expect(ev.data['organization_id']).to eq(o.global_id)
      end

      it "records both school_authorization and user_creation for an org-authored minor" do
        allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.add_manager(@user.user_name, true)
        post :create, params: {:user => {
          'name' => 'school_kid_both_events',
          'email' => 'school_kid_both_events@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'authored_organization_id' => o.global_id,
          'coppa_under_13' => true
        }}
        json = assert_success_json
        u = User.find_by_path(json['user']['id'])
        expect(AuditEvent.where(:event_type => 'school_authorization').where("user_key = ?", u.global_id).count).to eq(1)
        expect(AuditEvent.where(:event_type => 'user_creation').where("user_key = ?", u.global_id).count).to eq(1)
      end

      it "does not orphan or 500 the account when the user_creation audit fails (fail-open)" do
        allow(AuditEvent).to receive(:create!).and_call_original
        expect(AuditEvent).to receive(:create!).with(hash_including(:event_type => 'user_creation')).and_raise(StandardError.new('boom'))
        post :create, params: {:user => adult_birth_params('name' => 'audit_fail_plain')}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        u = User.find_by_path(json['user']['id'])
        expect(u).to be_present
      end
    end

    describe "COPPA parental consent" do
      let(:child_birth) { {'birth_month' => Time.now.utc.month, 'birth_year' => Time.now.utc.year} }
      let(:adult_birth) { {'birth_month' => 1, 'birth_year' => Time.now.utc.year - 20} }

      before do
        allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      end

      it "creates a pending minor when authored_organization_id is blank string (Ember serializes empty attrs)" do
        expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, anything).once
        post :create, params: {:user => {
          'name' => 'coppa_kid_blank_org',
          'email' => 'kid_blank_org@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'authored_organization_id' => '',
          'coppa_under_13' => true,
          'parent_consent_email' => 'parent_blank_org@example.com'
        }.merge(child_birth)}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['meta']['coppa_parental_consent_pending']).to eq(true)
        u = User.find_by_path(json['user']['id'])
        expect(u.coppa_parental_consent_pending?).to eq(true)
      end

      it "creates a pending minor for a supporter registration type" do
        expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, anything).once
        post :create, params: {:user => {
          'name' => 'coppa_supporter',
          'email' => 'kid_supporter@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'coppa_under_13' => true,
          'parent_consent_email' => 'parent_supporter@example.com',
          'preferences' => {'registration_type' => 'teacher'}
        }.merge(child_birth)}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['meta']['coppa_parental_consent_pending']).to eq(true)
        u = User.find_by_path(json['user']['id'])
        expect(u.coppa_parental_consent_pending?).to eq(true)
        expect(u.settings['preferences']['registration_type']).to eq('teacher')
        expect(u.settings['preferences']['role']).to eq('supporter')
      end

      it "creates a pending minor without access token and emails the parent" do
        expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, anything).once
        expect(UserMailer).not_to receive(:schedule_delivery).with(:confirm_registration, anything)
        expect(UserMailer).not_to receive(:schedule_delivery).with(:new_user_registration, anything)
        expect(ExternalTracker).not_to receive(:track_new_user)
        post :create, params: {:user => {
          'name' => 'coppa_kid',
          'email' => 'kid_coppa@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'coppa_under_13' => true,
          'parent_consent_email' => 'parent_coppa@example.com'
        }.merge(child_birth)}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['meta']['coppa_parental_consent_pending']).to eq(true)
        expect(json['user']['coppa_parental_consent_pending']).to eq(true)
        expect(json['meta']['access_token']).to eq(nil)
        u = User.find_by_path(json['user']['id'])
        expect(u.coppa_parental_consent_pending?).to eq(true)
        d = Device.find_by(:user_id => u.id, :device_key => 'default', :developer_key_id => 0)
        expect((d.settings['keys'] || []).length).to eq(0)
      end

      it "creates a pending minor when Ember sends dasherized attribute keys" do
        expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, anything).once
        post :create, params: {:user => {
          'name' => 'coppa_kid_dash',
          'email' => 'kid_dash@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'coppa-under-13' => true,
          'parent-consent-email' => 'parent_dash@example.com',
          'birth-month' => Time.now.utc.month,
          'birth-year' => Time.now.utc.year
        }}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['meta']['coppa_parental_consent_pending']).to eq(true)
        u = User.find_by_path(json['user']['id'])
        expect(u.coppa_parental_consent_pending?).to eq(true)
      end

      it "creates a pending minor when Ember sends camelCase attribute keys" do
        expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, anything).once
        post :create, params: {:user => {
          'name' => 'coppa_kid_camel',
          'email' => 'kid_camel@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'coppaUnder13' => true,
          'parentConsentEmail' => 'parent_camel@example.com',
          'birthMonth' => Time.now.utc.month,
          'birthYear' => Time.now.utc.year
        }}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['meta']['coppa_parental_consent_pending']).to eq(true)
        u = User.find_by_path(json['user']['id'])
        expect(u.coppa_parental_consent_pending?).to eq(true)
      end

      it "rejects under-13 without parent email" do
        post :create, params: {:user => {
          'name' => 'coppa_kid2',
          'email' => 'kid2@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'coppa_under_13' => true
        }.merge(child_birth)}
        expect(response).not_to be_successful
        json = JSON.parse(response.body)
        expect(json['errors']).to include('parent consent email required for under-13 registration')
      end

      it "rejects parent email matching account email" do
        post :create, params: {:user => {
          'name' => 'coppa_kid3',
          'email' => 'same@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'coppa_under_13' => true,
          'parent_consent_email' => 'same@example.com'
        }.merge(child_birth)}
        expect(response).not_to be_successful
        json = JSON.parse(response.body)
        expect(json['errors']).to include('parent consent email must be different from the account email')
      end

      it "blocks confirm_registration until parent consents" do
        post :create, params: {:user => {
          'name' => 'coppa_kid4',
          'email' => 'kid4@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'coppa_under_13' => true,
          'parent_consent_email' => 'parent4@example.com'
        }.merge(child_birth)}
        expect(response).to be_successful
        u = User.find_by_path(JSON.parse(response.body)['user']['id'])
        code = u.registration_code
        post :confirm_registration, params: {:user_id => u.global_id, :code => code}
        expect(response.status).to eq(400)
        body = JSON.parse(response.body)
        expect(body['coppa_parental_consent_pending']).to eq(true)
      end

      it "treats a present-but-invalid authored_organization_id as NO authorization (COPPA still applies)" do
        # Regression: a non-blank but invalid org id must NOT skip the COPPA gate.
        # Under-13 with a bogus org id and no parent email must be rejected, proving
        # the gate ran despite the non-blank authored_organization_id.
        post :create, params: {:user => {
          'name' => 'coppa_kid_bogus_org',
          'email' => 'kid_bogus_org@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'authored_organization_id' => 'invalid_org_999',
          'coppa_under_13' => true
        }.merge(child_birth)}
        expect(response).not_to be_successful
        json = JSON.parse(response.body)
        expect(json['errors']).to include('parent consent email required for under-13 registration')
      end

      it "rejects unauthenticated signup without a birth month and year" do
        post :create, params: {:user => {
          'name' => 'coppa_no_birth',
          'email' => 'no_birth@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true
        }}
        expect(response).not_to be_successful
        json = JSON.parse(response.body)
        expect(json['errors']).to include('birth month and year required')
      end

      it "requires birth data from an authenticated creator who is not a validated org author" do
        token_user
        post :create, params: {:user => {
          'name' => 'auth_no_birth',
          'email' => 'auth_no_birth@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true
        }}
        expect(response).not_to be_successful
        json = JSON.parse(response.body)
        expect(json['errors']).to include('birth month and year required')
      end

      it "does not honor a client under-13 flag when birth month/year is 13 or over" do
        post :create, params: {:user => {
          'name' => 'coppa_adult_flag',
          'email' => 'adult_flag@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'coppa_under_13' => true,
          'parent_consent_email' => 'parent_ignored@example.com'
        }.merge(adult_birth)}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['meta']['coppa_parental_consent_pending']).to be_falsey
        u = User.find_by_path(json['user']['id'])
        expect(u.coppa_parental_consent_pending?).to eq(false)
      end

      it "treats a classifiable under-13 birth as pending even when the client flag is false" do
        expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, anything).once
        post :create, params: {:user => {
          'name' => 'coppa_child_no_flag',
          'email' => 'child_no_flag@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'coppa_under_13' => false,
          'parent_consent_email' => 'parent_from_birth@example.com'
        }.merge(child_birth)}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['meta']['coppa_parental_consent_pending']).to eq(true)
        u = User.find_by_path(json['user']['id'])
        expect(u.coppa_parental_consent_pending?).to eq(true)
      end

      it "treats an unauthorized author's authored_organization_id as NO authorization (COPPA still applies)" do
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        # @user is NOT a manager of o, so the claimed authorization is invalid.
        post :create, params: {:user => {
          'name' => 'coppa_kid_unauth_org',
          'email' => 'kid_unauth_org@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'authored_organization_id' => o.global_id,
          'coppa_under_13' => true
        }.merge(child_birth)}
        expect(response).not_to be_successful
        json = JSON.parse(response.body)
        expect(json['errors']).to include('parent consent email required for under-13 registration')
      end

      it "skips COPPA and records an auditable school_authorization for a valid org-authored minor" do
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.add_manager(@user.user_name, true)
        post :create, params: {:user => {
          'name' => 'school_kid',
          'email' => 'school_kid@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'authored_organization_id' => o.global_id,
          'coppa_under_13' => true
        }}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['meta']['coppa_parental_consent_pending']).to be_falsey
        u = User.find_by_path(json['user']['id'])
        expect(u.coppa_parental_consent_pending?).to eq(false)
        sa = u.settings['school_authorization']
        expect(sa).to be_a(Hash)
        expect(sa['basis']).to eq('school_official')
        expect(sa['organization_id']).to eq(o.global_id)
        expect(sa['authorized_by']).to eq(@user.global_id)
        ev = AuditEvent.where(:event_type => 'school_authorization', :record_id => sa['record_id']).first
        expect(ev).to be_present
        expect(ev.user_key).to eq(u.global_id)
        expect(ev.data['organization_id']).to eq(o.global_id)
      end

      it "currently allows an assistant-level manager to author a minor (Phase 1 will decide if a full manager should be required)" do
        # Documents the preserved authoring scope: 'edit' is satisfied by assistant
        # managers (add_manager(..., false)), not only full managers. This is the
        # pre-existing behavior; tightening to full-manager-only is a Phase 1 decision.
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.add_manager(@user.user_name, false)
        post :create, params: {:user => {
          'name' => 'assistant_authored_kid',
          'email' => 'assistant_kid@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'authored_organization_id' => o.global_id,
          'coppa_under_13' => true
        }}
        expect(response).to be_successful
        u = User.find_by_path(JSON.parse(response.body)['user']['id'])
        expect(u.coppa_parental_consent_pending?).to eq(false)
        expect(u.settings['school_authorization']['basis']).to eq('school_official')
      end

      it "does not orphan or 500 the child account when the school_authorization audit fails (fail-open)" do
        token_user
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.add_manager(@user.user_name, true)
        allow(AuditEvent).to receive(:create!).and_call_original
        expect(AuditEvent).to receive(:create!).with(hash_including(:event_type => 'school_authorization')).and_raise(StandardError.new('boom'))
        post :create, params: {:user => {
          'name' => 'audit_fail_kid',
          'email' => 'audit_fail_kid@example.com',
          'password' => 'abcdefgh',
          'terms_agree' => true,
          'authored_organization_id' => o.global_id,
          'coppa_under_13' => true
        }}
        expect(response).to be_successful
        u = User.find_by_path(JSON.parse(response.body)['user']['id'])
        expect(u).to be_present
        expect(u.settings['school_authorization']['basis']).to eq('school_official')
      end
    end

    it "should error on invalid start code" do
      post :create, params: {:user => {'name' => 'fred', 'start_code' => 'asdf'}}
      assert_error('invalid start code')
    end

    it "ignores blank start code (optional field may submit empty string)" do
      post :create, params: {:user => adult_birth_params('name' => 'reg_blank_start_code', 'start_code' => '')}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user']['id']).to be_present
    end

    it "should allow adding a start code" do
      o = Organization.create
      code = Organization.activation_code(o, {'user_type' => 'communicator'})
      post :create, params: {:user => adult_birth_params('name' => 'fred', 'start_code' => code)}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(u).to_not eq(nil)
      o.reload
      expect(o.user?(u)).to eq(true)
    end

    it "still creates the account when a start code cannot be applied (no seats left)" do
      o = Organization.create
      code = Organization.activation_code(o, {'user_type' => 'communicator', 'premium' => true})
      o.settings['total_licenses'] = 0
      o.save
      post :create, params: {:user => adult_birth_params('name' => 'fred_no_seats', 'start_code' => code, 'terms_agree' => true,
        'ai_disclosure_version' => LingoLinq::AiConsentDisclosures::CURRENT_VERSION.to_s)}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(u).not_to eq(nil)
      expect(o.reload.user?(u)).to eq(false)
      # Not attached, so the self-signup consent is recorded after all.
      expect(u.settings['ai_consent']).not_to eq(nil)
      ev = AuditEvent.where(user_key: u.global_id, event_type: 'user_creation').last
      expect(ev.data['via_start_code']).to eq(true)
      expect(ev.data['organization_id']).to eq(nil)
    end

    # The code half-applies: add_user takes a seat and attaches the account, then
    # add_extras_to_user raises "no extras available". The account IS the district's, so it
    # must be recorded as attached, not as a self-signup.
    it "records a start code that attached the account before failing as attached" do
      o = Organization.create
      o.settings['total_licenses'] = 1
      o.settings['total_extras'] = 0
      o.save
      code = Organization.activation_code(o, {'user_type' => 'communicator', 'premium' => true, 'premium_symbols' => true})
      post :create, params: {:user => adult_birth_params('name' => 'fred_half_applied', 'start_code' => code, 'terms_agree' => true,
        'ai_disclosure_version' => LingoLinq::AiConsentDisclosures::CURRENT_VERSION.to_s)}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(o.reload.user?(u)).to eq(true)
      expect(u.reload.settings['ai_consent']).to eq(nil)
      ev = AuditEvent.where(user_key: u.global_id, event_type: 'user_creation').last
      expect(ev.data['organization_id']).to eq(o.global_id)
    end

    # Dual review of #1682: only a seat in an organization is covered by that organization's AI
    # authorization; record_registration_ai_consent! itself declines that case. A supporter code or
    # a code a person owns attaches no seat, so the consent agreed to at signup is recorded.
    def consent_signup_params(name, code)
      adult_birth_params('name' => name, 'start_code' => code, 'terms_agree' => true,
        'ai_disclosure_version' => LingoLinq::AiConsentDisclosures::CURRENT_VERSION.to_s)
    end

    it "records the self-signup consent when a supporter start code was applied" do
      o = Organization.create
      code = Organization.activation_code(o, {'user_type' => 'supporter'})
      post :create, params: {:user => consent_signup_params('fred_supporter_code', code)}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(o.reload.supervisor?(u)).to eq(true)
      expect(u.reload.settings['ai_consent']).not_to eq(nil)
    end

    it "records the self-signup consent for a start code a person owns" do
      owner = User.create
      code = Organization.activation_code(owner, {'user_type' => 'communicator'})
      post :create, params: {:user => consent_signup_params('fred_user_code', code)}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(u.reload.settings['ai_consent']).not_to eq(nil)
    end

    it "records no self-signup consent when a communicator start code took a seat" do
      o = Organization.create
      code = Organization.activation_code(o, {'user_type' => 'communicator'})
      post :create, params: {:user => consent_signup_params('fred_seat_code', code)}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(o.reload.user?(u)).to eq(true)
      expect(u.reload.settings['ai_consent']).to eq(nil)
    end

    # The premium symbols cannot be granted (no extras), but the rest of the code still applies:
    # its locale and its usage counter (docs/task-management/2026-12-30_start-code-partial-apply.md).
    # RED before the fix.
    it "applies the rest of a start code whose premium symbols cannot be granted" do
      o = Organization.create
      o.settings['total_licenses'] = 2
      o.settings['total_extras'] = 0
      o.save
      code = Organization.activation_code(o, {'user_type' => 'communicator', 'premium' => true, 'premium_symbols' => true,
        'locale' => 'es', 'limit' => 1})
      post :create, params: {:user => adult_birth_params('name' => 'fred_no_extras', 'start_code' => code)}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(o.reload.user?(u)).to eq(true)
      u = User.find(u.id)
      expect(u.settings['preferences']['locale']).to eq('es')
      # Signup creates the account pending; add_user clears that through its own copy.
      expect(u.settings['pending']).to eq(false)
      expect(Organization.parse_activation_code(code)[:disabled]).to eq(true)
    end

    it "should error on disabled start code" do
      o = Organization.create
      code = Organization.activation_code(o, {'user_type' => 'communicator'})
      Organization.remove_start_code(o, code)
      post :create, params: {:user => adult_birth_params('name' => 'fred', 'start_code' => code)}
      assert_error('invalid start code')
    end

    it "should update user settings when start code is provided" do
      o = Organization.create
      s = User.create
      b = Board.create(user: s, public: true)
      o.process({:home_board_key => b.key}, {updater: s})
      expect(o.home_board_keys).to eq([b.key])
      
      code = Organization.activation_code(o, {'user_type' => 'communicator', 'locale' => 'fr', 'symbol_library' => 'symbolstix', 'supervisors' => [s.global_id], 'home_board_key' => b.key})
      post :create, params: {:user => adult_birth_params({
        'name' => 'fred', 
        'preferences' => {
          'locale' => 'es', 
          'preferred_symbols' => 'pcs', 
        },
        'start_code' => code
      })}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(u).to_not eq(nil)
      o.reload
      expect(o.user?(u)).to eq(true)
      expect(u.settings['preferences']['locale']).to eq('fr')
      expect(u.settings['preferences']['preferred_symbols' => 'symbolstix'])
      Worker.process_queues
      u.reload
      
      expect(u.settings['preferences']['home_board']).to_not eq(nil)
      expect(u.settings['preferences']['home_board']['key']).to_not eq(nil)
      b2 = Board.find_by_path(u.settings['preferences']['home_board']['key'])
      expect(b2).to_not eq(nil)
      expect(b2).to eq(b)
      expect(u.settings['preferences']['home_board']['key']).to_not eq(b.key)
      expect(b2.instance_variable_get('@sub_id')).to eq(u.global_id)
    end

    # Decision H3 (docs/task-management/2026-12-07_org-home-board-library.md): signup with a start code
    # that names a library the new account may keep does not wait for the full copy. The response
    # carries no start_progress (which routes/index.js and routes/register.js track before finishing
    # signup), and the copy is listed as a pending signup copy instead. RED before the fix.
    it "does not make signup wait for a start code's full home board copy" do
      o = Organization.create
      s = User.create
      b = Board.create(user: s, public: true)
      o.process({:home_board_key => b.key}, {updater: s})
      code = Organization.activation_code(o, {'user_type' => 'communicator', 'symbol_library' => 'arasaac', 'home_board_key' => b.key})
      post :create, params: {:user => adult_birth_params('name' => 'fred_bg_copy', 'start_code' => code)}
      json = assert_success_json
      expect(json['user']['start_progress']).to eq(nil)
      expect(json['user']['pending_signup_copies'].keys).to include(b.key)
    end

    # CHARACTERIZATION (passes before the fix): no library, signup still gets the shallow-clone job.
    it "still hands signup the start code's home board job when the code names no library" do
      o = Organization.create
      s = User.create
      b = Board.create(user: s, public: true)
      o.process({:home_board_key => b.key}, {updater: s})
      code = Organization.activation_code(o, {'user_type' => 'communicator', 'home_board_key' => b.key})
      post :create, params: {:user => adult_birth_params('name' => 'fred_shallow_copy', 'start_code' => code)}
      json = assert_success_json
      expect(json['user']['start_progress']).to_not eq(nil)
    end

    it "should omit beta_program_access when org disables default for start code registrations" do
      o = Organization.create
      o.settings['default_beta_program_access'] = false
      o.save!
      code = Organization.activation_code(o, {'user_type' => 'communicator'})
      post :create, params: {:user => adult_birth_params('name' => 'fred_no_beta', 'start_code' => code)}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(u.settings['preferences']['beta_program_access']).to eq(false)
      expect(json['user']['preferences']['beta_program_access']).to eq(false)
    end

    it "should default beta_program_access to true for registrations without a start code" do
      post :create, params: {:user => adult_birth_params('name' => 'fred_beta_default')}
      json = assert_success_json
      u = User.find_by_path(json['user']['id'])
      expect(u.settings['preferences']['beta_program_access']).to eq(true)
      expect(json['user']['preferences']['beta_program_access']).to eq(true)
    end
    
    it "should throttle or captcha or something to prevent abuse"

    describe "device classification on registration" do
      def device_for_create_response
        json = JSON.parse(response.body)
        u = User.find_by_path(json['user']['id'])
        Device.find_by!(:user_id => u.id, :device_key => 'default', :developer_key_id => 0)
      end

      it "sets app when X-INSTALLED-LINGOLINQ is true" do
        request.headers['X-INSTALLED-LINGOLINQ'] = 'true'
        post :create, params: {:user => adult_birth_params('name' => 'reg_hdr_app')}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['app']).to eq(true)
        expect(d.settings['browser']).to eq(nil)
      end

      it "sets browser when X-INSTALLED-LINGOLINQ is false" do
        request.headers['X-INSTALLED-LINGOLINQ'] = 'false'
        post :create, params: {:user => adult_birth_params('name' => 'reg_hdr_browser')}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['browser']).to eq(true)
        expect(d.settings['app']).to eq(nil)
      end

      it "sets app when installed_app param is true and header is absent" do
        post :create, params: {:user => adult_birth_params('name' => 'reg_param_app'), :installed_app => 'true'}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['app']).to eq(true)
        expect(d.settings['browser']).to eq(nil)
      end

      it "treats header false as authoritative when it conflicts with installed_app param" do
        request.headers['X-INSTALLED-LINGOLINQ'] = 'false'
        post :create, params: {:user => adult_birth_params('name' => 'reg_hdr_wins'), :installed_app => 'true'}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['browser']).to eq(true)
        expect(d.settings['app']).to eq(nil)
      end

      it "matches session-style resolution when header is true (param ignored)" do
        request.headers['X-INSTALLED-LINGOLINQ'] = 'true'
        post :create, params: {:user => adult_birth_params('name' => 'reg_hdr_over_param'), :installed_app => 'false'}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['app']).to eq(true)
        expect(d.settings['browser']).to eq(nil)
      end

      it "sets browser when installed_app param is false and header is absent" do
        post :create, params: {:user => adult_birth_params('name' => 'reg_param_browser'), :installed_app => 'false'}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['browser']).to eq(true)
        expect(d.settings['app']).to eq(nil)
      end

      it "ignores non-canonical header and uses installed_app param for app" do
        request.headers['X-INSTALLED-LINGOLINQ'] = 'yes'
        post :create, params: {:user => adult_birth_params('name' => 'reg_garbage_app'), :installed_app => 'true'}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['app']).to eq(true)
        expect(d.settings['browser']).to eq(nil)
      end

      it "ignores non-canonical header and uses installed_app param for browser" do
        request.headers['X-INSTALLED-LINGOLINQ'] = '1'
        post :create, params: {:user => adult_birth_params('name' => 'reg_garbage_browser'), :installed_app => 'false'}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['browser']).to eq(true)
        expect(d.settings['app']).to eq(nil)
      end

      it "clears stale app flag on browser registration" do
        request.headers['X-INSTALLED-LINGOLINQ'] = 'false'
        allow(Device).to receive(:find_or_create_by).and_wrap_original do |method, *args, **kwargs, &block|
          d = method.call(*args, **kwargs, &block)
          d.settings ||= {}
          d.settings['app'] = true
          d.save! if d.persisted?
          d
        end
        post :create, params: {:user => adult_birth_params('name' => 'stale_app_cleared_reg')}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['app']).to eq(nil)
        expect(d.settings['browser']).to eq(true)
      end

      it "clears stale browser flag on app registration" do
        request.headers['X-INSTALLED-LINGOLINQ'] = 'true'
        allow(Device).to receive(:find_or_create_by).and_wrap_original do |method, *args, **kwargs, &block|
          d = method.call(*args, **kwargs, &block)
          d.settings ||= {}
          d.settings['browser'] = true
          d.save! if d.persisted?
          d
        end
        post :create, params: {:user => adult_birth_params('name' => 'stale_browser_cleared_reg')}
        expect(response).to be_successful
        d = device_for_create_response
        expect(d.settings['browser']).to eq(nil)
        expect(d.settings['app']).to eq(true)
      end
    end
  end
  
  describe "replace_board" do
    it "should require api token" do
      post :replace_board, params: {:user_id => 1, :old_board_id => 1, :new_board_id => 2}
      assert_missing_token
    end
    
    it "should return a progress object" do
      token_user
      b1 = Board.create(:user => @user)
      b2 = Board.create(:user => @user)
      post :replace_board, params: {:user_id => @user.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).not_to eq(nil)
    end
    
    it "should require permissions for the user, old and new boards" do
      u = User.create
      token_user
      b1 = Board.create(:user => u)
      b2 = Board.create(:user => u)
      post :replace_board, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized
      
      b1.user = @user
      b1.save
      post :replace_board, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized

      b2.user = @user
      b2.save
      post :replace_board, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized
      
      post :replace_board, params: {:user_id => @user.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      expect(response).to be_successful
      
      User.link_supervisor_to_user(@user, u, nil, true)
      post :replace_board, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized

      b1.user = u
      b1.save
      post :replace_board, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized

      b2.user = u
      b2.save
      post :replace_board, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      expect(response).to be_successful
    end
  end
  
  describe "copy_board_links" do
    it "should require api token" do
      post :copy_board_links, params: {:user_id => 1, :old_board_id => 1, :new_board_id => 2}
      assert_missing_token
    end
    
    it "should return a progress object" do
      token_user
      b1 = Board.create(:user => @user)
      b2 = Board.create(:user => @user)
      post :copy_board_links, params: {:user_id => @user.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).not_to eq(nil)
    end
    
    it "should require permissions for the user, old and new boards" do
      u = User.create
      token_user
      b1 = Board.create(:user => u)
      b2 = Board.create(:user => u)
      post :copy_board_links, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized
      
      b1.user = @user
      b1.save
      post :copy_board_links, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized

      b2.user = @user
      b2.save
      post :copy_board_links, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized
      
      post :copy_board_links, params: {:user_id => @user.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      expect(response).to be_successful
      
      User.link_supervisor_to_user(@user, u, nil, true)
      post :copy_board_links, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized

      b1.user = u
      b1.save
      post :copy_board_links, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      assert_unauthorized

      b2.user = u
      b2.save
      post :copy_board_links, params: {:user_id => u.global_id, :old_board_id => b1.global_id, :new_board_id => b2.global_id, :access_token => @device.tokens[0], :check_token => true}
      expect(response).to be_successful
    end
    
    it "should set vocabulary_owner_id for protected boards" do
      u = User.create
      token_user
      User.link_supervisor_to_user(@user, u, nil, true)

      b1a = Board.create(:user => @user.reload)
      b1a.settings['protected'] = {'vocabulary' => true}

      b1a.save
      b1b = Board.create(user: @user)
      b1b.settings['protected'] = {'vocabulary' => true}
      b1b.save

      
      b1a.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b1b.global_id}}]
      b1a.settings['grid'] = {'rows' => 1, 'columns' => 3, 'order' => [['1', nil, nil]]}
      b1a.instance_variable_set('@buttons_changed', true)
      b1a.save
      Worker.process_queues
      Worker.process_queues
      b1a.reload.track_downstream_boards!
      expect(b1a.reload.settings['downstream_board_ids']).to eq([b1b.global_id])
      b2a = Board.create(:user => u)
      b2a.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b1b.global_id}}]
      b2a.settings['grid'] = {'rows' => 1, 'columns' => 3, 'order' => [['1', nil, nil]]}
      b2a.instance_variable_set('@buttons_changed', true)
      b2a.save
      Worker.process_queues
      Worker.process_queues
      b2a.reload.track_downstream_boards!
      expect(b2a.reload.settings['downstream_board_ids']).to eq([b1b.global_id])

      expect(b1a.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b1b.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b2a.reload.settings['protected']).to eq(nil)
      
      post :copy_board_links, params: {:user_id => u.global_id, :old_board_id => b1a.global_id, :new_board_id => b2a.global_id, :ids_to_copy => []}
      expect(response).to be_successful      
      json = JSON.parse(response.body)
      expect(json['progress']['id']).not_to eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      Progress.perform_action(progress.id)
      Worker.process_queues
      Worker.process_queues
      expect(b1a.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b1b.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b2a.reload.settings['protected']).to eq(nil)
      b2a.reload
      expect(b2a.reload.settings['downstream_board_ids'].length).to eq(1)
      b2b = Board.find_by_path(b2a.settings['downstream_board_ids'][0])
      expect(b2b.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b2b.parent_board).to eq(b1b)
    end

    it "should assign new protected vocabulary owner if specified" do
      u = User.create
      token_user
      User.link_supervisor_to_user(@user, u, nil, true)

      b1a = Board.create(:user => @user.reload)
      b1a.settings['protected'] = {'vocabulary' => true}

      b1a.save
      b1b = Board.create(user: @user)
      b1b.settings['protected'] = {'vocabulary' => true}
      b1b.save

      
      b1a.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b1b.global_id}}]
      b1a.settings['grid'] = {'rows' => 1, 'columns' => 3, 'order' => [['1', nil, nil]]}
      b1a.instance_variable_set('@buttons_changed', true)
      b1a.save
      Worker.process_queues
      Worker.process_queues
      expect(b1a.reload.settings['downstream_board_ids']).to eq([b1b.global_id])
      b2a = Board.create(:user => u)
      b2a.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b1b.global_id}}]
      b2a.settings['grid'] = {'rows' => 1, 'columns' => 3, 'order' => [['1', nil, nil]]}
      b2a.instance_variable_set('@buttons_changed', true)
      b2a.save
      Worker.process_queues
      Worker.process_queues
      b2a.reload.track_downstream_boards!
      expect(b2a.reload.settings['downstream_board_ids']).to eq([b1b.global_id])

      expect(b1a.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b1b.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b2a.reload.settings['protected']).to eq(nil)
      
      post :copy_board_links, params: {:user_id => u.global_id, :old_board_id => b1a.global_id, :new_board_id => b2a.global_id, :ids_to_copy => [], :new_owner => true}
      expect(response).to be_successful      
      json = JSON.parse(response.body)
      expect(json['progress']['id']).not_to eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      Progress.perform_action(progress.id)
      Worker.process_queues
      Worker.process_queues
      expect(b1a.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b1b.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b2a.reload.settings['protected']).to eq(nil)
      b2a.reload
      expect(b2a.reload.settings['downstream_board_ids'].length).to eq(1)
      b2b = Board.find_by_path(b2a.settings['downstream_board_ids'][0])
      expect(b2b.reload.settings['protected']['vocabulary_owner_id']).to eq(u.global_id)
      expect(b2b.reload.settings['protected']['sub_owner']).to eq(true)
    end

    it "should not allow new_owner if already a sub_owner" do
      u = User.create
      token_user
      User.link_supervisor_to_user(@user, u, nil, true)

      b1a = Board.create(:user => @user.reload)
      b1a.settings['protected'] = {'vocabulary' => true}

      b1a.save
      b1b = Board.create(user: @user)
      b1b.settings['protected'] = {'vocabulary' => true, 'sub_owner' => true}
      b1b.save

      
      b1a.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b1b.global_id}}]
      b1a.instance_variable_set('@buttons_changed', true)
      b1a.save
      Worker.process_queues
      Worker.process_queues
      b1a.reload.track_downstream_boards!
      expect(b1a.reload.settings['downstream_board_ids']).to eq([b1b.global_id])
      b2a = Board.create(:user => u)
      b2a.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b1b.global_id}}]
      b2a.instance_variable_set('@buttons_changed', true)
      b2a.save
      Worker.process_queues
      Worker.process_queues
      b2a.reload.track_downstream_boards!
      expect(b2a.reload.settings['downstream_board_ids']).to eq([b1b.global_id])

      expect(b1a.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b1b.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b2a.reload.settings['protected']).to eq(nil)
      
      post :copy_board_links, params: {:user_id => u.global_id, :old_board_id => b1a.global_id, :new_board_id => b2a.global_id, :ids_to_copy => [], :new_owner => true}
      expect(response).to be_successful      
      json = JSON.parse(response.body)
      expect(json['progress']['id']).not_to eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      Progress.perform_action(progress.id)
      Worker.process_queues
      Worker.process_queues
      expect(b1a.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b1b.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b2a.reload.settings['protected']).to eq(nil)
      b2a.reload
      expect(b2a.reload.settings['downstream_board_ids'].length).to eq(1)
      b2b = Board.find_by_path(b2a.settings['downstream_board_ids'][0])
      expect(b2b.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b2b.reload.settings['protected']['sub_owner']).to eq(true)
    end

    # TODO: when a board is copied with a new_owner, it should be marked
    # so that even though it can be copied to other people, those copies
    # can't be copies with new_owner

    it "should not assign new protected vocabulary owner if specified but not authorized" do
      u = User.create
      u2 = User.create
      token_user

      b1a = Board.create(:user => @user.reload, public: true)
      b1a.settings['protected'] = {'vocabulary' => true, 'vocabulary_owner_id' => @user.global_id}
      b1a.save

      b1b = Board.create(user: u, public: true)
      b1b.settings['protected'] = {'vocabulary' => true, 'vocabulary_owner_id' => u.global_id}
      b1b.save
      
      b1a.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b1b.global_id}}]
      b1a.instance_variable_set('@buttons_changed', true)
      b1a.save
      Worker.process_queues
      Worker.process_queues
      expect(b1a.reload.settings['downstream_board_ids']).to eq([b1b.global_id])
      b2a = Board.create(:user => @user)
      b2a.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b1b.global_id}}]
      b2a.instance_variable_set('@buttons_changed', true)
      b2a.save
      Worker.process_queues
      Worker.process_queues
      b2a.reload.track_downstream_boards!
      expect(b2a.reload.settings['downstream_board_ids']).to eq([b1b.global_id])

      expect(b1a.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b1b.reload.settings['protected']['vocabulary_owner_id']).to eq(u.global_id)
      expect(b2a.reload.settings['protected']).to eq(nil)
      
      post :copy_board_links, params: {:user_id => @user.global_id, :old_board_id => b1a.global_id, :new_board_id => b2a.global_id, :ids_to_copy => [], :new_owner => true}
      expect(response).to be_successful      
      json = JSON.parse(response.body)
      expect(json['progress']['id']).not_to eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      Progress.perform_action(progress.id)
      Worker.process_queues
      Worker.process_queues
      b2a.reload.track_downstream_boards!
      expect(b1a.reload.settings['protected']['vocabulary_owner_id']).to eq(@user.global_id)
      expect(b1b.reload.settings['protected']['vocabulary_owner_id']).to eq(u.global_id)
      expect(b2a.reload.settings['protected']).to eq(nil)
      expect(b2a.reload.settings['downstream_board_ids'].length).to eq(1)
      expect(b2a.reload.settings['downstream_board_ids']).to eq([b1b.global_id])
    end
  end
  
  describe "hide_device" do
    it "should require api token" do
      delete :hide_device, params: {:user_id => 1, :device_id => 1}
      assert_missing_token
    end
    
    it "should require permission for the user" do
      token_user
      u = User.create
      delete :hide_device, params: {:user_id => u.user_name, :device_id => 1}
      assert_unauthorized
    end
    
    it "should only allow hiding devices for the specified user" do
      token_user
      u2 = User.create
      d = Device.create(:user => u2)
      delete :hide_device, params: {:user_id => @user.user_name, :device_id => d.global_id}
      expect(response.successful?).to eq(false)
      expect(JSON.parse(response.body)['error']).to eq('matching device not found')
    end
    
    it "should successfully hide the device" do
      token_user
      d = Device.create(:user => @user)
      delete :hide_device, params: {:user_id => @user.user_name, :device_id => d.global_id}
      expect(response.successful?).to eq(true)
      expect(JSON.parse(response.body)['hidden']).to eq(true)
    end

    it "should sign out the removed device and no other" do
      token_user
      d = Device.create(:user => @user, :developer_key_id => 0, :device_key => 'tablet')
      d.generate_token!(true)
      d.generate_token!(true)
      tokens = d.settings['keys'].map{|k| k['value'] }
      expect(tokens.length).to eq(2)
      # Checked first, so the answer is in the token cache
      tokens.each{|t| expect(Device.check_token(t, nil)[:user]).to eq(@user) }

      delete :hide_device, params: {:user_id => @user.user_name, :device_id => d.global_id}
      expect(response.successful?).to eq(true)

      tokens.each do |t|
        expect(Device.check_token(t, nil)[:user]).to eq(nil)
        expect(RedisInit.permissions.get("revoked_token/#{t}")).to eq('true')
      end
      expect(Device.find(d.id).settings['keys']).to eq([])
      expect(Device.check_token(@device.tokens[0], nil)[:user]).to eq(@user)
    end

    it "should list a removed device again once someone signs in on it" do
      token_user
      listed = -> { JsonApi::User.build_json(@user.reload, permissions: @user)['devices'].map{|h| h['id'] } }
      d = Device.create(:user => @user, :developer_key_id => 0, :device_key => 'tablet')
      d.generate_token!(true)
      delete :hide_device, params: {:user_id => @user.user_name, :device_id => d.global_id}
      expect(listed.call).to eq([@device.global_id])

      Device.find(d.id).generate_token!(true)
      expect(listed.call.sort).to eq([@device.global_id, d.global_id].sort)

      delete :hide_device, params: {:user_id => @user.user_name, :device_id => d.global_id}
      expect(listed.call).to eq([@device.global_id])
    end
  end
  
  describe "rename_device" do
    it "should require api token" do
      put :rename_device, params: {:user_id => 1, :device_id => 1, :device => {:name => 'fred'}}
      assert_missing_token
    end
    
    it "should require permission for the user" do
      token_user
      u = User.create
      put :rename_device, params: {:user_id => u.user_name, :device_id => 1, :device => {:name => 'fred'}}
      assert_unauthorized
    end
    
    it "should only allow hiding devices for the specified user" do
      token_user
      u2 = User.create
      d = Device.create(:user => u2)
      put :rename_device, params: {:user_id => @user.user_name, :device_id => d.global_id, :device => {:name => 'fred'}}
      expect(response.successful?).to eq(false)
      expect(JSON.parse(response.body)['error']).to eq('matching device not found')
    end
    
    it "should successfully hide the device" do
      token_user
      d = Device.create(:user => @user)
      put :rename_device, params: {:user_id => @user.user_name, :device_id => d.global_id, :device => {:name => 'fred'}}
      expect(response.successful?).to eq(true)
      expect(JSON.parse(response.body)['name']).to eq('fred')
    end
  end
  
  describe "confirm_registration" do
    it "should not require api token" do
      post :confirm_registration, params: {:user_id => 1, :code => 'asdf'}
      expect(response).to be_successful
    end
    
    it "should not error on invalid parameters" do
      post :confirm_registration, params: {:user_id => 1, :code => 'asdf'}
      expect(response).to be_successful
      expect(response.body).to eq({confirmed: false}.to_json)
    end
    
    it "should return whether registration was ever confirmed or not" do
      u = User.create
      post :confirm_registration, params: {:user_id => u.global_id, :code => u.registration_code}
      expect(response).to be_successful
      expect(response.body).to eq({confirmed: true}.to_json)

      post :confirm_registration, params: {:user_id => u.global_id, :code => u.registration_code}
      expect(response).to be_successful
      expect(response.body).to eq({confirmed: true}.to_json)

      post :confirm_registration, params: {:user_id => u.global_id, :code => "abc"}
      expect(response).to be_successful
      expect(response.body).to eq({confirmed: true}.to_json)
    end
  end

  describe "forgot_password" do
    it "should not require api token" do
      u = User.create(:settings => {'email' => 'bob@example.com'})
      post :forgot_password, params: {:key => u.user_name}
      expect(response).to be_successful
    end
    
    it "should not email a throttled user but should still return a uniform response" do
      u = User.create
      10.times{|i| u.generate_password_reset }
      u.save
      expect(UserMailer).not_to receive(:schedule_delivery)
      post :forgot_password, params: {:key => u.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'email_sent' => true})
    end

    it "should not email for an unknown username but should still return a uniform response" do
      expect(UserMailer).not_to receive(:schedule_delivery)
      post :forgot_password, params: {:key => 'shoelace'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'email_sent' => true})
    end

    it "should not leak account existence (identical response for real and bogus keys)" do
      u = User.create(:settings => {'email' => 'bob@example.com'})
      post :forgot_password, params: {:key => u.user_name}
      real = JSON.parse(response.body)
      real_status = response.status
      post :forgot_password, params: {:key => 'definitely-not-a-user'}
      bogus = JSON.parse(response.body)
      expect(response.status).to eq(real_status)
      expect(bogus).to eq(real)
      expect(real).to eq({'email_sent' => true})
    end

    it "should schedule a message delivery when non-throttled user is found" do
      u = User.create(:settings => {'email' => 'bob@example.com'})
      expect(UserMailer).to receive(:schedule_delivery)
      post :forgot_password, params: {:key => u.user_name}
      expect(response).to be_successful
    end

    it "should return a success message when no users found but an email address provided" do
      post :forgot_password, params: {:key => 'shoelace@example.com'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['email_sent']).to eq(true)
    end

    it "should schedule a message delivery when no user found by an email address provided" do
      expect(UserMailer).to receive(:schedule_delivery).with(:login_no_user, 'shoelace@example.com')
      post :forgot_password, params: {:key => 'shoelace@example.com'}
      expect(response).to be_successful
    end

    it "should not email disabled accounts but should still return a uniform response" do
      u = User.create(:settings => {'email' => 'bob@example.com', 'email_disabled' => true})
      expect(UserMailer).not_to receive(:schedule_delivery)
      post :forgot_password, params: {:key => u.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'email_sent' => true})
    end

    it "should email a user whose address was disabled by a bounce, with the uniform response" do
      u = User.create(:settings => {'email' => 'bob@example.com', 'email_disabled' => true, 'email_disabled_reason' => 'bounce'})
      expect(UserMailer).to receive(:schedule_delivery).with(:forgot_password, [u.global_id])
      post :forgot_password, params: {:key => u.user_name}
      expect(response).to be_successful
      expect(JSON.parse(response.body)).to eq({'email_sent' => true})
    end

    it "should email bounce-disabled users found by email address, but not users disabled for another reason" do
      bounced = User.create(:settings => {'email' => 'bob@example.com', 'email_disabled' => true, 'email_disabled_reason' => 'bounce'})
      User.create(:settings => {'email' => 'bob@example.com', 'email_disabled' => true, 'email_disabled_reason' => 'demo'})
      expect(UserMailer).to receive(:schedule_delivery).with(:forgot_password, [bounced.global_id])
      post :forgot_password, params: {:key => 'bob@example.com'}
      expect(JSON.parse(response.body)).to eq({'email_sent' => true})
    end

    it "should email all matching users for the given email address" do
      u = User.create(:settings => {'email' => 'bob@example.com'})
      u2 = User.create(:settings => {'email' => 'bob@example.com'})
      expect(UserMailer).to receive(:schedule_delivery) do |template, ids|
        expect(template).to eq(:forgot_password)
        expect(ids.sort).to eq([u.global_id, u2.global_id].sort)
      end
      post :forgot_password, params: {:key => 'bob@example.com'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'email_sent' => true})
    end

    it "should still email non-throttled users when some accounts are throttled" do
      u = User.create(:settings => {'email' => 'bob@example.com'})
      u2 = User.create(:settings => {'email' => 'bob@example.com'})
      10.times{|i| u.generate_password_reset }
      u.save
      expect(UserMailer).to receive(:schedule_delivery) do |template, ids|
        expect(template).to eq(:forgot_password)
        expect(ids).to eq([u2.global_id])
      end
      post :forgot_password, params: {:key => 'bob@example.com'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'email_sent' => true})
    end

    describe "reset link host" do
      # DEFAULT_HOST must differ from the request's own host (test.host), or a
      # link built from either would pass and the assertions would prove nothing.
      around(:each) do |example|
        prior = ENV['DEFAULT_HOST']
        ENV['DEFAULT_HOST'] = 'links.lingolinq.test'
        example.run
      ensure
        ENV['DEFAULT_HOST'] = prior
      end

      def delivered_reset_text
        Worker.process_queues
        mail = ActionMailer::Base.deliveries.last
        expect(mail).not_to eq(nil)
        mail.parts.map(&:decoded).join("\n")
      end

      it "should not build the reset link from a forwarded host the request supplied" do
        u = User.create(:settings => {'email' => 'bob@example.com'})
        request.headers['X-Forwarded-Host'] = 'attacker.example'
        post :forgot_password, params: {:key => u.user_name}
        expect(response).to be_successful
        text = delivered_reset_text
        expect(text).not_to include('attacker.example')
        expect(text).to include("://links.lingolinq.test/#{u.user_name}/password_reset/")
      end

      it "should not build the reset link from a Host header the request supplied" do
        u = User.create(:settings => {'email' => 'bob@example.com'})
        request.host = 'attacker.example'
        post :forgot_password, params: {:key => u.user_name}
        expect(response).to be_successful
        text = delivered_reset_text
        expect(text).not_to include('attacker.example')
        expect(text).to include("://links.lingolinq.test/#{u.user_name}/password_reset/")
      end

      it "should not build the reset link from a host restored from a queued job" do
        u = User.create(:settings => {'email' => 'bob@example.com'})
        # A job queued before the fix carries the raw host it was queued with.
        JsonApi::Json.class_variable_get(:@@running_hosts)[Worker.thread_id] = {'timestamp' => Time.now.to_i, 'host' => 'https://attacker.example'}
        u.generate_password_reset
        UserMailer.schedule_delivery(:forgot_password, [u.global_id])
        JsonApi::Json.set_host('https://links.lingolinq.test')
        text = delivered_reset_text
        expect(text).not_to include('attacker.example')
        expect(text).to include("://links.lingolinq.test/#{u.user_name}/password_reset/")
      end

      it "should keep the request's host when it is a known host" do
        u = User.create(:settings => {'email' => 'bob@example.com'})
        request.host = 'app.lingolinq.com'
        post :forgot_password, params: {:key => u.user_name}
        expect(response).to be_successful
        expect(delivered_reset_text).to include("://app.lingolinq.com/#{u.user_name}/password_reset/")
      end
    end
  end

  describe 'resend_parental_consent' do
    before do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
    end

    it 'does not require an API access token and queues parental consent email' do
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_resend_kid',
        'name' => 'COPPA Resend Kid',
        'email' => 'child_resend@example.com',
        'password' => 'seashell',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_resend@example.com'
      }, {:pending => true})
      expect(u).to be_persisted
      expect(u.coppa_parental_consent_pending?).to eq(true)
      RedisInit.default.del("parental_consent_resend:#{u.global_id}")
      expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, u.global_id).once
      post :resend_parental_consent, params: {
        :client_id => 'browser',
        :client_secret => token,
        :username => 'coppa_resend_kid',
        :password => 'seashell'
      }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sent']).to eq(true)
    end

    it 'returns 400 for invalid password' do
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_resend_badpw',
        'name' => 'COPPA Bad PW',
        'email' => 'child_badpw@example.com',
        'password' => 'seashell',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_badpw@example.com'
      }, {:pending => true})
      RedisInit.default.del("parental_consent_resend:#{u.global_id}")
      post :resend_parental_consent, params: {
        :client_id => 'browser',
        :client_secret => token,
        :username => 'coppa_resend_badpw',
        :password => 'notthepassword'
      }
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid authentication attempt')
    end

    it 'returns 400 when parental consent is not pending' do
      token = GoSecure.browser_token
      u = User.new(:user_name => 'coppa_resend_adult')
      u.generate_password('seashell')
      u.save!
      RedisInit.default.del("parental_consent_resend:#{u.global_id}")
      post :resend_parental_consent, params: {
        :client_id => 'browser',
        :client_secret => token,
        :username => 'coppa_resend_adult',
        :password => 'seashell'
      }
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid authentication attempt')
    end

    it 'returns 429 with retry_after_seconds when throttled' do
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_resend_throttle',
        'name' => 'COPPA Throttle',
        'email' => 'child_throttle@example.com',
        'password' => 'seashell',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_throttle@example.com'
      }, {:pending => true})
      RedisInit.default.del("parental_consent_resend:#{u.global_id}")
      expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, u.global_id).once
      post :resend_parental_consent, params: {
        :client_id => 'browser',
        :client_secret => token,
        :username => 'coppa_resend_throttle',
        :password => 'seashell'
      }
      expect(response).to be_successful
      expect(UserMailer).not_to receive(:schedule_delivery)
      post :resend_parental_consent, params: {
        :client_id => 'browser',
        :client_secret => token,
        :username => 'coppa_resend_throttle',
        :password => 'seashell'
      }
      expect(response.status).to eq(429)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('parental_consent_resend_throttled')
      expect(json['retry_after_seconds'].to_i).to be > 0
    end

    it 'returns 400 when COPPA consent flow is disabled' do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(false)
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_resend_disabled',
        'name' => 'COPPA Disabled',
        'email' => 'child_dis@example.com',
        'password' => 'seashell',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_dis@example.com'
      }, {:pending => true})
      RedisInit.default.del("parental_consent_resend:#{u.global_id}")
      post :resend_parental_consent, params: {
        :client_id => 'browser',
        :client_secret => token,
        :username => 'coppa_resend_disabled',
        :password => 'seashell'
      }
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid authentication attempt')
    end

    it 'returns 400 for invalid browser token' do
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_resend_badtok',
        'name' => 'COPPA Bad Token',
        'email' => 'child_badtok@example.com',
        'password' => 'seashell',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'parent_badtok@example.com'
      }, {:pending => true})
      RedisInit.default.del("parental_consent_resend:#{u.global_id}")
      post :resend_parental_consent, params: {
        :client_id => 'browser',
        :client_secret => 'not-a-browser-token',
        :username => 'coppa_resend_badtok',
        :password => 'seashell'
      }
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid authentication attempt')
    end

    it 'returns coppa_parent_email_required when pending without parent email' do
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_resend_needemail',
        'name' => 'COPPA Need Email',
        'email' => 'child_needemail@example.com',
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
      post :resend_parental_consent, params: {
        :client_id => 'browser',
        :client_secret => token,
        :username => 'coppa_resend_needemail',
        :password => 'seashell'
      }
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['coppa_parent_email_required']).to eq(true)
    end
  end

  describe 'submit_parental_consent_email' do
    before do
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
    end
    after(:each) { AuditEvent.delete_all }

    it 'stamps parent email and queues consent mail without issuing a session' do
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_submit_kid',
        'name' => 'COPPA Submit Kid',
        'email' => 'child_submit@example.com',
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
      expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, u.global_id).once
      post :submit_parental_consent_email, params: {
        :client_id => 'browser',
        :client_secret => token,
        :username => 'coppa_submit_kid',
        :password => 'seashell',
        :parent_consent_email => 'guardian_submit@example.com'
      }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sent']).to eq(true)
      expect(json['coppa_parental_consent_pending']).to eq(true)
      u.reload
      expect(u.coppa_needs_parent_email?).to eq(false)
      expect(u.settings['coppa']['parent_email']).to eq('guardian_submit@example.com')
    end

    it 'rejects parent email matching the account email' do
      token = GoSecure.browser_token
      u = User.process_new({
        'user_name' => 'coppa_submit_same',
        'name' => 'COPPA Submit Same',
        'email' => 'child_submit_same@example.com',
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
      post :submit_parental_consent_email, params: {
        :client_id => 'browser',
        :client_secret => token,
        :username => 'coppa_submit_same',
        :password => 'seashell',
        :parent_consent_email => 'child_submit_same@example.com'
      }
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['invalid_parent_consent_email']).to eq(true)
    end
  end

  describe "password_reset" do
    it "should not require api token" do
      post :password_reset, params: {:user_id => 1, :code => 'abc'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['valid']).to eq(false)
    end
    
    it "should throttle to prevent brute force attacks"
    
    it "should return whether the code is valid" do
      post :password_reset, params: {:user_id => 1, :code => 'abc'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['valid']).to eq(false)
    end
    
    it "should return a reset token on valid code exchange" do
      u = User.create
      u.generate_password_reset
      post :password_reset, params: {:user_id => u.global_id, :code => u.password_reset_code}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['valid']).to eq(true)
      expect(json['reset_token']).not_to eq(nil)
      expect(u.reload.valid_reset_token?(json['reset_token'])).to eq(true)
    end
  end
  
  describe "flush_logs" do
    it "should require api token" do
      post :flush_logs, params: {:user_id => 1}
      assert_missing_token
    end
    
    it "should require delete permission" do
      token_user
      @user2 = User.create
      User.link_supervisor_to_user(@user, @user2, nil, true)
      expect(@user.supervisor_for?(@user2)).to eq(true)
      post :flush_logs, params: {:user_id => @user2.global_id}
      assert_unauthorized
    end
    
    it "should error if user_name is not provided correctly" do
      token_user
      post :flush_logs, params: {:user_id => @user.global_id, :confirm_user_id => @user.global_id}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['flushed']).to eq("false")
    end
    
    it "should error if confirm_user_id is not provided correctly" do
      token_user
      post :flush_logs, params: {:user_id => @user.global_id, :user_name => @user.user_name, :confirm_user_id => 'asdf'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['flushed']).to eq("false")
    end
    
    it "should return a progress object" do
      token_user
      post :flush_logs, params: {:user_id => @user.global_id, :confirm_user_id => @user.global_id, :user_name => @user.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(progress.settings['class']).to eq('Flusher')
      expect(progress.settings['method']).to eq('flush_user_logs')
      expect(progress.settings['arguments']).to eq([@user.global_id, @user.user_name])
    end

    it "should log an audit event when scheduling a log flush" do
      token_user
      AuditEvent.delete_all
      post :flush_logs, params: {:user_id => @user.global_id, :confirm_user_id => @user.global_id, :user_name => @user.user_name}
      expect(response).to be_successful
      ev = AuditEvent.all.to_a.find { |e| e.data['type'] == 'user_logs_flush_scheduled' }
      expect(ev).to_not eq(nil)
      expect(ev.user_key).to eq(@user.global_id)
      expect(ev.data['user_id']).to eq(@user.global_id)
    end
  end

  describe "flush_user" do
    it "should require api token" do
      post :flush_user, params: {:user_id => 1}
      assert_missing_token
    end
    
    it "should require delete permission" do
      token_user
      @user2 = User.create
      User.link_supervisor_to_user(@user, @user2, nil, true)
      expect(@user.supervisor_for?(@user2)).to eq(true)
      post :flush_user, params: {:user_id => @user2.global_id}
      assert_unauthorized
    end
    
    it "should error if user_name is not provided correctly" do
      token_user
      post :flush_user, params: {:user_id => @user.global_id}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['flushed']).to eq("false")
    end
    
    it "should return a result object" do
      token_user
      post :flush_user, params: {:user_id => @user.global_id, :confirm_user_id => @user.global_id, :user_name => @user.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'flushed' => 'pending'})
    end

    it "should cancel all subscriptions" do
      token_user
      expect(Purchasing).to receive(:cancel_other_subscriptions).with(@user, 'all')
      post :flush_user, params: {:user_id => @user.global_id, :confirm_user_id => @user.global_id, :user_name => @user.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'flushed' => 'pending'})
    end

    it "should log an audit event when scheduling account deletion" do
      token_user
      AuditEvent.delete_all
      post :flush_user, params: {:user_id => @user.global_id, :confirm_user_id => @user.global_id, :user_name => @user.user_name}
      expect(response).to be_successful
      ev = AuditEvent.all.to_a.find { |e| e.data['type'] == 'user_deletion_scheduled' }
      expect(ev).to_not eq(nil)
      expect(ev.user_key).to eq(@user.global_id)
      expect(ev.data['user_id']).to eq(@user.global_id)
    end

    # Use of the account cancels only a deletion the inactivity sweep scheduled, not one the
    # user requested here.
    describe "after the deletion was requested" do
      include ActiveSupport::Testing::TimeHelpers

      it "still flushes the account when its token is used" do
        token_user
        post :flush_user, params: {:user_id => @user.global_id, :confirm_user_id => @user.global_id, :user_name => @user.user_name}
        expect(response).to be_successful
        User.where(id: @user.id).update_all(updated_at: Time.now)
        travel(37.hours) do
          Flusher.flush_deleted_users
          Worker.process_queues
        end
        expect(User.find_by(id: @user.id)).to eq(nil)
      end
    end
  end

  describe "daily_stats" do
    it "should require an api token" do
      get 'daily_stats', params: {:user_id => 'asdf'}
      assert_missing_token
    end
    
    it "should not be allowed in valet mode" do
      valet_token_user
      get 'daily_stats', params: {:user_id => @user.global_id}
      assert_unauthorized
    end

    it "should error on expected errors" do
      token_user
      expect(Stats).to receive(:daily_use).with(@user.global_id, {}).and_raise(Stats::StatsError, 'bacon')
      get 'daily_stats', params: {:user_id => @user.global_id}
      expect(response.code).to eq("400")
      json = JSON.parse(response.body)
      expect(json['error']).to eq('bacon')
    end
    
    it "should return a stats result" do
      token_user
      get 'daily_stats', params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['start_at']).not_to eq(nil)
      expect(json['end_at']).not_to eq(nil)
      expect(json['total_utterances']).to eq(0)
    end
    
    it "should use the provided date range" do
      token_user
      get 'daily_stats', params: {:user_id => @user.global_id, :start => '2014-01-01', :end => '2014-03-01'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['start_at']).to match('2014-01-01')
      expect(json['end_at']).to match('2014-03-01')
      expect(json['total_utterances']).to eq(0)
    end
    
    it "should error on too large a date range" do
      token_user
      get 'daily_stats', params: {:user_id => @user.global_id, :start => '2014-01-01', :end => '2014-10-01'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('time window cannot be greater than 6 months')
    end
    
    it "should not allow eval accounts to see too far back in history" do
      token_user
      @user.settings['subscription'] ||= {}
      @user.settings['subscription']['eval_account'] = true
      @user.save
      expect(@user.reload.eval_account?).to eq(true)
      get 'daily_stats', params: {:user_id => @user.global_id, :start => '2014-01-01', :end => '2014-03-01'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['start_at'][0, 10]).to be > 3.months.ago.to_date.iso8601
      expect(json['end_at'][0, 10]).to be > 3.months.ago.to_date.iso8601
      expect(json['total_utterances']).to eq(0)
    end
  end  

  describe "hourly_stats" do
    it "should require an api token" do
      get 'hourly_stats', params: {:user_id => 'asdf'}
      assert_missing_token
    end
    
    it "should error on expected errors" do
      token_user
      expect(Stats).to receive(:hourly_use).with(@user.global_id, {}).and_raise(Stats::StatsError, 'bacon')
      get 'hourly_stats', params: {:user_id => @user.global_id}
      expect(response.code).to eq("400")
      json = JSON.parse(response.body)
      expect(json['error']).to eq('bacon')
    end
    
    it "should return a stats result" do
      token_user
      get 'hourly_stats', params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['start_at']).not_to eq(nil)
      expect(json['end_at']).not_to eq(nil)
      expect(json['total_utterances']).to eq(0)
    end
  end
  
  describe "subscribe" do
    it "should require an api token" do
      post :subscribe, params: {:user_id => 'asdf'}
      assert_not_found('asdf')
    end

    it "should require edit permissions" do
      token_user
      u = User.create
      post :subscribe, params: {:user_id => u.global_id}
      assert_unauthorized
    end

    it "should schedule token processing" do
      token_user
      p = Progress.create
      expect(Progress).to receive(:schedule).with(@user, :process_subscription_token, {'code' => 'abc'}, 'monthly_6', nil, for_user: @user).and_return(p)
      post :subscribe, params: {:user_id => @user.global_id, :token => {'code' => 'abc'}, :type => 'monthly_6'}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
    end
    
    it "should allow redeeming a gift purchase" do
      token_user
      p = Progress.create
      expect(Progress).to receive(:schedule).with(@user, :redeem_gift_token, 'abc', for_user: @user).and_return(p)
      post :subscribe, params: {:user_id => @user.global_id, :token => {'code' => 'abc'}, :type => 'gift_code'}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
    end

    it "should process the redemption" do
      g = GiftPurchase.process_new({}, {
        'email' => 'bob@example.com',
        'seconds' => 3.years.to_i
      })
      token_user
      exp = @user.expires_at
      
      post :subscribe, params: {:user_id => @user.global_id, :token => {'code' => g.code}, :type => 'gift_code'}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
      id = json['progress']['id']
      
      Worker.process_queues
      progress = Progress.find_by_global_id(id)
      expect(progress.settings['state']).to eq('finished')

      @user.reload
      expect(@user.expires_at).to eq(exp + 3.years.to_i)
    end
    
    it "should let admins set a subscription to never_expires" do
      token_user
      u = User.create
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      
      post :subscribe, params: {:user_id => u.global_id, :type => 'never_expires'}
      expect(response).to be_successful
      
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
      Worker.process_queues
      expect(u.reload.never_expires?).to eq(true)
    end
    
    it "should let admins set a subscription to eval" do
      token_user
      u = User.create
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      
      post :subscribe, params: {:user_id => u.global_id, :type => 'eval'}
      expect(response).to be_successful
      
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
      Worker.process_queues
      expect(u.reload.settings['subscription']['plan_id']).to eq('eval_monthly_granted')
    end
    
    it "should let admins set a subscription to gift_code" do
      token_user
      u = User.create
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      
      post :subscribe, params: {:user_id => u.global_id, :type => 'gift_code', token: {'code' => 'asdf'}}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
    end

    it "should not let non-admins set a subscription to never_expires" do
      token_user
      post :subscribe, params: {:user_id => @user.global_id, :type => 'never_expires'}
      assert_unauthorized
    end
    
    it "should not let non-admins set a subscription to eval" do
      token_user
      post :subscribe, params: {:user_id => @user.global_id, :type => 'eval'}
      assert_unauthorized
    end
    
    it "should cancel any active subscription when admins set to free supporter" do
      token_user
      @user.update_subscription({
        'subscribe' => true,
        'plan_id' => 'monthly_6',
        'subscription_id' => 'asdf',
        'token_summary' => 'good_one'
      })
      expect(@user.full_premium?).to eq(true)

      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      
      post :subscribe, params: {:user_id => @user.global_id, :type => 'manual_supporter'}
      expect(response).to be_successful
      
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
      Worker.process_queues
      expect(@user.reload.settings['subscription']['plan_id']).to eq('slp_monthly_granted')
      expect(@user.full_premium?).to eq(false)
      expect(@user.grace_period?).to eq(false)
    end
   
    it "should let admins add a premium voice" do
      token_user
      u = User.create
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      
      post :subscribe, params: {:user_id => u.global_id, :type => 'add_voice'}
      expect(response).to be_successful
      
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
      Worker.process_queues
      expect(u.reload.settings['premium_voices']).to eq({'claimed' => [], 'allowed' => 1, 'extra' => 1})
    end
    
    it "should let admins add premium extras" do
      token_user
      u = User.create
      u.settings['extras_disabled'] = true
      u.save
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)

      expect(u.subscription_hash['extras_enabled']).to eq(nil)
      
      post :subscribe, params: {:user_id => u.global_id, :type => 'enable_extras'}
      expect(response).to be_successful
      
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
      Worker.process_queues
      expect(u.reload.subscription_hash['extras_enabled']).to eq(true)
    end

    it "should not let non-admins add a premium voice" do
      token_user
      u = User.create
      
      post :subscribe, params: {:user_id => u.global_id, :type => 'add_voice'}
      assert_unauthorized
      
      expect(u.reload.settings['premium_voices']).to eq(nil)
    end
    
    it "should require api token for gift_code requests" do
      g = GiftPurchase.process_new({}, {
        'email' => 'bob@example.com',
        'seconds' => 3.years.to_i
      })
      @user = User.create
      exp = @user.expires_at
      
      post :subscribe, params: {:user_id => @user.global_id, :token => {'code' => g.code}, :type => 'gift_code'}
      assert_missing_token
    end
    
    it "should require api token for override requests" do
      @user = User.create
      u = User.create
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      
      post :subscribe, params: {:user_id => u.global_id, :type => 'never_expires'}
      assert_missing_token
    end
    
    it "should allow updating a subscription with no api token, but a confirmation code" do
      @user = User.create
      p = Progress.create
      expect(Progress).to receive(:schedule).with(@user, :process_subscription_token, {'code' => 'abc'}, 'monthly_6', nil, for_user: nil).and_return(p)
      post :subscribe, params: {:user_id => @user.global_id, :confirmation => @user.registration_code, :token => {'code' => 'abc'}, :type => 'monthly_6'}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
    end
    
    it "should not allow updating a subscription with no api token and no confirmation code" do
      @user = User.create
      post :subscribe, params: {:user_id => @user.global_id, :confirmation => 'abc', :token => {'code' => 'abc'}, :type => 'monthly_6'}
      assert_missing_token
    end
  end
  
  describe "unsubscribe" do
    it "should require an api token" do
      delete :unsubscribe, params: {:user_id => 'asdf'}
      assert_missing_token
    end
    
    it "should require a valid user" do
      token_user
      delete :unsubscribe, params: {:user_id => 'asdf'}
      assert_not_found('asdf')
    end

    it "should require edit permissions" do
      token_user
      u = User.create
      delete :unsubscribe, params: {:user_id => u.global_id}
      assert_unauthorized
    end

    it "should schedule token processing" do
      token_user
      p = Progress.create
      expect(Progress).to receive(:schedule).with(@user, :process_subscription_token, 'token', 'unsubscribe', for_user: @user).and_return(p)
      delete :unsubscribe, params: {:user_id => @user.global_id}
      expect(response.successful?).to eq(true)
      json = JSON.parse(response.body)
      expect(json['progress']).not_to eq(nil)
    end
  end

  describe "verify_receipt" do
    it "should require an api token" do
      post :verify_receipt, params: {user_id: 'asdf'}
      assert_missing_token
    end

    it "should require a valid user" do
      token_user 
      post :verify_receipt, params: {user_id: 'asdf'}
      assert_not_found('asdf')
    end

    it "should require edit permissions" do
      token_user 
      u = User.create
      post :verify_receipt, params: {user_id: u.global_id}
      assert_unauthorized
    end

    it "should return a progress object" do
      token_user
      post :verify_receipt, params: {user_id: @user.global_id, receipt_data: {a: 1, b: 'asdf', c: true}}
      json = assert_success_json
      expect(json['progress']['id']).to_not eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(progress.settings['class']).to eq('User')
      expect(progress.settings['method']).to eq('verify_receipt')
      expect(progress.settings['id']).to eq(@user.id)
      expect(progress.settings['arguments']).to eq([{'a' => '1', 'b' => 'asdf', 'c' => 'true'}])
    end
  end

  describe "claim_voice" do
    it "should require api token" do
      post :claim_voice, params: {:user_id => '1_99999'}
      assert_missing_token
    end
    
    it "should error on not found" do
      token_user
      post :claim_voice, params: {:user_id => 'abcdef'}
      assert_not_found('abcdef')
    end
    
    it "should require edit permissions" do
      token_user
      u = User.create
      post :claim_voice, params: {:user_id => u.global_id}
      assert_unauthorized
    end
    
    it "should return an error if add_voice fails" do
      token_user

      @user.settings['premium_voices'] = {'allowed' => 0}
      @user.expires_at = 6.years.ago
      @user.save
      post :claim_voice, params: {:user_id => @user.global_id, :voice_id => 'acbdef'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('no more voices available')
    end
    
    it "should return success and add the voice if correct" do
      token_user
      @user.subscription_override('never_expires')
      post :claim_voice, params: {:user_id => @user.global_id, :voice_id => 'asdf'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'voice_added' => true, 'voice_id' => 'asdf'})
      @user.reload
      expect(@user.settings['premium_voices']['claimed']).to eq(['asdf'])
    end
    
    it "should generate a signed download url on success" do
      token_user
      @user.subscription_override('never_expires')
      expect(Uploader).to receive(:signed_download_url).with('asdf').and_return("asdfjkl")
      post :claim_voice, params: {:user_id => @user.global_id, :voice_id => 'asdf', :voice_url => 'asdf'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'voice_added' => true, 'voice_id' => 'asdf', 'download_url' => 'asdfjkl'})
    end
  end
  
  describe "rename" do
    it "should require api token" do
      post :rename, params: {:user_id => "1_1"}
      assert_missing_token
    end
    
    it "should error on not found" do
      token_user
      post :rename, params: {:user_id => "1_19999"}
      assert_not_found
    end

    it "should require admin permissions" do
      u = User.create
      token_user
      post :rename, params: {:user_id => u.global_id}
      assert_unauthorized
    end
    
    it "should rename the user" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)

      post :rename, params: {:user_id => @user.global_id, :old_key => @user.user_name, :new_key => "wilford"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'rename' => true, 'key' => "wilford"})
    end

    it "should require the correct old_key" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)

      post :rename, params: {:user_id => @user.global_id, :old_key => @user.user_name + "asdf", :new_key => "wilford"}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['error']).to eq('user rename failed')
    end

    it "should not fail on miscapitalization" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)

      expect(@user.reload.user_name).to_not eq('wilford')
      post :rename, params: {:user_id => @user.global_id, :old_key => @user.user_name.upcase, :new_key => "wilford"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'rename' => true, 'key' => "wilford"})
      expect(@user.reload.user_name).to eq('wilford')
    end


    it "should require a valid new_key" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)

      post :rename, params: {:user_id => @user.global_id, :old_key => @user.user_name}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      assert_unauthorized
    end

    it "should require a non-empty new_key" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)

      post :rename, params: {:user_id => @user.global_id, :old_key => @user.user_name, :new_key => ""}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      assert_unauthorized
    end

    it "should report if there was a new_key name collision" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)

      u2 = User.create
      post :rename, params: {:user_id => @user.global_id, :old_key => @user.user_name, :new_key => u2.user_name}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['error']).to eq('user rename failed')
      expect(json['collision']).to eq(true)
    end
  end

  describe "activate_button" do
    it "should not require an api token" do
      post :activate_button, params: {:user_id => 'asdf', :board_id => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require a valid user" do
      token_user
      post :activate_button, params: {:user_id => 'asdf', :board_id => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require an authorized user" do
      token_user
      u = User.create
      post :activate_button, params: {:user_id => u.global_id, :board_id => 'asdf'}
      assert_unauthorized
    end
    
    it "should require a valid board" do
      token_user
      post :activate_button, params: {:user_id => @user.global_id, :board_id => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require an authorized board" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      post :activate_button, params: {:user_id => @user.global_id, :board_id => b.global_id}
      assert_unauthorized
    end
    
    it "should require a valid button" do
      token_user
      b = Board.create(:user => @user)
      post :activate_button, params: {:user_id => @user.global_id, :board_id => b.global_id}
      assert_error('button not found')
    end
    
    it "should require an integration button" do
      token_user
      b = Board.create(:user => @user)
      b.settings['buttons'] = [{
        'id' => '1'
      }]
      b.save
      post :activate_button, params: {:user_id => @user.global_id, :board_id => b.global_id, :button_id => '1'}
      assert_error('button integration not configured')
    end
    
    it "should return a progress record" do
      token_user
      ui = UserIntegration.create(:user => @user)
      b = Board.create(:user => @user)
      b.settings['buttons'] = [{
        'id' => '1',
        'integration' => {'user_integration_id' => ui.global_id}
      }]
      b.save
      post :activate_button, params: {:user_id => @user.global_id, :board_id => b.global_id, :button_id => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).to_not eq(nil)
      id = json['progress']['id']
      progress = Progress.find_by_path(id)
      expect(progress.settings['arguments']).to eq(['button_action', {'user_id' => @user.global_id, 'immediate' => true, 'associated_user_id' => nil, 'button_id' => '1'}])
      expect(progress.settings['class']).to eq('Board')
      expect(progress.settings['method']).to eq('notify')
    end
    
    it "should attach an associated user if specified and authorized" do
      token_user
      ui = UserIntegration.create(:user => @user)
      b = Board.create(:user => @user)
      b.settings['buttons'] = [{
        'id' => '1',
        'integration' => {'user_integration_id' => ui.global_id}
      }]
      b.save
      post :activate_button, params: {:user_id => @user.global_id, :board_id => b.global_id, :button_id => '1', :associated_user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).to_not eq(nil)
      id = json['progress']['id']
      progress = Progress.find_by_path(id)
      expect(progress.settings['arguments']).to eq(['button_action', {'user_id' => @user.global_id, 'immediate' => true, 'associated_user_id' => @user.global_id, 'button_id' => '1'}])
      expect(progress.settings['class']).to eq('Board')
      expect(progress.settings['method']).to eq('notify')
    end
    
    it "should not attach an associated user if specified but not authorized" do
      token_user
      u = User.create
      ui = UserIntegration.create(:user => @user)
      b = Board.create(:user => @user)
      b.settings['buttons'] = [{
        'id' => '1',
        'integration' => {'user_integration_id' => ui.global_id}
      }]
      b.save
      post :activate_button, params: {:user_id => @user.global_id, :board_id => b.global_id, :button_id => '1', :associated_user_id => u.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).to_not eq(nil)
      id = json['progress']['id']
      progress = Progress.find_by_path(id)
      expect(progress.settings['arguments']).to eq(['button_action', {'user_id' => @user.global_id, 'immediate' => true, 'associated_user_id' => nil, 'button_id' => '1'}])
      expect(progress.settings['class']).to eq('Board')
      expect(progress.settings['method']).to eq('notify')
    end
  end
  
  describe 'GET supervisors' do
    it "should require a valid token" do
      get 'supervisors', params: {'user_id' => 'asdf'}
      assert_missing_token
    end
    
    it "should require a valid record" do
      token_user
      get 'supervisors', params: {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require authorization" do
      token_user
      u = User.create
      get 'supervisors', params: {'user_id' => u.global_id}
      assert_unauthorized
    end
    
    it "should return a paginated result" do
      token_user
      u = User.create
      User.link_supervisor_to_user(u, @user)
      get 'supervisors', params: {'user_id' => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['meta']['more']).to eq(false)
      expect(json['user'].length).to eq(1)
      expect(json['user'][0]['id']).to eq(u.global_id)
    end
  end
  
  describe 'GET supervisees' do
    it "should require a valid token" do
      get 'supervisees', params: {'user_id' => 'asdf'}
      assert_missing_token
    end
    
    it "should require a valid record" do
      token_user
      get 'supervisees', params: {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require authorization" do
      token_user
      u = User.create
      get 'supervisees', params: {'user_id' => u.global_id}
      assert_unauthorized
    end
    
    it "should return a paginated result" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      get 'supervisees', params: {'user_id' => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['meta']['more']).to eq(false)
      expect(json['user'].length).to eq(1)
      expect(json['user'][0]['id']).to eq(u.global_id)
    end

    # The gate above authorizes the caller against the LIST OWNER. Every account
    # inside that list is a third party the caller may have no standing with, and
    # `limited_identity` is not a redaction -- json_api/user.rb:327 emits the
    # child's real name, avatar, unread message/alert counts, external device and
    # org_status. Same defect class as badges#index and logs#index.
    it "should not return supervisees the caller has no relationship with" do
      token_user
      supporter = User.create
      outside = User.create
      User.link_supervisor_to_user(supporter, outside)
      User.link_supervisor_to_user(@user, supporter)

      get 'supervisees', params: {'user_id' => supporter.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].map{|u| u['id']}).to_not include(outside.global_id)
      expect(json['user']).to eq([])
    end

    # Positive control, so the example above cannot pass by hiding everything: the
    # same list, same caller, same list owner -- the only difference is that the
    # caller now independently supervises the communicator.
    it "should return supervisees the caller independently supervises" do
      token_user
      supporter = User.create
      shared = User.create
      User.link_supervisor_to_user(supporter, shared)
      User.link_supervisor_to_user(@user, shared)
      User.link_supervisor_to_user(@user, supporter)

      get 'supervisees', params: {'user_id' => supporter.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].map{|u| u['id']}).to eq([shared.global_id])
    end

    # #1277: goal access follows the CALLER, while edit_permission and modeling_only
    # stay labels for the list owner's link (supervision-settings.hbs shows them that way).
    def supervisees_row_for(owner_link, caller_link)
      token_user
      supporter = User.create
      child = User.create
      User.link_supervisor_to_user(supporter, child, nil, owner_link)
      User.link_supervisor_to_user(@user, child, nil, caller_link)
      User.link_supervisor_to_user(@user, supporter)
      UserGoal.create(user: child, active: true, settings: {'summary' => "Probe goal"})
      get 'supervisees', params: {'user_id' => supporter.global_id}
      expect(response).to be_successful
      JSON.parse(response.body)['user'].find { |u| u['id'] == child.global_id }
    end

    it "should not give a modeling-only caller the child's goals through an editing owner's list" do
      row = supervisees_row_for(true, 'modeling_only')
      expect(row).to_not eq(nil)
      expect(row['can_set_goals']).to eq(false)
      expect(row['goals_count']).to eq(nil)
      expect(row['active_goals']).to eq(nil)
      expect(row['edit_permission']).to eq(true)
    end

    it "should give an editing caller the child's goals through a modeling-only owner's list" do
      row = supervisees_row_for('modeling_only', true)
      expect(row['can_set_goals']).to eq(true)
      expect(row['active_goals'].map { |g| g['summary'] }).to eq(["Probe goal"])
      expect(row['modeling_only']).to eq(true)
    end

    # Regression guard for the fix above over-reaching. `supervise` (the
    # permission the first version of this filter used) carries a
    # modeling_only conjunct, and modeling_only_for? returns true for ANY
    # supervisee once the caller's own billing_state is :modeling_only -- the
    # fall-through state for a lapsed free supporter. That emptied a whole
    # tier's caseload on their OWN request. CI could not see it because a
    # freshly-created account is :trialing_supporter for 60 days, so the
    # billing state has to be forced.
    it "should return a billing-lapsed supporter's own supervisees" do
      token_user
      communicator = User.create
      User.link_supervisor_to_user(@user, communicator)
      # Drive the REAL billing fall-through rather than stubbing modeling_only?:
      # a supporter with no subscription and a past expiry lands on
      # :modeling_only (subscription.rb:832). Stubbing would also mark the
      # communicator modeling-only, which is a different relationship and would
      # let this pass for the wrong reason.
      @user.settings['preferences']['role'] = 'supporter'
      @user.expires_at = 2.days.ago
      @user.save
      expect(@user.reload.billing_state).to eq(:modeling_only)

      get 'supervisees', params: {'user_id' => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['user'].map{|u| u['id']}).to eq([communicator.global_id])
    end

    # ...and the leak stays closed for that same caller: modeling-only does not
    # become a way back into someone else's roster. Here the refusal lands one
    # step earlier than the row filter -- 'supervise' on the LIST OWNER is what
    # the endpoint gate demands (:621), and that permission does carry the
    # modeling_only conjunct -- so the request never reaches the fan-out at all.
    # Asserted as a denial rather than an empty list, because that is what the
    # code actually does; an empty-list assertion here would be describing a
    # response shape that is never produced.
    it "should refuse another supporter's roster to a billing-lapsed caller" do
      token_user
      supporter = User.create
      outside = User.create
      User.link_supervisor_to_user(supporter, outside)
      User.link_supervisor_to_user(@user, supporter)
      @user.settings['preferences']['role'] = 'supporter'
      @user.expires_at = 2.days.ago
      @user.save
      expect(@user.reload.billing_state).to eq(:modeling_only)

      get 'supervisees', params: {'user_id' => supporter.global_id}
      expect(response).to_not be_successful
      expect(response.body).to_not include(outside.global_id)
    end
  end
  
  describe "GET 'sync_stamp'" do
    it "should require an access token" do
      get 'sync_stamp', params: {'user_id' => 'asdf'}
        assert_missing_token
    end
    
    it "should require a valid user" do
      token_user
      get 'sync_stamp', params: {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require authorization" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, true)
      get 'sync_stamp', params: {'user_id' => u.global_id}
      assert_unauthorized
    end
    
    it "should return the user's sync stamp" do
      token_user
      get 'sync_stamp', params: {'user_id' => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sync_stamp']).to eq(@user.updated_at.utc.iso8601)
    end
  end
  
  describe "translate" do
    it "should require an access token" do
      post 'translate', params: {:user_id => 'asdf'}
      assert_missing_token
    end
    
    it "should require a valid user" do
      token_user
      post 'translate', params: {:user_id => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require permission" do
      token_user
      u = User.create
      post 'translate', params: {:user_id => u.global_id}
      assert_unauthorized
    end
    
    it "should call translate action and return the result" do
      token_user
      words = ['a', 'b', 'c']
      expect(WordData).to receive(:translate_batch).with(words.map{|w| {:text => w} }, 'en', 'es').and_return({a: 'a'})
      post 'translate', params: {:user_id => @user.global_id, :words => words, :source_lang => 'en', :destination_lang => 'es'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'a' => 'a'})
    end

    it "should still call Google when org disables external AI processing" do
      token_user
      o = Organization.create(settings: {'total_licenses' => 1, 'external_ai_processing' => false})
      o.add_user(@user.user_name, false, true)
      @user.reload
      words = ['a', 'b', 'c']
      expect(WordData).to receive(:translate_batch).with(words.map{|w| {:text => w} }, 'en', 'es').and_return({a: 'a'})
      expect(Organization).not_to receive(:log_external_ai_processing_skip)
      post 'translate', params: {:user_id => @user.global_id, :words => words, :source_lang => 'en', :destination_lang => 'es'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'a' => 'a'})
    end
  end
  
  describe "board_revisions" do
    it "should require an access token" do
      get 'board_revisions', params: {:user_id => '1_000'}
      assert_missing_token
    end
    
    it "should require a valid user" do
      token_user
      get 'board_revisions', params: {:user_id => '1_000'}
      assert_not_found('1_000')
    end
    
    it "should require permission" do
      token_user
      u = User.create
      get 'board_revisions', params: {:user_id => u.global_id}
      assert_unauthorized
    end
    
    it "should return revisions for all home board links and sidebar board links" do
      token_user
      b1 = Board.create(:user => @user)
      b2 = Board.create(:user => @user)
      b3 = Board.create(:user => @user)
      b4 = Board.create(:user => @user)
      b5 = Board.create(:user => @user)
      b1.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b2.global_id}}]
      b1.instance_variable_set('@buttons_changed', true)
      b1.save
      b2.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b3.global_id}}]
      b2.instance_variable_set('@buttons_changed', true)
      b2.save
      @user.settings['preferences']['home_board'] = {'id' => b1.global_id, 'key' => b1.key}

      @user.settings['preferences']['sidebar_boards'] = [{'key' => b4.key}]
      @user.save
      Worker.process_queues
      Worker.process_queues
      expect(b1.reload.settings['downstream_board_ids'].sort).to eq([b2.global_id, b3.global_id].sort)
      get 'board_revisions', params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      hash = {}
      hash[b1.global_id] = b1.reload.current_revision
      hash[b1.key] = b1.current_revision
      hash[b2.global_id] = b2.reload.current_revision
      hash[b2.key] = b2.current_revision
      hash[b3.global_id] = b3.reload.current_revision
      hash[b3.key] = b3.current_revision
      hash[b4.global_id] = b4.reload.current_revision
      hash[b4.key] = b4.current_revision
      expect(json).to eq(hash)
    end

    it "should include starred boards only if in the user preferences" do
      token_user
      b1 = Board.create(:user => @user)
      b2 = Board.create(:user => @user)
      b3 = Board.create(:user => @user)
      b4 = Board.create(:user => @user)
      b5 = Board.create(:user => @user)
      b1.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b2.global_id}}]
      b1.instance_variable_set('@buttons_changed', true)
      b1.save
      b2.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b3.global_id}}]
      b2.instance_variable_set('@buttons_changed', true)
      b2.save
      @user.settings['preferences']['home_board'] = {'id' => b1.global_id, 'key' => b1.key}

      @user.settings['preferences']['sidebar_boards'] = [{'key' => b4.key}]
      @user.settings['preferences']['sync_starred_boards'] = true
      @user.settings['starred_board_ids'] = [b5.global_id]
      @user.save
      Worker.process_queues
      Worker.process_queues
      expect(b1.reload.settings['downstream_board_ids'].sort).to eq([b2.global_id, b3.global_id].sort)
      get 'board_revisions', params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      hash = {}
      hash[b1.global_id] = b1.reload.current_revision
      hash[b1.key] = b1.current_revision
      hash[b2.global_id] = b2.reload.current_revision
      hash[b2.key] = b2.current_revision
      hash[b3.global_id] = b3.reload.current_revision
      hash[b3.key] = b3.current_revision
      hash[b4.global_id] = b4.reload.current_revision
      hash[b4.key] = b4.current_revision
      hash[b5.global_id] = b5.reload.current_revision
      hash[b5.key] = b5.current_revision
      expect(json).to eq(hash)
    end

    it "should leave out a linked board the user can no longer view, and list it in revoked_ids only when asked" do
      token_user
      other = User.create
      b2 = Board.create(:user => other, :public => false)
      b1 = link_board_revisions_tree(@user, [b2])
      expect(b1.reload.settings['downstream_board_ids']).to eq([b2.global_id])
      expect(b2.reload.allows?(@user, 'view')).to eq(false)

      get 'board_revisions', params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({b1.global_id => b1.reload.current_revision, b1.key => b1.current_revision})

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revisions']).to eq({b1.global_id => b1.current_revision, b1.key => b1.current_revision})
      expect(json['revoked_ids']).to eq([b2.global_id])
      expect(json).not_to have_key('revocation_enabled')
    end

    it "should keep a linked private board the user can view through a supervisor's model permission" do
      token_user
      supervisee = User.create
      User.link_supervisor_to_user(@user, supervisee)
      b2 = Board.create(:user => supervisee, :public => false)
      link_board_revisions_tree(@user.reload, [b2])
      Worker.process_queues
      # the cached list leaves b2 out, so only the live model permission grants it
      make_private_board_cache_stale(@user)
      expect(@user.reload.private_viewable_board_ids).to_not include(b2.global_id)
      expect(b2.reload.allows?(@user.reload, 'view')).to eq(true)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revisions'][b2.global_id]).to eq(b2.reload.current_revision)
      expect(json['revisions'][b2.key]).to eq(b2.current_revision)
      expect(json['revoked_ids']).to eq([])
    end

    it "should list a private board shared with the user through allows? on the narrowed select" do
      token_user
      other = User.create
      shared = Board.create(:user => other, :public => false)
      shared.share_with(@user)
      Worker.process_queues
      link_board_revisions_tree(@user.reload, [shared])
      expect(@user.reload.can_view?(shared)).to eq(true)
      narrowed = Board.select('id, key, current_revision, public, user_id, updated_at').find_all_by_global_id([shared.global_id])[0]
      expect(narrowed.allows?(@user, 'view')).to eq(true)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revisions'][shared.global_id]).to eq(shared.reload.current_revision)
      expect(json['revisions'][shared.key]).to eq(shared.current_revision)
      expect(json['revoked_ids']).to eq([])
    end

    it "should ignore client-supplied check_ids in either form" do
      token_user
      other = User.create
      hidden = Board.create(:user => other, :public => false)
      sub_id = "#{hidden.global_id}-#{other.global_id}"
      [hidden.global_id + ',' + sub_id + ',1_99999999', [hidden.global_id, sub_id], {'a' => hidden.global_id}].each do |check_ids|
        get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1', :check_ids => check_ids}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json).to eq({'revisions' => {}, 'revoked_ids' => []})
      end
    end

    # Sets the tree directly: board_revisions reads root.downstream_board_ids, and building
    # it through the tracking jobs made a second tree in one example come back empty about
    # one run in six. That was the in-process test worker keeping a stale scheduled stamp on
    # the job class (fixed in lib/worker.rb, 7dda2aa29); production forks a worker per job.
    def link_board_revisions_tree(user, boards)
      root = Board.create(:user => user)
      user.settings['preferences']['home_board'] = {'id' => root.global_id, 'key' => root.key}
      user.save
      Worker.process_queues
      root.reload
      root.settings['downstream_board_ids'] = boards.map(&:global_id)
      root.save
      expect(root.reload.downstream_board_ids.sort).to eq(boards.map(&:global_id).sort)
      root
    end

    it "should answer the user's own private boards without a per-board permission lookup" do
      token_user
      own = 3.times.map{ Board.create(:user => @user, :public => false) }
      link_board_revisions_tree(@user, own)
      expect_any_instance_of(Board).not_to receive(:allows?)
      get :board_revisions, params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      own.each{|b| expect(json['revisions'][b.global_id]).to eq(b.reload.current_revision) }
      expect(json['revoked_ids']).to eq([])
    end

    def make_private_board_cache_stale(user)
      user.reload
      user.settings['available_private_board_ids'] = {'view' => [], 'edit' => [], 'generated' => Time.now.to_i}
      user.save
      user.reload
    end

    it "should not call a shared board revoked while the user's private board cache is stale" do
      token_user
      other = User.create
      shared = Board.create(:user => other, :public => false)
      link_board_revisions_tree(@user, [shared])
      shared.share_with(@user)
      make_private_board_cache_stale(@user)
      expect(@user.can_view?(shared)).to eq(false)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revoked_ids']).to eq([])
      expect(json['revisions'][shared.global_id]).to eq(shared.reload.current_revision)
    end

    it "should not call a board revoked when it goes private while still shared and the cache is stale" do
      token_user
      other = User.create
      board = Board.create(:user => other, :public => true)
      link_board_revisions_tree(@user, [board])
      board.share_with(@user)
      board.reload
      board.public = false
      board.save
      make_private_board_cache_stale(@user)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revoked_ids']).to eq([])
      expect(json['revisions'][board.global_id]).to eq(board.reload.current_revision)
    end

    it "should not call a board revoked when it is shared with one of the user's supervisees and the cache is stale" do
      token_user
      supervisee = User.create
      User.link_supervisor_to_user(@user, supervisee)
      other = User.create
      board = Board.create(:user => other, :public => false)
      link_board_revisions_tree(@user, [board])
      board.share_with(supervisee)
      make_private_board_cache_stale(@user)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revoked_ids']).to eq([])
    end

    it "should still call a board revoked once its share is removed" do
      token_user
      other = User.create
      board = Board.create(:user => other, :public => false)
      link_board_revisions_tree(@user, [board])
      board.share_with(@user)
      board.reload.unshare_with(@user)
      Worker.process_queues
      make_private_board_cache_stale(@user)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revoked_ids']).to eq([board.global_id])
      expect(json['revisions'][board.global_id]).to eq(nil)
      expect(json['revisions'][board.key]).to eq(nil)
    end

    it "should call a board revoked right after its share is removed, before the private board cache is rebuilt" do
      token_user
      other = User.create
      board = Board.create(:user => other, :public => false)
      link_board_revisions_tree(@user, [board])
      board.share_with(@user)
      Worker.process_queues
      expect(@user.reload.private_viewable_board_ids).to include(board.global_id)
      # the queued update_available_boards job is not run, so the cached list still grants the board
      board.reload.unshare_with(@user)
      expect(@user.reload.private_viewable_board_ids).to include(board.global_id)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revisions'][board.global_id]).to eq(nil)
      expect(json['revisions'][board.key]).to eq(nil)
      expect(json['revoked_ids']).to eq([board.global_id])
    end

    it "should not call a board revoked when it is shared with a supervisee's supervisee and the cache is stale" do
      token_user
      other = User.create
      board = Board.create(:user => other, :public => false)
      link_board_revisions_tree(@user, [board])
      supervisee = User.create
      User.link_supervisor_to_user(@user.reload, supervisee)
      sub_supervisee = User.create
      User.link_supervisor_to_user(supervisee.reload, sub_supervisee)
      expect(@user.reload.supervisees.map(&:supervised_user_ids)).to eq([[sub_supervisee.global_id]])
      board.share_with(sub_supervisee)
      make_private_board_cache_stale(@user)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revoked_ids']).to eq([])
      expect(json['revisions'][board.global_id]).to eq(board.reload.current_revision)
    end

    # The cached lists are transitive (each supervisor's list includes its supervisees' lists), so
    # the live check follows the whole supervision chain, not two levels of it. Chains can loop.
    it "should not call a board revoked when it is shared three supervision levels down, through a loop" do
      token_user
      other = User.create
      board = Board.create(:user => other, :public => false)
      link_board_revisions_tree(@user, [board])
      chain = 3.times.map{ User.create }
      User.link_supervisor_to_user(@user.reload, chain[0])
      User.link_supervisor_to_user(chain[0].reload, chain[1])
      User.link_supervisor_to_user(chain[1].reload, chain[2])
      # the last one supervises the first supervisor again
      User.link_supervisor_to_user(chain[2].reload, @user.reload)
      board.share_with(chain[2].reload)
      make_private_board_cache_stale(@user)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revoked_ids']).to eq([])
      expect(json['revisions'][board.global_id]).to eq(board.reload.current_revision)
    end

    # revoked_ids lists only ids already disclosed to the caller: a public root anyone can sync
    # must not reveal the ids of the private boards below it, which its JSON sends only to users
    # who may delete it. A board unshared from the user's own tree is still reported.
    it "should not report another user's private board below a public root the user cannot edit" do
      token_user
      other = User.create
      unshared = Board.create(:user => other, :public => false)
      link_board_revisions_tree(@user, [unshared])
      unshared.share_with(@user)
      unshared.reload.unshare_with(@user)
      publisher = User.create
      stranger = User.create
      hidden = Board.create(:user => stranger, :public => false)
      public_root = Board.create(:user => publisher, :public => true)
      @user.reload
      @user.settings['preferences']['sidebar_boards'] = [{'key' => public_root.key}]
      @user.save
      Worker.process_queues
      # set after the queued jobs, which recompute downstream_board_ids from the buttons
      public_root.reload.settings['downstream_board_ids'] = [hidden.global_id]
      public_root.save
      expect(public_root.reload.downstream_board_ids).to eq([hidden.global_id])
      expect(public_root.allows?(@user, 'delete')).to eq(false)
      expect(@user.reload.sidebar_boards.map{|b| b['key'] }).to include(public_root.key)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revisions'][public_root.global_id]).to eq(public_root.reload.current_revision)
      expect(json['revisions']).not_to have_key(hidden.global_id)
      expect(json['revoked_ids']).to eq([unshared.global_id])
    end

    # Tracking fills a deep-shared board's downstream_board_ids after the share's refresh stored the
    # user's shared-board list, so the stored list lacked the sub-boards while reading as current, and
    # a sub-board the user can view was reported revoked.
    it "should not call a sub-board of a deep-shared board revoked once tracking has run" do
      token_user
      other = User.create
      b = Board.create(:user => other, :public => false)
      b2 = Board.create(:user => other, :public => false)
      link_board_revisions_tree(@user, [b, b2])
      b.reload.share_with(@user.reload, true)
      b.reload.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b2.global_id, 'key' => b2.key}}]
      b.save
      # one pass, as production runs it: the refresh tracking schedules is 30 minutes out
      Worker.process_queues
      expect(b.reload.downstream_board_ids).to eq([b2.global_id])

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revoked_ids']).to eq([])
      expect(json['revisions'][b2.global_id]).to eq(b2.reload.current_revision)
    end

    # A home board the user did not write (an SLP's board set as a family's home board) is the
    # common case. A board it links to, which the user could view and then could not, must still be
    # reported: the root's own JSON sends its buttons' board ids to every viewer.
    it "should report a board unshared from the user below a root the user cannot delete" do
      token_user
      slp = User.create
      child = Board.create(:user => slp, :public => false)
      root = Board.create(:user => slp, :public => true)
      root.settings['buttons'] = [{'id' => 1, 'label' => 'x', 'load_board' => {'id' => child.global_id, 'key' => child.key}}]
      root.save
      @user.reload
      @user.settings['preferences']['home_board'] = {'id' => root.global_id, 'key' => root.key}
      @user.save
      child.share_with(@user.reload)
      Worker.process_queues
      expect(root.reload.downstream_board_ids).to eq([child.global_id])
      expect(root.allows?(@user, 'delete')).to eq(false)
      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(JSON.parse(response.body)['revisions']).to have_key(child.global_id)

      child.reload.unshare_with(@user.reload)
      Worker.process_queues
      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}

      json = JSON.parse(response.body)
      expect(json['revisions']).not_to have_key(child.global_id)
      expect(json['revoked_ids']).to eq([child.global_id])
    end

    # Only boards linked from a board the user can view are disclosed: one reached only through a
    # board the user cannot view stays hidden, though the board it hangs from is reported.
    it "should not report a board linked only from a board the user cannot view" do
      token_user
      publisher = User.create
      stranger = User.create
      deep = Board.create(:user => stranger, :public => false)
      middle = Board.create(:user => stranger, :public => false)
      middle.settings['buttons'] = [{'id' => 1, 'label' => 'x', 'load_board' => {'id' => deep.global_id, 'key' => deep.key}}]
      middle.save
      root = Board.create(:user => publisher, :public => true)
      root.settings['buttons'] = [{'id' => 1, 'label' => 'x', 'load_board' => {'id' => middle.global_id, 'key' => middle.key}}]
      root.save
      @user.reload
      @user.settings['preferences']['home_board'] = {'id' => root.global_id, 'key' => root.key}
      @user.save
      Worker.process_queues
      Worker.process_queues
      expect(root.reload.downstream_board_ids.sort).to eq([middle.global_id, deep.global_id].sort)

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}

      json = JSON.parse(response.body)
      expect(json['revoked_ids']).to eq([middle.global_id])
      expect(json['revisions']).not_to have_key(deep.global_id)
    end

    # board JSON sends downstream_board_ids to admin support (lib/json_api/board.rb), so a support
    # caller's sync is told of every revoked board in the tree.
    it "should report every revoked board in the tree to an admin support caller" do
      token_user
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      synced = User.create
      publisher = User.create
      stranger = User.create
      hidden = Board.create(:user => stranger, :public => false)
      root = Board.create(:user => publisher, :public => true)
      synced.settings['preferences']['home_board'] = {'id' => root.global_id, 'key' => root.key}
      synced.save
      Worker.process_queues
      root.reload.settings['downstream_board_ids'] = [hidden.global_id]
      root.save
      expect(@user.reload.allows?(@user, 'admin_support_actions')).to eq(true)
      expect(root.reload.allows?(@user, 'delete')).to eq(false)

      get 'board_revisions', params: {:user_id => synced.global_id, :include_revoked => '1'}

      expect(response).to be_successful
      expect(JSON.parse(response.body)['revoked_ids']).to eq([hidden.global_id])
    end

    # Board revocation is a fix, not a feature: it has no off switch (owner decision,
    # 2026-10-13). The environment variable the switch used to read changes nothing.
    env_wrap('BOARD_REVOCATION_DISABLED' => 'true') do
      it "should list a revoked board even with BOARD_REVOCATION_DISABLED set (there is no off switch)" do
        token_user
        other = User.create
        board = Board.create(:user => other, :public => false)
        link_board_revisions_tree(@user, [board])
        board.share_with(@user)
        board.reload.unshare_with(@user)
        Worker.process_queues
        make_private_board_cache_stale(@user)
        get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['revoked_ids']).to eq([board.global_id])
        expect(json).not_to have_key('revocation_enabled')
        expect(json['revisions'][board.global_id]).to eq(nil)
      end
    end

    it "should check share access once per user, not once per revoked private board" do
      token_user
      supervisee = User.create
      User.link_supervisor_to_user(@user, supervisee)
      owner = User.create
      # a share each, so each user's shared-board set has real work to rebuild
      Board.create(:user => owner, :public => false).share_with(@user)
      Board.create(:user => owner, :public => false).share_with(supervisee)
      # one owner, so allows?'s per-owner permission check is the same for both sizes
      other = User.create
      few = (0..1).map{ Board.create(:user => other, :public => false) }
      many = (0..5).map{ Board.create(:user => other, :public => false) }
      counts = [few, many].map do |boards|
        link_board_revisions_tree(@user, boards)
        stale = lambda do
          # the stale window: each user's cached shared-board set is out of date
          [@user, supervisee].each{|u| User.where(id: u.id).update_all(boards_updated_at: Time.now + 5.seconds) }
          make_private_board_cache_stale(@user)
        end
        # warm the token and permission caches, then reopen the stale window
        stale.call
        get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
        expect(JSON.parse(response.body)['revoked_ids'].sort).to eq(boards.map(&:global_id).sort)
        stale.call
        count = 0
        callback = lambda{|*args| count += 1 unless args.last[:name] == 'SCHEMA' }
        ActiveSupport::Notifications.subscribed(callback, 'sql.active_record') do
          get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
        end
        expect(response).to be_successful
        expect(JSON.parse(response.body)['revoked_ids'].sort).to eq(boards.map(&:global_id).sort)
        count
      end
      expect(counts[1]).to eq(counts[0])
    end

    # A sync GET must not write: rebuilding each stale shared-board set used to store it with a
    # row-locked, versioned settings save per user in the caseload.
    it "should not lock or version any user while checking stale shared-board sets" do
      token_user
      owner = User.create
      supervisees = 3.times.map do
        sup = User.create
        User.link_supervisor_to_user(@user, sup)
        Board.create(:user => owner, :public => false).share_with(sup)
        sup
      end
      other = User.create
      boards = (0..1).map{ Board.create(:user => other, :public => false) }
      link_board_revisions_tree(@user, boards)
      Worker.process_queues
      # every shared-board set in the caseload is out of date
      ([@user] + supervisees).each{|u| User.where(id: u.id).update_all(boards_updated_at: Time.now + 5.seconds) }
      make_private_board_cache_stale(@user)
      versions = PaperTrail::Version.where(item_type: 'User').count
      locks = []
      callback = lambda{|*args| locks << args.last[:sql] if args.last[:sql].to_s.match?(/FOR UPDATE/i) }
      ActiveSupport::Notifications.subscribed(callback, 'sql.active_record') do
        get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      end
      expect(response).to be_successful
      expect(JSON.parse(response.body)['revoked_ids'].sort).to eq(boards.map(&:global_id).sort)
      expect(locks).to eq([])
      expect(PaperTrail::Version.where(item_type: 'User').count).to eq(versions)
    end

    # The owner-permission fallback depends only on the owner, so many boards of one owner check it once.
    it "should check the owner's permission once per owner, not once per board" do
      token_user
      other = User.create
      boards = (0..2).map{ Board.create(:user => other, :public => false) }
      link_board_revisions_tree(@user, boards)
      make_private_board_cache_stale(@user)
      checked = []
      allow_any_instance_of(User).to receive(:allows?).and_wrap_original do |original, *args|
        checked << original.receiver.id if original.receiver.id == other.id
        original.call(*args)
      end
      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      expect(JSON.parse(response.body)['revoked_ids'].sort).to eq(boards.map(&:global_id).sort)
      # model, then edit: once each for the owner
      expect(checked.length).to eq(2)
    end

    it "should not add queries per public board" do
      token_user
      others = (1..6).map{ User.create }
      few = (0..1).map{|idx| Board.create(:user => others[idx], :public => true) }
      many = (0..5).map{|idx| Board.create(:user => others[idx], :public => true) }
      counts = [few, many].map do |boards|
        link_board_revisions_tree(@user, boards)
        # warm the token and permission caches so only the request's own work is counted
        get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
        count = 0
        callback = lambda{|*args| count += 1 unless args.last[:name] == 'SCHEMA' }
        ActiveSupport::Notifications.subscribed(callback, 'sql.active_record') do
          get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
        end
        expect(response).to be_successful
        expect(JSON.parse(response.body)['revisions'].keys.length).to eq((boards.length + 1) * 2)
        count
      end
      expect(counts[1]).to eq(counts[0])
    end

    # A shallow clone's access also depends on its sub-user's cached list, so one the user cannot
    # view is left out of the revisions without being called revoked.
    it "should leave out another user's shallow clone without calling it revoked" do
      token_user
      owner = User.create
      other = User.create
      board = Board.create(:user => owner, :public => true)
      shallow_id = "#{board.global_id}-#{other.global_id}"
      link_board_revisions_tree(@user, [Board.find_by_global_id(shallow_id)])

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revisions']).not_to have_key(shallow_id)
      expect(json['revisions'].keys.length).to eq(2)
      expect(json['revoked_ids']).to eq([])
    end

    it "should list the user's own shallow clone with its key" do
      token_user
      owner = User.create
      board = Board.create(:user => owner, :public => true)
      shallow = Board.find_by_global_id("#{board.global_id}-#{@user.global_id}")
      link_board_revisions_tree(@user, [shallow])

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revisions'][shallow.global_id]).to eq(board.reload.current_revision)
      expect(json['revisions'][shallow.key]).to eq(board.current_revision)
      expect(json['revoked_ids']).to eq([])
    end

    # Neither has a supervision link or share, so only the owner-permission fallback in
    # board_viewable_now? (board.user.allows? model or edit) keeps these boards.
    it "should keep a private board of a user the user manages through an organization" do
      token_user
      member = User.create
      org = Organization.create
      org.add_manager(@user.user_name, true)
      org.add_user(member.user_name, false, false)
      board = Board.create(:user => member, :public => false)
      link_board_revisions_tree(@user.reload, [board])
      make_private_board_cache_stale(@user)
      expect(@user.supervised_user_ids).to eq([])

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revisions'][board.global_id]).to eq(board.reload.current_revision)
      expect(json['revisions'][board.key]).to eq(board.current_revision)
      expect(json['revoked_ids']).to eq([])
    end

    it "should keep a private board of a communicator the user supervises through an approved relationship without a link" do
      token_user
      communicator = User.create
      SupervisorRelationship.create!(supervisor_user: @user, communicator_user: communicator, status: 'approved', permission_level: 'view_only')
      board = Board.create(:user => communicator, :public => false)
      link_board_revisions_tree(@user.reload, [board])
      make_private_board_cache_stale(@user)
      expect(@user.supervised_user_ids).to eq([])

      get 'board_revisions', params: {:user_id => @user.global_id, :include_revoked => '1'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['revisions'][board.global_id]).to eq(board.reload.current_revision)
      expect(json['revisions'][board.key]).to eq(board.current_revision)
      expect(json['revoked_ids']).to eq([])
    end
  end
  
  describe "places" do
    it "should require an access token" do
      get 'places', params: {:user_id => 'asdf'}
      assert_missing_token
    end
    
    it "should require a valid user" do
      token_user
      get 'places', params: {:user_id => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require authorization" do
      token_user
      u = User.create
      get 'places', params: {:user_id => u.global_id}
      assert_unauthorized
    end
    
    it "should return a list of places" do
      token_user
      expect(Geolocation).to receive(:find_places).with(nil, nil).and_return([])
      get 'places', params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([])
    end
  end
  
  describe "daily_use" do
    it 'should require an access token' do
      get 'daily_use', params: {:user_id => 'asdf'}
      assert_missing_token
    end
    
    it 'should require a valid user' do
      token_user
      get 'daily_use', params: {:user_id => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should allow a user to check their own daily use when a log exists" do
      token_user
      d = Device.create(:user => @user)
      LogSession.process_as_follow_on({
        'type' => 'daily_use',
        'events' => [{'date' => Date.today.iso8601, 'active' => true}]
      }, {:device => d, :user => @user, :author => @user})
      get :daily_use, params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log']).to_not eq(nil)
    end

    it "should return empty daily_use structure when user has no log" do
      token_user
      get :daily_use, params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log']).to_not eq(nil)
      expect(json['log']['daily_use']).to eq([])
      expect(json['log']['empty_daily_use_log']).to eq(true)
      expect(json['log'].key?('id')).to eq(false)
      # No LogSession should be created
      expect(LogSession.find_by(user_id: @user.id, log_type: 'daily_use')).to eq(nil)
    end

    it "should not allow a supervisor with supervise access to check a supervisee's daily use" do
      sup = User.create
      comm = User.create
      dev = Device.create(:user => sup, :developer_key_id => 0, :device_key => 'daily_use_sup')
      request.headers['Authorization'] = "Bearer #{dev.tokens[0]}"
      User.link_supervisor_to_user(sup, comm, nil, true)
      get :daily_use, params: {:user_id => comm.global_id}
      assert_unauthorized
    end

    it "should not allow a modeling-only supervisor to check another user's daily use" do
      sup = User.create
      comm = User.create
      dev = Device.create(:user => sup, :developer_key_id => 0, :device_key => 'daily_use_mod')
      request.headers['Authorization'] = "Bearer #{dev.tokens[0]}"
      User.link_supervisor_to_user(sup, comm, nil, 'modeling_only')
      get :daily_use, params: {:user_id => comm.global_id}
      assert_unauthorized
    end

    it "should allow an org admin to check a user's daily use" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      u = User.create
      d = Device.create(:user => u)
      LogSession.process_as_follow_on({
        'type' => 'daily_use',
        'events' => [{'date' => Date.today.iso8601, 'active' => true}]
      }, {:device => d, :user => u, :author => u})
      get :daily_use, params: {:user_id => u.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log']).to_not eq(nil)
    end

    it "should log an admin-support audit event for a cross-user daily_use read" do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      u = User.create
      AuditEvent.delete_all
      get :daily_use, params: {:user_id => u.global_id}
      expect(response).to be_successful
      ev = AuditEvent.all.to_a.find { |e| e.data['type'] == 'admin_support_daily_use_read' }
      expect(ev).to_not eq(nil)
      expect(ev.user_key).to eq(@user.global_id)
      expect(ev.data['user_id']).to eq(u.global_id)
    end

    it "should not log an admin-support audit event for a self daily_use read" do
      token_user
      AuditEvent.delete_all
      get :daily_use, params: {:user_id => @user.global_id}
      expect(response).to be_successful
      ev = AuditEvent.all.to_a.find { |e| e.data['type'] == 'admin_support_daily_use_read' }
      expect(ev).to eq(nil)
    end

    it 'should return data if available' do
      token_user
      d = Device.create(:user => @user)
      log = LogSession.process_as_follow_on({
        'type' => 'daily_use',
        'events' => [
          {'date' => '2016-01-01', 'active' => true},
          {'date' => Date.today.iso8601, 'active' => true}
        ]
      }, {:device => d, :user => @user, :author => @user})
      expect(log).to_not eq(nil)
      get 'daily_use', params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log']).to_not eq(nil)
      expect(json['log']['id']).to eq(log.global_id)
      expect(json['log']['daily_use']).to eq([{
        'date' => Date.today.iso8601, 'active' => true, 'activity_level' => nil
      }])
    end
  end
  
  describe "history" do
    it 'should require api token' do
      get 'history', :params => {'user_id' => 'asdf'}
      assert_missing_token
    end
    
    it 'should require a valid user' do
      token_user
      get 'history', :params => {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it 'should require admin authorization' do
      token_user
      get 'history', :params => {'user_id' => @user.global_id}
      assert_unauthorized
    end
    
    it 'should return a list of versions' do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      u = User.create
      get 'history', :params => {'user_id' => u.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['userversion']).to eq([])
    end

    it 'should log an admin-support audit event for a cross-user history read' do
      token_user
      o = Organization.create(:admin => true)
      o.add_manager(@user.user_name, true)
      u = User.create
      AuditEvent.delete_all
      get 'history', :params => {'user_id' => u.global_id}
      expect(response).to be_successful
      ev = AuditEvent.all.to_a.find { |e| e.data['type'] == 'admin_support_history_read' }
      expect(ev).to_not eq(nil)
      expect(ev.user_key).to eq(@user.global_id)
      expect(ev.data['user_id']).to eq(u.global_id)
    end
  end
  
  describe "core_lists" do
    it "should require api token" do
      get 'core_lists', params: {'user_id' => 'asdf'}
      assert_missing_token
    end
     
    it "should require a valid user" do
      token_user
      get 'core_lists', params: {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end
     
    it "should require supervise authorization for a valid user" do
      token_user
      u = User.create
      get 'core_lists', params: {'user_id' => u.global_id}
      assert_unauthorized
    end
     
    it "should return core lists" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, false)
      @user.reload
      u.reload
      expect(u.allows?(@user, 'edit')).to eq(false)
      expect(u.allows?(@user, 'supervise')).to eq(true)
      get 'core_lists', params: {'user_id' => u.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to_not eq(nil)
      expect(json['for_user']).to_not eq(nil)
      expect(json['defaults'].length).to be > 0
    end
     
    it "should return successfully for the 'none' user" do
      token_user
      get 'core_lists', params: {'user_id' => 'none'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to_not eq(nil)
      expect(json['for_user']).to eq(nil)
      expect(json['defaults'].length).to be > 0
    end
     
    it "should return a user's core lists" do
      token_user
      ui = UserIntegration.create(:template => true, :integration_key => 'core_word_list')
      ui2 = UserIntegration.create(:template_integration_id => ui.id, :user => @user)
      ui2.settings['core_word_list'] = {
        id: 'bacon',
        words: ['a', 'b', 'c', 'd']
      }
      ui2.save
      get 'core_lists', params: {'user_id' => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to_not eq(nil)
      expect(json['for_user']).to eq(['a', 'b', 'c', 'd'])
      expect(json['defaults'].length).to be > 0
    end
    
    it "should include fringe lists" do
      token_user
      ui = UserIntegration.create(:template => true, :integration_key => 'core_word_list')
      ui2 = UserIntegration.create(:template_integration_id => ui.id, :user => @user)
      ui2.settings['core_word_list'] = {
        id: 'bacon',
        words: ['a', 'b', 'c', 'd']
      }
      ui2.save
      get 'core_lists', params: {'user_id' => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['reachable_fringe_for_user']).to eq([])
    end
  end
  
  describe "message_bank_suggestions" do
    it "should require api token" do
      get 'message_bank_suggestions', params: {'user_id' => 'asdf'}
      assert_missing_token
    end
    
    it "should return a list" do
      token_user
      get 'message_bank_suggestions', params: {'user_id' => 'asdf'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json.length).to be > 0
      expect(json[0]['id']).to eq('boston_childrens')
    end
  end
  
  describe "update_core_list" do
    it "should require api token" do
      put 'update_core_list', params: {'user_id' => 'asdf'}
      assert_missing_token
    end
    
    it "should require a valid user" do
      token_user
      put 'update_core_list', params: {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require authorization" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, false)
      u.reload
      @user.reload
      expect(u.allows?(@user, 'edit')).to eq(false)
      expect(u.allows?(@user, 'supervise')).to eq(true)
      put 'update_core_list', params: {'user_id' => u.global_id}
      assert_unauthorized
    end
    
    it "should error if no template is defined" do
      token_user
      # Remove template so we can test the error path (migration/seeds normally create it)
      UserIntegration.find_by(template: true, integration_key: 'core_word_list')&.destroy
      put 'update_core_list', params: {'user_id' => @user.global_id, 'id' => 'bacon', 'words' => ['a', 'b', 'c']}
      assert_error('no core word list integration defined')
    end
    
    it "should set the user's core list" do
      token_user
      ui = UserIntegration.find_or_create_by!(template: true, integration_key: 'core_word_list') { |u| u.settings ||= {} }
      put 'update_core_list', params: {'user_id' => @user.global_id, 'id' => 'bacon', 'words' => ['a', 'b', 'c']}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'updated' => true, 'words' => {'id' => 'bacon', 'words' => ['a', 'b', 'c']}})
      ui = UserIntegration.find_by(:user_id => @user.id, :template_integration_id => ui.id)
      expect(ui).to_not eq(nil)
      expect(ui.settings).to_not eq(nil)
      expect(ui.settings['core_word_list']).to eq({'id' => 'bacon', 'words' => ['a', 'b', 'c']})
    end
  end
  
  describe "protected_image" do
    it 'should not require an access token' do
      get 'protected_image', params: {'user_id' => 'asdf', 'library' => 'whatever', 'image_id' => '123'}
      expect(response).to be_redirect
    end
    
    it 'should redirect without a valid user' do
      get 'protected_image', params: {'user_id' => 'asdf', 'library' => 'whatever', 'image_id' => '123'}
      expect(response).to be_redirect
      expect(response.location).to eq('http://test.host/images/square.svg')
    end

    it 'should stream to a fallback url if defined' do
      res = OpenStruct.new(headers: {'Content-Type' => 'image/png', body: 'asdf'})
      expect(Typhoeus).to receive(:get).with('https://lessonpix.com/drawings/123/100x100/123.png', {timeout: 3}).and_return(res)
      get 'protected_image', params: {'user_id' => 'asdf', 'library' => 'lessonpix', 'image_id' => '123'}
      expect(response).to be_successful
      expect(response.headers['Content-Type']).to eq('image/png')
      expect(response.headers['Content-Disposition']).to eq('inline')
    end
    
    it 'should redirect if no match found' do
      u = User.create
      expect(Uploader).to receive(:found_image_url).with('123', 'good_library', u).and_return(nil).at_least(1).times
      get 'protected_image', params: {'user_id' => u.global_id, 'user_token' => u.user_token, 'library' => 'good_library', 'image_id' => '123'}
      expect(response).to be_redirect
      expect(response.location).to eq('http://test.host/images/error.png')
    end

    it 'should stream a fallback url if defined if no match found' do
      u = User.create
      expect(Uploader).to receive(:found_image_url).with('123', 'lessonpix', u).and_return(nil).at_least(1).times
      res = OpenStruct.new(headers: {'Content-Type' => 'image/png', body: 'asdf'})
      expect(Typhoeus).to receive(:get).with('https://lessonpix.com/drawings/123/100x100/123.png', {timeout: 3}).and_return(res)
      get 'protected_image', params: {'user_id' => u.global_id, 'user_token' => u.user_token, 'library' => 'lessonpix', 'image_id' => '123'}
      expect(response).to be_successful
      expect(response.headers['Content-Type']).to eq('image/png')
      expect(response.headers['Content-Disposition']).to eq('inline')
    end
    
    it 'should return the correct search result' do
      u = User.create
      expect(Uploader).to receive(:found_image_url).with('123', 'good_library', u).and_return('http://www.example.com/pic.png')
      res = OpenStruct.new(headers: {'Content-Type' => 'image/png', body: 'asdf'})
      expect(Typhoeus).to receive(:get).with('http://www.example.com/pic.png', {timeout: 3}).and_return(res)
      get 'protected_image', params: {'user_id' => u.global_id, 'user_token' => u.user_token, 'library' => 'good_library', 'image_id' => '123'}
      expect(response).to be_successful
      expect(response.headers['Content-Type']).to eq('image/png')
      expect(response.headers['Content-Disposition']).to eq('inline')
    end
    
    it "should handle a single redirect if defined" do
      u = User.create
      expect(Uploader).to receive(:found_image_url).with('123', 'good_library', u).and_return('http://www.example.com/pic.png')
      res1 = OpenStruct.new(headers: {'Location' => 'http://www.example.com/redirect/pic.png'})
      res2 = OpenStruct.new(headers: {'Content-Type' => 'image/png', body: 'asdf'})
      expect(Typhoeus).to receive(:get).with('http://www.example.com/pic.png', {timeout: 3}).and_return(res1)
      expect(Typhoeus).to receive(:get).with('http://www.example.com/redirect/pic.png', {timeout: 3}).and_return(res2)
      get 'protected_image', params: {'user_id' => u.global_id, 'user_token' => u.user_token, 'library' => 'good_library', 'image_id' => '123'}
      expect(response).to be_successful
      expect(response.headers['Content-Type']).to eq('image/png')
      expect(response.headers['Content-Disposition']).to eq('inline')
    end
    
    it 'should redirect to the cached copy if found' do
      u = User.create
      bi = ButtonImage.create(user: u, url: 'lingolinq://protected_image/lessonpix/12345', settings: {'cached_copy_url' => 'http://www.example.com/pic.png'})
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({})
      get 'protected_image', params: {'user_id' => u.global_id, 'user_token' => u.user_token, 'library' => 'lessonpix', 'image_id' => '12345'}
      expect(response).to be_redirect
      expect(response.location).to eq('http://www.example.com/pic.png')
    end

    it 'should accept the newer expiring protected_image_token format' do
      u = User.create
      bi = ButtonImage.create(user: u, url: 'lingolinq://protected_image/lessonpix/12345', settings: {'cached_copy_url' => 'http://www.example.com/pic.png'})
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({})
      get 'protected_image', params: {'user_id' => u.global_id, 'user_token' => u.protected_image_token, 'library' => 'lessonpix', 'image_id' => '12345'}
      expect(response).to be_redirect
      expect(response.location).to eq('http://www.example.com/pic.png')
    end

    it 'should reject an expired protected_image_token and fall back to the anonymous path' do
      now = Time.utc(2026, 7, 5, 12, 0, 0)
      allow(Time).to receive(:now).and_return(now)
      u = User.create
      token = u.protected_image_token(1.day)
      allow(Time).to receive(:now).and_return(now + 2.days)
      get 'protected_image', params: {'user_id' => u.global_id, 'user_token' => token, 'library' => 'whatever', 'image_id' => '123'}
      expect(response).to be_redirect
      expect(response.location).to eq('http://test.host/images/square.svg')
    end

    describe "whose LessonPix access is used" do
      before(:each) do
        @owner = User.create
        @viewer = User.create
        @fallback = OpenStruct.new(headers: {'Content-Type' => 'image/png'}, body: 'free')
      end

      it "does not fetch with the account in the address for an unrelated viewer" do
        expect(Uploader).not_to receive(:found_image_url).with('123', 'lessonpix', @owner)
        expect(Uploader).to receive(:found_image_url).with('123', 'lessonpix', @viewer).and_return(nil)
        expect(Typhoeus).to receive(:get).with('https://lessonpix.com/drawings/123/100x100/123.png', {timeout: 3}).and_return(@fallback)
        get 'protected_image', params: {'user_id' => @owner.global_id, 'user_token' => @viewer.user_token, 'library' => 'lessonpix', 'image_id' => '123'}
        expect(response).to be_successful
        expect(response.body).to eq('free')
      end

      it "does not serve the saved copy to an unrelated viewer without LessonPix" do
        ButtonImage.create(user: @owner, url: 'lingolinq://protected_image/lessonpix/12345', settings: {'cached_copy_url' => 'http://www.example.com/pic.png'})
        allow(Uploader).to receive(:lessonpix_credentials) { |u| u == @owner ? {} : nil }
        expect(Typhoeus).to receive(:get).with('https://lessonpix.com/drawings/12345/100x100/12345.png', {timeout: 3}).and_return(@fallback)
        get 'protected_image', params: {'user_id' => @owner.global_id, 'user_token' => @viewer.user_token, 'library' => 'lessonpix', 'image_id' => '12345'}
        expect(response).to be_successful
        expect(response.body).to eq('free')
      end

      it "uses the viewer's own LessonPix access" do
        expect(Uploader).to receive(:found_image_url).with('123', 'lessonpix', @viewer).and_return('http://www.example.com/pic.png')
        res = OpenStruct.new(headers: {'Content-Type' => 'image/png'}, body: 'full')
        expect(Typhoeus).to receive(:get).with('http://www.example.com/pic.png', {timeout: 3}).and_return(res)
        get 'protected_image', params: {'user_id' => @owner.global_id, 'user_token' => @viewer.user_token, 'library' => 'lessonpix', 'image_id' => '123'}
        expect(response).to be_successful
        expect(response.body).to eq('full')
      end

      it "uses the account in the address when the viewer supervises that user" do
        User.link_supervisor_to_user(@viewer, @owner)
        allow(Uploader).to receive(:found_image_url).with('123', 'lessonpix', @viewer).and_return(nil)
        expect(Uploader).to receive(:found_image_url).with('123', 'lessonpix', @owner).and_return('http://www.example.com/pic.png')
        res = OpenStruct.new(headers: {'Content-Type' => 'image/png'}, body: 'full')
        expect(Typhoeus).to receive(:get).with('http://www.example.com/pic.png', {timeout: 3}).and_return(res)
        get 'protected_image', params: {'user_id' => @owner.global_id, 'user_token' => @viewer.user_token, 'library' => 'lessonpix', 'image_id' => '123'}
        expect(response).to be_successful
        expect(response.body).to eq('full')
      end

      # A user can name any account as their own supervisor without that account agreeing
      # (SupervisorKeyProcessor#process_add), and the board data never grants a viewer their
      # supervisor's libraries (User#enabled_protected_sources), so this link shares nothing.
      it "does not use the account in the address when that user supervises the viewer" do
        User.link_supervisor_to_user(@owner, @viewer)
        expect(@owner.reload.supervisor_for?(@viewer.reload)).to eq(true)
        expect(Uploader).not_to receive(:found_image_url).with('123', 'lessonpix', @owner)
        allow(Uploader).to receive(:found_image_url).with('123', 'lessonpix', @viewer).and_return(nil)
        expect(Typhoeus).to receive(:get).with('https://lessonpix.com/drawings/123/100x100/123.png', {timeout: 3}).and_return(@fallback)
        get 'protected_image', params: {'user_id' => @owner.global_id, 'user_token' => @viewer.user_token, 'library' => 'lessonpix', 'image_id' => '123'}
        expect(response).to be_successful
        expect(response.body).to eq('free')
      end

      it "does not count managing the admin organization as a team with every user" do
        o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
        o.add_manager(@owner.user_name, true)
        expect(@owner.reload.supervisor_for?(@viewer)).to eq(true)
        expect(Uploader).not_to receive(:found_image_url).with('123', 'lessonpix', @owner)
        allow(Uploader).to receive(:found_image_url).with('123', 'lessonpix', @viewer).and_return(nil)
        expect(Typhoeus).to receive(:get).with('https://lessonpix.com/drawings/123/100x100/123.png', {timeout: 3}).and_return(@fallback)
        get 'protected_image', params: {'user_id' => @owner.global_id, 'user_token' => @viewer.user_token, 'library' => 'lessonpix', 'image_id' => '123'}
        expect(response).to be_successful
        expect(response.body).to eq('free')
      end

      it "does not let an admin-organization manager use any user's account" do
        o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
        o.add_manager(@viewer.user_name, true)
        expect(Uploader).not_to receive(:found_image_url).with('123', 'lessonpix', @owner)
        allow(Uploader).to receive(:found_image_url).with('123', 'lessonpix', @viewer).and_return(nil)
        expect(Typhoeus).to receive(:get).with('https://lessonpix.com/drawings/123/100x100/123.png', {timeout: 3}).and_return(@fallback)
        get 'protected_image', params: {'user_id' => @owner.global_id, 'user_token' => @viewer.reload.user_token, 'library' => 'lessonpix', 'image_id' => '123'}
        expect(response).to be_successful
        expect(response.body).to eq('free')
      end

      it "uses the LessonPix access of a communicator the viewer supervises" do
        communicator = User.create
        User.link_supervisor_to_user(@viewer, communicator)
        expect(Uploader).not_to receive(:found_image_url).with('123', 'lessonpix', @owner)
        allow(Uploader).to receive(:found_image_url).with('123', 'lessonpix', @viewer).and_return(nil)
        expect(Uploader).to receive(:found_image_url).with('123', 'lessonpix', communicator).and_return('http://www.example.com/pic.png')
        res = OpenStruct.new(headers: {'Content-Type' => 'image/png'}, body: 'full')
        expect(Typhoeus).to receive(:get).with('http://www.example.com/pic.png', {timeout: 3}).and_return(res)
        get 'protected_image', params: {'user_id' => @owner.global_id, 'user_token' => @viewer.reload.user_token, 'library' => 'lessonpix', 'image_id' => '123'}
        expect(response).to be_successful
        expect(response.body).to eq('full')
      end
    end
  end

  describe "word_map" do
    it "should require an api token" do
      get 'word_map', params: {'user_id' => 'asdf'}
      assert_missing_token
    end
    
    it "should require a valid user" do
      token_user
      get 'word_map', params: {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require authorization" do
      token_user
      u = User.create
      get 'word_map', params: {'user_id' => u.global_id}
      assert_unauthorized
    end
    
    it "should return the word map" do
      token_user
      expect(BoardDownstreamButtonSet).to receive(:word_map_for){|user|
        expect(user).to eq(@user)
      }.and_return({a: 1})
      get 'word_map', params: {'user_id' => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'a' => 1})
    end
  end

  describe "alerts" do
    it "should require an api token" do
      get 'alerts', params: {'user_id' => 'asdf'}
      assert_missing_token
    end

    it "should require an existing user" do
      token_user
      get 'alerts', params: {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end

    it "should require authorization" do
      token_user
      u = User.create
      get 'alerts', params: {'user_id' => u.global_id}
      assert_unauthorized
    end

    it "should return a list of alerts" do
      token_user
      l1 = LogSession.create(user: @user, author: @user, :device => @user.devices[0], log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'asdf'}})
      l2 = LogSession.create(user: @user, author: @user, :device => @user.devices[0], log_type: 'note', data: {'notify_user' => true, 'author_contact' => {'id' => 'a3a4t42', 'name' => 'Bob'}, 'note' => {'text' => 'asdf'}})
      LogSession.where(id: l1.id).update_all(created_at: 1.hour.ago)
      get 'alerts', params: {'user_id' => @user.global_id}
      json = assert_success_json
      expect(json['alert']).to_not eq(nil)
      expect(json['alert'].length).to eq(2)
      expect(json['alert'][0]['id']).to eq(Webhook.get_record_code(l2))
      expect(json['alert'][1]['id']).to eq(Webhook.get_record_code(l1))
      expect(json['alert'][0]['author']['name']).to eq("Bob")
    end

    it "should not include invalid sessions" do
      token_user
      l1 = LogSession.create(user: @user, author: @user, :device => @user.devices[0], log_type: 'note', data: {'notify_user' => false})
      l2 = LogSession.create(user: @user, author: @user, :device => @user.devices[0], log_type: 'session')
      l3 = LogSession.create(user: @user, author: @user, :device => @user.devices[0], log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'bacon rocks'}})
      get 'alerts', params: {'user_id' => @user.global_id}
      json = assert_success_json
      expect(json['alert']).to_not eq(nil)
      expect(json['alert'].length).to eq(1)
      expect(json['alert'][0]['id']).to eq(Webhook.get_record_code(l3))
      expect(json['alert'][0]['text']).to eq('bacon rocks')
      expect(json['alert'][0]['author']['name']).to eq(@user.user_name)
    end

    it "should not include cleared sessions" do
      token_user
      l1 = LogSession.create(user: @user, author: @user, :device => @user.devices[0], log_type: 'note', data: {'notify_user' => false})
      l2 = LogSession.create(user: @user, author: @user, :device => @user.devices[0], log_type: 'session')
      l3 = LogSession.create(user: @user, author: @user, :device => @user.devices[0], log_type: 'note', data: {'notify_user' => true, 'cleared' => true, 'note' => {'text' => 'bacon rocks'}})
      get 'alerts', params: {'user_id' => @user.global_id}
      json = assert_success_json
      expect(json['alert']).to_not eq(nil)
      expect(json['alert'].length).to eq(0)
    end

    it "does not show a supervisor the quoted message from a privately logged communicator's log" do
      token_user
      communicator = User.create
      communicator.settings['preferences']['private_logging'] = true
      communicator.save
      User.link_supervisor_to_user(@user, communicator)
      d = Device.create(user: communicator)
      quoted = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'note' => {'text' => 'private words'}})
      LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'my reply', 'prior' => 'private words', 'prior_record_code' => Webhook.get_record_code(quoted)}})
      get 'alerts', params: {'user_id' => communicator.global_id}
      json = assert_success_json
      expect(json['alert'].length).to eq(1)
      expect(json['alert'][0]['text']).to eq('my reply')
      expect(json['alert'][0]['prior']).to eq(nil)
    end

    it "does not show the quoted private message to an admin acting as the communicator" do
      token_user
      admin_org = Organization.create(admin: true, settings: { 'total_licenses' => 1 })
      admin_org.add_manager(@user.user_name, true)
      communicator = User.create
      communicator.settings['preferences']['private_logging'] = true
      communicator.save
      d = Device.create(user: communicator)
      quoted = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'note' => {'text' => 'private words'}})
      LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'my reply', 'prior' => 'private words', 'prior_record_code' => Webhook.get_record_code(quoted)}})
      request.headers['X-As-User-Id'] = communicator.global_id
      get 'alerts', params: {'user_id' => communicator.global_id}
      json = assert_success_json
      expect(json['alert'].length).to eq(1)
      expect(json['alert'][0]['prior']).to eq(nil)
    end

    it "judges the quote by the supervisor an admin acts as, not by the admin" do
      token_user
      admin_org = Organization.create(admin: true, settings: { 'total_licenses' => 1 })
      admin_org.add_manager(@user.user_name, true)
      communicator = User.create
      supervisor = User.create
      co_supervisor = User.create
      User.link_supervisor_to_user(supervisor, communicator)
      User.link_supervisor_to_user(co_supervisor, communicator)
      cd = Device.create(user: communicator)
      td = Device.create(user: co_supervisor)
      quoted = LogSession.create(user: co_supervisor, author: co_supervisor, device: td, log_type: 'note', data: {'note' => {'text' => 'co-supervisor words'}})
      LogSession.create(user: communicator, author: communicator, device: cd, log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'my reply', 'prior' => 'co-supervisor words', 'prior_record_code' => Webhook.get_record_code(quoted)}})
      expect(LogSession.saved_quote_readable?(LogSession.last, @user.reload)).to eq(true)
      request.headers['X-As-User-Id'] = supervisor.global_id
      get 'alerts', params: {'user_id' => communicator.global_id}
      json = assert_success_json
      expect(json['alert'].length).to eq(1)
      expect(json['alert'][0]['text']).to eq('my reply')
      expect(json['alert'][0]['prior']).to eq(nil)
    end

    it "still shows the quoted message to the communicator and to a supervisor who may read it" do
      token_user
      d = @user.devices[0]
      quoted = LogSession.create(user: @user, author: @user, device: d, log_type: 'note', data: {'note' => {'text' => 'earlier words'}})
      LogSession.create(user: @user, author: @user, device: d, log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'my reply', 'prior' => 'earlier words', 'prior_record_code' => Webhook.get_record_code(quoted)}})
      get 'alerts', params: {'user_id' => @user.global_id}
      json = assert_success_json
      expect(json['alert'][0]['prior']).to eq('earlier words')

      communicator = User.create
      User.link_supervisor_to_user(@user, communicator)
      cd = Device.create(user: communicator)
      quoted = LogSession.create(user: communicator, author: communicator, device: cd, log_type: 'note', data: {'note' => {'text' => 'readable words'}})
      LogSession.create(user: communicator, author: communicator, device: cd, log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'my reply', 'prior' => 'readable words', 'prior_record_code' => Webhook.get_record_code(quoted)}})
      get 'alerts', params: {'user_id' => communicator.global_id}
      json = assert_success_json
      expect(json['alert'][0]['prior']).to eq('readable words')
    end
  end

  describe "GET ws_settings" do
    before do
      @orig_verifier = ENV['LLWEBSOCKET_SHARED_VERIFIER']
      @orig_key = ENV['LLWEBSOCKET_ENCRYPTION_KEY']
      ENV['LLWEBSOCKET_SHARED_VERIFIER'] = 'test_websocket_verifier'
      ENV['LLWEBSOCKET_ENCRYPTION_KEY'] = 'test_websocket_encryption_key'
    end
    after do
      ENV['LLWEBSOCKET_SHARED_VERIFIER'] = @orig_verifier
      ENV['LLWEBSOCKET_ENCRYPTION_KEY'] = @orig_key
    end
    it 'should require authentication' do
      get 'ws_settings', params: {user_id: ''}
      assert_missing_token
    end

    it 'should require a user_id' do
      token_user
      get 'ws_settings', params: {user_id: 'some'}
      assert_not_found('some')
    end

    it 'should require authorization' do
      token_user
      u = User.create
      get 'ws_settings', params: {user_id: u.global_id}
      assert_unauthorized
    end

    it 'should return room info for self' do
      token_user
      get 'ws_settings', params: {user_id: 'self'}
      json = assert_success_json
      expect(json['user_id']).to eq(@user.global_id)
      expect(json['ws_user_id']).to_not eq(nil)
      expect(json['my_device_id']).to match(/me\$.+\$.+/)
      code, ts = json['verifier'].split(/:/, 2)
      expect(ts.to_i).to be > 5.seconds.ago.to_i
      expect(ts.to_i).to be < 5.seconds.from_now.to_i
      expect(code).to eq(GoSecure.sha512("#{json['ws_user_id']}:#{json['my_device_id']}:#{ts}", "room_join_verifier", ENV['LLWEBSOCKET_SHARED_VERIFIER'])[0, 30])
      expect(json['supervisees']).to eq(nil)
    end

    it "should include room info for supervisees on self" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      get 'ws_settings', params: {user_id: 'self'}
      json = assert_success_json
      expect(json['user_id']).to eq(@user.global_id)
      expect(json['ws_user_id']).to_not eq(nil)
      expect(json['my_device_id']).to match(/me\$.+\$.+/)
      code, ts = json['verifier'].split(/:/, 2)
      expect(ts.to_i).to be > 5.seconds.ago.to_i
      expect(ts.to_i).to be < 5.seconds.from_now.to_i
      expect(code).to eq(GoSecure.sha512("#{json['ws_user_id']}:#{json['my_device_id']}:#{ts}", "room_join_verifier", ENV['LLWEBSOCKET_SHARED_VERIFIER'])[0, 30])
      expect(json['supervisees'].length).to eq(1)
      expect(json['supervisees'][0]['user_id']).to eq(u.global_id)
      expect(json['supervisees'][0]['ws_user_id']).to_not eq(nil)
      expect(json['supervisees'][0]['my_device_id']).to match(/.+\$.+/)
      expect(json['supervisees'][0]['my_device_id']).to_not match(/^me\$/)
      expect(json['supervisees'][0]['verifier']).to_not eq(json['verifier'])
    end

    it 'should return room info for a supervisee' do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      get 'ws_settings', params: {user_id: u.global_id}
      json = assert_success_json
      expect(json['user_id']).to eq(u.global_id)
      expect(json['ws_user_id']).to_not eq(nil)
      expect(json['my_device_id']).to match(/.+\$.+/)
      expect(json['my_device_id']).to_not match(/^me\$/)
      code, ts = json['verifier'].split(/:/, 2)
      expect(ts.to_i).to be > 5.seconds.ago.to_i
      expect(ts.to_i).to be < 5.seconds.from_now.to_i
      expect(code).to eq(GoSecure.sha512("#{json['ws_user_id']}:#{json['my_device_id']}:#{ts}", "room_join_verifier", ENV['LLWEBSOCKET_SHARED_VERIFIER'])[0, 30])
      expect(json['supervisees']).to eq(nil)
    end

    it 'should return room info for a communicator I am an admin for' do
      token_user
      u = User.create
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      o.add_user(u.user_name, false)
      get 'ws_settings', params: {user_id: u.global_id}
      json = assert_success_json
      expect(json['user_id']).to eq(u.global_id)
      expect(json['ws_user_id']).to_not eq(nil)
      expect(json['my_device_id']).to match(/.+\$.+/)
      expect(json['my_device_id']).to_not match(/^me\$/)
      code, ts = json['verifier'].split(/:/, 2)
      expect(ts.to_i).to be > 5.seconds.ago.to_i
      expect(ts.to_i).to be < 5.seconds.from_now.to_i
      expect(code).to eq(GoSecure.sha512("#{json['ws_user_id']}:#{json['my_device_id']}:#{ts}", "room_join_verifier", ENV['LLWEBSOCKET_SHARED_VERIFIER'])[0, 30])
      expect(json['supervisees']).to eq(nil)
    end

    it "should not include room info for supervisees on a different supervisor" do
      token_user
      u1 = User.create
      u2 = User.create
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(@user.user_name, true)
      o.add_supervisor(u1.user_name, false)
      User.link_supervisor_to_user(u1, u2)
      get 'ws_settings', params: {user_id: u1.global_id}
      json = assert_success_json
      expect(json['user_id']).to eq(u1.global_id)
      expect(json['ws_user_id']).to_not eq(nil)
      expect(json['my_device_id']).to match(/.+\$.+/)
      expect(json['my_device_id']).to_not match(/^me\$/)
      code, ts = json['verifier'].split(/:/, 2)
      expect(ts.to_i).to be > 5.seconds.ago.to_i
      expect(ts.to_i).to be < 5.seconds.from_now.to_i
      expect(code).to eq(GoSecure.sha512("#{json['ws_user_id']}:#{json['my_device_id']}:#{ts}", "room_join_verifier", ENV['LLWEBSOCKET_SHARED_VERIFIER'])[0, 30])
      expect(json['supervisees'].length).to eq(1)
      expect(json['supervisees'][0]['user_id']).to eq(u2.global_id)
      expect(json['supervisees'][0]['ws_user_id']).to_not eq(nil)
      expect(json['supervisees'][0]['my_device_id']).to eq(nil)
      expect(json['supervisees'][0]['verifier']).to eq(nil)
    end

    it "should not list a district manager's therapist's out-of-org caseload" do
      token_user
      supporter = User.create
      inside = User.create
      outside = User.create
      o = Organization.create(:settings => {'total_licenses' => 4})
      o.add_manager(@user.user_name, true)
      o.add_supervisor(supporter.user_name, false)
      o.add_user(inside.user_name, false)
      User.link_supervisor_to_user(supporter, inside)
      User.link_supervisor_to_user(supporter, outside)
      @user.reload
      supporter.reload

      get 'ws_settings', params: {user_id: supporter.global_id}
      json = assert_success_json
      ids = (json['supervisees'] || []).map { |s| s['user_id'] }
      expect(ids).to include(inside.global_id)
      expect(ids).to_not include(outside.global_id)
      (json['supervisees'] || []).each do |row|
        expect(row['verifier']).to eq(nil)
      end
    end

    it 'should have a consistent iv for multiple requests in the same session' do
      token_user
      get 'ws_settings', params: {user_id: 'self'}
      json = assert_success_json
      expect(json['my_device_id']).to match(/me\$.+\$.+/)
      code, ts = json['verifier'].split(/:/, 2)
      expect(ts.to_i).to be > 5.seconds.ago.to_i
      expect(ts.to_i).to be < 5.seconds.from_now.to_i
      expect(code).to eq(GoSecure.sha512("#{json['ws_user_id']}:#{json['my_device_id']}:#{ts}", "room_join_verifier", ENV['LLWEBSOCKET_SHARED_VERIFIER'])[0, 30])

      get 'ws_settings', params: {user_id: 'self'}
      json2 = assert_success_json
      expect(json2['my_device_id']).to match(/me\$.+\$.+/)
      code, ts = json2['verifier'].split(/:/, 2)
      expect(json2['my_device_id']).to eq(json['my_device_id'])
    end
  end

  describe "GET ws_lookup" do
    before do
      @orig_verifier = ENV['LLWEBSOCKET_SHARED_VERIFIER']
      @orig_key = ENV['LLWEBSOCKET_ENCRYPTION_KEY']
      ENV['LLWEBSOCKET_SHARED_VERIFIER'] = 'test_websocket_verifier'
      ENV['LLWEBSOCKET_ENCRYPTION_KEY'] = 'test_websocket_encryption_key'
    end
    after do
      ENV['LLWEBSOCKET_SHARED_VERIFIER'] = @orig_verifier
      ENV['LLWEBSOCKET_ENCRYPTION_KEY'] = @orig_key
    end
    it 'should require authentication' do
      get 'ws_lookup', params: {user_id: ''}
      assert_missing_token
    end

    it 'should require a user_id' do
      token_user
      get 'ws_lookup', params: {user_id: ''}
      assert_error('user_id required')
    end

    it 'should error gracefully on bad decrypt' do
      token_user
      get 'ws_lookup', params: {user_id: 'asdf'}
      assert_error('invalid decryption')
    end

    it 'should error on invalid user_id' do
      token_user
      str = GoSecure.encrypt("bad_user.bacon", 'ws_device_id_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).map(&:strip).join('$')
      get 'ws_lookup', params: {user_id: str}
      assert_not_found('bad_user')
    end

    it 'should require authorization' do
      token_user
      u = User.create
      str = GoSecure.encrypt("#{u.global_id}.bacon", 'ws_device_id_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).map(&:strip).join('$')
      get 'ws_lookup', params: {user_id: str}
      assert_unauthorized
    end

    it 'should allow supervisee to look up supervisors' do
      token_user
      u = User.create
      User.link_supervisor_to_user(u, @user)
      str = GoSecure.encrypt("#{u.global_id}.bacon", 'ws_device_id_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).map(&:strip).join('$')
      get 'ws_lookup', params: {user_id: str}
      json = assert_success_json
      expect(json['user_id']).to eq(u.global_id)
      expect(json['user_name']).to eq(u.user_name)
      expect(json['device_id']).to eq('bacon')
    end

    it 'should allow supervisee to look up following admins' do
      token_user
      u = User.create
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      o.add_manager(u.user_name, true)
      str = GoSecure.encrypt("#{u.global_id}.bacon", 'ws_device_id_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).map(&:strip).join('$')
      get 'ws_lookup', params: {user_id: str}
      json = assert_success_json
      expect(json['user_id']).to eq(u.global_id)
      expect(json['user_name']).to eq(u.user_name)
      expect(json['device_id']).to eq('bacon')
    end

    it 'should return user data' do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      str = GoSecure.encrypt("#{u.global_id}.bacon", 'ws_device_id_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).map(&:strip).join('$')
      get 'ws_lookup', params: {user_id: str}
      json = assert_success_json
      expect(json['user_id']).to eq(u.global_id)
      expect(json['user_name']).to eq(u.user_name)
      expect(json['device_id']).to eq('bacon')
    end

    it 'should filter "me" prefix' do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      str = GoSecure.encrypt("#{u.global_id}.bacon", 'ws_device_id_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).map(&:strip).join('$')
      get 'ws_lookup', params: {user_id: "me$#{str}"}
      json = assert_success_json
      expect(json['user_id']).to eq(u.global_id)
      expect(json['user_name']).to eq(u.user_name)
      expect(json['device_id']).to eq('bacon')
    end
  end

  describe "POST ws_encrypt" do
    before do
      @orig_key = ENV['LLWEBSOCKET_ENCRYPTION_KEY']
      ENV['LLWEBSOCKET_ENCRYPTION_KEY'] = 'test_websocket_encryption_key'
    end
    after do
      ENV['LLWEBSOCKET_ENCRYPTION_KEY'] = @orig_key
    end
    it 'should require authentication' do
      post 'ws_encrypt', params: {user_id: 'whatever'}
      assert_missing_token
    end

    it 'should require a valid user' do
      token_user
      post 'ws_encrypt', params: {user_id: 'whatever'}
      assert_not_found('whatever')
    end

    it 'should require authorization' do
      token_user
      u = User.create
      post 'ws_encrypt', params: {user_id: u.global_id}
      assert_unauthorized
    end

    it 'should require matching user_id' do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      post 'ws_encrypt', params: {user_id: u.global_id, text: "something cool"}
      json = assert_success_json
      expect(json['user_id']).to eq(u.global_id)
      str, iv = json['encoded'].split(/\$/)
      user_id, text = GoSecure.decrypt(str, iv, 'ws_content_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).split(/\./, 2)
      expect(user_id).to eq(u.global_id)
      expect(text).to eq("something cool")
    end
  end

  describe "POST ws_decrypt" do
    before do
      @orig_key = ENV['LLWEBSOCKET_ENCRYPTION_KEY']
      ENV['LLWEBSOCKET_ENCRYPTION_KEY'] = 'test_websocket_encryption_key'
    end
    after do
      ENV['LLWEBSOCKET_ENCRYPTION_KEY'] = @orig_key
    end
    it 'should require authentication' do
      post 'ws_decrypt', params: {user_id: 'whatever'}
      assert_missing_token
    end

    it 'should require a valid user' do
      token_user
      post 'ws_decrypt', params: {user_id: 'whatever'}
      assert_not_found('whatever')
    end

    it 'should require authorization' do
      token_user
      u = User.create
      post 'ws_decrypt', params: {user_id: u.global_id}
      assert_unauthorized
    end

    it 'should require matching user_id' do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      str = GoSecure.encrypt("bad_user.bacon", 'ws_content_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).map(&:strip).join('$')
      post 'ws_decrypt', params: {user_id: u.global_id, text: str}
      assert_error('user_id mismatch')
    end

    it 'should decrypt correctly' do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      str = GoSecure.encrypt("#{u.global_id}.bacon", 'ws_content_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).map(&:strip).join('$')
      post 'ws_decrypt', params: {user_id: u.global_id, text: str}
      json = assert_success_json
      expect(json['decoded']).to eq('bacon')
    end

    it 'should error gracefully on bad decrypt' do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      str = GoSecure.encrypt("#{u.global_id}.bacon", 'ws_content_encrypted', ENV['LLWEBSOCKET_ENCRYPTION_KEY']).map(&:strip).join('$')
      post 'ws_decrypt', params: {user_id: u.global_id, text: "aasdsf"}
      assert_error('invalid decryption')
    end
  end

  describe "valet_credentials" do
    it "should require an api token" do
      get :valet_credentials, :params => {user_id: 'asdf'}
      assert_missing_token
    end

    it "should require a valid user" do
      token_user
      get :valet_credentials, :params => {user_id: 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require authorization" do
      token_user
      u = User.create
      get :valet_credentials, :params => {user_id: u.global_id}
      assert_unauthorized
    end

    it "should generate a valid credential" do
      token_user
      @user.set_valet_password('bacon')
      @user.save
      get :valet_credentials, :params => {user_id: @user.global_id}
      json = assert_success_json
      expect(json['user_name']).to eq("model@#{@user.global_id.sub(/_/, '.')}")
      expect(json['password']).to_not eq(nil)
      expect(json['url']).to_not eq(nil)
      @user.assert_valet_mode!
      expect(@user.valid_password?(json['password'])).to eq(true)
    end

    it "should not generate if no valet password set" do
      token_user
      get :valet_credentials, :params => {user_id: @user.global_id}
      assert_unauthorized
    end

    it "should not allow supervisors to generate" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      u.set_valet_password('bacon')
      u.save
      get :valet_credentials, :params => {user_id: u.global_id}
      assert_unauthorized
    end

    it "should not allow a modeling session to generate" do
      valet_token_user
      @user.set_valet_password('bacon')
      @user.save
      get :valet_credentials, :params => {user_id: @user.global_id}
      assert_unauthorized
    end
  end

  describe "update_2fa" do
    it "should require an access token" do
      post :update_2fa, params: {'user_id' => 'asdf'}
      assert_missing_token
    end

    it "should require a valid user" do
      token_user
      post :update_2fa, params: {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end


    # def update_2fa
    #   user = User.find_by_path(params['user_id'])
    #   return unless exists?(user, params['user_id'])
    #   return unless allowed?(user, 'edit')
    #   if params['action_2fa'] == 'enable' || (params['action_2fa'] == 'reset' && (user.settings['2fa'] || user.settings['tmp_2fa']))
    #     user.assert_2fa!(user.global_id == @api_user.global_id)
    #   elsif params['action_2fa'] == 'disable'
    #     user.settings.delete('2fa')
    #     user.settings.delete('tmp_2fa')
    #     user.save
    #   elsif params['action_2fa'] == 'confirm'
    #     ts = user.valid_2fa?(params['code_2fa'])
    #     return api_error 400, {error: "invalid code: #{params['code_2fa']}"} unless ts
    #   else
    #     return api_error 400, {error: "unregognized action: #{params['action_2fa']}"}
    #   end
    #   res = {updated: true, state: user.state_2fa}
    #   res[:uri] = user.uri_2fa if (user.settings || {})['tmp_2fa']
    #   render json: res
    # end
    it "should require edit permission on the user" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, false)
      post :update_2fa, params: {'user_id' => u.global_id}
      assert_unauthorized
    end

    it "should not let a supervisor turn on 2FA for someone else" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, true)
      post :update_2fa, params: {'user_id' => u.global_id, 'action_2fa' => 'enable'}
      assert_error('only the account holder can turn on 2FA', 400)
      u.reload
      expect(u.settings['2fa']).to eq(nil)
      expect(u.settings['tmp_2fa']).to eq(nil)
    end
    
    it "should allow resetting" do
      token_user
      # This sign-in entered a code, as one made after the account turned on 2FA would have.
      @device.settings['2fa'] = {'last_otp' => Time.now.to_i}
      @device.save!
      @user.assert_2fa!
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'reset'}
      json = assert_success_json
      expect(json['updated']).to eq(true)
      expect(json['state']).to eq({'required' => true, 'verified' => false})
      expect(json['uri']).to_not eq(nil)
    end

    it "should not allow resetting if not already set" do
      token_user
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'reset'}
      assert_error('unregognized action: reset')
    end

    it "should not let a supervisor reset or confirm 2FA for someone else" do
      token_user
      u = User.create
      u.assert_2fa!
      secret = u.reload.settings['2fa']['secret']
      User.link_supervisor_to_user(@user, u, nil, true)
      post :update_2fa, params: {'user_id' => u.global_id, 'action_2fa' => 'reset'}
      assert_error('only the account holder can turn on 2FA', 400)
      post :update_2fa, params: {'user_id' => u.global_id, 'action_2fa' => 'confirm', 'code_2fa' => ROTP::TOTP.new(secret).now}
      assert_error('only the account holder can turn on 2FA', 400)
      expect(u.reload.settings['2fa']['secret']).to eq(secret)
    end

    it "should still let a supervisor turn off 2FA for someone else" do
      token_user
      u = User.create
      u.assert_2fa!
      User.link_supervisor_to_user(@user, u, nil, true)
      post :update_2fa, params: {'user_id' => u.global_id, 'action_2fa' => 'disable'}
      json = assert_success_json
      expect(json['state']).to eq({'required' => false})
    end

    it "should not turn on 2FA while acting as another user" do
      admin_org = Organization.admin || Organization.create!(admin: true)
      token_user
      admin_org.add_manager(@user.user_name, true)
      u = User.create
      post :update_2fa, params: {'user_id' => u.global_id, 'as_user_id' => u.global_id, 'action_2fa' => 'enable'}
      assert_error('only the account holder can turn on 2FA', 400)
      u.reload
      expect(u.settings['2fa']).to eq(nil)
      expect(u.settings['tmp_2fa']).to eq(nil)
    end

    it "should not set enablement as required without code confirmation" do
      token_user
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'enable'}
      json = assert_success_json
      expect(json['updated']).to eq(true)
      expect(json['state']).to eq({'required' => false})
      expect(json['uri']).to_not eq(nil)
    end

    it "should allow disabling" do
      token_user
      # This sign-in entered a code, as one made after the account turned on 2FA would have.
      @device.settings['2fa'] = {'last_otp' => Time.now.to_i}
      @device.save!
      @user.assert_2fa!
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'disable'}
      json = assert_success_json
      expect(json['updated']).to eq(true)
      expect(json['state']).to eq({'required' => false})
      expect(json['uri']).to eq(nil)
    end

    it "should allow confirming a temp config" do
      token_user
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'enable'}
      json = assert_success_json
      expect(json['updated']).to eq(true)
      expect(json['state']).to eq({'required' => false})
      expect(json['uri']).to_not eq(nil)

      @user.reload
      expect(@user.settings['tmp_2fa']).to_not eq(nil)
      expect(@user.settings['2fa']).to eq(nil)
      totp = ROTP::TOTP.new(@user.settings['tmp_2fa']['secret'], issuer: 'LingoLinq')
      code = totp.at(Time.now)
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'confirm', 'code_2fa' => code}
      json = assert_success_json
      expect(json['updated']).to eq(true)
      @user.reload
      expect(@user.settings['2fa']).to_not eq(nil)
      expect(@user.settings['tmp_2fa']).to eq(nil)
    end

    it "should error in incorrect temp config confirmation" do
      token_user
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'enable'}
      json = assert_success_json
      expect(json['updated']).to eq(true)
      expect(json['state']).to eq({'required' => false})
      expect(json['uri']).to_not eq(nil)

      @user.reload
      expect(@user.settings['tmp_2fa']).to_not eq(nil)
      expect(@user.settings['2fa']).to eq(nil)
      totp = ROTP::TOTP.new(@user.settings['tmp_2fa']['secret'], issuer: 'LingoLinq')
      code = totp.at(Time.now)
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'confirm', 'code_2fa' => '0000009'}
      assert_error("invalid code: 0000009")
      @user.reload
      expect(@user.settings['tmp_2fa']).to_not eq(nil)
      expect(@user.settings['2fa']).to eq(nil)
    end

    it "should persist the temp config as permanent if confirmed" do
      token_user
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'enable'}
      json = assert_success_json
      expect(json['updated']).to eq(true)
      expect(json['state']).to eq({'required' => false})
      expect(json['uri']).to_not eq(nil)

      @user.reload
      expect(@user.settings['tmp_2fa']).to_not eq(nil)
      expect(@user.settings['2fa']).to eq(nil)
      secret = @user.settings['tmp_2fa']['secret']
      totp = ROTP::TOTP.new(secret, issuer: 'LingoLinq')
      code = totp.at(Time.now)
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'confirm', 'code_2fa' => code}
      json = assert_success_json
      expect(json['updated']).to eq(true)
      @user.reload
      expect(@user.settings['2fa']).to_not eq(nil)
      expect(@user.settings['tmp_2fa']).to eq(nil)
      expect(@user.settings['2fa']['secret']).to eq(secret)
      expect(@user.settings['2fa']['last_otp']).to_not eq(nil)
    end
  end

  describe "reset_eval" do
    it "should require a valid api token" do
      post 'reset_eval', params: {user_id: 'asdf'}
      assert_missing_token
    end

    it "should require a valid user" do
      token_user
      post 'reset_eval', params: {user_id: 'asdf'}
      assert_not_found('asdf')
    end

    it "should not allow a supervised user to reset their own eval" do
      sup = User.create
      token_user
      User.link_supervisor_to_user(sup, @user)
      post 'reset_eval', params: {user_id: @user.global_id}
      assert_unauthorized
    end

    it "should not allow an org-managed user to reset their own eval" do
      o = Organization.create
      token_user
      o.add_user(@user.user_name, false, false)
      @user.reload
      post 'reset_eval', params: {user_id: @user.global_id}
      assert_unauthorized
    end

    it "should error if not an eval account" do
      token_user
      post 'reset_eval', params: {user_id: @user.global_id}
      assert_error("not an eval account", 400)
    end

    it "should allow a standalone eval to reset itself" do
      token_user
      @user.settings['subscription'] = {'eval_account' => true}
      @user.save
      expect(@user.eval_account?).to eq(true)
      post 'reset_eval', params: {user_id: @user.global_id}
      json = assert_success_json
      expect(json['progress']).to_not eq(nil)
    end

    it "should return a progress object" do
      token_user
      @user.settings['subscription'] = {'eval_account' => true}
      @user.save
      expect(@user.eval_account?).to eq(true)
      post 'reset_eval', params: {user_id: @user.global_id}
      json = assert_success_json
      expect(json['progress']).to_not eq(nil)
      p = Progress.find_by_path(json['progress']['id'])
      expect(p.settings).to eq({'class' => 'User', 'id' => @user.id, 'method' => 'reset_eval', 'state' => 'pending', 'arguments' => [@user.devices[0].global_id, {'email' => nil, 'home_board_key' => nil, 'password' => nil, 'symbol_library' => nil}], 'for_user_global_id' => @user.global_id})
    end
  end

  describe "generate_start_code" do
    it "should require a token" do
      post 'start_code', params: {user_id: 'whatever'}
      assert_missing_token
    end

    it "should require a valid user" do
      token_user
      post 'start_code', params: {user_id: 'none'}
      assert_not_found('none')
    end

    it "should require edit permission" do
      token_user
      u = User.create
      post 'start_code', params: {user_id: u.global_id}
      assert_unauthorized
    end

    it "should require a supervisor role" do
      token_user
      post 'start_code', params: {user_id: @user.global_id}
      assert_unauthorized
    end

    it "should return an activation code" do
      token_user
      @user.settings['preferences']['role'] = 'supporter'
      @user.save
      post 'start_code', params: {user_id: @user.global_id}
      json = assert_success_json
      expect(json['code']).to_not eq(nil)
      pre, rnd, verifier = json['code'].split(/\s/)
      type = pre[0]
      id = pre[1..-1]
      expect(type).to eq('9')
      expect(id).to eq(@user.global_id.sub(/_/, '0'))
      @user.reload
      expect(@user.settings['activation_settings']["#{type}#{rnd}"]).to_not eq(nil)
      expect(@user.settings['activation_settings']["#{type}#{rnd}"]).to eq({
      })
    end

    it "should record settings" do
      token_user
      @user.settings['preferences']['role'] = 'supporter'
      @user.save
      ts = 4.weeks.from_now.to_i
      post 'start_code', params: {user_id: @user.global_id, overrides: {
        'supervisors' => ['a', 'b'],
        'limit' => 5,
        'locale' => 'fr',
        'symbol_library' => 'symbolstix',
        'expires' => ts
      }}
      json = assert_success_json
      expect(json['code']).to_not eq(nil)
      pre, rnd, verifier = json['code'].split(/\s/)
      type = pre[0]
      id = pre[1..-1]
      expect(type).to eq('9')
      expect(id).to eq(@user.global_id.sub(/_/, '0'))
      @user.reload
      expect(@user.settings['activation_settings']["#{type}#{rnd}"]).to_not eq(nil)
      expect(@user.settings['activation_settings']["#{type}#{rnd}"]).to eq({
        'limit' => 5,
        'expires' => ts,
        'locale' => 'fr',
        'symbol_library' => 'symbolstix'
      })
      res = Organization.parse_activation_code(json['code'])
      expect(res).to_not eq(false)
      expect(res[:target]).to eq(@user)
      expect(res[:disabled]).to eq(false)
      expect(res[:key]).to eq("9#{rnd}")
      expect(res[:overrides]).to eq({"locale"=>"fr", "symbol_library"=>"symbolstix"})
    end

    it "should allow a custom start code" do
      token_user
      @user.settings['preferences']['role'] = 'supporter'
      @user.save
      post 'start_code', params: {user_id: @user.global_id, overrides: {
        'proposed_code' => 'asdfasdf'
      }}
      json = assert_success_json
      expect(json['code']).to eq('asdfasdf')
    end

    it "should error on taken custom code" do
      token_user
      @user.settings['preferences']['role'] = 'supporter'
      @user.save
      Organization.activation_code(@user, {'proposed_code' => 'asdfasdf'})
      post 'start_code', params: {user_id: @user.global_id, overrides: {
        'proposed_code' => 'asdfasdf'
      }}
      assert_error('code is taken')
    end

    it "should error on too-short code" do
      token_user
      @user.settings['preferences']['role'] = 'supporter'
      @user.save
      post 'start_code', params: {user_id: @user.global_id, overrides: {
        'proposed_code' => 'asdf'
      }}
      assert_error('code is too short')
    end

    it "should allow deleting a custom code" do
      token_user
      @user.settings['preferences']['role'] = 'supporter'
      @user.save
      Organization.activation_code(@user, {'proposed_code' => 'asdfasdf'})
      post 'start_code', params: {user_id: @user.global_id,
        'delete' => true,
        'code' => 'asdfasdf'
      }
      json = assert_success_json
      expect(json).to eq({'code' => 'asdfasdf', 'deleted' => true})
    end 

    it "should allow deleting a default code" do
      token_user
      @user.settings['preferences']['role'] = 'supporter'
      @user.save
      code = Organization.activation_code(@user, {})
      post 'start_code', params: {user_id: @user.global_id, 
        'delete' => true,
        'code' => code
      }
      json = assert_success_json
      expect(json).to eq({'code' => code, 'deleted' => true})
    end 

    it "should error on missing code deletion" do
      token_user
      @user.settings['preferences']['role'] = 'supporter'
      @user.save
      code = Organization.activation_code(@user, {})
      post 'start_code', params: {user_id: @user.global_id, 
        'delete' => true,
        'code' => "whatever"
      }
      assert_error('code not found')
    end
  end

  describe "boards" do
    it "should require an api token" do
      get 'boards', params: {user_id: 'asdf'}
      assert_missing_token
    end

    it "should require a valid user" do
      token_user
      get 'boards', params: {user_id: 'asdf'}
      assert_not_found('asdf')
    end

    it "should require modeling permission" do
      token_user
      u = User.create
      get 'boards', params: {user_id: u.global_id}
      assert_unauthorized
    end

    it "should error for more than 25 ids" do
      token_user
      get 'boards', params: {user_id: @user.global_id, ids: (['1'] * 26).join(',')}
      assert_error('too many ids')
    end

    it "should return a list of matching boards" do
      token_user
      b1 = Board.create(user: @user)
      b2 = Board.create(user: @user)
      get 'boards', params: {user_id: @user.global_id, ids: [b1.global_id, b2.global_id].join(',')}
      json = assert_success_json
      expect(json.length).to eq(2)
      expect(json.sort_by{|b| b['id'] }[0]['id']).to eq(b1.global_id)
      expect(json.sort_by{|b| b['id'] }[1]['id']).to eq(b2.global_id)
    end

    it "should not return data on unauthorized boards" do
      token_user
      u = User.create
      b = Board.create(user: u)
      get 'boards', params: {user_id: @user.global_id, ids: b.global_id}
      json = assert_success_json
      expect(json).to eq([])
    end

    it "should return shallow clones if specified" do
      token_user
      u = User.create
      b1 = Board.create(user: u, public: true)
      b2 = Board.create(user: @user)
      get 'boards', params: {user_id: @user.global_id, ids: ["#{b1.global_id}-#{@user.global_id}", b2.global_id].join(',')}
      json = assert_success_json
      expect(json.length).to eq(2)
      ids = json.map { |b| b['id'] }.sort
      expect(ids).to eq([b2.global_id, "#{b1.global_id}-#{@user.global_id}"].sort)
    end
  end

  describe "ensure_board_tag" do
    it "should require a valid token" do
      post :ensure_board_tag, params: {user_id: '1_1', tag: 'MyFolder'}
      assert_missing_token
    end

    it "should create an empty folder tag" do
      token_user
      post :ensure_board_tag, params: {user_id: @user.global_id, tag: 'MyFolder'}
      json = assert_success_json
      expect(json['ok']).to eq(true)
      expect(json['board_tags']).to eq(['MyFolder'])
      expect(json['board_tag_map']).to eq({'MyFolder' => []})
      expect(@user.reload.user_extra.settings['board_tags']['MyFolder']).to eq([])
    end

    it "should reject blank tag" do
      token_user
      post :ensure_board_tag, params: {user_id: @user.global_id, tag: '  '}
      expect(response).not_to be_successful
    end
  end

  describe "article_50_disclosure_ack" do
    after(:each) { AuditEvent.delete_all }

    it "should require a valid token" do
      post :article_50_disclosure_ack, params: {user_id: '1_1'}
      assert_missing_token
    end

    it "records the acknowledgement and returns the recorded version" do
      token_user
      post :article_50_disclosure_ack, params: {user_id: @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['article_50_disclosure_shown']).to eq(true)
      expect(json['disclosures_version']).to eq(LingoLinq::Article50Disclosures::CURRENT_VERSION)

      @user.reload
      expect(@user.article_50_disclosure_shown?).to eq(true)
      events = AuditEvent.where(user_key: @user.global_id, event_type: 'article_50_disclosure_shown')
      expect(events.count).to eq(1)
      expect(events.first.data['source']).to eq('modal_ack')
    end

    it "is idempotent on a second identical POST (no second AuditEvent)" do
      token_user
      post :article_50_disclosure_ack, params: {user_id: @user.global_id}
      expect(response).to be_successful

      post :article_50_disclosure_ack, params: {user_id: @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['article_50_disclosure_shown']).to eq(true)

      events = AuditEvent.where(user_key: @user.global_id, event_type: 'article_50_disclosure_shown')
      expect(events.count).to eq(1)
    end

    it "rejects a caller without edit permission on the target user and writes nothing" do
      u = User.create
      token_user
      post :article_50_disclosure_ack, params: {user_id: u.global_id, access_token: @device.tokens[0], check_token: true}
      assert_unauthorized
      expect(u.reload.article_50_disclosure_shown?).to eq(false)
      expect(AuditEvent.where(user_key: u.global_id, event_type: 'article_50_disclosure_shown').count).to eq(0)
    end

    it "ignores a client-supplied source and always records modal_ack" do
      token_user
      post :article_50_disclosure_ack, params: {user_id: @user.global_id, source: 'admin_backfill'}
      expect(response).to be_successful
      @user.reload
      expect(@user.settings['ai_transparency']['source']).to eq('modal_ack')
    end

    it "ignores a client-supplied disclosures_version and always records the current version" do
      token_user
      post :article_50_disclosure_ack, params: {user_id: @user.global_id, disclosures_version: 999}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['disclosures_version']).to eq(LingoLinq::Article50Disclosures::CURRENT_VERSION)
      @user.reload
      expect(@user.settings['ai_transparency']['disclosures_version']).to eq(LingoLinq::Article50Disclosures::CURRENT_VERSION)
    end

    it "persists the request ip and user agent" do
      token_user
      request.env['REMOTE_ADDR'] = '203.0.113.5'
      request.env['HTTP_USER_AGENT'] = 'RSpec Test Agent'
      post :article_50_disclosure_ack, params: {user_id: @user.global_id}
      expect(response).to be_successful
      @user.reload
      expect(@user.settings['ai_transparency']['ip']).to eq('203.0.113.5')
      expect(@user.settings['ai_transparency']['user_agent']).to eq('RSpec Test Agent')
    end
  end

  describe "index admin sign-in" do
    LimitedSignInHelpers::KINDS.each do |kind, wording|
      it "should refuse the user search to an admin manager whose sign-in #{wording}" do
        limited_admin_token(kind, admin_org_manager: true)
        expect(Organization.admin_manager?(@user)).to eq(true)
        get :index, params: {q: 'bob'}
        assert_error 'admins only'
      end
    end

    it "should refuse the user search to someone acting as an admin manager who is not one" do
      admin_org = Organization.admin || Organization.create!(admin: true)
      target = User.create
      admin_org.add_manager(target.user_name, true)
      org = Organization.create
      token_user
      org.add_manager(@user.user_name, true)
      org.add_user(target.user_name, false, false)
      get :index, params: {q: 'bob', as_user_id: target.global_id}
      # An org manager may not act as an admin at all (check_api_token), so the
      # masquerade is refused before the admin check runs.
      expect(assigns[:true_user]).to eq(nil)
      expect(assigns[:api_user]).to eq(@user)
      assert_error 'Invalid masquerade attempt', 400
    end
  end

  describe "update_2fa where 2FA is mandatory" do
    before(:each) do
      allow(Passwords).to receive(:mandatory_admin_2fa_environment?).and_return(true)
    end

    it "does not let the account holder turn it off" do
      token_user
      @device.settings['2fa'] = {'last_otp' => Time.now.to_i}
      @device.save!
      @user.settings['admin'] = true
      @user.save!
      expect(@user.state_2fa[:mandatory]).to eq(true)
      secret = @user.reload.settings['2fa']['secret']
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'disable'}
      assert_error('2FA is required for this account', 400)
      expect(@user.reload.settings['2fa']['secret']).to eq(secret)
    end

    it "does not let someone else turn it off" do
      token_user
      target = User.create
      target.settings['admin'] = true
      target.save!
      User.link_supervisor_to_user(@user, target, nil, true)
      expect(target.state_2fa[:mandatory]).to eq(true)
      secret = target.reload.settings['2fa']['secret']
      post :update_2fa, params: {'user_id' => target.global_id, 'action_2fa' => 'disable'}
      assert_error('2FA is required for this account', 400)
      expect(target.reload.settings['2fa']['secret']).to eq(secret)
    end

    it "still lets an account that is not an admin turn it off" do
      token_user
      @device.settings['2fa'] = {'last_otp' => Time.now.to_i}
      @device.save!
      @user.assert_2fa!
      expect(@user.state_2fa[:mandatory]).to eq(nil)
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'disable'}
      json = assert_success_json
      expect(json['state']).to eq({'required' => false})
      expect(@user.reload.settings['2fa']).to eq(nil)
    end
  end

  describe "update_2fa on the device in use" do
    it "keeps the device that confirmed the code signed in" do
      token_user
      token = @device.tokens[0]
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'enable'}
      assert_success_json
      code = ROTP::TOTP.new(@user.reload.settings['tmp_2fa']['secret'], issuer: 'LingoLinq').now
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'confirm', 'code_2fa' => code}
      json = assert_success_json
      expect(json['state']).to eq({'required' => true, 'verified' => true})
      expect(@device.reload.settings['2fa']['last_otp']).to be_a(Integer)
      res = Device.check_token(token, nil)
      expect(res[:error]).to eq(nil)
      expect(res[:user]).to eq(@user)
    end

    it "signs out the account's other devices when it turns on 2FA" do
      token_user
      other = Device.create(user: @user, developer_key_id: 0, device_key: 'other-device')
      other_token = other.tokens[0]
      expect(Device.check_token(other_token, nil)[:user]).to eq(@user)
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'enable'}
      code = ROTP::TOTP.new(@user.reload.settings['tmp_2fa']['secret'], issuer: 'LingoLinq').now
      post :update_2fa, params: {'user_id' => @user.global_id, 'action_2fa' => 'confirm', 'code_2fa' => code}
      assert_success_json
      expect(Device.check_token(other_token, nil)[:error]).to eq('Invalid token')
    end
  end

  # The "Trust this Device" step sends only its answer, listed as the one preference it changes
  # (frontend components/login-form.js login_followup). The server must keep the device's other
  # settings and every account field it was not sent.
  describe "update, the device-trust answer alone" do
    it "changes the trust keys and keeps the device's other settings and the account" do
      token_user
      key = @device.unique_device_key
      @user.settings['name'] = 'Test Admin'
      @user.settings['email'] = 'test-admin@example.com'
      @user.settings['preferences']['devices'] = {key => {'voice' => {'voice_uris' => ['voice-a']}, 'scanning' => true}}
      @user.save!
      put :update, params: {id: 'self', user: {preferences: {device: {long_token: true, long_token_chosen_at: Time.now.to_i, asserted: true}}, preference_keys: ['device']}}, as: :json
      assert_success_json
      @user.reload
      stored = @user.settings['preferences']['devices'][key]
      expect(stored['long_token']).to eq(true)
      expect(stored['asserted']).to eq(true)
      expect(stored['scanning']).to eq(true)
      expect(stored['voice']['voice_uris']).to eq(['voice-a'])
      expect(@user.settings['name']).to eq('Test Admin')
      expect(@user.settings['email']).to eq('test-admin@example.com')
      expect(@device.reload.settings['long_token']).to eq(true)
    end
  end
end
