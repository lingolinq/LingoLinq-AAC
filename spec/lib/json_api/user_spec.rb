require 'spec_helper'

describe JsonApi::User do
  it "should have defined pagination defaults" do
    expect(JsonApi::User::TYPE_KEY).to eq('user')
    expect(JsonApi::User::DEFAULT_PAGE).to eq(25)
    expect(JsonApi::User::MAX_PAGE).to eq(50)
  end

  describe "build_json" do
    # A deleted district's rooms keep their links until its cleanup runs; they are not listed.
    it "should not list rooms of a destroyed organization in supervised_units" do
      o = Organization.create(:settings => {'total_licenses' => 10})
      o2 = Organization.create(:settings => {'total_licenses' => 10})
      unit = OrganizationUnit.create(:organization => o)
      live_unit = OrganizationUnit.create(:organization => o2)
      sup = User.create
      comm = User.create
      comm2 = User.create
      o.add_supervisor(sup.user_name, false)
      o2.add_supervisor(sup.user_name, false)
      o.add_user(comm.user_name, false, false)
      o2.add_user(comm2.user_name, false, false)
      unit.add_supervisor(sup.user_name)
      unit.add_communicator(comm.user_name)
      live_unit.add_supervisor(sup.user_name)
      live_unit.add_communicator(comm2.user_name)
      Worker.process_queues
      json = JsonApi::User.build_json(User.find(sup.id), permissions: User.find(sup.id))
      expect(json['supervised_units'].map{|u| u['id'] }.sort).to eq([unit.global_id, live_unit.global_id].sort)

      o.reload.destroy
      Worker.flush_queues

      json = JsonApi::User.build_json(User.find(sup.id), permissions: User.find(sup.id))
      expect(json['supervised_units'].map{|u| u['id'] }).to eq([live_unit.global_id])
    end

    it "should not include unlisted settings" do
      u = User.create(settings: {'hat' => 'black'})
      expect(JsonApi::User.build_json(u).keys).not_to be_include('hat')
    end
    
    it "should include appropriate attributes" do
      u = User.create(settings: {'hat' => 'black'})
      ['id', 'user_name', 'avatar_url'].each do |key|
        expect(JsonApi::User.build_json(u).keys).to be_include(key)
      end
    end
    
    it "should include a correct gravatar url if profile is visible" do
      u = User.create(settings: {'email' => 'bob@example.com', 'public' => true})
      expect(JsonApi::User.build_json(u)['avatar_url']).to match(%r{\A#{Regexp.escape(JsonApi::Json.absolute_host)}/avatars/avatar-\d\.png\z}) # the app's own copy (Traci, 2026-11-23)
    end
    
    it "should include a silhouette url if profile is not visible" do
      u = User.create(settings: {'email' => 'bob@example.com'})
      expect(JsonApi::User.build_json(u)['avatar_url']).to match(%r{\A#{Regexp.escape(JsonApi::Json.absolute_host)}/avatars/avatar-\d\.png\z}) # the app's own copy (Traci, 2026-11-23)
    end

    it "should include permissions if requested" do
      u = User.create(settings: {'email' => 'bob@example.com'})
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['permissions']).to eq({'user_id' => u.global_id, 'link_auth' => true, 'view_existence' => true, 'view_detailed' => true, 'view_word_map' => true, 'supervise' => true, 'model' => true, 'manage_supervision' => true, 'edit' => true, 'edit_boards' => true, 'delete' => true, 'view_deleted_boards' => true, 'set_goals' => true})
      
      hash = expect(JsonApi::User.build_json(u, permissions: nil)['permissions']).to eq({'user_id' => nil, 'view_existence' => true})
    end
    
    it "should include membership information only if edit priveleges are available" do
      u = User.create(:settings => {'public' => true})
      json = JsonApi::User.build_json(u, permissions: nil)
      expect(json['membership_type']).to eq('premium')
      
      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['membership_type']).to eq('premium')
      
      u.settings['public'] = false
      u.updated_at = Time.now
      json = JsonApi::User.build_json(u, permissions: nil)
      expect(json['membership_type']).to eq(nil)
    end
    
    it "should include premium voices if any are available" do
      u = User.create(:settings => {'premium_voices' => {'claimed' => ['abc', 'bcd']}})
      json = JsonApi::User.build_json(u, permissions: nil)
      expect(json['premium_voices']).to eq(nil)

      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['premium_voices']).to eq({'always_allowed' => true, 'claimed' => ['abc', 'bcd']})
      
      u.settings['premium_voices'] = nil
      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['premium_voices']).to eq({'claimed' => [], 'allowed' => 1})
    end

    it "should include supervisee claimed voices if any" do
      u = User.create(:settings => {'premium_voices' => {'claimed' => ['abc', 'bcd']}})
      u2 = User.create(:settings => {'premium_voices' => {'claimed' => ['abc', 'cde', 'def']}})
      u3 = User.create(:settings => {'premium_voices' => {'claimed' => ['efg', 'cde', 'fgh']}})
      u4 = User.create(:settings => {'premium_voices' => {'claimed' => ['ghi', 'ijk']}})
      User.link_supervisor_to_user(u, u2)
      User.link_supervisor_to_user(u, u3)
      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['premium_voices']).to eq({'always_allowed' => true, 'claimed' => ["abc", "bcd", "cde", "def", "efg", "fgh"]})
    end

    it "should include claimed voices during the trial, and drop them when the trial expires" do
      u = User.create(:settings => {'premium_voices' => {'claimed' => ['abc', 'bcd']}})
      expect(u.any_premium_or_grace_period?(true)).to eq(true)
      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['premium_voices']).to eq({'always_allowed' => true, 'claimed' => ["abc", "bcd"]})
      u.expires_at = 5.weeks.ago
      expect(u.billing_state).to eq(:expired_communicator)
      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['premium_voices']).to eq({'allowed' => 0, 'claimed' => []})
    end

    it "should include user vocalizations (saved phrases)" do
      u = User.create(:settings => {'vocalizations' => [
        {'list' => [{'label' => 'whatevs'}], 'sentence' => 'whatevs'},
        {'list' => [{'label' => 'cat'}, {'label' => 'frog'}], 'sentence' => 'cat frog', 'category' => 'journal', 'ts' => 5.seconds.ago.to_i},
      ]})
      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['vocalizations'].length).to eq(2)
      expect(json['vocalizations'][0]['sentence']).to eq('whatevs')
      expect(json['vocalizations'][1]['sentence']).to eq('cat frog')
    end

    it "should not include journal entries for supervisers" do
      u = User.create(:settings => {'vocalizations' => [
        {'list' => [{'label' => 'whatevs'}], 'sentence' => 'whatevs'},
        {'list' => [{'label' => 'cat'}, {'label' => 'frog'}], 'sentence' => 'cat frog', 'category' => 'journal', 'ts' => 5.seconds.ago.to_i},
      ]})
      u2 = User.create
      User.link_supervisor_to_user(u2, u, nil, true)
      json = JsonApi::User.build_json(u, permissions: u2)
      expect(json['vocalizations'].length).to eq(1)
      expect(json['vocalizations'][0]['sentence']).to eq('whatevs')
    end

    it "should specify valet_login and login_code details only for the actual user" do
      u = User.create
      u.settings['preferences']['logging_code'] = 'asdf'
      u.set_valet_password('baconator')
      u.save
      u.assert_valet_mode!(false)
      u2 = User.create
      User.link_supervisor_to_user(u2, u, nil, true)
      json = JsonApi::User.build_json(u, permissions: u2)
      expect(json['valet_login']).to eq(nil)
      expect(json['valet_password_set']).to eq(nil)
      expect(json['valet_disabled']).to eq(nil)
      expect(json['has_logging_code']).to eq(true)

      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['valet_login']).to eq(true)
      expect(json['valet_password_set']).to eq(true)
      expect(json['valet_disabled']).to eq(nil)
      expect(json['has_logging_code']).to eq(true)
    end

    it "should only include recent journal entries for the user" do
      u = User.create(:settings => {'vocalizations' => [
        {'list' => [{'label' => 'whatevs'}], 'sentence' => 'whatevs'},
        {'list' => [{'label' => 'cat'}, {'label' => 'frog'}], 'sentence' => 'cat frog', 'category' => 'journal', 'ts' => 5.seconds.ago.to_i},
        {'list' => [{'label' => 'cat'}, {'label' => 'fog'}], 'sentence' => 'cat fog', 'category' => 'journal', 'ts' => 5.months.ago.to_i},
      ]})
      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['vocalizations'].length).to eq(2)
      expect(json['vocalizations'][0]['sentence']).to eq('whatevs')
      expect(json['vocalizations'][1]['sentence']).to eq('cat frog')
    end

    it "should include beta_program_access in preferences when set" do
      u = User.create
      u.settings['preferences'] ||= {}
      u.settings['preferences']['beta_program_access'] = true
      u.save!
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['preferences']['beta_program_access']).to eq(true)
    end

    it "should include board tags" do
      u = User.create(:settings => {'vocalizations' => [
        {'list' => [{'label' => 'whatevs'}], 'sentence' => 'whatevs'},
        {'list' => [{'label' => 'cat'}, {'label' => 'frog'}], 'sentence' => 'cat frog', 'category' => 'journal', 'ts' => 5.seconds.ago.to_i},
        {'list' => [{'label' => 'cat'}, {'label' => 'fog'}], 'sentence' => 'cat fog', 'category' => 'journal', 'ts' => 5.months.ago.to_i},
      ]})
      e = UserExtra.create(user: u)
      e.settings['board_tags'] = {
        'cheddar' => ['cc'],
        'bacon' => ['a', 'b'],
      }
      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['board_tags']).to eq(['bacon', 'cheddar'])
    end
    
    it "should include board ids if the user has set a home board" do
      u = User.create
      b = Board.create(:user => u)
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['stats']['board_set_ids'].length).to eq(0)
      
      u.settings['preferences'] = {'home_board' => {'id' => b.global_id}}
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['stats']['board_set_ids'].length).to eq(1)
      expect(hash['preferences']['home_board']).to eq({'id' => b.global_id})
      
      u.settings['starred_board_ids'] = ["4_1", b.global_id]
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['stats']['board_set_ids'].length).to eq(1)
    end
    
    it "should include supervisee board ids if the user has any" do
      u = User.create
      b = Board.create(:user => u)
      u2 = User.create
      b2 = Board.create(:user => u2)
      
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['stats']['board_set_ids'].length).to eq(0)
      
      u.settings['preferences'] = {'home_board' => {'id' => b.global_id}}
      u.save
      u2.settings['preferences'] = {'home_board' => {'id' => b2.global_id}}
      u2.save
      
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['stats']['board_set_ids'].length).to eq(1)
      expect(hash['stats']['board_set_ids_including_supervisees'].length).to eq(1)
      
      u.settings['starred_board_ids'] = ["4_1", b.global_id]
      u.save
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['stats']['board_set_ids'].length).to eq(1)
      expect(hash['stats']['board_set_ids_including_supervisees'].length).to eq(1)

      User.link_supervisor_to_user(u, u2)
      u.reload
      u2.reload
      expect(u.supervisees).to eq([u2])
      
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['stats']['board_set_ids'].length).to eq(1)
      expect(hash['stats']['board_set_ids_including_supervisees'].length).to eq(2)
    end
    
    it "should fall back to default device settings if none for the current device" do
      u = User.create
      u.settings['preferences']['devices']['default'] = {'a' => 1}
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['preferences']).not_to eq(nil)
      expect(hash['preferences']['device']['a']).to eq(1)
      expect(hash['preferences']['device']['alternate_voice']).to eq({})
      expect(hash['preferences']['device']['ever_synced']).to eq(false)
      expect(hash['preferences']['device']['voice']).to eq({"pitch"=>1.0, "volume"=>1.0})
    end

    it "should not error on prefer_native_keyboard" do
      u = User.create
      u.settings['preferences']['devices']['default'] = {'a' => 1, 'prefer_native_keyboard' => true}
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['preferences']).not_to eq(nil)
      expect(hash['preferences']['device']['a']).to eq(1)
      expect(hash['preferences']['device']['prefer_native_keyboard']).to eq(true)
      expect(hash['preferences']['device']['alternate_voice']).to eq({})
      expect(hash['preferences']['device']['ever_synced']).to eq(false)
      expect(hash['preferences']['device']['voice']).to eq({"pitch"=>1.0, "volume"=>1.0})

      u = User.create
      u.settings['preferences']['devices']['default'] = {'a' => 1}
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['preferences']).not_to eq(nil)
      expect(hash['preferences']['device']['a']).to eq(1)
      expect(hash['preferences']['device']['prefer_native_keyboard']).to eq(nil)
      expect(hash['preferences']['device']['alternate_voice']).to eq({})
      expect(hash['preferences']['device']['ever_synced']).to eq(false)
      expect(hash['preferences']['device']['voice']).to eq({"pitch"=>1.0, "volume"=>1.0})
    end
    
    it "should merge device settings with the default settings" do
      u = User.create
      d = Device.create(:user => u, :developer_key_id => 0, :device_key => "1.2532 Stubborn Child")
      u.settings['preferences']['devices']['default'] = {'a' => 1}
      u.settings['preferences']['devices'][d.unique_device_key] = {'b' => 3}
      hash = JsonApi::User.build_json(u, permissions: u, device: d)
      expect(hash['preferences']).not_to eq(nil)
      expect(hash['preferences']['device']['id']).to eq(d.global_id)
      expect(hash['preferences']['device']['b']).to eq(3)
      expect(hash['preferences']['device']['name']).to eq('Stubborn Child')
      expect(hash['preferences']['device']['voice']).to eq({"pitch"=>1.0, "volume"=>1.0})
      expect(hash['preferences']['device']['alternate_voice']).to eq({})
      expect(hash['preferences']['device']['ever_synced']).to eq(false)
      expect(hash['preferences']['device']['long_token']).to eq(nil)
    end
    
    it "should find the most-recent matching device and fall back to those settings rather than default if available" do
      u = User.create
      d = Device.create(:user => u, :developer_key_id => 0, :device_key => "1.2532 Stubborn Child")
      d2 = Device.create(:user => u, :developer_key_id => 0, :device_key => "1.253522 Stubborn Child")
      d2.settings['token_history'] = [1,2,3,4]
      d2.save
      u.settings['preferences']['devices']['default'] = {'a' => 1}
      u.settings['preferences']['devices'][d.unique_device_key] = {'b' => 3}
      u.settings['preferences']['devices'][d2.unique_device_key] = {'c' => 3}
      hash = JsonApi::User.build_json(u, permissions: u, device: d)
      expect(hash['preferences']).not_to eq(nil)
      expect(hash['preferences']['device']['id']).to eq(d.global_id)
      expect(hash['preferences']['device']['c']).to eq(3)
      expect(hash['preferences']['device']['b']).to eq(3)
      expect(hash['preferences']['device']['name']).to eq('Stubborn Child')
      expect(hash['preferences']['device']['voice']).to eq({"pitch"=>1.0, "volume"=>1.0})
      expect(hash['preferences']['device']['alternate_voice']).to eq({})
      expect(hash['preferences']['device']['ever_synced']).to eq(false)
      expect(hash['preferences']['device']['long_token']).to eq(nil)
    end
    
    # Added 2026-11-05 (offline app shell review): preferences.device.long_token is the "Trust this
    # Device" choice, and the app keeps the offline shell only when it is true for THIS device. A device
    # with no preferences of its own borrows another device's (same name, same browser), and must not
    # borrow that device's trust with them: it reports its own setting, nil until it is chosen.
    it "reports this device's own trust choice, never one borrowed from a same-name device" do
      u = User.create
      trusted = Device.create(:user => u, :developer_key_id => 0, :device_key => "1.111 Chrome for Windows")
      trusted.settings['long_token'] = true
      trusted.settings['token_history'] = [1, 2, 3, 4]
      trusted.save
      fresh = Device.create(:user => u, :developer_key_id => 0, :device_key => "1.222 Chrome for Windows")
      u.settings['preferences']['devices'][trusted.unique_device_key] = {'long_token' => true, 'voice' => {'pitch' => 1.5}}
      u.save
      hash = JsonApi::User.build_json(u, permissions: u, device: fresh)
      expect(hash['preferences']['device']['voice']).to eq({'pitch' => 1.5}), 'still borrows the other preferences'
      expect(hash['preferences']['device']['long_token']).to eq(nil)

      fresh.settings['long_token'] = false
      fresh.save
      hash = JsonApi::User.build_json(u, permissions: u, device: fresh)
      expect(hash['preferences']['device']['long_token']).to eq(false)

      hash = JsonApi::User.build_json(u, permissions: u, device: trusted)
      expect(hash['preferences']['device']['long_token']).to eq(true), 'the trusted device still reports its own choice'
    end

    it "should include prior home boards but not the current home board only when edit permission is available" do
      u = User.create(:settings => {'public' => true})
      u.settings['all_home_boards'] = [{'key' => 'bob/hat', 'id' => '1_3'}, {'key' => 'bob/cat', 'id' => '1_4'}]
      u.settings['preferences']['home_board'] = {'key' => 'bob/cat', 'id' => '1_4'}
      u.save
      json = JsonApi::User.build_json(u, permissions: nil)
      expect(json['prior_home_boards']).to eq(nil)
      
      json = JsonApi::User.build_json(u, permissions: u)
      expect(json['prior_home_boards']).to eq([{'key' => 'bob/hat', 'id' => '1_3'}])
    end

    it "should include manager status if organization specified" do
      u = User.create
      o = Organization.create
      o.add_manager(u.user_name)
      u.reload
      json = JsonApi::User.build_json(u, :limited_identity => true, :organization => o)
      expect(json['org_manager']).to eq(false)
      expect(json['org_assistant']).to eq(true)
    end
    
    describe "subscription" do
      it "should return a subscription object only when edit permission is available" do
        u = User.create
        json = JsonApi::User.build_json(u)
        expect(json['subscription']).to eq(nil)
        
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['subscription']).not_to eq(nil)
      end
      
      it "should return a subscription hash when admin_support_actions are allowed" do
        u = User.create
        u2 = User.create
        o = Organization.create(:admin => true)
        o.add_manager(u2.user_name, true)
        
        json = JsonApi::User.build_json(u, permissions: u2.reload)
        expect(json['subscription']).not_to eq(nil)
      end
      
      it "should return proper subscription attributes" do
        u = User.create
        o = Organization.create(:settings => {'total_licenses' => 1})
        u.settings['subscription'] = {}
        u.settings['subscription']['never_expires'] = true
        u.settings['subscription']['org_sponsored'] = true
        u.settings['subscription']['added_to_organization'] = 3.months.ago.iso8601
        u.expires_at = 2.weeks.from_now
        u.settings['subscription']['started'] = 6.months.ago.iso8601
        u.settings['subscription']['plan_id'] = 'monthly_6'
        
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['subscription'].except('timestamp')).to eq({
          'billing_state' => :never_expires_communicator,
          'never_expires' => true,
          'fully_purchased' => true,
          'active' => true
        })
        expect(u.expires_at).to_not eq(nil)
        o.add_user(u.user_name, false, true)
        u.reload
        expect(u.expires_at).to eq(nil)
        u.settings['subscription']['never_expires'] = false
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['subscription'].except('timestamp')).to eq({
          'active' => true,
          'billing_state' => :org_sponsored_communicator,
          'org_sponsored' => true
        })
        
        o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
        u.reload
        u.settings['subscription']['started'] = 6.months.ago.iso8601
        u.settings['subscription']['plan_id'] = 'monthly_6'
        u.settings['subscription']['never_expires'] = false
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['subscription'].except('timestamp')).to eq({
          'billing_state' => :subscribed_communicator,
          'active' => true,
          'started' => u.settings['subscription']['started'],
          'plan_id' => 'monthly_6'
        })
        
        u.settings['subscription']['started'] = nil
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['subscription'].except('timestamp')).to eq({
          'billing_state' => :grace_period_communicator,
          'grace_period' => true,
          'expires' => u.expires_at.iso8601
        })
        
        u.settings['subscription']['customer_id'] = 'bob'
        u.settings['subscription']['last_purchase_plan_id'] = 'long_term_100'
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['subscription'].except('timestamp')).to eq({
          'billing_state' => :long_term_active_communicator,
          'active' => true,
          'expires' => u.expires_at.iso8601,
          'purchased' => true,
          'plan_id' => 'long_term_100'
        })
        
        u.settings['subscription']['never_expires'] = true
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['subscription'].except('timestamp')).to eq({
          'billing_state' => :never_expires_communicator,
          'fully_purchased' => true,
          'active' => true,
          'never_expires' => true
        })
      end
      
      it "should return a subscription object if explicitly specified" do
        u = User.create
        u2 = User.create
        o = Organization.create(:admin => true)
        o.add_manager(u2.user_name, true)
        
        json = JsonApi::User.build_json(u)
        expect(json['subscription']).to eq(nil)
        json = JsonApi::User.build_json(u, :limited_identity => true, :subscription => true)
        expect(json['subscription']).not_to eq(nil)
      end
      
      it "should include subscription object if include_subscription specified, even without limited_identity" do
        u = User.create
        u2 = User.create
        o = Organization.create(:admin => true)
        o.add_manager(u2.user_name, true)
        
        json = JsonApi::User.build_json(u)
        expect(json['subscription']).to eq(nil)
        json = JsonApi::User.build_json(u, :include_subscription => true)
        expect(json['subscription']).not_to eq(nil)
      end

      it "should include last profile run if supervise permission is set" do
        u = User.create
        d = Device.create(user: u)
        started1 = Time.utc(2000, 6, 1, 0, 0, 0).to_i
        expected1 = started1 + 12.months.to_i
        s = LogSession.create(data: {
          'profile' => {
            'id' => 'mmm',
            'summary' => 12,
            'started' => started1
          }
        }, user: u, author: u, device: d)

        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['last_profile']).to eq(nil)

        Worker.process_queues
        json = JsonApi::User.build_json(u.reload, permissions: u)
        expect(json['last_profile']).to eq({
          "added" => started1,
          "expected" => expected1,
          "log_id" => s.global_id,
          "profile_id" => "mmm",
          "summary" => 12,
          "summary_color" => nil,
          "template_id" => nil,
        })

        started2 = Time.utc(2005, 6, 1, 0, 0, 0).to_i
        expected2 = started2 + 12.months.to_i
        s = LogSession.create(data: {
          'profile' => {
            'id' => 'vvv',
            'summary' => 123,
            'started' => started2
          }
        }, user: u, author: u, device: d)
        Worker.process_queues
        json = JsonApi::User.build_json(u.reload, permissions: u)
        expect(json['last_profile']).to eq({
          "added" => started2,
          "expected" => expected2,
          "log_id" => s.global_id,
          "profile_id" => "vvv",
          "summary" => 123,
          "summary_color" => nil,
          "template_id" => nil,
        })
      end
    end
    
    describe "sidebar_boards" do
      it "should only return sidebar boards if supervise permission is enabled" do
        u = User.create
        hash = JsonApi::User.build_json(u)
        expect(hash['preferences']).to eq(nil)
        
        u.settings['public'] = true
        u.save
        hash = JsonApi::User.build_json(u)
        expect(hash['preferences']).to eq(nil)

        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['permissions']['supervise']).to eq(true)
        expect(hash['preferences']['sidebar_boards']).not_to eq(nil)        
      end
      
      it "should return a default set of sidebar boards if none are defined" do
        u = User.create
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['preferences']['sidebar_boards']).not_to eq(nil)
        expect(hash['preferences']['sidebar_boards'].length).to be > 0
      end
      
      it "should return a default set of sidebar boards if the defined list is empty" do
        u = User.create
        u.settings['preferences']['sidebar_boards'] = []
        u.save

        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['preferences']['sidebar_boards']).not_to eq(nil)
        expect(hash['preferences']['sidebar_boards'].length).to be > 0        
      end
    end

    describe "linked objects" do
      it "should include devices" do
        u = User.create
        d = Device.create(:device_key => 'abc', :user => u, :developer_key_id => 1)
        u.process({
          'preferences' => {
            'device' => {}
          }
        }, {'user' => u, 'device' => d})
        
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['permissions']['edit']).to eq(true)
        expect(hash['devices']).not_to eq(nil)
        expect(hash['devices'].length).to eq(1)
      end
      
      it "should not include hidden devices" do
        u = User.create
        d = Device.create(:device_key => 'abc', :user => u, :developer_key_id => 1)
        d.settings['hidden'] = true
        d.save
        d2 = Device.create(:device_key => 'abcd', :user => u, :developer_key_id => 1)
        u.process({
          'preferences' => {
            'device' => {}
          }
        }, {'user' => u, 'device' => d})
        
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['permissions']['edit']).to eq(true)
        expect(hash['devices']).not_to eq(nil)
        expect(hash['devices'].length).to eq(1)
        expect(hash['devices'][0]['id']).to eq(d2.global_id)
      end
      
      it "should include supervisors only if there are any" do
        u = User.create
        u2 = User.create
        User.link_supervisor_to_user(u2, u, nil, false)
        hash = JsonApi::User.build_json(u)
        expect(hash['permissions']).to eq(nil)
        expect(hash['supervisors']).to eq(nil)
        
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['permissions']).not_to eq(nil)
        expect(hash['supervisors']).not_to eq(nil)
        expect(hash['supervisors'].length).to eq(1)
        expect(hash['supervisors'][0]['id']).to eq(u2.global_id)
        expect(hash['supervisors'][0]['name']).to eq(u2.settings['name'])
        expect(hash['supervisors'][0]['user_name']).to eq(u2.user_name)
        expect(hash['supervisors'][0]['edit_permission']).to eq(false)

        User.link_supervisor_to_user(u2, u, nil, true)

        expect(u2.edit_permission_for?(u)).to eq(true)
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['permissions']).not_to eq(nil)
        expect(hash['supervisors']).not_to eq(nil)
        expect(hash['supervisors'].length).to eq(1)
        expect(hash['supervisors'][0]['id']).to eq(u2.global_id)
        expect(hash['supervisors'][0]['name']).to eq(u2.settings['name'])
        expect(hash['supervisors'][0]['user_name']).to eq(u2.user_name)
        expect(hash['supervisors'][0]['edit_permission']).to eq(true)
        
        User.unlink_supervisor_from_user(u2, u)
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['permissions']).not_to eq(nil)
        expect(hash['supervisors']).to eq(nil)
      end
      
      it "should include supervisees only if there are any" do
        u = User.create
        u2 = User.create
        User.link_supervisor_to_user(u, u2, nil, false)
        hash = JsonApi::User.build_json(u)
        expect(hash['permissions']).to eq(nil)
        expect(hash['supervisees']).to eq(nil)
        
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['permissions']).not_to eq(nil)
        expect(hash['supervisees']).not_to eq(nil)
        expect(hash['supervisees'].length).to eq(1)
        expect(hash['supervisees'][0]['id']).to eq(u2.global_id)
        expect(hash['supervisees'][0]['name']).to eq(u2.settings['name'])
        expect(hash['supervisees'][0]['user_name']).to eq(u2.user_name)
        
        User.unlink_supervisor_from_user(u, u2)
        u.save
        hash = JsonApi::User.build_json(u.reload, permissions: u)
        expect(hash['permissions']).not_to eq(nil)
        expect(hash['supervisees']).to eq(nil)
      end

      # Same fan-out as GET /users/:id/supervisees: the `model` gate is the
      # list owner, and limited_identity is not a redaction.
      it "should not nest supervisees the caller has no relationship with" do
        viewer = User.create
        supporter = User.create
        outside = User.create
        User.link_supervisor_to_user(supporter, outside)
        User.link_supervisor_to_user(viewer, supporter)

        hash = JsonApi::User.build_json(supporter, permissions: viewer)
        expect(hash['permissions']['model']).to eq(true)
        expect((hash['supervisees'] || []).map { |s| s['id'] }).to_not include(outside.global_id)
      end

      it "should nest supervisees the caller independently supervises" do
        viewer = User.create
        supporter = User.create
        shared = User.create
        User.link_supervisor_to_user(supporter, shared)
        User.link_supervisor_to_user(viewer, shared)
        User.link_supervisor_to_user(viewer, supporter)

        hash = JsonApi::User.build_json(supporter, permissions: viewer)
        expect((hash['supervisees'] || []).map { |s| s['id'] }).to eq([shared.global_id])
        expect(hash['supervisees'][0]['name']).to eq(shared.settings['name'])
      end

      # #1277: nested rows give goal access by the viewer's rights; the link label stays the supporter's.
      it "should not give a modeling-only viewer the child's goals through the viewed supporter" do
        viewer = User.create
        supporter = User.create
        child = User.create
        User.link_supervisor_to_user(supporter, child, nil, true)
        User.link_supervisor_to_user(viewer, child, nil, 'modeling_only')
        User.link_supervisor_to_user(viewer, supporter)
        UserGoal.create(user: child, active: true, settings: {'summary' => "Probe goal"})

        row = (JsonApi::User.build_json(supporter.reload, permissions: viewer.reload)['supervisees'] || []).find { |s| s['id'] == child.global_id }
        expect(row).to_not eq(nil)
        expect(row['can_set_goals']).to eq(false)
        expect(row['active_goals']).to eq(nil)
        expect(row['edit_permission']).to eq(true)
      end

      # Positive side of the nested list, which caseloads under 10 use (models/user.js only refetches
      # /supervisees at 10 or more): a viewer allowed to set goals still gets them.
      it "should nest goals for a supporter viewing their own caseload" do
        sup = User.create
        child = User.create
        User.link_supervisor_to_user(sup, child, nil, true)
        UserGoal.create(user: child, active: true, settings: {'summary' => "Probe goal"})

        row = (JsonApi::User.build_json(sup.reload, permissions: sup)['supervisees'] || []).find { |s| s['id'] == child.global_id }
        expect(row['can_set_goals']).to eq(true)
        expect(row['active_goals'].map { |g| g['summary'] }).to eq(["Probe goal"])
      end

      it "should nest goals for an editing viewer through a modeling-only supporter" do
        viewer = User.create
        supporter = User.create
        child = User.create
        User.link_supervisor_to_user(supporter, child, nil, 'modeling_only')
        User.link_supervisor_to_user(viewer, child, nil, true)
        User.link_supervisor_to_user(viewer, supporter)
        UserGoal.create(user: child, active: true, settings: {'summary' => "Probe goal"})

        row = (JsonApi::User.build_json(supporter.reload, permissions: viewer.reload)['supervisees'] || []).find { |s| s['id'] == child.global_id }
        expect(row['can_set_goals']).to eq(true)
        expect(row['active_goals'].map { |g| g['summary'] }).to eq(["Probe goal"])
        expect(row['modeling_only']).to eq(true)
      end

      it "should give goal access by the viewer passed in, and none to a nil viewer" do
        sup = User.create
        comm = User.create
        User.link_supervisor_to_user(sup, comm, nil, true)
        expect(JsonApi::User.build_json(comm, limited_identity: true, supervisor: sup.reload, viewer: nil)['can_set_goals']).to eq(false)
        expect(JsonApi::User.build_json(comm, limited_identity: true, supervisor: sup.reload, viewer: sup)['can_set_goals']).to eq(true)
      end

      # Withholding the child's IDENTITY is not enough on its own: board ids are
      # directly fetchable, and board_set_ids re-walked user.supervisees
      # unfiltered (user.rb:1933), so the hidden child's home board and its
      # entire downstream set still shipped in the same payload.
      it "should not leak board ids for supervisees the caller cannot see" do
        viewer = User.create
        supporter = User.create
        outside = User.create
        b = Board.create(user: outside, public: false)
        outside.settings['preferences']['home_board'] = {'id' => b.global_id, 'key' => b.key}
        outside.save
        User.link_supervisor_to_user(supporter, outside)
        User.link_supervisor_to_user(viewer, supporter)

        hash = JsonApi::User.build_json(supporter.reload, permissions: viewer)
        expect((hash['supervisees'] || []).map { |s| s['id'] }).to_not include(outside.global_id)
        expect(hash['stats']['board_set_ids_including_supervisees'] || []).to_not include(b.global_id)
      end

      # Positive control: the same board DOES ship when the caller is entitled
      # to that child, so the example above cannot pass by emptying the list.
      it "should include board ids for supervisees the caller can see" do
        viewer = User.create
        supporter = User.create
        shared = User.create
        b = Board.create(user: shared, public: false)
        shared.settings['preferences']['home_board'] = {'id' => b.global_id, 'key' => b.key}
        shared.save
        User.link_supervisor_to_user(supporter, shared)
        User.link_supervisor_to_user(viewer, shared)
        User.link_supervisor_to_user(viewer, supporter)

        hash = JsonApi::User.build_json(supporter.reload, permissions: viewer)
        expect((hash['supervisees'] || []).map { |s| s['id'] }).to eq([shared.global_id])
        expect(hash['stats']['board_set_ids_including_supervisees'] || []).to include(b.global_id)
      end
      
      it "should include org-added supervisees in paginated list if for an organization" do
        u = User.create
        u2 = User.create
        u3 = User.create
        User.link_supervisor_to_user(u, u2)
        User.link_supervisor_to_user(u, u3)
        o = Organization.create(:settings => {'total_licenses' => 4})
        o.add_supervisor(u.user_name, true)
        o.add_user(u2.user_name, false)
        
        list = JsonApi::User.paginate({}, [u.reload], {:limited_identity => true, :organization => o.reload, :prefix => '/asdf'})
        expect(list['user'].length).to eq(1)
        expect(list['user'][0]['org_supervision_pending']).to eq(true)
        expect(list['user'][0]['org_supervisees']).to eq(nil)
        expect(list['user'][0]['supervisees']).to eq(nil)
        
        o.add_supervisor(u.user_name, false)
        list = JsonApi::User.paginate({}, [u.reload], {:limited_identity => true, :organization => o.reload, :prefix => '/asdf'})
        expect(list['user'].length).to eq(1)
        expect(list['user'][0]['org_supervision_pending']).to eq(false)
        expect(list['user'][0]['supervisees']).to eq(nil)
        expect(list['user'][0]['org_supervisees']).to_not eq(nil)
        expect(list['user'][0]['org_supervisees'].length).to eq(1)
        expect(list['user'][0]['org_supervisees'][0]['user_name']).to eq(u2.user_name)
      end
    end
    
    it "should include any pending board shares" do
      u = User.create
      u2 = User.create
      b = Board.create(:user => u2)
      b.share_with(u, true, true)
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['pending_board_shares']).to_not eq(nil)
      expect(hash['pending_board_shares'].length).to eq(1)
      expect(hash['pending_board_shares'][0]['board_id']).to eq(b.global_id)
    end
    
    describe "organizations" do
      it "should include any managing organization" do
        o = Organization.create(:settings => {'total_licenses' => 2})
        u = User.create
        o.add_user(u.user_name, true, true)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(1)
        expect(hash['organizations'][0]['id']).to eq(o.global_id)
        expect(hash['organizations'][0]['type']).to eq('user')
        expect(hash['organizations'][0]['pending']).to eq(true)
        expect(hash['organizations'][0]['sponsored']).to eq(true)
        
        o.add_user(u.user_name, false, false)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(1)
        expect(hash['organizations'][0]['id']).to eq(o.global_id)
        expect(hash['organizations'][0]['type']).to eq('user')
        expect(hash['organizations'][0]['pending']).to eq(false)
        expect(hash['organizations'][0]['sponsored']).to eq(false)
      end
      
      it "should include any managed organizations" do
        o = Organization.create(:settings => {'total_licenses' => 2})
        o2 = Organization.create(:settings => {'total_licenses' => 2})
        u = User.create
        o.add_manager(u.user_name, true)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(1)
        expect(hash['organizations'][0]['id']).to eq(o.global_id)
        expect(hash['organizations'][0]['type']).to eq('manager')
        expect(hash['organizations'][0]['full_manager']).to eq(true)
        
        o2.add_manager(u.user_name, false)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(2)
        expect(hash['organizations'][1]['id']).to eq(o2.global_id)
        expect(hash['organizations'][1]['type']).to eq('manager')
        expect(hash['organizations'][1]['full_manager']).to eq(false)
      end
      
      it "should include any supervision organziations" do
        o = Organization.create(:settings => {'total_licenses' => 2})
        o2 = Organization.create(:settings => {'total_licenses' => 2})
        u = User.create
        o.add_supervisor(u.user_name, true)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(1)
        expect(hash['organizations'][0]['id']).to eq(o.global_id)
        expect(hash['organizations'][0]['type']).to eq('supervisor')
        expect(hash['organizations'][0]['pending']).to eq(true)
        
        o2.add_supervisor(u.user_name, false)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(2)
        expect(hash['organizations'][1]['id']).to eq(o2.global_id)
        expect(hash['organizations'][1]['type']).to eq('supervisor')
        expect(hash['organizations'][1]['pending']).to eq(false)
      end
      
      it "should include a list of all organizations attached to the user" do
        o = Organization.create(:settings => {'total_licenses' => 2})
        o2 = Organization.create(:settings => {'total_licenses' => 2})
        o3 = Organization.create(:settings => {'total_licenses' => 2})
        u = User.create
        o.add_manager(u.user_name, true)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(1)
        expect(hash['organizations'][0]['id']).to eq(o.global_id)
        expect(hash['organizations'][0]['type']).to eq('manager')
        expect(hash['organizations'][0]['full_manager']).to eq(true)
        
        o2.add_supervisor(u.user_name, false)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(2)
        expect(hash['organizations'][1]['id']).to eq(o2.global_id)
        expect(hash['organizations'][1]['type']).to eq('supervisor')
        expect(hash['organizations'][1]['pending']).to eq(false)

        o3.add_user(u.user_name, false, true)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(3)
        expect(hash['organizations'][2]['id']).to eq(o3.global_id)
        expect(hash['organizations'][2]['type']).to eq('user')
        expect(hash['organizations'][2]['pending']).to eq(false)
        expect(hash['organizations'][2]['sponsored']).to eq(true)
      end
      
      it "should include a notification when a non-pending user is removed as a user from an organization" do
        o = Organization.create(:settings => {'total_licenses' => 2})
        o2 = Organization.create(:settings => {'total_licenses' => 2})
        u = User.create
        o.add_user(u.user_name, false)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(1)
        
        o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
        Worker.process_queues
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(0)
        expect(hash['notifications']).to_not eq(nil)
        expect(hash['notifications'].length).to eq(1)
        expect(hash['notifications'][0]['type']).to eq('org_removed')
        expect(hash['notifications'][0]['user_type']).to eq('user')
        expect(hash['notifications'][0]['org_id']).to eq(o.global_id)

        o2.add_user(u.user_name, true)
        o2.reload
        u.reload
        o2.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
        Worker.process_queues
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(0)
        expect(hash['notifications'].length).to eq(1)
        expect(hash['notifications'][0]['org_id']).to eq(o.global_id)
      end
      
      it "should include a notification when a user is removed as a supervisor from an organization" do
        o = Organization.create(:settings => {'total_licenses' => 2})
        o2 = Organization.create(:settings => {'total_licenses' => 2})
        u = User.create
        o.add_supervisor(u.user_name, false)
        o2.add_supervisor(u.user_name, true)
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(2)
        
        o.remove_supervisor(u.user_name)
        Worker.process_queues
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(1)
        expect(hash['notifications']).to_not eq(nil)
        expect(hash['notifications'].length).to eq(1)
        expect(hash['notifications'][0]['type']).to eq('org_removed')
        expect(hash['notifications'][0]['user_type']).to eq('supervisor')
        expect(hash['notifications'][0]['org_id']).to eq(o.global_id)
        
        o2.remove_supervisor(u.user_name)
        Worker.process_queues
        u.reload
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['organizations'].length).to eq(0)
        expect(hash['notifications'].length).to eq(1)
        expect(hash['notifications'][0]['org_id']).to eq(o.global_id)
      end
    end
    
    it "should mark the subscription as limited_supervisor if appropriate" do
      u = User.create
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['subscription']['limited_supervisor']).to eq(nil)
      
      res = u.update_subscription({
        'subscribe' => true,
        'subscription_id' => '12345',
        'plan_id' => 'slp_long_term_25'
      })
      expect(res).to eq(true)

      u.reload
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['subscription']['free_premium']).to eq(true)
      expect(hash['subscription']['limited_supervisor']).to eq(false)
      
      User.where(:id => u).update_all(:created_at => 3.months.ago)
      u.reload
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['subscription']['free_premium']).to eq(true)
      expect(hash['subscription']['limited_supervisor']).to eq(true)
      
      o = Organization.create
      o.add_supervisor(u.user_name)
      
      u.reload
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['subscription']['free_premium']).to eq(true)
      expect(hash['subscription']['limited_supervisor']).to eq(false)
      
      o.remove_supervisor(u.user_name)
      u.reload
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['subscription']['free_premium']).to eq(true)
      expect(hash['subscription']['limited_supervisor']).to eq(true)
      
      u2 = User.create
      User.link_supervisor_to_user(u, u2)
      u.reload
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['subscription']['free_premium']).to eq(true)
      expect(hash['subscription']['limited_supervisor']).to eq(false)
      
      u2.expires_at = 1.week.ago
      u2.save
      u.reload
      hash = JsonApi::User.build_json(u, permissions: u)
      expect(hash['subscription']['free_premium']).to eq(true)
      expect(hash['subscription']['limited_supervisor']).to eq(true)
    end
    
    describe "feature_flags" do
      it "should return a feature_flags object" do
        u = User.create
        expect(FeatureFlags).to receive(:frontend_flags_for).with(u).and_return({'jump' => true})
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['feature_flags']).not_to eq(nil)
        expect(hash['feature_flags']['jump']).to eq(true)
        expect(hash['feature_flags']['slide']).to eq(nil)
      end
    end

    describe "admin" do
      it "should be true on a site admin's own record" do
        u = User.create
        u.settings['admin'] = true
        u.save
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['admin']).to eq(true)
      end

      it "should be absent on a non-admin's own record" do
        u = User.create
        expect(u.admin?).to eq(false)
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['site_admin']).to eq(false)
        expect(hash.key?('admin')).to eq(false)
      end

      it "should be absent when someone else views an admin's record" do
        u = User.create
        u.settings['admin'] = true
        u.save
        other = User.create
        hash = JsonApi::User.build_json(u, permissions: other)
        expect(hash['permissions']).not_to eq(nil)
        expect(hash.key?('admin')).to eq(false)
      end

      it "should be absent for a signed-out viewer of an admin's record" do
        u = User.create
        u.settings['admin'] = true
        u.save
        hash = JsonApi::User.build_json(u, permissions: nil)
        expect(hash.key?('admin')).to eq(false)
      end

      it "should be absent when someone else views an admin organization manager's record" do
        u = User.create
        admin_org = Organization.create(admin: true)
        admin_org.add_manager(u.user_name, true)
        u.reload
        expect(u.admin?).to eq(true)
        hash = JsonApi::User.build_json(u, permissions: User.create)
        expect(hash.key?('admin')).to eq(false)
      end

      it "should be absent when an admin who can model for the account views another admin's record" do
        u = User.create
        u.settings['admin'] = true
        u.save
        viewer = User.create
        admin_org = Organization.create(admin: true)
        admin_org.add_manager(viewer.user_name, true)
        viewer.reload
        expect(viewer.admin?).to eq(true)
        hash = JsonApi::User.build_json(u, permissions: viewer)
        expect(hash['permissions']['model']).to eq(true)
        expect(hash.key?('admin')).to eq(false)
      end
    end

    # #1143: the app waits for a board's signup copy instead of copying the same board alongside it. The person and
    # their supervisors (who set a new communicator's home board) see it; always sent to them, as {} when there is
    # nothing, so a cached record's old list is overwritten.
    describe "pending_signup_copies" do
      let(:pending) { {'lingolinq/vocal-flair-60' => 'http://example.com/api/v1/progress/1_1_abc'} }

      it "is sent on the person's own record" do
        u = User.create
        allow(SignupCopies).to receive(:pending).with(u).and_return(pending)
        expect(JsonApi::User.build_json(u, permissions: u)['pending_signup_copies']).to eq(pending)
      end

      it "is sent to a supervisor" do
        u = User.create
        sup = User.create
        User.link_supervisor_to_user(sup, u, nil, 'edit')
        u.reload
        allow(SignupCopies).to receive(:pending).with(u).and_return(pending)
        expect(JsonApi::User.build_json(u, permissions: sup)['pending_signup_copies']).to eq(pending)
      end

      it "is an empty list when nothing is pending" do
        u = User.create
        expect(JsonApi::User.build_json(u, permissions: u)['pending_signup_copies']).to eq({})
      end

      it "is not sent to anyone else" do
        u = User.create
        other = User.create
        expect(SignupCopies).to_not receive(:pending)
        expect(JsonApi::User.build_json(u, permissions: other).key?('pending_signup_copies')).to eq(false)
        expect(JsonApi::User.build_json(u).key?('pending_signup_copies')).to eq(false)
      end
    end

    # Dual review round 1, fix 5 (docs/task-management/2026-12-07_org-home-board-library.md): which pending signup
    # copies are a start code's full home-board copy, so the app waits for those longer. Same audience.
    describe "pending_signup_home_copies" do
      it "is sent with pending_signup_copies" do
        u = User.create
        allow(SignupCopies).to receive(:pending_home_copies).with(u).and_return(['org/core'])
        expect(JsonApi::User.build_json(u, permissions: u)['pending_signup_home_copies']).to eq(['org/core'])
      end

      it "is not sent to anyone else" do
        u = User.create
        other = User.create
        expect(SignupCopies).to_not receive(:pending_home_copies)
        expect(JsonApi::User.build_json(u, permissions: other).key?('pending_signup_home_copies')).to eq(false)
      end
    end

    describe "site_admin" do
      it "should be true for a site admin viewing their own record" do
        u = User.create
        u.settings['admin'] = true
        u.save
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['site_admin']).to eq(true)
      end

      it "should be false for an admin organization manager without the site admin setting" do
        u = User.create
        admin_org = Organization.create(admin: true)
        admin_org.add_manager(u.user_name, true)
        u.reload
        expect(u.admin?).to eq(true)
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash['admin']).to eq(true)
        expect(hash['site_admin']).to eq(false)
      end

      it "should be false, not absent, on a non-admin's own record so a revoked admin's cached value is overwritten" do
        u = User.create
        hash = JsonApi::User.build_json(u, permissions: u)
        expect(hash.key?('site_admin')).to eq(true)
        expect(hash['site_admin']).to eq(false)
      end

      it "should be absent when someone else views a site admin's record" do
        u = User.create
        u.settings['admin'] = true
        u.save
        other = User.create
        hash = JsonApi::User.build_json(u, permissions: other)
        expect(hash.key?('site_admin')).to eq(false)
      end

      it "should be absent, without raising, for a signed-out viewer of a site admin's record" do
        u = User.create
        u.settings['admin'] = true
        u.save
        hash = JsonApi::User.build_json(u, permissions: nil)
        expect(hash.key?('site_admin')).to eq(false)
      end

      it "should be absent when the viewer is an unsaved record" do
        u = User.create
        u.settings['admin'] = true
        u.save
        hash = JsonApi::User.build_json(u, permissions: User.new)
        expect(hash.key?('site_admin')).to eq(false)
      end
    end

    describe "supervisee limited_identity locale" do
      def supervisee_json(prefs)
        sup = User.create
        comm = User.create
        comm.settings['preferences'].merge!(prefs)
        comm.save
        User.link_supervisor_to_user(sup, comm, nil, true)
        JsonApi::User.build_json(comm.reload, limited_identity: true, supervisor: sup.reload)
      end

      it "uses the home board language first" do
        json = supervisee_json('locale' => 'en', 'home_board' => {'id' => '1_1', 'key' => 'a/b', 'locale' => 'es'})
        expect(json['locale']).to eq('es')
      end

      it "falls back to the language preference" do
        expect(supervisee_json('locale' => 'fr')['locale']).to eq('fr')
      end

      it "is not sent to a modeling-only supervisor" do
        sup = User.create
        comm = User.create
        comm.settings['preferences']['locale'] = 'fr'
        comm.save
        User.link_supervisor_to_user(sup, comm, nil, false)
        json = JsonApi::User.build_json(comm.reload, limited_identity: true, supervisor: sup.reload)
        expect(json['locale']).to eq(nil)
      end

      it "is not sent on an organization roster" do
        sup = User.create
        comm = User.create
        comm.settings['preferences']['locale'] = 'fr'
        comm.save
        User.link_supervisor_to_user(sup, comm, nil, true)
        json = JsonApi::User.build_json(comm.reload, limited_identity: true, supervisor: sup.reload, organization: Organization.create)
        expect(json['locale']).to eq(nil)
      end

      it "is not sent without a supervisor" do
        comm = User.create
        comm.settings['preferences']['locale'] = 'fr'
        expect(JsonApi::User.build_json(comm, limited_identity: true)['locale']).to eq(nil)
      end
    end

    describe "supervisee limited_identity can_set_goals" do
      it "is true for a supervisor with edit supervision" do
        sup = User.create
        comm = User.create
        User.link_supervisor_to_user(sup, comm, nil, true)
        json = JsonApi::User.build_json(comm, limited_identity: true, supervisor: sup.reload)
        expect(json['can_set_goals']).to eq(true)
      end

      it "is false for a modeling_only supervision link" do
        sup = User.create
        comm = User.create
        User.link_supervisor_to_user(sup, comm, nil, 'modeling_only')
        json = JsonApi::User.build_json(comm, limited_identity: true, supervisor: sup.reload)
        expect(json['can_set_goals']).to eq(false)
      end

      it "is true for a billing modeling_only supporter with an edit supervision link" do
        sup = User.create
        comm = User.create
        sup.settings['preferences'] ||= {}
        sup.settings['preferences']['role'] = 'supporter'
        sup.save!
        sup.expires_at = 2.days.ago
        sup.save!
        sup.reload
        expect(sup.modeling_only?).to eq(true)
        User.link_supervisor_to_user(sup, comm, nil, true)
        json = JsonApi::User.build_json(comm, limited_identity: true, supervisor: sup.reload)
        expect(json['can_set_goals']).to eq(true)
      end
    end

    describe "article_50_disclosure fields" do
      it "requires disclosure and has not shown it for a user with no jurisdiction signal (:unknown)" do
        u = User.create(settings: {'preferences' => {'locale' => 'en'}})
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['article_50_disclosure_required']).to eq(true)
        expect(json['article_50_disclosure_shown']).to eq(false)
      end

      it "does not require disclosure for an authoritative non-EU user" do
        u = User.create(settings: {'preferences' => {'jurisdiction' => 'US', 'locale' => 'en'}})
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['article_50_disclosure_required']).to eq(false)
      end

      it "reflects article_50_disclosure_shown true after mark_article_50_disclosure_shown!" do
        u = User.create(settings: {'preferences' => {'locale' => 'en'}})
        u.mark_article_50_disclosure_shown!(
          disclosures_version: LingoLinq::Article50Disclosures::CURRENT_VERSION,
          source: 'modal_ack'
        )
        u.reload
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json['article_50_disclosure_shown']).to eq(true)
      ensure
        AuditEvent.delete_all
      end

      it "emits both keys as booleans, never nil, for the session user" do
        u = User.create(settings: {'preferences' => {'locale' => 'en'}})
        json = JsonApi::User.build_json(u, permissions: u)
        expect(json.key?('article_50_disclosure_required')).to eq(true)
        expect(json.key?('article_50_disclosure_shown')).to eq(true)
        expect([true, false]).to be_include(json['article_50_disclosure_required'])
        expect([true, false]).to be_include(json['article_50_disclosure_shown'])
      end

      # Scoped to permissions['model'] (self). Two reasons, both asserted below:
      # EuJurisdiction.disclosure_required? resolves the managing organization on an
      # uncached path, so emitting it per row put an org lookup on every user in every
      # list (org user pages paginate up to 500); and no consumer needs another user's
      # disclosure state -- eval narration deliberately gates on the clinician, and the
      # server backstop reads @api_user directly rather than anything serialized here.
      it "omits both keys when serializing a user that is not the session user" do
        u = User.create(settings: {'preferences' => {'locale' => 'en'}})
        other = User.create
        json = JsonApi::User.build_json(u, permissions: other)
        expect(json['permissions']['model']).to eq(nil)
        expect(json.key?('article_50_disclosure_required')).to eq(false)
        expect(json.key?('article_50_disclosure_shown')).to eq(false)
      end

      it "omits both keys on a limited_identity list row (no permissions at all)" do
        u = User.create(settings: {'preferences' => {'locale' => 'en'}})
        json = JsonApi::User.build_json(u, limited_identity: true)
        expect(json.key?('article_50_disclosure_required')).to eq(false)
        expect(json.key?('article_50_disclosure_shown')).to eq(false)
      end

      it "does not resolve the managing organization for a limited_identity row" do
        u = User.create(settings: {'preferences' => {'locale' => 'en'}})
        expect(EuJurisdiction).not_to receive(:disclosure_required?)
        JsonApi::User.build_json(u, limited_identity: true)
      end
    end

    # The symbol-library dialogs (set-as-home, copy-board, eval-status, assessment-settings, the
    # copy helpers) decide which protected libraries to offer from the user JSON. The server
    # allows LessonPix to a user who connected their OWN LessonPix account even without extras
    # (User#enabled_protected_sources, Board#swap_images), but no user JSON said so: only
    # extras_enabled was sent, so those users were hidden from LessonPix or silently copied with
    # 'original'. The record must report the libraries exactly as the server enforces them.
    describe "enabled_protected_sources" do
      # Connect a LessonPix account the way UserIntegration#process stores one (an encrypted
      # md5 under user_settings), without the credential check's network call.
      def connect_lessonpix(user)
        template = UserIntegration.find_by(template: true, integration_key: 'lessonpix') ||
                   UserIntegration.create(template: true, integration_key: 'lessonpix')
        secret, salt = GoSecure.encrypt(Digest::MD5.hexdigest('spec-password'), 'integration_password')
        UserIntegration.create(user: user, template_integration: template, settings: {
          'user_settings' => {
            'username' => {'value' => "spec-lessonpix-#{user.id}"},
            'password' => {'value_crypt' => secret, 'salt' => salt}
          }
        })
        user.reload
      end

      # A new account is in its trial, which turns extras on (Subscription#subscription_hash);
      # extras_disabled is the switch that leaves it off.
      def no_extras_user
        u = User.create
        u.settings['extras_disabled'] = true
        u.save
        u.reload
        expect(u.subscription_hash['extras_enabled']).to eq(nil)
        u
      end

      env_wrap('LESSONPIX_PID' => 'spec-lessonpix-pid', 'LESSONPIX_SECRET' => 'spec-lessonpix-secret') do
        it "reports lessonpix on the user's own record when they connected LessonPix without extras" do
          u = connect_lessonpix(no_extras_user)
          expect(Uploader.lessonpix_credentials(u)).not_to eq(nil)
          json = JsonApi::User.build_json(u, permissions: u)
          expect(json['enabled_protected_sources']).to eq(['lessonpix'])
        end

        it "reports no protected library on the user's own record without LessonPix or extras" do
          u = no_extras_user
          json = JsonApi::User.build_json(u, permissions: u)
          expect(json['enabled_protected_sources']).to eq([])
        end

        it "reports pcs and symbolstix only with extras" do
          u = User.create
          expect(u.subscription_hash['extras_enabled']).to eq(true)
          json = JsonApi::User.build_json(u, permissions: u)
          expect(json['enabled_protected_sources']).to eq(['lessonpix', 'pcs', 'symbolstix'])

          lpx = connect_lessonpix(no_extras_user)
          json = JsonApi::User.build_json(lpx, permissions: lpx)
          expect(json['enabled_protected_sources']).to eq(['lessonpix'])
        end

        it "reports the supervisee's own libraries on the full record their supervisor loads" do
          sup = User.create
          comm = connect_lessonpix(no_extras_user)
          User.link_supervisor_to_user(sup, comm, nil, true)
          json = JsonApi::User.build_json(comm.reload, permissions: sup.reload)
          expect(json['permissions']['model']).to eq(true)
          expect(json['enabled_protected_sources']).to eq(['lessonpix'])
        end

        it "reports the supervisee's own libraries on the limited supervisee row" do
          sup = User.create
          comm = connect_lessonpix(no_extras_user)
          User.link_supervisor_to_user(sup, comm, nil, true)
          json = JsonApi::User.build_json(comm.reload, limited_identity: true, supervisor: sup.reload)
          expect(json['enabled_protected_sources']).to eq(['lessonpix'])

          plain = no_extras_user
          User.link_supervisor_to_user(sup, plain, nil, true)
          json = JsonApi::User.build_json(plain.reload, limited_identity: true, supervisor: sup.reload)
          expect(json['enabled_protected_sources']).to eq([])
        end

        it "reports the supervisee's own libraries on the nested supervisees list, not the supervisor's" do
          sup = no_extras_user
          comm = connect_lessonpix(no_extras_user)
          User.link_supervisor_to_user(sup, comm, nil, true)
          json = JsonApi::User.build_json(sup.reload, permissions: sup)
          expect(json['enabled_protected_sources']).to eq([])
          row = (json['supervisees'] || []).detect{|s| s['id'] == comm.global_id }
          expect(row).not_to eq(nil)
          expect(row['enabled_protected_sources']).to eq(['lessonpix'])
        end

        # Characterization (passes today and must keep passing): a limited row built without a
        # supervisor (goal authors, utterance senders, gift givers, board version authors) does
        # not carry it.
        it "is not sent on a limited row with no supervisor" do
          u = connect_lessonpix(no_extras_user)
          json = JsonApi::User.build_json(u, limited_identity: true)
          expect(json.key?('enabled_protected_sources')).to eq(false)
        end

        # Privacy guards (pass today; they go red if the field is placed under
        # `args.key?(:permissions)` or on every limited row instead of where the plan puts it).
        it "is not sent to a stranger viewing a public user (the users#show view_existence path)" do
          u = connect_lessonpix(no_extras_user)
          u.settings['public'] = true
          u.save
          stranger = User.create
          json = JsonApi::User.build_json(u.reload, permissions: stranger)
          expect(json['permissions']['model']).to eq(nil)
          expect(json.key?('enabled_protected_sources')).to eq(false)
        end

        it "is not sent on a supervisor row (the supervisee: branch)" do
          sup = connect_lessonpix(no_extras_user)
          comm = User.create
          User.link_supervisor_to_user(sup, comm, nil, true)
          json = JsonApi::User.build_json(sup.reload, limited_identity: true, supervisee: comm.reload)
          expect(json.key?('enabled_protected_sources')).to eq(false)
        end

        # A stored LessonPix password that cannot be decrypted (or a record missing its hash) makes
        # Uploader.lessonpix_credentials raise. One such account must not break the record it is on,
        # a supervisor's JSON or a roster page: the field is left out, and the client falls back to
        # the extras rule. Passes today (the field is not built yet); the fix must keep it passing.
        it "leaves the field out, without failing, when the credentials cannot be read" do
          sup = User.create
          comm = connect_lessonpix(no_extras_user)
          User.link_supervisor_to_user(sup, comm, nil, true)
          allow(Uploader).to receive(:lessonpix_credentials).and_raise(ArgumentError.new('bad decrypt'))
          own = JsonApi::User.build_json(comm.reload, permissions: comm)
          expect(own.key?('enabled_protected_sources')).to eq(false)
          row = JsonApi::User.build_json(comm, limited_identity: true, supervisor: sup.reload)
          expect(row.key?('enabled_protected_sources')).to eq(false)
          json = JsonApi::User.build_json(sup, permissions: sup)
          expect((json['supervisees'] || []).map{|s| s['id'] }).to include(comm.global_id)
        end
      end
    end

    describe "contact and registration fields" do
      # eu_ai_parental_consent_active is the other state of the same consent, checked on its own below.
      def registration_fields
        %w(country under_16 eu_under_16 eu_ai_parental_consent_pending
           coppa_parental_consent_pending coppa_parental_consent_revoked)
      end

      # A public account with every registration field set, so each one is sent when allowed.
      def public_account
        u = User.create(:settings => {'email' => 'test-profile@example.com', 'public' => true})
        u.settings['registration'] = {'country' => 'DE', 'under_16' => true, 'eu_under_16' => true}
        u.settings['coppa'] = {'pending_parent_consent' => true, 'parent_consent_revoked_at' => Time.now.iso8601}
        u.settings['eu_ai_parental_consent'] = {'pending_parent_consent' => true}
        u.save
        u.reload
      end

      def expect_fields(json, present)
        expect(json['email']).to eq(present ? 'test-profile@example.com' : nil)
        registration_fields.each do |key|
          expect(json.key?(key)).to eq(present), "#{key} #{present ? 'missing' : 'sent'}"
        end
      end

      it "sends them to nobody who sees the account only because it is public" do
        u = public_account
        signed_out = JsonApi::User.build_json(u, permissions: nil)
        expect(signed_out['permissions']['view_detailed']).to eq(true)
        expect(signed_out['name']).to eq(u.settings['name'])
        expect(signed_out['joined']).not_to eq(nil)
        expect_fields(signed_out, false)

        unrelated = JsonApi::User.build_json(u, permissions: User.create)
        expect(unrelated['permissions']['view_detailed']).to eq(true)
        expect_fields(unrelated, false)
      end

      it "does not send registration fields on a private account to someone with no link" do
        u = public_account
        u.settings['public'] = false
        u.save
        expect_fields(JsonApi::User.build_json(u.reload, permissions: nil), false)
        expect_fields(JsonApi::User.build_json(u, permissions: User.create), false)
      end

      it "sends them to the account itself" do
        u = public_account
        expect_fields(JsonApi::User.build_json(u, permissions: u), true)
      end

      it "sends them to a supervisor" do
        u = public_account
        sup = User.create
        User.link_supervisor_to_user(sup, u, nil, true)
        expect_fields(JsonApi::User.build_json(u.reload, permissions: sup.reload), true)

        u.settings['public'] = false
        u.save
        expect_fields(JsonApi::User.build_json(u.reload, permissions: sup), true)
      end

      it "sends an active EU consent only to a linked viewer" do
        u = public_account
        u.settings['eu_ai_parental_consent'] = {'parent_consent_granted_at' => Time.now.iso8601}
        u.save
        expect(JsonApi::User.build_json(u.reload, permissions: u)['eu_ai_parental_consent_active']).to eq(true)
        expect(JsonApi::User.build_json(u, permissions: nil).key?('eu_ai_parental_consent_active')).to eq(false)
      end

      it "sends the registration fields to a modeling-only supporter, who reads them in speak mode" do
        u = public_account
        sup = User.create
        User.link_supervisor_to_user(sup, u, nil, 'modeling_only')
        json = JsonApi::User.build_json(u.reload, permissions: sup.reload)
        expect(json['permissions']['model']).to eq(true)
        registration_fields.each{|key| expect(json.key?(key)).to eq(true), key }
      end
    end
  end
end
