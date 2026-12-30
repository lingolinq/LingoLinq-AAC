require 'spec_helper'

describe Api::LogsController, :type => :controller do
  describe "index" do
    it "should require api token" do
      get :index
      assert_missing_token
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      u = User.create
      token_user
      get :index, params: {:user_id => u.global_id}
      assert_unauthorized
    end

    it "allows basic_supervision token to list logs when filtered by goal_id" do
      sup = User.create
      comm = User.create
      User.link_supervisor_to_user(sup, comm, nil, false)
      dev = Device.create(:user => sup, :developer_key_id => 1, :device_key => 'bacon')
      dev.settings['permission_scopes'] = ['basic_supervision']
      dev.save!
      request.headers['Authorization'] = "Bearer #{dev.tokens[0]}"
      request.headers['Check-Token'] = 'true'

      goal = UserGoal.create(:user => comm)
      goal.settings['summary'] = 'scoped goal'
      goal.save!
      d = Device.create(:user => comm)
      LogSession.process_new({
        'note' => {'text' => 'goal note', 'timestamp' => 5.minutes.ago.to_i},
        'goal_id' => goal.global_id
      }, {:user => comm, :author => comm, :device => d, :ip_address => '1.2.3.4'})

      get :index, params: {:user_id => comm.global_id, :goal_id => goal.global_id, :type => 'note'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(1)
    end

    # Goal-linked notes are clinical content. A supporter whose billing lapsed keeps
    # set_goals on an ordinary link, but a modeling-only link must not reach them.
    it "rejects a lapsed supporter on a modeling-only link when filtered by goal_id" do
      sup = User.create
      sup.settings['preferences']['role'] = 'supporter'
      sup.save
      sup.expires_at = 2.days.ago
      sup.save
      expect(sup.reload.modeling_only?).to eq(true)
      comm = User.create
      User.link_supervisor_to_user(sup, comm, nil, 'modeling_only')
      dev = Device.create(:user => sup, :developer_key_id => 0, :device_key => 'bacon')
      request.headers['Authorization'] = "Bearer #{dev.tokens[0]}"
      request.headers['Check-Token'] = 'true'

      goal = UserGoal.create(:user => comm)
      goal.settings['summary'] = 'scoped goal'
      goal.save!
      d = Device.create(:user => comm)
      LogSession.process_new({
        'note' => {'text' => 'goal note', 'timestamp' => 5.minutes.ago.to_i},
        'goal_id' => goal.global_id
      }, {:user => comm, :author => comm, :device => d, :ip_address => '1.2.3.4'})

      get :index, params: {:user_id => comm.global_id, :goal_id => goal.global_id, :type => 'note'}
      assert_unauthorized
    end

    it "lets a lapsed supporter on an ordinary link read goal-linked notes" do
      sup = User.create
      sup.settings['preferences']['role'] = 'supporter'
      sup.save
      sup.expires_at = 2.days.ago
      sup.save
      expect(sup.reload.modeling_only?).to eq(true)
      comm = User.create
      User.link_supervisor_to_user(sup, comm, nil, false)
      dev = Device.create(:user => sup, :developer_key_id => 0, :device_key => 'bacon')
      request.headers['Authorization'] = "Bearer #{dev.tokens[0]}"
      request.headers['Check-Token'] = 'true'

      goal = UserGoal.create(:user => comm)
      goal.settings['summary'] = 'scoped goal'
      goal.save!
      d = Device.create(:user => comm)
      LogSession.process_new({
        'note' => {'text' => 'goal note', 'timestamp' => 5.minutes.ago.to_i},
        'goal_id' => goal.global_id
      }, {:user => comm, :author => comm, :device => d, :ip_address => '1.2.3.4'})

      get :index, params: {:user_id => comm.global_id, :goal_id => goal.global_id, :type => 'note'}
      expect(response).to be_successful
      expect(JSON.parse(response.body)['log'].length).to eq(1)
    end

    it "still rejects basic_supervision token for unrestricted log index" do
      sup = User.create
      comm = User.create
      User.link_supervisor_to_user(sup, comm, nil, false)
      dev = Device.create(:user => sup, :developer_key_id => 1, :device_key => 'bacon')
      dev.settings['permission_scopes'] = ['basic_supervision']
      dev.save!
      request.headers['Authorization'] = "Bearer #{dev.tokens[0]}"
      request.headers['Check-Token'] = 'true'

      get :index, params: {:user_id => comm.global_id, :per_page => 4}
      assert_unauthorized
    end
    
    it "should not be allowed in valet mode" do
      valet_token_user
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :index, params: {:user_id => @user.global_id}
      assert_unauthorized
    end

    it "should return a list of logs" do
      token_user
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :index, params: {:user_id => @user.global_id}
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(1)
    end
    
    it "should paginate long results" do
      token_user
      (JsonApi::Log::DEFAULT_PAGE + 1).times do |i|
        LogSession.process_new({
          :events => [
            {'timestamp' => i.days.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
            {'timestamp' => (i.days.ago + 10).to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
          ]
        }, {:user => @user, :device => @device, :author => @user})
      end
      get :index, params: {:user_id => @user.global_id}
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(JsonApi::Log::DEFAULT_PAGE)
      expect(json['meta']['next_url']).not_to eq(nil)
    end
    
    it "should return supervisee sessions when requested" do
      users = [User.create, User.create, User.create]
      token_user
      users.each_with_index do |u, idx|
        User.link_supervisor_to_user(@user, u) unless idx == 2
        d = Device.create(:user => u)
        3.times do |i|
          LogSession.process_new({
            :events => [
              {'timestamp' => (i.days.ago + i).to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
              {'timestamp' => (i.days.ago + 100).to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
            ]
          }, {:user => u, :device => d, :author => u})
        end
      end
      Worker.process_queues
      expect(@user.reload.supervisees.length).to eq(2)
      get :index, params: {:user_id => @user.global_id, :supervisees => true}
      json = JSON.parse(response.body)
      logs = json['log'].sort_by{|l| l['id'] }
      expect(logs.length).to eq(6)
      expect(logs.map{|l| l['author']['id'] }).to match_array([users[0].global_id, users[0].global_id, users[0].global_id, users[1].global_id, users[1].global_id, users[1].global_id])
      expect(json['meta']['next_url']).to eq(nil)
    end

    it "should not return a supporter's supervisees' logs to a caller with no relationship to them" do
      # Same defect class as the badge-progress leak, on communication content.
      # The caller manages an org that S belongs to, which grants `supervise` on
      # S (user.rb:87). S separately supervises a communicator OUTSIDE that org --
      # a contracting SLP with a private caseload. Before the per-supervisee
      # check, ?user_id=<S>&supervisees=true returned that child's logs.
      token_user
      supporter = User.create
      outside = User.create

      org = Organization.create(:settings => {'total_licenses' => 2})
      org.add_manager(@user.user_name, true)
      org.add_user(supporter.user_name, false, false)
      supporter.reload
      @user.reload

      User.link_supervisor_to_user(supporter, outside)
      d = Device.create(:user => outside)
      3.times do |i|
        LogSession.process_new({
          :events => [
            {'timestamp' => (i.days.ago + i).to_i, 'type' => 'button', 'button' => {'label' => 'private', 'board' => {'id' => '1_1'}}}
          ]
        }, {:user => outside, :device => d, :author => outside})
      end
      Worker.process_queues

      # Preconditions, so this cannot pass vacuously: the caller DOES reach the
      # endpoint (holds supervise on the supporter), and does NOT hold supervise
      # on the third-party communicator.
      expect(supporter.reload.allows?(@user.reload, 'supervise')).to eq(true)
      expect(outside.reload.allows?(@user, 'supervise')).to eq(false)
      expect(supporter.reload.supervisees.map(&:global_id)).to eq([outside.global_id])

      get :index, params: {:user_id => supporter.global_id, :supervisees => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log'].map{|l| l['author']['id'] }).to_not include(outside.global_id)
      expect(json['log']).to eq([])
    end

    it "keeps each supervisee's own cutoff when another supervisee's cutoff is zero" do
      token_user
      hidden = User.create
      hidden.settings['preferences']['logging_cutoff'] = 0
      hidden.save
      limited = User.create
      limited.settings['preferences']['logging_cutoff'] = 24
      limited.save
      [hidden, limited].each do |u|
        User.link_supervisor_to_user(@user, u)
        d = Device.create(:user => u)
        [48, 2].each do |hours|
          ts = hours.hours.ago.to_i
          LogSession.process_new({
            :events => [
              {'timestamp' => ts, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
              {'timestamp' => ts + 100, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
            ]
          }, {:user => u, :device => d, :author => u})
        end
      end
      Worker.process_queues
      expect(@user.reload.supervisees.length).to eq(2)

      get :index, params: {:user_id => @user.global_id, :supervisees => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log'].map{|l| l['author']['id'] }).to eq([limited.global_id])
      expect(Time.parse(json['log'][0]['started_at'])).to be > 24.hours.ago
    end

    it "should not return supervisee sessions that are before the user's login_cutoff" do
      users = [User.create, User.create, User.create]
      token_user
      users.each_with_index do |u, idx|
        u.settings['preferences']['logging_cutoff'] = 37
        u.settings['preferences']['logging_code'] = u.global_id
        u.save
        User.link_supervisor_to_user(@user, u)
        ts = (24 + (12 * idx)).hours.ago.to_i
        d = Device.create(:user => u)
        3.times do |i|
          LogSession.process_new({
            :events => [
              {'timestamp' => ts, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
              {'timestamp' => ts + 100, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
            ]
          }, {:user => u, :device => d, :author => u})
        end
      end
      Worker.process_queues
      expect(@user.reload.supervisees.length).to eq(3)
      get :index, params: {:user_id => @user.global_id, :supervisees => true}
      json = JSON.parse(response.body)
      logs = json['log'].sort_by{|l| l['id'] }
      expect(logs.length).to eq(6)
      expect(logs.map{|l| l['author']['id'] }).to match_array([users[0].global_id, users[0].global_id, users[0].global_id, users[1].global_id, users[1].global_id, users[1].global_id])
      expect(json['meta']['next_url']).to eq(nil)
      expect(json['meta']['logging_cutoffs']).to eq(true)
      expect(json['meta']['logging_cutoff_min']).to eq(37)

      request.headers["X-Logging-Code-For-#{users[0].global_id}"] = users[0].global_id
      request.headers["X-Logging-Code-For-#{users[1].global_id}"] = users[1].global_id
      request.headers["X-Logging-Code-For-#{users[2].global_id}"] = users[2].global_id
      get :index, params: {:user_id => @user.global_id, :supervisees => true}
      json = JSON.parse(response.body)
      logs = json['log'].sort_by{|l| l['id'] }
      expect(logs.length).to eq(9)
      expect(logs.map{|l| l['author']['id'] }).to match_array([users[0].global_id, users[0].global_id, users[0].global_id, users[1].global_id, users[1].global_id, users[1].global_id, users[2].global_id, users[2].global_id, users[2].global_id])
      expect(json['meta']['next_url']).to eq(nil)
      expect(json['meta']['logging_cutoffs']).to eq(nil)
      expect(json['meta']['logging_cutoff_min']).to eq(nil)
    end

    it "should filter by query parameters" do
      token_user
      geo = ClusterLocation.create(:user => @user, :cluster_type => 'geo')
      ip = ClusterLocation.create(:user => @user, :cluster_type => 'ip_address')
      l1 = LogSession.process_new({
        :events => [
          {'timestamp' => 3.weeks.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}, 'geo' => ['13', '12']},
          {'timestamp' => 3.weeks.ago.to_i + 5, 'type' => 'button', 'button' => {'label' => 'x', 'board' => {'id' => '1_1'}}, 'ip_address' => '1.2.3.4'}
        ]
      }, {:user => @user, :device => @device, :author => @user, :ip_address => '1.2.3.4'})
      l1.update_columns(geo_cluster_id: geo.id, ip_cluster_id: ip.id)
      l2 = LogSession.process_new({
        :events => [
          {'timestamp' => 1.week.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}, 'geo' => ['13', '12']}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      l2.update_columns(geo_cluster_id: geo.id)
      l3 = LogSession.process_new({
        :events => [
          {'timestamp' => 1.day.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}, 'ip_address' => '8.8.8.8'}
        ]
      }, {:user => @user, :device => @device, :author => @user, :ip_address => '8.8.8.8'})
      l3.update_columns(ip_cluster_id: ip.id)

      get :index, params: {:user_id => @user.global_id, :start => 2.weeks.ago.utc.strftime('%Y-%m-%d'), :end => 1.day.from_now.utc.strftime('%Y-%m-%d'), :device_id => @device.global_id}
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(2)
      expect(json['log'].map{|l| l['id'] }).to eq([l3.global_id, l2.global_id])

      get :index, params: {:user_id => @user.global_id, :device_id => "abc"}
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(0)

      get :index, params: {:user_id => @user.global_id, :end => 3.days.ago.to_s}
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(2)
      expect(json['log'].map{|l| l['id'] }).to eq([l2.global_id, l1.global_id])

      get :index, params: {:user_id => @user.global_id, :location_id => geo.global_id}
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(2)
      expect(json['log'].map{|l| l['id'] }).to eq([l2.global_id, l1.global_id])

      get :index, params: {:user_id => @user.global_id, :location_id => ip.global_id}
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(2)
      expect(json['log'].map{|l| l['id'] }).to eq([l3.global_id, l1.global_id])
    end
    
    it "should include query parameters in api next_url" do
      token_user
      (JsonApi::Log::DEFAULT_PAGE + 1).times do |i|
        LogSession.process_new({
          :events => [
            {'timestamp' => i.days.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
            {'timestamp' => (i.days.ago + 10).to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
          ]
        }, {:user => @user, :device => @device, :author => @user})
      end
      get :index, params: {:user_id => @user.global_id, :start => 2.weeks.ago.to_s}
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(JsonApi::Log::DEFAULT_PAGE)
      expect(json['meta']['next_url']).to match(/user_id=/)
      expect(json['meta']['next_url']).to match(/start=/)
      expect(json['meta']['next_url']).not_to match(/end=/)
      expect(json['meta']['next_url']).not_to match(/device_id=/)
      expect(json['meta']['next_url']).not_to match(/location_id=/)
    end

    it "should filter by goal_id" do
      token_user
      g = UserGoal.create(:user => @user)
      LogSession.process_new({
        :goal_id => g.global_id,
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      LogSession.process_new({
        :goal_id => g.global_id,
        :events => [
          {'timestamp' => 8.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 7.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      LogSession.process_new({
        :goal_id => g.global_id,
        :events => [
          {'timestamp' => 18.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 17.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :index, params: {:user_id => @user.global_id, :goal_id => g.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(3)
    end
    
    it "should return nothing for goal_id that doesn't match user" do
      token_user
      u = User.create
      g = UserGoal.create(:user => u)
      
      LogSession.process_new({
        :goal_id => g.global_id,
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => @device, :author => @user})
      LogSession.process_new({
        :goal_id => g.global_id,
        :events => [
          {'timestamp' => 8.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 7.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => @device, :author => @user})
      LogSession.process_new({
        :goal_id => g.global_id,
        :events => [
          {'timestamp' => 18.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 17.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => @device, :author => @user})

      get :index, params: {:user_id => @user.global_id, :goal_id => g.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(0)
    end

    it "should not include journal entries by default" do
      token_user
      a = LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      b = LogSession.process_new({
        :events => [
          {'timestamp' => 8.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 7.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      c = LogSession.process_new({
        :type => 'journal',
        :vocalization => [],
        :category => 'journal'
      }, {:user => @user, :device => @device, :author => @user})

      get :index, params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(2)
      expect(json['log'].map{|l| l['id'] }.sort).to eq([a.global_id, b.global_id].sort)
    end

    it "should show journal entries if specified and authorized" do
      token_user
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      LogSession.process_new({
        :events => [
          {'timestamp' => 8.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 7.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      j = LogSession.process_new({
        :type => 'journal',
        :vocalization => [],
        :category => 'journal'
      }, {:user => @user, :device => @device, :author => @user})
      expect(j.id).to_not eq(nil)

      get :index, params: {:user_id => @user.global_id, :type => 'journal'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log'].length).to eq(1)
      expect(json['log'][0]['id']).to eq(j.global_id)
    end

    it "should not show journal entries if specified but just a supervisor" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, true)
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => @device, :author => @user})
      LogSession.process_new({
        :events => [
          {'timestamp' => 8.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 7.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => @device, :author => @user})
      j = LogSession.process_new({
        :type => 'journal',
        :vocalization => [],
        :category => 'journal'
      }, {:user => u, :device => @device, :author => @user})

      get :index, params: {:user_id => u.global_id, :type => 'journal'}
      assert_unauthorized
    end

    it  "should not allow supervisors to see logs if private_logging is enabled" do
      token_user
      u = User.create
      u.settings['preferences']['private_logging'] = true
      u.save
      User.link_supervisor_to_user(@user, u, nil, true)
      LogSession.process_new({
        :events => [
          {'timestamp' => 11.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 11.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => @device, :author => @user})
      LogSession.process_new({
        :events => [
          {'timestamp' => 13.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 13.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => @device, :author => @user})
      get :index, params: {:user_id => u.global_id}
      assert_unauthorized
    end

    it "should limit logs based on logging_cutoff parameter" do
      token_user
      @user.settings['preferences']['logging_cutoff'] = 12
      @user.save
      expect(@user.logging_cutoff_for(@user, nil)).to eq(12)
      LogSession.process_new({
        :events => [
          {'timestamp' => 11.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 11.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      LogSession.process_new({
        :events => [
          {'timestamp' => 13.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 13.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['log'].length).to eq(1)
      expect(json['meta']['logging_cutoffs']).to eq(true)
      expect(json['meta']['logging_cutoff_min']).to eq(12)

      @user.settings['preferences']['logging_cutoff'] = 24
      @user.save
      expect(@user.logging_cutoff_for(@user, nil)).to eq(24)
      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['log'].length).to eq(2)
      expect(json['meta']['logging_cutoffs']).to eq(true)
      expect(json['meta']['logging_cutoff_min']).to eq(24)

      @user.settings['preferences']['logging_cutoff'] = 0
      @user.save
      expect(@user.logging_cutoff_for(@user, nil)).to eq(0)
      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      # Users can always see their own logs when cutoff is 0 (avoids hiding just-created logs from self)
      expect(json['log'].length).to eq(2)
      # No cutoff applied when user views own logs with cutoff=0, so meta reflects that
      expect(json['meta']['logging_cutoffs']).to eq(nil)
      expect(json['meta']['logging_cutoff_min']).to eq(nil)
    end

    it "applies a malformed organization cutoff as one hour alongside another organization's cutoff" do
      # Stored straight into settings because update_data_policy casts on write.
      token_user
      [24, 'abc'].each do |hours|
        o = Organization.create(:settings => {'total_licenses' => 1})
        o.settings['data_policy'] = {'max_logging_cutoff_hours' => hours}
        o.save!
        o.add_user(@user.reload.user_name, false, false, false)
      end
      # 2 hours old is inside the other organization's 24 hours but outside one hour.
      sessions = [48.hours.ago, 2.hours.ago, 30.minutes.ago].map do |at|
        LogSession.process_new({
          :events => [
            {'timestamp' => at.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
            {'timestamp' => at.to_i + 1, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
          ]
        }, {:user => @user, :device => @device, :author => @user})
      end

      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['log'].map{|l| l['id'] }).to eq([sessions[2].global_id])
      expect(json['meta']['logging_cutoff_min']).to eq(1)
    end

    it "should allow overriding logging_cutoff with a valid logging code" do
      token_user
      @user.settings['preferences']['logging_cutoff'] = 12
      @user.settings['preferences']['logging_code'] = 'bacon'
      @user.save
      expect(@user.logging_cutoff_for(@user, nil)).to eq(12)
      LogSession.process_new({
        :events => [
          {'timestamp' => 11.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 11.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      LogSession.process_new({
        :events => [
          {'timestamp' => 13.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 13.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['log'].length).to eq(1)
      expect(json['meta']['logging_cutoffs']).to eq(true)
      expect(json['meta']['logging_cutoff_min']).to eq(12)

      request.headers["X-Logging-Code-For-#{@user.global_id}"] = 'bacon'
      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['log'].length).to eq(2)
      expect(json['meta']['logging_cutoffs']).to eq(nil)
      expect(json['meta']['logging_cutoff_min']).to eq(nil)
    end
  end

  
  describe "create" do
    it "should require api token" do
      post :create, params: {}
      assert_missing_token
    end
    
    it "should return unauthorized unless edit permissions allowed" do
      u = User.create
      token_user
      post :create, params: {:user_id => u.global_id}
      assert_unauthorized
    end
    
    it "should generate a log result and return it" do
      token_user
      post :create, params: {:log => {:events => [{'user_id' => @user.global_id, 'timestamp' => 5.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'cool', 'spoken' => true, 'board' => {'id' => '1_1'}}}]}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log']['pending']).to eq(true)
      Worker.process_queues
      log = LogSession.last
      expect(log.data['event_summary']).to eq('cool')
    end

    it "should treat a blank log[user_id] as absent rather than as a lookup" do
      # The Ember client serializes the WHOLE Log model on every push, so an
      # unset user_id arrives as "" instead of being omitted. "" is truthy in
      # Ruby, so this used to reach find_by_path(""), come back nil, and reject
      # the push with "Not authorized (permission: model)" — which silently
      # blocked every log push from the web app.
      token_user
      post :create, params: {:log => {
        :user_id => '',
        :events => [{'user_id' => @user.global_id, 'timestamp' => 5.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'blank-uid', 'spoken' => true, 'board' => {'id' => '1_1'}}}]
      }}
      expect(response).to be_successful
      Worker.process_queues
      expect(LogSession.last.data['event_summary']).to eq('blank-uid')
    end

    it "should still reject a log[user_id] that names a user who does not exist" do
      # The blank-string allowance above must not turn into "any unresolvable
      # user_id falls back to the caller".
      token_user
      post :create, params: {:log => {:user_id => 'no_such_user_at_all', :events => []}}
      assert_unauthorized
    end

    it "should accept events that arrive as an index-keyed hash" do
      # A form-encoded body (`log[events][0][type]=…`) parses into
      # {'events' => {'0' => …}}, not an Array — Rails only builds an Array for
      # `a[]=`. Every consumer iterates events as an Array, so an unnormalized
      # Hash raised TypeError deep in the background job: the POST answered 200
      # and the push then vanished with no user-visible error.
      token_user
      post :create, params: {:log => {:events => {
        '0' => {'user_id' => @user.global_id, 'timestamp' => 5.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'first', 'spoken' => true, 'board' => {'id' => '1_1'}}},
        '1' => {'user_id' => @user.global_id, 'timestamp' => 5.hours.ago.to_i + 10, 'type' => 'button', 'button' => {'label' => 'second', 'spoken' => true, 'board' => {'id' => '1_1'}}}
      }}}
      expect(response).to be_successful
      Worker.process_queues
      log = LogSession.last
      # Order preserved by numeric index, not by hash insertion or string sort.
      expect(log.data['event_summary']).to eq('first second')
    end

    # The Ember adapter sends JSON request bodies again as of 6df5b1bbc; between
    # 248150d15 (2026-01-18) and that fix it form-encoded every write, which
    # flattens every scalar to a String.
    #
    # These specs use a raw `body:` deliberately, because the `params:` style used
    # by every other spec in this file CANNOT cover the JSON contract: Rails'
    # controller-test harness stringifies scalar params, so `params: {:x => true}`
    # reaches the controller as "true" and `:x => 4` as "4". Nested Arrays and
    # Hashes keep their structure either way, which is why the index-keyed-hash
    # spec above is meaningful — but a handler that only accepts the STRING form
    # of a boolean or number passes the whole `params:` suite and still fails in
    # the browser. Only these specs would catch that.
    describe "create with a raw JSON body" do
      it "should keep event numbers as numbers, not strings" do
        # log_session.rb's stats derivation compares window_width against 0
        # directly. A form-encoded body delivers "1024", and String > Integer
        # raises "comparison of String with 0 failed" deep in the background job
        # — the POST answers 200 and the push then vanishes with nothing
        # user-visible.
        token_user
        request.headers['Content-Type'] = 'application/json'
        post :create, params: {}, body: {
          :log => {
            :events => [
              {'user_id' => @user.global_id, 'timestamp' => 5.hours.ago.to_i, 'type' => 'button',
               'window_width' => 1024, 'window_height' => 768,
               'button' => {'label' => 'wide', 'spoken' => true, 'board' => {'id' => '1_1'}}}
            ]
          }
        }.to_json
        expect(response).to be_successful
        Worker.process_queues
        log = LogSession.last
        expect(log.data['event_summary']).to eq('wide')
        expect(log.data['stats']['window_width']).to eq(1024)
        expect(log.data['stats']['window_width']).to be_a(Integer)
        expect(log.data['stats']['window_height']).to eq(768)
      end

      it "should keep false as false rather than the truthy string 'false'" do
        # This is the fault no server-side coercion can repair: "false" is truthy
        # in BOTH Ruby and JavaScript, so a form-encoded eval blob reads every
        # failed trial as passed. The scored result is silently wrong rather than
        # missing.
        token_user
        request.headers['Content-Type'] = 'application/json'
        post :create, params: {}, body: {
          :log => {
            :log_type => 'eval',
            :user_id => @user.global_id,
            :data => {
              :eval_mode => 'comprehensive',
              :duration_s => 42,
              :events => [
                {'ts' => Time.now.to_i * 1000, 'subtest' => 'stage_probe', 'correct' => false, 'trials' => 3},
                {'ts' => Time.now.to_i * 1000, 'subtest' => 'stage_probe', 'correct' => true,  'trials' => 3}
              ]
            }
          }
        }.to_json
        expect(response).to be_successful
        log = LogSession.last
        expect(log.log_type).to eq('eval')
        expect(log.data['events'][0]['correct']).to eq(false)
        expect(log.data['events'][1]['correct']).to eq(true)
        # eq(false) alone would not catch "false" -> class assertions make the
        # failure mode explicit if this ever regresses.
        expect(log.data['events'][0]['correct']).to be_a(FalseClass)
        expect(log.data['events'][0]['trials']).to eq(3)
        expect(log.data['events'][0]['trials']).to be_a(Integer)
      end

      it "should store duration_s as a number, not a numeric string" do
        # The sibling tiered-eval spec above has to write `duration_s.to_i`
        # precisely because `params:` stringifies it. Over a real JSON body it
        # arrives as an Integer and needs no coercion — and started_at is derived
        # from it, so the type is not merely cosmetic.
        token_user
        request.headers['Content-Type'] = 'application/json'
        post :create, params: {}, body: {
          :log => {
            :log_type => 'eval',
            :user_id => @user.global_id,
            :data => {:eval_mode => 'comprehensive', :duration_s => 42, :events => []}
          }
        }.to_json
        expect(response).to be_successful
        log = LogSession.last
        expect(log.data['duration_s']).to eq(42)
        expect(log.data['duration_s']).to be_a(Integer)
        expect(log.started_at).to be_within(1.minute).of(Time.now - 42.seconds)
      end
    end

    it "should persist a tiered eval report's data through the real create path" do
      token_user
      post :create, params: {:log => {
        :log_type => 'eval',
        :data => {
          :eval_mode => 'comprehensive',
          :protocol_version => '1.0',
          :intake => {'age_band' => 'adult'},
          :recommendation => {'access_method' => 'direct'},
          # EvalSession#recordEvent (app/frontend/app/utils/eval_session.js) stamps real
          # events with a 'ts' key in JS milliseconds, NOT 'timestamp' in seconds -- this
          # matters because LogSession#generate_defaults has an older events-timestamp
          # derivation (for realtime button-press 'session' logs) keyed on 'timestamp' in
          # seconds that runs before the eval_mode branch; a real-shape event here proves
          # that derivation is a no-op for tiered eval and doesn't corrupt started_at/ended_at.
          :events => [
            {'ts' => (Time.now.to_i * 1000) - 120_000, 'subtest' => 'stage_probe', 'response' => 'correct'},
            {'ts' => Time.now.to_i * 1000, 'subtest' => 'access_snapshot', 'response' => 'correct'}
          ],
          :duration_s => 42,
          :slp_notes => 'looked good',
          :sett => {'student' => 'Jane'},
          :ai_narrative => 'AI-drafted narrative text'
        },
        :user_id => @user.global_id
      }}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      log = LogSession.last
      expect(log.log_type).to eq('eval')
      expect(log.data['eval_mode']).to eq('comprehensive')
      expect(log.data['recommendation']).to eq({'access_method' => 'direct'})
      expect(log.data['slp_notes']).to eq('looked good')
      expect(log.data['sett']).to eq({'student' => 'Jane'})
      expect(log.data['ai_narrative']).to eq('AI-drafted narrative text')
      expect(log.data['duration_s'].to_i).to eq(42)
      # started_at/ended_at must be sane (current era), not derived from the ms-scale
      # 'ts' event timestamps via the seconds-based legacy events derivation
      expect(log.ended_at).to be_within(1.minute).of(Time.now)
      expect(log.started_at).to be_within(1.minute).of(Time.now - 42.seconds)
      expect(log.data['event_count']).to eq(2)
      # round-trips through JsonApi::Log's tiered_eval view, not just the raw column
      expect(json['log']['tiered_eval']['eval_mode']).to eq('comprehensive')
      expect(json['log']['tiered_eval']['ai_narrative']).to eq('AI-drafted narrative text')
      expect(json['log']['tiered_eval']['slp_notes']).to eq('looked good')
      expect(json['log']['tiered_eval']['event_count']).to eq(2)
    end

    it "should persist a valid Article 50(2) eval-narration marker and expose only its public view" do
      token_user
      marker = Art50Marker.build(provider: 'claude', model: 'claude-opus-4-7')
      post :create, params: {:log => {
        :log_type => 'eval',
        :data => {
          :eval_mode => 'comprehensive',
          :events => [],
          :duration_s => 42,
          :ai_narrative => 'AI-drafted narrative text',
          :ai_generated => marker
        },
        :user_id => @user.global_id
      }}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      log = LogSession.last
      # Stored value is the re-verified, canonicalized marker (includes signature --
      # needed so a later read can re-verify it), not whatever shape the client sent.
      # ('marked' round-trips as the string "true" through the form-encoded test post,
      # same true/'true' duality Art50Marker.verify already accepts -- see its m['marked']
      # check -- so this asserts on content, not exact type, across that boundary.)
      expect(Art50Marker.verify(log.data['ai_generated'])).to eq(true)
      expect(log.data['ai_generated']['provider']).to eq('claude')
      expect(log.data['ai_generated']['model']).to eq('claude-opus-4-7')
      expect(log.data['ai_generated']['content_id']).to eq(marker['content_id'])
      expect(log.data['ai_generated']['signature']).to eq(marker['signature'])
      # The API response withholds signature + content_id -- only the public view.
      expect(json['log']['tiered_eval']['ai_generated']).to eq(
        'marked' => true, 'spec' => marker['spec'], 'provider' => 'claude',
        'model' => 'claude-opus-4-7', 'generated_at' => marker['generated_at']
      )
      expect(json['log']['tiered_eval']['ai_generated']).not_to have_key('signature')
      expect(json['log']['tiered_eval']['ai_generated']).not_to have_key('content_id')
    end

    it "should drop a forged or garbage ai_generated marker to nil rather than storing it as marked" do
      token_user
      post :create, params: {:log => {
        :log_type => 'eval',
        :data => {
          :eval_mode => 'comprehensive',
          :events => [],
          :duration_s => 42,
          :ai_generated => {'marked' => true, 'spec' => 'eu-ai-act-art50-2', 'provider' => 'claude',
                             'model' => 'claude-opus-4-7', 'generated_at' => Time.now.utc.iso8601,
                             'content_id' => 'fake', 'sig_alg' => 'GoSecure.lite_hmac.v1', 'signature' => 'not-a-real-signature'}
        },
        :user_id => @user.global_id
      }}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      log = LogSession.last
      expect(log.data['ai_generated']).to be_nil
      expect(json['log']['tiered_eval']['ai_generated']).to be_nil
    end

    it "should not mutate a tiered eval report's historical started_at/ended_at on a later, unrelated save" do
      token_user
      post :create, params: {:log => {
        :log_type => 'eval',
        :data => {:eval_mode => 'comprehensive', :events => [], :duration_s => 42, :ai_narrative => 'text'},
        :user_id => @user.global_id
      }}
      log = LogSession.last
      original_started_at = log.started_at
      original_ended_at = log.ended_at

      sleep 1 # no Timecop in this codebase; a real elapsed second is enough to detect drift
      log.highlighted = true
      log.save!
      log.reload

      expect(log.started_at).to eq(original_started_at)
      expect(log.ended_at).to eq(original_ended_at)
    end

    it "should try to extract and canonicalize the ip address" do
      token_user
      request.env['REMOTE_ADDR'] = '8.7.6.5'
      request.env['HTTP_X_FORWARDED_FOR'] = '8.7.6.5'
      post :create, params: {:log => {:events => [{'user_id' => @user.global_id, 'timestamp' => 5.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'cool', 'spoken' => true, 'board' => {'id' => '1_1'}}}]}}
      expect(response).to be_successful
      Worker.process_queues
      s = LogSession.last
      json = JSON.parse(response.body)
      expect(json['log']['pending']).to eq(true)
      expect(s.data['event_summary']).to eq('cool')
      expect(s.data['ip_address']).to eq("0000:0000:0000:0000:0000:ffff:0807:0605")
    end
    
    it "should error gracefully on log update fail" do
      expect_any_instance_of(LogSession).to receive(:process_params){|u| u.add_processing_error("bacon") }.and_return(false)
      token_user
      post :create, params: {:log => {:events => [{'user_id' => @user.global_id, 'timestamp' => 5.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'cool', 'board' => {'id' => '1_1'}}}]}}
      Worker.process_queues
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['log']['pending']).to eql(true)
    end
    
    it "should attach a note to a goal" do
      token_user
      g = UserGoal.create(:user => @user)
      post :create, params: {:log => {
        'note' => {
          'text' => 'ahem',
          'timestamp' => 1431461182
        },
        'goal_id' => g.global_id
      }}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      Worker.process_queues
      log = LogSession.last
      expect(log.data['event_summary']).to eq("Note by #{@user.user_name}: ahem")
      expect(log.goal).to eq(g)
      expect(log.log_type).to eq('note')
    end
    
    it "should ignore the goal_id when attaching a note to a goal if invalid" do
      token_user
      g = UserGoal.create(:user => @user)
      post :create, params: {:log => {
        'note' => {
          'text' => 'ahem',
          'timestamp' => 1431461182
        },
        'goal_id' => '12345'
      }}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      Worker.process_queues
      log = LogSession.last
      expect(log.data['event_summary']).to eq("Note by #{@user.user_name}: ahem")
      expect(log.goal).to eq(nil)
      expect(log.log_type).to eq('note')
    end
  end
  
  describe "update" do
    it "should require api token" do
      put 'update', params: {:id => '1234'}
      assert_missing_token
    end
    
    it "should require permission" do
      token_user
      u = User.create
      d = Device.create(:user => u)
      log = LogSession.create(:user => u, :author => u, :device => d)
      put 'update', params: {:id => log.global_id}
      assert_unauthorized
    end
    
    it "should limit log access based on logging_cutoff parameter" do
      token_user
      @user.settings['preferences']['logging_cutoff'] = 12
      @user.save
      d = Device.create(:user => @user)
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 13.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 13.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      put 'update', params: {:id => log.global_id, 'log' => {}}
      assert_unauthorized

      @user.settings['preferences']['logging_code'] = 'bacon'
      @user.save
      request.headers["X-Logging-Code-For-#{@user.global_id}"] = 'bacon'
      put 'update', params: {:id => log.global_id, 'log' => {}}
      json = assert_success_json

      request.headers["X-Logging-Code-For-#{@user.global_id}"] = 'wrong'
      @user.settings['preferences']['logging_cutoff'] = 14
      @user.save
      put 'update', params: {:id => log.global_id, 'log' => {}}
      json = assert_success_json
    end

    it "should call process with :update_only flag" do
      token_user
      d = Device.create(:user => @user)
      log = LogSession.create(:user => @user, :author => @user, :device => d)
      expect_any_instance_of(LogSession).to receive(:process_params).with({}, hash_including(:update_only => true))
      put 'update', params: {:id => log.global_id, 'log' => {}}
      expect(response).to be_successful
    end
    
    it "should update notes" do
      token_user
      d = Device.create(:user => @user)
      now = 1415689201
      params = {
        'events' => [
          {'id' => 'abc', 'type' => 'button', 'button' => {'label' => 'I', 'board' => {'id' => '1_1'}}, 'timestamp' => now - 10, },
          {'id' => 'qwe', 'type' => 'button', 'button' => {'label' => 'like', 'board' => {'id' => '1_1'}}, 'timestamp' => now - 8},
          {'id' => 'wer', 'type' => 'button', 'button' => {'label' => 'ok go', 'board' => {'id' => '1_1'}}, 'timestamp' => now}
        ]
      }
      log = LogSession.process_new(params, {
        :user => @user,
        :author => @user,
        :device => d
      })
      expect(log.data['events'].map{|e| e['id'] }).to eql(['abc', 'qwe', 'wer'])
      expect(log.data['events'].map{|e| e['notes'] }).to eql([nil, nil, nil])
      
      params = {
        'events' => [
          {'id' => 'abc', 'type' => 'button', 'button' => {'label' => 'I', 'board' => {'id' => '1_1'}}, 'timestamp' => now - 10, 'notes' => [
            {'note' => 'ok cool'}
          ]},
          {'id' => 'qwe', 'type' => 'button', 'button' => {'label' => 'like', 'board' => {'id' => '1_1'}}, 'timestamp' => now - 8},
          {'id' => 'wer', 'type' => 'button', 'button' => {'label' => 'ok go', 'board' => {'id' => '1_1'}}, 'timestamp' => now, 'notes' => [
            {'note' => 'that is good'}
          ]}
        ]
      }
      put 'update', params: {:id => log.global_id, 'log' => params}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      
      expect(json['log']['events'].length).to eql(3)

      notes = json['log']['events'][0]['notes']
      expect(notes.length).to eql(1);
      note = notes[0]
      expect(note['note']).to eql('ok cool')
      expect(note['author']).to eql({
        'id' => @user.global_id,
        'user_name' => @user.user_name
      })

      note = json['log']['events'][2]['notes'][0]
      expect(note['note']).to eql('that is good')
      expect(note['author']).to eql({
        'id' => @user.global_id,
        'user_name' => @user.user_name
      })
    end
  end
  
  describe "lam" do
    it "should not require api token" do
      get 'lam', params: {:log_id => '1234'}
      expect(response).to be_successful
    end
    
    it "should error gracefully on not found" do
      get 'lam', params: {:log_id => '1234'}
      expect(response).to be_successful
      expect(response.body).to eql("Not found")
      
      u = User.create
      d = Device.create(:user => u)
      log = LogSession.create(:user => u, :device => d, :author => u, :data => {'nonce' => 'abc'})
      get 'lam', params: {:log_id => log.global_id}
      expect(response).to be_successful
      expect(response.body).to eql("Not found")
    end
    
    it "should render a LAM file on success" do
      u = User.create
      d = Device.create(:user => u)
      log = LogSession.create(:user => u, :device => d, :author => u, :data => {'nonce' => 'abc'})
      get 'lam', params: {:log_id => log.global_id, :nonce => log.data['nonce']}
      expect(response).to be_successful
      expect(response.body).to match(/CAUTION/)
      expect(response.body).to match(/LAM Version 2\.00/)
    end
  end

  describe "import" do
    it "should require an api token" do
      post 'import', params: {:user_id => 'asdf'}
      assert_missing_token
    end
    
    it "should error if the user doesn't exist" do
      token_user
      post 'import', params: {:user_id => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require authorization" do
      token_user
      u = User.create
      post 'import', params: {:user_id => u.global_id}
      assert_unauthorized
    end
    
    it "should return upload parameters if no url defined" do
      token_user
      post 'import', params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['remote_upload']).to_not eq(nil)
    end
    
    it "refuses a log import URL that is not the user's own log upload" do
      token_user
      [
        { :url => 'https://example.com/big.obl' },
        { :url => 'http://example.com/big.obl' },
        { :content => 'https://example.com/big.obl' },
        { :content => "line one\nhttps://example.com/big.obl" }
      ].each do |extra|
        expect {
          post 'import', params: { :user_id => @user.global_id, :type => 'obl' }.merge(extra)
        }.not_to change(Progress, :count)
        expect(response.status).to eq(400), extra.inspect
        expect(JSON.parse(response.body)['error']).to eq('invalid import URL')
      end
    end

    it "schedules the user's own log upload URL" do
      token_user
      url = "https://#{ENV['UPLOADS_S3_BUCKET']}.s3.amazonaws.com/imports/logs/#{@user.global_id}/upload-abc123.txt"
      post 'import', params: {:user_id => @user.global_id, :type => 'obl', :url => url}
      expect(response).to be_successful
      progress = Progress.find_by_global_id(JSON.parse(response.body)['progress']['id'])
      expect(progress.settings['method']).to eq('process_log')
      expect(progress.settings['arguments'][0]).to eq(url)
    end

    it "lets a supervisor import a supervisee's log from the supervisor's own upload, and no other" do
      token_user
      comm = User.create
      User.link_supervisor_to_user(@user, comm, nil, true)
      host = "https://#{ENV['UPLOADS_S3_BUCKET']}.s3.amazonaws.com"
      own = "#{host}/imports/logs/#{@user.global_id}/upload-abc123.txt"
      post 'import', params: {:user_id => comm.global_id, :type => 'obl', :url => own}
      expect(response).to be_successful
      progress = Progress.find_by_global_id(JSON.parse(response.body)['progress']['id'])
      expect(progress.settings['arguments'][0, 4]).to eq([own, 'obl', comm.global_id, @user.global_id])
      post 'import', params: {:user_id => comm.global_id, :type => 'obl', :url => "#{host}/imports/logs/#{comm.global_id}/upload-abc123.txt"}
      expect(response.status).to eq(400)
    end

    it "should process the data" do
      token_user
      post 'import', params: {:user_id => @user.global_id, :type => 'lam', :url => "some content"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(progress.settings['class']).to eq('Exporter')
      expect(progress.settings['method']).to eq('process_log')
      expect(progress.settings['arguments']).to eq(['some content', 'lam', @user.global_id, @user.global_id, @user.devices[0].global_id])
    end

    it "should import obl data" do
      token_user
      post 'import', params: {:user_id => @user.global_id, :type => 'obl', :url => "some content"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(progress.settings['class']).to eq('Exporter')
      expect(progress.settings['method']).to eq('process_log')
      expect(progress.settings['arguments']).to eq(['some content', 'obl', @user.global_id, @user.global_id, @user.devices[0].global_id])
    end
    
    it "should return a progress object" do
      token_user
      post 'import', params: {:user_id => @user.global_id, :type => 'lam', :url => "some content"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(progress).to_not eq(nil)
    end
  end
  
  describe "trends" do
    after(:each) do
      Permissable.permissions_redis.del('global/stats/trends')
    end

    it "should not require an api token" do
      expect(Permissable.permissions_redis).to receive(:get).with('global/stats/trends').and_return({'a' => 1, 'admin' => 'asdf'}.to_json)
      get 'trends'
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'a' => 1})
    end
    
    it "should return a progress object if no data cached" do
      expect(Permissable.permissions_redis).to receive(:get).and_return(nil)
      get 'trends'
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      expect(json['progress']['id']).to_not eq(nil)
      expect(Worker.scheduled_for?('priority', Progress, 'perform_action', Progress.last.id)).to eq(true)
    end

    it "should return trend data" do
      expect(Permissable.permissions_redis).to receive(:get).and_return(nil)
      get 'trends'
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      expect(json['progress']['id']).to_not eq(nil)
      expect(Worker.scheduled_for?('priority', Progress, 'perform_action', Progress.last.id)).to eq(true)
      p = Progress.last
      expect(p.settings['class']).to eq('WeeklyStatsSummary')
      expect(p.settings['method']).to eq('trends')
      expect(p.settings['arguments']).to eq([])
    end
    
    it "should return additional data for admins" do
      Permissable.permissions_redis.set('global/stats/trends', {'a' => 1, 'admin' => 'asdf'}.to_json)
      o = Organization.create(:admin => true)
      token_user
      o.add_manager(@user.user_name, true)

      get 'trends'
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'a' => 1, 'admin' => 'asdf'})
    end
  end

  describe "trends_slice" do
    it "should not require an api token" do
      get 'trends_slice'
      assert_error('Invalid credentials')
    end

    it "should error by default" do
      get 'trends_slice'
      assert_error('Invalid credentials')
    end

    it "should allow access for an authorized integration" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret}
      assert_error("users must be requested in blocks of between five to ten at a time")
    end

    it "should error with too few user ids" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: "a,b"}
      assert_error("users must be requested in blocks of between five to ten at a time")
    end

    it "should error with too many user ids" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: "a,b,c,d,e,f,g,h,i,j,k,l"}
      assert_error("users must be requested in blocks of between five to ten at a time")
    end

    it "should error on invalid ids" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: "a,b,c,d,e,f,g,h,i"}
      assert_error("invalid user ids")
      expect(@error_json['ids']).to eq(["a","b","c","d","e","f","g","h","i"])
    end

    it "should error with insufficient data if not enough results" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      us = []
      8.times do |i|
        us << User.create
      end
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: us.map{|u| ui.user_token(u) }.join(',')}
      assert_error("not enough users for report, only the specified ids contained usage data")
      expect(@error_json['ids']).to eq([])
    end

    it "should error with only one record-containing user" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      us = []
      8.times do |i|
        u = User.create
        u.settings['preferences']['allow_log_reports'] = true
        u.save
        us << u
      end
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(3.weeks.ago.to_date), user_id: us[0].id)
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: us.map{|u| ui.user_token(u) }.join(',')}
      assert_error("not enough users for report, only the specified ids contained usage data")
      expect(@error_json['ids']).to eq([ui.user_token(us[0])])
    end

    it "should error with two record-containing users" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      us = []
      8.times do |i|
        u = User.create
        u.settings['preferences']['allow_log_reports'] = true
        u.save
        us << u
      end
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(3.weeks.ago.to_date), user_id: us[0].id)
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(6.weeks.ago.to_date), user_id: us[1].id)
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(36.weeks.ago.to_date), user_id: us[2].id)
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: us.map{|us_u| ui.user_token(us_u) }.join(',')}
      assert_error("not enough users for report, only the specified ids contained usage data")
      expect(@error_json['ids']).to eq([ui.user_token(us[0]), ui.user_token(us[1])])
    end

    it "should return a progress result for three or more record-containing users" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      us = []
      8.times do |i|
        u = User.create
        u.settings['preferences']['allow_log_reports'] = true
        u.save
        us << u
      end
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(3.weeks.ago.to_date), user_id: us[0].id)
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(6.weeks.ago.to_date), user_id: us[1].id)
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(5.weeks.ago.to_date), user_id: us[2].id)
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: us.map{|us_u| ui.user_token(us_u) }.join(',')}
      json = assert_success_json
      expect(json['message']).to eq('Data is generating, please check back soon...')
      expect(json['progress']).to_not eq(nil)
      p = Progress.find_by_global_id(json['progress']['id'])
      expect(p).to_not eq(nil)
      expect(p.settings['class']).to eq('WeeklyStatsSummary')
      expect(p.settings['method']).to eq('trends_for')
      expect(p.settings['arguments']).to eq([[us[0].global_id, us[1].global_id, us[2].global_id]])
    end

    it "should not include supervisors or users with research disabled" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      us = []
      8.times do |i|
        u = User.create
        u.settings['preferences']['allow_log_reports'] = true
        u.save
        us << u
      end
      us[3].settings['preferences']['allow_log_reports'] = false
      us[3].save
      us[4].settings['preferences']['role'] = 'supporter'
      us[4].save
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(3.weeks.ago.to_date), user_id: us[0].id)
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(6.weeks.ago.to_date), user_id: us[1].id)
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(5.weeks.ago.to_date), user_id: us[2].id)
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(5.weeks.ago.to_date), user_id: us[3].id)
      WeeklyStatsSummary.create(weekyear: WeeklyStatsSummary.date_to_weekyear(5.weeks.ago.to_date), user_id: us[4].id)
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: us.map{|us_u| ui.user_token(us_u) }.join(',')}
      json = assert_success_json
      expect(json['message']).to eq('Data is generating, please check back soon...')
      expect(json['progress']).to_not eq(nil)
      p = Progress.find_by_global_id(json['progress']['id'])
      expect(p).to_not eq(nil)
      expect(p.settings['class']).to eq('WeeklyStatsSummary')
      expect(p.settings['method']).to eq('trends_for')
      expect(p.settings['arguments']).to eq([[us[0].global_id, us[1].global_id, us[2].global_id]])
    end

    it "should not allow too many requests for the same user" do
      u = User.create
      ui = UserIntegration.create(user: u)
      ui.settings['allow_trends'] = true
      ui.save
      us = []
      8.times do |i|
        u = User.create
        u.settings['preferences']['allow_log_reports'] = true
        u.save
        us << u
      end
      dk = DeveloperKey.create
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      d = Device.create(user: u, user_integration_id: ui.id, developer_key_id: dk.id)
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: us.map{|us_u| ui.user_token(us_u) }.join(',')}
      assert_error("not enough users for report, only the specified ids contained usage data")
      expect(@error_json['ids']).to eq([])
      get 'trends_slice', params: {integration_id: dk.key, integration_secret: dk.secret, user_ids: us.map{|us_u| ui.user_token(us_u) }.join(',')}
      assert_error("exceeded quota for user ids")
      expect(@error_json['ids']).to eq(us.map{|us_u| ui.user_token(us_u) })
    end
  end

  describe "anonymous_logs" do
    after(:each) do
      Permissable.permissions_redis.del('global/anonymous/logs/url')
    end

    it "should not require an api token" do
      expect(Permissable.permissions_redis).to receive(:get).with('global/anonymous/logs/url').and_return({url: "http://www.example.com/logs.zip"}.to_json)
      get 'anonymous_logs'
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'url' => "http://www.example.com/logs.zip"})
    end
    
    it "should return a progress object if no data cached" do
      expect(Permissable.permissions_redis).to receive(:get).and_return(nil)
      get 'anonymous_logs'
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      expect(json['progress']['id']).to_not eq(nil)
      expect(Worker.scheduled_for?('priority', Progress, 'perform_action', Progress.last.id)).to eq(true)
    end

    it "should return trend data" do
      expect(Permissable.permissions_redis).to receive(:get).and_return(nil)
      get 'anonymous_logs'
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      expect(json['progress']['id']).to_not eq(nil)
      expect(Worker.scheduled_for?('priority', Progress, 'perform_action', Progress.last.id)).to eq(true)
      p = Progress.last
      expect(p.settings['class']).to eq('LogSession')
      expect(p.settings['method']).to eq('anonymous_logs')
      expect(p.settings['arguments']).to eq([])
    end

  end
  
  describe "quoted earlier message on the log page" do
    def cutoff_reply_for(supervisor)
      communicator = User.create
      communicator.settings['preferences']['logging_cutoff'] = 24
      communicator.save
      User.link_supervisor_to_user(supervisor, communicator)
      d = Device.create(user: communicator)
      quoted = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'note' => {'text' => 'old words'}})
      quoted.update_columns(started_at: 3.days.ago)
      reply = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'note' => {'text' => 'my reply', 'prior' => 'old words', 'prior_contact' => {'id' => communicator.global_id, 'name' => 'Test Student'}, 'prior_record_code' => Webhook.get_record_code(quoted)}})
      [communicator, reply]
    end

    it "does not show a supervisor a quote of a note older than the logging cutoff in the logs list" do
      token_user
      communicator, reply = cutoff_reply_for(@user)
      get :index, params: {:user_id => communicator.global_id}
      json = assert_success_json
      listed = json['log'].detect { |l| l['id'] == reply.global_id }
      expect(listed).to_not eq(nil)
      expect(listed['note']['text']).to eq('my reply')
      expect(listed['note']['prior']).to eq(nil)
      expect(listed['note']['prior_contact']).to eq(nil)
    end

    it "does not show a supervisor a quote of a note older than the logging cutoff on the single log" do
      token_user
      communicator, reply = cutoff_reply_for(@user)
      get :show, params: {:id => reply.global_id}
      json = assert_success_json
      expect(json['log']['note']['text']).to eq('my reply')
      expect(json['log']['note']['prior']).to eq(nil)
    end

    it "keeps the quote on the log page for someone who may read the quoted note" do
      token_user
      d = @user.devices[0]
      quoted = LogSession.create(user: @user, author: @user, device: d, log_type: 'note', data: {'note' => {'text' => 'earlier words'}})
      reply = LogSession.create(user: @user, author: @user, device: d, log_type: 'note', data: {'note' => {'text' => 'my reply', 'prior' => 'earlier words', 'prior_record_code' => Webhook.get_record_code(quoted)}})
      get :show, params: {:id => reply.global_id}
      expect(assert_success_json['log']['note']['prior']).to eq('earlier words')
      get :index, params: {:user_id => @user.global_id}
      listed = assert_success_json['log'].detect { |l| l['id'] == reply.global_id }
      expect(listed['note']['prior']).to eq('earlier words')
    end

    it "echoes the quote back to the person who saved a reply" do
      token_user
      d = @user.devices[0]
      quoted = LogSession.create(user: @user, author: @user, device: d, log_type: 'note', data: {'note' => {'text' => 'earlier words'}})
      post :create, params: {:log => {'note' => {'text' => 'my reply', 'timestamp' => Time.now.to_i, 'prior' => 'earlier words', 'prior_record_code' => Webhook.get_record_code(quoted)}}}
      json = assert_success_json
      expect(json['log']['note']['prior']).to eq('earlier words')
    end

    it "drops the quoted record's code with the quote, and keeps it for a viewer who may read it" do
      token_user
      communicator, reply = cutoff_reply_for(@user)
      get :index, params: {:user_id => communicator.global_id}
      listed = assert_success_json['log'].detect { |l| l['id'] == reply.global_id }
      expect(listed['note']['text']).to eq('my reply')
      expect(listed['note']['prior_record_code']).to eq(nil)

      d = @user.devices[0]
      quoted = LogSession.create(user: @user, author: @user, device: d, log_type: 'note', data: {'note' => {'text' => 'earlier words'}})
      own = LogSession.create(user: @user, author: @user, device: d, log_type: 'note', data: {'note' => {'text' => 'my reply', 'prior' => 'earlier words', 'prior_record_code' => Webhook.get_record_code(quoted)}})
      get :show, params: {:id => own.global_id}
      expect(assert_success_json['log']['note']['prior_record_code']).to eq(Webhook.get_record_code(quoted))
    end

    it "drops the record code of a reply that saved only the code, its quote refused at save time" do
      token_user
      communicator = User.create
      supervisor = User.create
      User.link_supervisor_to_user(supervisor, communicator)
      User.link_supervisor_to_user(@user, communicator)
      Device.create(user: supervisor)
      sentence = Utterance.create(user: supervisor, data: {'sentence' => 'supervisor words', 'share_user_ids' => []})
      reply = LogSession.message(recipient: communicator.reload, sender: supervisor.reload, reply_id: Webhook.get_record_code(sentence), message: 'reply text')
      expect(reply).to be_truthy
      reply.reload
      expect(reply.data['note']['prior']).to eq(nil)
      expect(reply.data['note']['prior_record_code']).to eq(Webhook.get_record_code(sentence))
      get :index, params: {:user_id => communicator.global_id}
      listed = assert_success_json['log'].detect { |l| l['id'] == reply.global_id }
      expect(listed).to_not eq(nil)
      expect(listed['note']['text']).to eq('reply text')
      expect(listed['note']['prior_record_code']).to eq(nil)
    end

    it "echoes the quote back after an update" do
      token_user
      d = @user.devices[0]
      quoted = LogSession.create(user: @user, author: @user, device: d, log_type: 'note', data: {'note' => {'text' => 'earlier words'}})
      reply = LogSession.create(user: @user, author: @user, device: d, log_type: 'note', data: {'note' => {'text' => 'my reply', 'prior' => 'earlier words', 'prior_record_code' => Webhook.get_record_code(quoted)}})
      put :update, params: {:id => reply.global_id, 'log' => {}}
      expect(assert_success_json['log']['note']['prior']).to eq('earlier words')
    end

    it "judges the quote by the supervisor an admin acts as, not by the admin, in the logs list" do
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
      reply = LogSession.create(user: communicator, author: communicator, device: cd, log_type: 'note', data: {'note' => {'text' => 'my reply', 'prior' => 'co-supervisor words', 'prior_record_code' => Webhook.get_record_code(quoted)}})
      expect(LogSession.saved_quote_readable?(reply, @user.reload)).to eq(true)
      request.headers['X-As-User-Id'] = supervisor.global_id
      get :index, params: {:user_id => communicator.global_id}
      listed = assert_success_json['log'].detect { |l| l['id'] == reply.global_id }
      expect(listed).to_not eq(nil)
      expect(listed['note']['prior']).to eq(nil)
    end
  end

  describe "show" do
    it 'should require an api token' do
      get 'show', params: {id: 'asdf'}
      assert_missing_token
    end

    describe "on a privately logged user" do
      def private_log_for(u)
        u.settings['preferences']['private_logging'] = true
        u.save
        LogSession.process_new({
          :events => [
            {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}}
          ]
        }, {:user => u, :device => Device.create(user: u), :author => u})
      end

      it 'refuses a supervisor' do
        token_user
        u = User.create
        User.link_supervisor_to_user(@user, u, nil, true)
        log = private_log_for(u)
        get :show, params: {:id => log.global_id}
        assert_unauthorized
      end

      it 'refuses an admin acting as the user' do
        token_user
        admin_org = Organization.create(admin: true, settings: { 'total_licenses' => 1 })
        admin_org.add_manager(@user.user_name, true)
        u = User.create
        log = private_log_for(u)
        request.headers['X-As-User-Id'] = u.global_id
        get :show, params: {:id => log.global_id}
        assert_unauthorized
      end

      it 'shows the log to its owner' do
        token_user
        log = private_log_for(@user)
        get :show, params: {:id => log.global_id}
        json = assert_success_json
        expect(json['log']['id']).to eq(log.global_id)
      end
    end

    it 'refuses a log with no start time when a logging cutoff applies (it used to raise)' do
      token_user
      @user.settings['preferences']['logging_cutoff'] = 6
      @user.save
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      log.update_columns(started_at: nil)
      get :show, params: {:id => log.global_id}
      assert_unauthorized
    end

    it 'should require a valid record' do
      token_user
      get 'show', params: {id: 'asdf'}
      assert_not_found('asdf')
    end

    it 'should require supervision authorization on the logged user' do
      token_user
      u = User.create
      d = Device.create(user: u)
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => d, :author => u})
      get :show, params: {:id => log.global_id}
      assert_unauthorized
    end

    # Regression: `allowed?` RENDERS a 400 before returning false, so the old
    # `(self && (allowed?(view_detailed) || allowed?(model))) || allowed?(supervise)`
    # chain rendered more than once and raised AbstractController::DoubleRenderError
    # — a 500 where a clean 401 belongs. A 'none'-scoped token on your OWN log is
    # the reachable trigger: permissable.rb:74 deliberately does not widen ['none']
    # with '*', so view_detailed, model and supervise all resolve false for self.
    it 'should return a single clean unauthorized (not a double render) for a none-scoped token on your own log' do
      token_user
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      @device.developer_key_id = 1
      @device.settings['permission_scopes'] = ['none']
      @device.save
      get :show, params: {:id => log.global_id}
      assert_unauthorized
    end

    it "should limit log access based on logging_cutoff parameter" do
      token_user
      @user.settings['preferences']['logging_cutoff'] = 6
      @user.save
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 7.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 7.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :show, params: {:id => log.global_id}
      assert_unauthorized

      @user.settings['preferences']['logging_code'] = 'bacon'
      @user.save
      request.headers["X-Logging-Code-For-#{@user.global_id}"] = 'bacon'
      get :show, params: {:id => log.global_id}
      json = assert_success_json
      expect(json['log']['id']).to eq(log.global_id)

      request.headers["X-Logging-Code-For-#{@user.global_id}"] = 'wrong'
      @user.settings['preferences']['logging_cutoff'] = 8
      @user.save
      get :show, params: {:id => log.global_id}
      json = assert_success_json
      expect(json['log']['id']).to eq(log.global_id)
    end

    it 'should return a log result' do
      token_user
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :show, params: {:id => log.global_id}
      json = JSON.parse(response.body)
      expect(json['log']['id']).to eq(log.global_id)
    end

    it 'should return events data if no encryption header sent' do
      token_user
      event1_ts = 4.seconds.ago.to_i
      event2_ts = 3.seconds.ago.to_i
      log = LogSession.process_new({
        :events => [
          {'timestamp' => event1_ts, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => event2_ts, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :show, params: {:id => log.global_id}
      json = JSON.parse(response.body)
      expect(json['log']['id']).to eq(log.global_id)
      expect(json['log']['events']).to eq([{"id"=>1,
        "parts_of_speech"=>{"types"=>["other"]},
        "spoken"=>false,
        "summary"=>"ok",
        "timestamp"=>event1_ts.to_f,
        "type"=>"button"},
      {"id"=>2,
        "parts_of_speech"=>{"types"=>["other"]},
        "spoken"=>false,
        "summary"=>"never mind",
        "timestamp"=>event2_ts.to_f,
        "type"=>"button"
      }])
      expect(json['log']['data_url']).to eq(nil)
      expect(json['log']['encryption_settings']).to eq(nil)
    end

    it 'should return url if encryption header sent' do
      token_user
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      log.data['extra_data_encryption'] = ExternalNonce.init_client_encryption
      log.data['extra_data_public'] = true
      log.data['extra_data_nonce'] = 'abcdefg'
      log.save
      expect(log.extra_data_public_url).to_not eq(nil)
      request.headers['X-SUPPORTS-REMOTE-ENCRYPTION'] = 'true'
      get :show, params: {:id => log.global_id}
      json = JSON.parse(response.body)
      expect(json['log']['id']).to eq(log.global_id)
      expect(json['log']['events']).to eq(nil)
      expect(json['log']['data_url']).to_not eq(nil)
      expect(json['log']['encryption_settings']).to_not eq(nil)
      expect(json['log']['encryption_settings'].keys.sort).to eq(['hash', 'iv', 'key'])
    end
  end
  
  describe "obl" do
    it 'should require an api token' do
      get 'obl'
      assert_missing_token
    end

    it 'should require a valid log id' do
      token_user
      get :obl, params: {log_id: 'asdf'}
      assert_not_found('asdf')
    end

    it 'should require supervision permission on the logged user' do
      token_user
      u = User.create
      d = Device.create(user: u)
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => d, :author => u})
      get :obl, params: {log_id: log.global_id}
      assert_unauthorized
    end

    it "should limit log access based on logging_cutoff parameter" do
      token_user
      @user.settings['preferences']['logging_cutoff'] = 6
      @user.save
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 7.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 7.hours.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :obl, params: {:log_id => log.global_id}
      assert_unauthorized

      request.headers["X-Logging-Code-For-#{@user.global_id}"] = 'bacon'
      @user.settings['preferences']['logging_code'] = 'bacon'
      @user.save
      get :obl, params: {:log_id => log.global_id}
      json = assert_success_json
      expect(json['progress']).to_not eq(nil)
      p = Progress.last
      expect(p.settings['method']).to eq('export_log')
      expect(p.settings['arguments']).to eq([log.global_id])

      request.headers["X-Logging-Code-For-#{@user.global_id}"] = 'wrong'
      @user.settings['preferences']['logging_cutoff'] = 8
      @user.save
      get :obl, params: {:log_id => log.global_id}
      json = assert_success_json
    end

    it 'should return a progress record when generating for the log record' do
      token_user
      log = LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => @user, :device => @device, :author => @user})
      get :obl, params: {:log_id => log.global_id}
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      p = Progress.last
      expect(p.settings['method']).to eq('export_log')
      expect(p.settings['arguments']).to eq([log.global_id])
    end

    it 'should require a valid user id if specified' do
      token_user
      get :obl, params: {user_id: 'asdf'}
      assert_not_found('asdf')
    end

    it 'should require supervision permission on the user if specified' do
      token_user
      u = User.create
      get :obl, params: {user_id: u.global_id}
      assert_unauthorized
    end

    it "should not allow by user_id if there is a logging_cutoff parameter" do
      token_user
      @user.settings['preferences']['logging_cutoff'] = 8
      @user.save
      get :obl, params: {user_id: @user.global_id}
      assert_unauthorized

      @user.settings['preferences']['logging_code'] = 'bacon'
      @user.save
      request.headers["X-Logging-Code-For-#{@user.global_id}"] = 'bacon'
      get :obl, params: {user_id: @user.global_id}
      json = assert_success_json
      expect(json['progress']).to_not eq(nil)
      p = Progress.last
      expect(p.settings['method']).to eq('export_logs')
      expect(p.settings['arguments']).to eq([@user.global_id, false])

      request.headers["X-Logging-Code-For-#{@user.global_id}"] = 'wrong'
      get :obl, params: {user_id: @user.global_id}
      assert_unauthorized
    end

    it 'should return a progress record when generating for the user' do
      token_user
      get :obl, params: {user_id: @user.global_id}
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      p = Progress.last
      expect(p.settings['method']).to eq('export_logs')
      expect(p.settings['arguments']).to eq([@user.global_id, false])
    end
  end

  describe "code_check" do
    it "should require an API token" do
      post :code_check, params: {user_id: 'asdf', code: 'asdf'}
      assert_missing_token
    end

    it "should require a valid user" do
      token_user
      post :code_check, params: {user_id: 'asdf', code: 'asdf'}
      assert_not_found('asdf')
    end

    it "should require authorization" do
      token_user
      u = User.create
      post :code_check, params: {user_id: u.global_id, code: 'asdf'}
      assert_unauthorized
    end

    it "should not be allowed for supervisors if private_logging is enabled" do
      token_user
      u = User.create
      u.settings['preferences']['private_logging'] = true
      u.settings['preferences']['logging_code'] = 'tulip'
      u.save
      User.link_supervisor_to_user(@user, u, nil, true)
      post :code_check, params: {user_id: u.global_id, code: 'asdf'}
      assert_unauthorized
    end

    it "should return whether the code is valid" do
      token_user
      u = User.create
      u.settings['preferences']['logging_code'] = 'tulip'
      u.save
      User.link_supervisor_to_user(@user, u, nil, true)
      post :code_check, params: {user_id: u.global_id, code: 'tulip'}
      json = assert_success_json
      expect(json['valid']).to eq(true)

      post :code_check, params: {user_id: u.global_id, code: 'tulips'}
      json = assert_success_json
      expect(json['valid']).to eq(false)
    end
  end
end
