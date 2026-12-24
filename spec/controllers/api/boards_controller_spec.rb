require 'spec_helper'

describe Api::BoardsController, :type => :controller do
  # These examples test other things at the AI call sites; the consent check (#1136) has its
  # own specs. See spec/support/ai_consent.rb.
  include_context 'ai data-sharing consent given'

  describe "index" do
    it "should not require api token" do
      get :index
      expect(response).to be_successful
    end

    # Regression test for Scot #6 pre-merge finding (Med-High):
    # `lib/json_api/board.rb:91` calls `board.parent_board` unconditionally
    # in `build_json`. Without `boards.includes(:parent_board)` in the
    # controller's query, each board in a paginated index response fires
    # one extra SELECT. At default per_page=25 that's ~25 extra queries.
    # This spec counts board-table SELECTs against a 4-query budget so
    # the regression cannot silently re-land.
    # See docs/task-management/2026-05-27-boards-index-n-plus-one.md.
    it "should eager-load parent_board to avoid N+1 on index" do
      u = User.create(:settings => {'public' => true})
      parent = Board.create(:user => u, :public => true)
      # 5 child boards each referencing parent_board — without the
      # eager-load this would fire 5 extra SELECTs (one per child).
      5.times do
        Board.create(:user => u, :public => true, :parent_board_id => parent.id)
      end

      board_select_count = 0
      callback = lambda do |*args|
        payload = args.last
        sql = (payload && payload[:sql]) || ''
        name = (payload && payload[:name]) || ''
        # Skip schema introspection + ActiveRecord's prepared-statement cache;
        # they're noise. Count only real SELECTs against the boards table.
        next if name =~ /SCHEMA|CACHE/
        board_select_count += 1 if sql =~ /SELECT.*FROM\s+"boards"/i
      end

      ActiveSupport::Notifications.subscribed(callback, 'sql.active_record') do
        get :index, :params => {:user_id => u.global_id, :public => true}
      end

      expect(response).to be_successful
      # With the eager-load: 1 main query + 1 parent_board preload + ~1
      # for the user/auth lookup = ~3. Threshold of 4 catches the regression
      # (which would push the count to 6+) with one query of headroom for
      # incidental variations across Rails versions.
      expect(board_select_count).to be <= 4
    end
    
    it "should filter by user_id" do
      u = User.create(:settings => {:public => true})
      b = Board.create(:user => u, :public => true)
      b2 = Board.create(:user => u)
      get :index, params: {:user_id => u.global_id, :public => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b.global_id)
    end

    # List tiles only need metadata; shipping buttons/grid for every owned
    # sub-board dominates Mine-tab payload/CPU. Show keeps the full shape.
    # See docs/task-management/2026-08-10-boards-page-load-perf.md.
    it "should omit buttons and board content blobs from index list payloads" do
      token_user
      b = Board.create(:user => @user)
      b.settings['name'] = 'List Tile'
      b.settings['buttons'] = [{'id' => 1, 'label' => 'hi'}]
      b.settings['grid'] = {'rows' => 2, 'columns' => 2, 'order' => [[1, nil], [nil, nil]]}
      b.save
      get :index, params: {:user_id => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      row = json['board'].detect { |r| r['id'] == b.global_id }
      expect(row).to be_present
      expect(row['name']).to eq('List Tile')
      expect(row).not_to have_key('buttons')
      expect(row).not_to have_key('grid')
      expect(row).not_to have_key('intro')
      expect(row).not_to have_key('background')

      get :show, params: {:id => b.global_id}
      expect(response).to be_successful
      show_json = JSON.parse(response.body)
      expect(show_json['board']['buttons']).to be_present
      expect(show_json['board']['grid']).to be_present
    end

    it "should not 500 on custom_order sort when a starred board has nil settings" do
      token_user
      u = @user
      u.settings['public'] = true
      u.save
      b = Board.create(user: u, public: true)
      b.update_column(:settings, nil)
      u.reload
      u.settings['starred_board_ids'] = [b.global_id]
      u.save
      get :index, params: {
        user_id: u.global_id,
        public: 'true',
        starred: 'true',
        sort: 'custom_order',
        category: 'robust'
      }
      expect(response).to be_successful
    end

    it "should return root shallow clones for a user" do
      token_user
      u1 = User.create
      u2 = @user
      b1 = Board.create(user: u1, public: true)
      b2 = Board.create(user: u1, public: true)
      b3 = Board.create(user: u2)
      b1.process({'buttons' => [
        {'id' => 1, 'label' => 'chicken', 'load_board' => {'id' => b2.global_id, 'key' => b2.key}}
      ]}, {'user' => u1})
      Worker.process_queues
      bb1 = Board.find_by_global_id("#{b1.global_id}-#{u2.global_id}")
      b1.star!(u2, true)
      Worker.process_queues
      u2.reload
      u2.enable_feature('shallow_clones')
      u2.save
      refs = u2.starred_board_refs
      expect(refs.length).to eq(1)
      expect(refs[0]['id']).to eq(bb1.global_id)
      get 'index', params: {user_id: u2.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(2)
      expect(json['board'][0]['id']).to eq(b3.global_id)
      expect(json['board'][1]['id']).to eq(bb1.global_id)
    end

    it "should include root shallow clones for edited boards, even if they're not in the root list" do
      token_user
      u1 = User.create
      u2 = @user
      u2.enable_feature('shallow_clones')
      u2.save
      b1 = Board.create(user: u1, public: true)
      b2 = Board.create(user: u1, public: true)
      b3 = Board.create(user: u2)
      b4 = Board.create(user: u1, public: true)
      b1.process({'buttons' => [
        {'id' => 1, 'label' => 'chicken', 'load_board' => {'id' => b2.global_id, 'key' => b2.key}}
      ]}, {'user' => u1})
      b2.process({'copy_key' => b1.global_id}, {'user' => u1})
      Worker.process_queues
      bb4 = Board.find_by_global_id("#{b4.global_id}-#{u2.global_id}")
      b4.star!(u2, true)
      Worker.process_queues
      u2.reload
      expect(u2.settings['starred_board_ids']).to eq([b4.global_id])
      bb2 = Board.find_by_global_id("#{b2.global_id}-#{u2.global_id}")
      bb2 = bb2.copy_for(u2, {copy_id: b1.global_id})
      Worker.process_queues
      u2.reload
      expect(u2.settings['starred_board_ids']).to eq([b4.global_id])
      ue2 = UserExtra.find_by(user: u2)
      expect(ue2.settings['replaced_roots']).to_not eq(nil)
      expect(ue2.settings['replaced_roots']).to eq("#{b1.global_id}" => {'id' => "#{b1.global_id}-#{u2.global_id}", 'key' => "#{u2.user_name}/my:#{b1.key.sub(/\//, ':')}"})
      refs = u2.reload.starred_board_refs
      expect(refs.length).to eq(2)
      expect(refs[0]['id']).to eq(bb4.global_id)
      expect(refs[1]['id']).to eq("#{b1.global_id}-#{u2.global_id}")
      get 'index', params: {user_id: u2.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(4)
      expect(json['board'][0]['id']).to eq(bb2.shallow_id)
      expect(json['board'][1]['id']).to eq(b3.global_id)
      expect(json['board'][2]['id']).to eq("#{b4.global_id}-#{u2.global_id}")
      expect(json['board'][3]['id']).to eq("#{b1.global_id}-#{u2.global_id}")
    end
    
    it "should require view_detailed permissions when filtering by user_id" do
      u = User.create
      get :index, params: {:user_id => u.global_id}
      assert_unauthorized

      get :index, params: {:user_id => u.global_id, :public => true}
      assert_unauthorized
    end
    
    it "should require edit permissions when filtering by user_id unless public" do
      u = User.create(:settings => {:public => true})
      get :index, params: {:user_id => u.global_id}
      assert_unauthorized
      
      get :index, params: {:user_id => u.global_id, :public => true}
      expect(response).to be_successful
    end
    
    it "should allow filtering by user_id and private if authorized" do
      token_user
      @user.settings['public'] = true
      @user.save
      b = Board.create(:user => @user, :public => true)
      b2 = Board.create(:user => @user)
      get :index, params: {:user_id => @user.global_id, :private => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b2.global_id)
    end
    
    it "should return only personal or public boards if authorized" do
      token_user
      b1 = Board.create(:user => @user)
      u2 = User.create
      b2 = Board.create(:user => u2)
      u3 = User.create
      b3 = Board.create(:user => u3, :public => true)
      @user.settings['starred_board_ids'] = [b1.global_id, b2.global_id, b3.global_id]
      @user.save
      get :index, params: {:user_id => @user.global_id, :starred => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(2)
      expect(json['board'].map{|b| b['id'] }).to be_include(b1.global_id)
      expect(json['board'].map{|b| b['id'] }).to be_include(b3.global_id)
      expect(json['board'].map{|b| b['id'] }).not_to be_include(b2.global_id)
    end

    it "should return supervisee boards if starred" do
      token_user
      b1 = Board.create(:user => @user)
      u2 = User.create
      b2 = Board.create(:user => u2)
      u3 = User.create
      b3 = Board.create(:user => u3, :public => true)
      User.link_supervisor_to_user(@user, u2)
      @user.reload
      u2.reload
      @user.settings['starred_board_ids'] = [b1.global_id, b2.global_id, b3.global_id]
      @user.save
      get :index, params: {:user_id => @user.global_id, :starred => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(3)
      expect(json['board'].map{|b| b['id'] }).to be_include(b1.global_id)
      expect(json['board'].map{|b| b['id'] }).to be_include(b3.global_id)
      expect(json['board'].map{|b| b['id'] }).to be_include(b2.global_id)
    end

    it "should return tagged boards if authorized" do
      token_user
      u2 = User.create
      u2.settings['public'] = true
      u2.save
      b1 = Board.create(user: @user)
      b2 = Board.create(user: @user)
      b3 = Board.create(user: u2)
      e = UserExtra.create(user: @user)
      e.settings['board_tags'] = {
        'bacon' => [b1.global_id, b3.global_id, 'a', 'b']
      }
      e.save
      get :index, params: {:user_id => @user.global_id, :tag => 'bacon'}
      json = assert_success_json
      expect(json['board'].length).to eq(1)
      expect(json['board'].map{|b| b['id'] }.sort).to eq([b1.global_id])
    end

    it "should not return tagged boards if unauthorized" do
      token_user
      u2 = User.create
      u2.settings['public'] = true
      u2.save
      b1 = Board.create(user: @user)
      b2 = Board.create(user: @user)
      b3 = Board.create(user: u2)
      e = UserExtra.create(user: @user)
      e.settings['board_tags'] = {
        'bacon' => [b1.global_id, b3.global_id, 'a', 'b']
      }
      get :index, params: {:user_id => u2.global_id, :tag => 'bacon'}
      assert_unauthorized
    end

    it "should include public, supervisee, and self-owned tagged boards, but not others" do
      token_user
      u2 = User.create
      u2.settings['public'] = true
      u2.save
      u3 = User.create
      User.link_supervisor_to_user(@user, u3)
      b1 = Board.create(user: @user)
      b2 = Board.create(user: @user)
      b3 = Board.create(user: u2)
      b4 = Board.create(user: u2, public: true)
      b5 = Board.create(user: u3)
      b6 = Board.create(user: u3, public: true)
      e = UserExtra.create(user: @user)
      e.tag_board(b1, 'water', false, false)
      e.tag_board(b3, 'water', false, false)
      e.tag_board(b4, 'water', false, false)
      e.tag_board(b5, 'water', false, false)
      e.tag_board(b6, 'water', false, false)
      get :index, params: {:user_id => @user.global_id, :tag => 'water'}
      json = assert_success_json
      expect(json['board'].length).to eq(4)
      expect(json['board'].map{|b| b['id'] }).to match_array([b1.global_id, b4.global_id, b5.global_id, b6.global_id])
    end
    
    it "should always filter by public when user_id is not provided" do
      u = User.create(:settings => {:public => true})
      b = Board.create(:user => u, :public => true)
      b2 = Board.create(:user => u)
      get :index
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b.global_id)
    end
    
    it "should filter by a key" do
      u = User.create(:settings => {:public => true})
      b = Board.create(:user => u, :public => true)
      get :index, params: {:key => b.key}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b.global_id)
    end
    
    it "should check for a user-owned board with the key name if valid access_token" do
      token_user
      @user.settings['public'] = true
      @user.save
      b = Board.create(:user => @user, :public => true)
      get :index, params: {:key => b.key.split(/\//)[1]}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b.global_id)
    end
    
    it "should search by query string" do
      expect(BoardLocale.count).to eq(0)
      u = User.create(:settings => {:public => true})
      b = Board.create(:user => u, :public => true, :settings => {'name' => "one two three"})
      b2 = Board.create(:user => u, :public => true, :settings => {'name' => "four five six"})
      b.generate_stats
      b.save
      b2.generate_stats
      b2.save
      expect(BoardLocale.count).to eq(2)
      BoardLocale.where(board_id: [b.id, b2.id]).find_each do |bl|
        ActiveRecord::Base.connection.execute("UPDATE board_locales SET tsv_search_string = to_tsvector('simple', coalesce(search_string, '')) WHERE id = #{bl.id}")
      end
      get :index, params: {:q => "two"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b.global_id)

      get :index, params: {:q => "six"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b2.global_id)
    end
    
    it "should search private boards by query string" do
      token_user
      b = Board.create(:user => @user, :settings => {'name' => "one two three"})
      b2 = Board.create(:user => @user, :settings => {'name' => "four five six"})
      get :index, params: {:user_id => @user.global_id, :q => "two"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b.global_id)

      get :index, params: {:user_id => @user.global_id, :q => "six"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b2.global_id)
    end

    it "should not 500 on a private query search with allow_job (regression: LINGOLINQ-RAILS-J)" do
      # The index relation eager-loads `includes(:board_content, :parent_board)`
      # for the full serialization path. The allow_job branch builds the
      # candidate id list with a partial `select('id, board_content_id')` that
      # omits `parent_board_id`; the :parent_board preloader then raised
      # ActiveModel::MissingAttributeError ("missing attribute 'parent_board_id'
      # for Board"), 500ing the request. A child board exercises the
      # parent_board association so the preloader has linkage to resolve.
      token_user
      parent = Board.create(:user => @user, :settings => {'name' => "prologue parent"})
      child = Board.create(:user => @user, :parent_board => parent, :settings => {'name' => "prologue child"})
      get :index, params: {:user_id => @user.global_id, :q => "pro", :allow_job => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      # allow_job offloads the heavy search to a background job and returns an
      # empty board list with a progress handle in meta.
      expect(json['board']).to eq([])
      expect(json['meta']['progress']).to_not eq(nil)
    end

    it "should not 500 on a public query search scoped to a user_id (regression: LINGOLINQ-RAILS-J twin)" do
      # The public+user_id branch builds its candidate id list with the same
      # partial `select('id, board_content_id')` off the includes-carrying
      # relation, so it had the identical MissingAttributeError defect as the
      # allow_job branch. This covers the second `.except(:includes)` site.
      token_user
      @user.settings['public'] = true
      @user.save
      parent = Board.create(:user => @user, :public => true, :settings => {'name' => "prologue parent"})
      child = Board.create(:user => @user, :public => true, :parent_board => parent, :settings => {'name' => "prologue child"})
      get :index, params: {:user_id => @user.global_id, :public => true, :q => "pro"}
      expect(response).to be_successful
    end

    it "should allow sorting by popularity or home_popularity" do
      u = User.create(:settings => {:public => true})
      b = Board.create(:user => u, :public => true)
      b2 = Board.create(:user => u, :public => true)
      b.generate_stats
      b.save
      b2.generate_stats
      b2.save
      Board.where(:id => b.id).update_all({:home_popularity => 3, :popularity => 1})
      Board.where(:id => b2.id).update_all({:home_popularity => 1, :popularity => 3})
      get :index, params: {:sort => "home_popularity"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(2)
      expect(json['board'][0]['id']).to eq(b.global_id)
      expect(json['board'][1]['id']).to eq(b2.global_id)

      get :index, params: {:sort => "popularity"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(2)
      expect(json['board'][0]['id']).to eq(b.global_id)
      expect(json['board'][1]['id']).to eq(b2.global_id)
    end
    
    it "should allow filtering by board category" do  
      u = User.create(:settings => {:public => true})
      b = Board.create(:user => u, :public => true, :settings => {'categories' => ['friends', 'ice_cream', 'cheese']})
      b2 = Board.create(:user => u, :public => true, :settings => {'categories' => ['ice_cream']})
      b3 = Board.create(:user => u, :public => true, :settings => {'categories' => ['cheese']})
      b.generate_stats
      b.save
      b2.generate_stats
      b2.save
      b3.generate_stats
      b3.save
      Board.where(:id => b.id).update_all({:home_popularity => 3, :popularity => 1})
      Board.where(:id => b2.id).update_all({:home_popularity => 1, :popularity => 3})
      Board.where(:id => b2.id).update_all({:home_popularity => 1, :popularity => 3})
      get :index, params: {:category => "ice_cream"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(2)
      expect(json['board'][0]['id']).to eq(b2.global_id)
      expect(json['board'][1]['id']).to eq(b.global_id)
    end
    
    it "should allow sorting by custom_order" do
      u = User.create(:settings => {:public => true})
      b = Board.create(:user => u, :public => true, :settings => {'custom_order' => 2})
      Board.where(:id => b.id).update_all({:home_popularity => 3, :popularity => 1})
      b2 = Board.create(:user => u, :public => true, :settings => {'custom_order' => 1})
      Board.where(:id => b2.id).update_all({:home_popularity => 1, :popularity => 3})
      get :index, params: {:sort => "custom_order"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(2)
      expect(json['board'][0]['id']).to eq(b2.global_id)
      expect(json['board'][1]['id']).to eq(b.global_id)
    end
    
    it "should only show boards with some home_popularity score when sorting by that" do
      u = User.create(:settings => {:public => true})
      b = Board.create(:user => u, :public => true)
      Board.where(:id => b.id).update_all({:home_popularity => 3})
      b2 = Board.create(:user => u, :public => true)
      get :index, params: {:sort => "home_popularity"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b.global_id)
    end
    
    it "should include shared boards if the user has any in user-search results" do
      token_user
      u2 = User.create
      b = Board.create(:user => u2, :settings => {'name' => 'cool board'}, :public => true)
      b.share_with(@user)
      get :index, params: {:user_id => @user.global_id, :q => 'cool', :include_shared => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b.global_id)
    end
    
    it "should include boards downstream of shared boards in user-search results if enabled" do
      token_user
      u2 = User.create
      b = Board.create(:user => u2, :settings => {'name' => 'cool board'}, :public => true)
      b.share_with(@user, true)
      b2 = Board.create(:user => u2, :settings => {'name' => 'awesome board'}, :public => true)
      b.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id, 'key' => b2.key}}
      ]
      b.save
      b3 = Board.create(:user => u2, :settings => {'name' => 'bodacious board'}, :public => true)
      b2.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b3.global_id, 'key' => b3.key}}
      ]
      b2.save
      Worker.process_queues
      
      get :index, params: {:user_id => @user.global_id, :q => 'bodacious', :include_shared => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b3.global_id)

      get :index, params: {:user_id => @user.global_id, :q => 'board', :include_shared => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(3)
      expect(json['board'].map{|b| b['id'] }).to match_array([b.global_id, b2.global_id, b3.global_id])
    end
    
    it "should not include boards downstream of shared boards in user-search results if by a different author" do
      token_user
      u2 = User.create
      u3 = User.create
      b = Board.create(:user => u2, :settings => {'name' => 'cool board'}, :public => true)
      b.share_with(@user, true)
      b2 = Board.create(:user => u3, :settings => {'name' => 'awesome board'}, :public => true)
      b.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id, 'key' => b2.key}}
      ]
      b.save
      b3 = Board.create(:user => u2, :settings => {'name' => 'bodacious board'}, :public => true)
      b2.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b3.global_id, 'key' => b3.key}}
      ]
      b2.save
      Worker.process_queues
      
      get :index, params: {:user_id => @user.global_id, :q => 'awesome', :include_shared => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(0)

      get :index, params: {:user_id => @user.global_id, :q => 'board', :include_shared => true}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(2)
      expect(json['board'][0]['id']).to eq(b.global_id)
      expect(json['board'][1]['id']).to eq(b3.global_id)
    end

    it "should use board locales for searching public queries" do
      u = User.create
      b1 = Board.create(user: u, public: true, popularity: 10, home_popularity: 10)
      b2 = Board.create(user: u, public: true, popularity: 5, home_popularity: 5)
      bl1 = BoardLocale.create(board_id: b1.id, popularity: 5, home_popularity: 3, locale: 'en', search_string: "whatever cheese is good for you")
      bl2 = BoardLocale.create(board_id: b1.id, popularity: 1, home_popularity: 1, locale: 'en', search_string: "I don't know what to say about this, but, well, um, cheese")
      bl3 = BoardLocale.create(board_id: b1.id, popularity: 1, home_popularity: 1, locale: 'es', search_string: "whatever cheese is good for you")
      bl4 = BoardLocale.create(board_id: b2.id, popularity: 1, home_popularity: 1, locale: 'es', search_string: "this is the best frog I have ever eaten with cheese")
      Board.where(id: b2.id).update_all(home_popularity: 5)
      [bl1, bl2, bl3, bl4].each do |bl|
        ActiveRecord::Base.connection.execute("UPDATE board_locales SET tsv_search_string = to_tsvector('simple', coalesce(search_string, '')) WHERE id = #{bl.id}")
      end

      get :index, params: {public: true, locale: 'en-GB', q: 'cheese', sort: 'popularity'}
      json = assert_success_json
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b1.global_id)

      get :index, params: {public: true, locale: 'es', q: 'cheese', sort: 'popularity'}
      json = assert_success_json
      expect(json['board'].length).to eq(2)
      expect(json['board'][0]['id']).to eq(b2.global_id)
      expect(json['board'][1]['id']).to eq(b1.global_id)

      get :index, params: {public: true, locale: 'es_US', q: 'frog', sort: 'home_popularity'}
      json = assert_success_json
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b2.global_id)
    end

    it "should return a localized board name" do
      u = User.create
      b1 = Board.create(user: u, public: true, popularity: 10, home_popularity: 10)
      b1.settings['name'] = 'ahoo'
      b1.settings['translations'] = {
        'board_name' => {'es' => 'ahem'}
      }
      b1.save
      b2 = Board.create(user: u, public: true, popularity: 5, home_popularity: 5)
      b2.settings['name'] = 'ahii'
      b2.settings['translations'] = {
        'board_name' => {'es' => 'ahoy'}
      }
      b2.save
      bl1 = BoardLocale.create(board_id: b1.id, popularity: 5, home_popularity: 3, locale: 'en', search_string: "whatever cheese is good for you")
      bl2 = BoardLocale.create(board_id: b1.id, popularity: 1, home_popularity: 1, locale: 'en', search_string: "I don't know what to say about this, but, well, um, cheese")
      bl3 = BoardLocale.create(board_id: b1.id, popularity: 200, home_popularity: 1, locale: 'es', search_string: "whatever cheese is good for you cheese cheese")
      bl4 = BoardLocale.create(board_id: b2.id, popularity: 1, home_popularity: 1, locale: 'es', search_string: "this is the best frog I have ever eaten with cheese")
      Board.where(id: b2.id).update_all(home_popularity: 5)
      [bl1, bl2, bl3, bl4].each do |bl|
        ActiveRecord::Base.connection.execute("UPDATE board_locales SET tsv_search_string = to_tsvector('simple', coalesce(search_string, '')) WHERE id = #{bl.id}")
      end

      get :index, params: {public: true, locale: 'en-GB', q: 'cheese', sort: 'popularity'}
      json = assert_success_json
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b1.global_id)
      expect(json['board'][0]['name']).to eq('ahoo')
      expect(json['board'][0]['localized_name']).to eq('ahoo')

      get :index, params: {public: true, locale: 'es', q: 'cheese', sort: 'popularity'}
      json = assert_success_json
      expect(json['board'].length).to eq(2)
      expect(json['board'][0]['id']).to eq(b2.global_id)
      expect(json['board'][0]['name']).to eq('ahii')
      expect(json['board'][0]['localized_name']).to eq('ahoy')
      expect(json['board'][1]['id']).to eq(b1.global_id)
      expect(json['board'][1]['name']).to eq('ahoo')
      expect(json['board'][1]['localized_name']).to eq('ahem')

      get :index, params: {public: true, locale: 'es_US', q: 'frog', sort: 'home_popularity'}
      json = assert_success_json
      expect(json['board'].length).to eq(1)
      expect(json['board'][0]['id']).to eq(b2.global_id)
      expect(json['board'][0]['name']).to eq('ahii')
      expect(json['board'][0]['localized_name']).to eq('ahoy')
    end

    it "should use localized search string for searching private queries" do
      token_user
      u = @user
      b1 = Board.create(user: u)
      b1.settings['buttons'] = [
        {id: '1', 'label' => 'cheese'}      
      ]
      b1.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [['1']]}
      b1.settings['translations'] = {
        '1' => {
          'es' => {'label' => 'frog'}
        },
        '2' => {
          'es' => {'label' => 'frog'}
        }
      }
      b1.settings['locale'] = 'en'
      b1.popularity = 3
      b1.save
      b2 = Board.create(user: u)
      b2.settings['buttons'] = [
        {id: '1', 'label' => 'frog is fun'}      
      ]
      b2.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [['1']]}
      b2.settings['translations'] = {
        '1' => {
          'en' => {'label' => 'cheese'}
        }
      }
      b2.popularity = 5
      b2.settings['locale'] = 'es_SP'
      b2.save
      b3 = Board.create(user: u)
      b3.settings['buttons'] = [
        {id: '1', 'label' => 'frog is fun'}      
      ]
      b3.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [['1']]}
      b3.settings['translations'] = {
        '1' => {
          'en-US' => {'label' => 'cheese curds'}
        }
      }
      b3.settings['locale'] = 'es_SP'
      b3.popularity = 1
      b3.save

      get :index, params: {user_id: u.global_id, locale: 'en-GB', q: 'cheese', sort: 'popularity'}
      json = assert_success_json
      expect(json['board'].length).to eq(3)
      expect(json['board'][0]['id']).to eq(b1.global_id)
      expect(json['board'][1]['id']).to eq(b2.global_id)
      expect(json['board'][2]['id']).to eq(b3.global_id)

      get :index, params: {user_id: u.global_id, locale: 'es', q: 'cheese', sort: 'popularity'}
      json = assert_success_json
      expect(json['board'].length).to eq(0)

      get :index, params: {user_id: u.global_id, locale: 'es_US', q: 'frog', sort: 'home_popularity'}
      json = assert_success_json
      expect(json['board'].length).to eq(3)
      expect(json['board'][0]['id']).to eq(b3.global_id)
      expect(json['board'][1]['id']).to eq(b2.global_id)
      expect(json['board'][2]['id']).to eq(b1.global_id)
    end

    it "should include starred shallow clones" do
      token_user
      ub = Board.create(:user => @user)
      u = User.create
      b = Board.create(:user => u, public: true)
      post :star, params: {:board_id => b.global_id}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})

      post :star, params: {:board_id => "#{b.global_id}-#{@user.global_id}"}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      # liked_boards counts the stored list plus this like; the first like's list update is a queued job here.
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})
      Worker.process_queues
      expect(@user.reload.settings['starred_board_ids']).to eq([b.global_id, "#{b.global_id}-#{@user.global_id}"])

      @user.settings['preferences']['sync_starred_boards'] = true
      @user.save
      expect(@user.starred_board_refs.length).to eq(2)

      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(2)
      expect(json['board'][0]['id']).to eq(ub.global_id)
      expect(json['board'][1]['id']).to eq("#{b.global_id}-#{@user.global_id}")
    end

    it "should include a shallow clone home board" do
      token_user
      ub = Board.create(:user => @user)
      u = User.create
      b = Board.create(:user => u, public: true)
      post :star, params: {:board_id => b.global_id}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})

      post :star, params: {:board_id => "#{b.global_id}-#{@user.global_id}"}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      # liked_boards counts the stored list plus this like; the first like's list update is a queued job here.
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})
      Worker.process_queues
      expect(@user.reload.settings['starred_board_ids']).to eq([b.global_id, "#{b.global_id}-#{@user.global_id}"])

      @user.settings['preferences']['sync_starred_boards'] = true
      @user.save
      expect(@user.starred_board_refs.length).to eq(2)

      b2 = Board.create(user: u, public: true)
      @user.settings['preferences']['home_board'] = {'id' => "#{b2.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}/my:#{b2.key.sub(/\//, ':')}"}
      @user.save

      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(3)
      expect(json['board'].map{|b| b['id'] }).to match_array([ub.global_id, "#{b.global_id}-#{@user.global_id}", "#{b2.global_id}-#{@user.global_id}"])
      expect(json['board'][0]['id']).to eq(ub.global_id)
    end

    it "should include roots of edited shallow clones, even if not starred" do
      token_user
      ub = Board.create(:user => @user)
      u = User.create
      b = Board.create(:user => u, public: true)
      post :star, params: {:board_id => b.global_id}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})

      post :star, params: {:board_id => "#{b.global_id}-#{@user.global_id}"}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      # liked_boards counts the stored list plus this like; the first like's list update is a queued job here.
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})
      Worker.process_queues
      expect(@user.reload.settings['starred_board_ids']).to eq([b.global_id, "#{b.global_id}-#{@user.global_id}"])

      @user.settings['preferences']['sync_starred_boards'] = true
      @user.save
      expect(@user.starred_board_refs.length).to eq(2)

      b2 = Board.create(user: u, public: true)
      @user.settings['preferences']['home_board'] = {'id' => "#{b2.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}/my:#{b2.key.sub(/\//, ':')}"}
      @user.save

      b3 = Board.create(user: u, public: true)
      b4 = Board.create(user: u, public: true)
      b3.process({'buttons' => [
        {'id' => 1, 'label' => 'can', 'load_board' => {'key' => b4.key, 'id' => b4.global_id}}
      ]}, {'user' => u})
      b4.settings['copy_id'] = b3.global_id
      b4.save_subtly
      Worker.process_queues
      b3.reload.track_downstream_boards!
      expect(b3.reload.downstream_board_ids).to eq([b4.global_id])

      put :update, params: {:id => "#{b4.global_id}-#{@user.global_id}", :board => {:name => "cool board 2", :buttons => [{'id' => 1, 'label' => 'cat'}]}}
      bb4 = Board.find_by_global_id("#{b4.global_id}-#{@user.global_id}")
      expect(bb4.id).to_not eq(b4.id)
      expect(bb4.settings['name']).to eq('cool board 2')
      assert_success_json
      Worker.process_queues
      Worker.process_queues
      ue = UserExtra.find_by(user: @user)
      expect(ue.settings['replaced_roots']).to eq({"#{b3.global_id}" => {'id' => "#{b3.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}/my:#{b3.key.sub(/\//, ':')}"}})

      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(5)
      expect(json['board'].map{|b| b['id'] }).to match_array([ub.global_id, "#{b.global_id}-#{@user.global_id}", "#{b2.global_id}-#{@user.global_id}", "#{b3.global_id}-#{@user.global_id}", "#{b4.global_id}-#{@user.global_id}"])
      expect(json['board'][0]['id']).to eq(ub.global_id)
      expect(json['board'][1]['id']).to eq("#{b4.global_id}-#{@user.global_id}")
      s1 = json['board'].detect{|b| b['id'] == "#{b3.global_id}-#{@user.global_id}"}
      s2 = json['board'].detect{|b| b['id'] == "#{b4.global_id}-#{@user.global_id}"}
      expect(s1['copy_id']).to eq(nil)
      expect(s1['shallow_clone']).to eq(true)
      expect(s2['copy_id']).to eq(b3.global_id)
      expect(s2['shallow_clone']).to eq(nil)
      expect(b4.reload.settings['name']).to_not eq('cool board 2')
      expect(bb4.reload.settings['name']).to eq('cool board 2')
      expect(s2['name']).to eq('cool board 2')
    end

    it "should include roots that have been set as home, even if no longer home" do
      token_user
      ub = Board.create(:user => @user)
      u = User.create
      b = Board.create(:user => u, public: true)

      b2 = Board.create(user: u, public: true)
      @user.copy_to_home_board({'id' => b2.global_id, 'key' => b2.key, 'shallow' => true}, u.global_id, nil)
      @user.reload
      expect(@user.settings['preferences']['home_board']).to eq({
        'id' => "#{b2.global_id}-#{@user.global_id}",
        'key' => "#{@user.user_name}/my:#{b2.key.sub(/\//, ':')}",
        'locale' => 'en'
      })
      ue = @user.user_extra
      expect(ue).to_not eq(nil)
      ue.reload
      expect(ue.settings['replaced_roots']).to_not eq(nil)
      
      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(2)
      expect(json['board'].map{|b| b['id'] }).to match_array([ub.global_id, "#{b2.global_id}-#{@user.global_id}"])
      expect(json['board'][0]['id']).to eq(ub.global_id)
      expect(json['board'][1]['id']).to eq("#{b2.global_id}-#{@user.global_id}")
      s1 = json['board'].detect{|b| b['id'] == "#{b2.global_id}-#{@user.global_id}"}
      expect(s1['copy_id']).to eq(nil)
      expect(s1['shallow_clone']).to eq(true)

      @user.settings['preferences']['home_board'] = nil
      @user.save

      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(2)
      expect(json['board'].map{|b| b['id'] }).to match_array([ub.global_id, "#{b2.global_id}-#{@user.global_id}"])
      expect(json['board'][0]['id']).to eq(ub.global_id)
      expect(json['board'][1]['id']).to eq("#{b2.global_id}-#{@user.global_id}")
      s1 = json['board'].detect{|b| b['id'] == "#{b2.global_id}-#{@user.global_id}"}
      expect(s1['copy_id']).to eq(nil)
      expect(s1['shallow_clone']).to eq(true)
    end

    it "should include edited shallow clone roots in a way that edited shallow clone sub-boards can be matched to them" do
      token_user
      ub = Board.create(:user => @user)
      u = User.create
      b = Board.create(:user => u, public: true)
      post :star, params: {:board_id => b.global_id}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})

      post :star, params: {:board_id => "#{b.global_id}-#{@user.global_id}"}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      # liked_boards counts the stored list plus this like; the first like's list update is a queued job here.
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})
      Worker.process_queues
      expect(@user.reload.settings['starred_board_ids']).to eq([b.global_id, "#{b.global_id}-#{@user.global_id}"])

      @user.settings['preferences']['sync_starred_boards'] = true
      @user.save
      expect(@user.starred_board_refs.length).to eq(2)

      b2 = Board.create(user: u, public: true)
      @user.settings['preferences']['home_board'] = {'id' => "#{b2.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}/my:#{b2.key.sub(/\//, ':')}"}
      @user.save

      b3 = Board.create(user: u, public: true)
      b4 = Board.create(user: u, public: true)
      b3.process({'buttons' => [
        {'id' => 1, 'label' => 'can', 'load_board' => {'key' => b4.key, 'id' => b4.global_id}}
      ]}, {'user' => u})
      b4.settings['copy_id'] = b3.global_id
      b4.save_subtly
      Worker.process_queues
      b3.reload.track_downstream_boards!
      expect(b3.reload.downstream_board_ids).to eq([b4.global_id])

      put :update, params: {:id => "#{b4.global_id}-#{@user.global_id}", :board => {:name => "cool board 2", :buttons => [{'id' => 1, 'label' => 'cat'}]}}
      assert_success_json
      bb4 = Board.find_by_global_id("#{b4.global_id}-#{@user.global_id}")
      expect(bb4.id).to_not eq(b4.id)
      expect(bb4.reload.settings['copy_id']).to eq(b3.global_id)
      Worker.process_queues
      Worker.process_queues
      ue = UserExtra.find_by(user: @user)
      expect(ue.settings['replaced_roots']).to eq({"#{b3.global_id}" => {'id' => "#{b3.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}/my:#{b3.key.sub(/\//, ':')}"}})

      put :update, params: {:id => "#{b3.global_id}-#{@user.global_id}", :board => {:name => "cool board 1", :buttons => [{'id' => 1, 'label' => 'cat', 'load_board' => {'id' => "#{b4.global_id}-#{@user.user_name}", 'key' => "#{@user.user_name}/my:#{b4.key.sub(/\//, ':')}"}}]}}
      assert_success_json
      Worker.process_queues
      Worker.process_queues
      ue = UserExtra.find_by(user: @user)
      expect(ue.settings['replaced_roots']).to eq({"#{b3.global_id}" => {'id' => "#{b3.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}/my:#{b3.key.sub(/\//, ':')}"}})

      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(5)
      expect(json['board'].map{|b| b['id'] }).to match_array([ub.global_id, "#{b.global_id}-#{@user.global_id}", "#{b2.global_id}-#{@user.global_id}", "#{b3.global_id}-#{@user.global_id}", "#{b4.global_id}-#{@user.global_id}"])
      expect(json['board'][0]['id']).to eq(ub.global_id)
      expect(json['board'][1]['id']).to eq("#{b3.global_id}-#{@user.global_id}")
      expect(json['board'][2]['id']).to eq("#{b4.global_id}-#{@user.global_id}")
      s1 = json['board'].detect{|b| b['id'] == "#{b3.global_id}-#{@user.global_id}"}
      s2 = json['board'].detect{|b| b['id'] == "#{b4.global_id}-#{@user.global_id}"}
      expect(s1['copy_id']).to eq(nil)
      expect(s1['shallow_clone']).to eq(nil)
      expect(s2['copy_id']).to eq(b3.global_id)
      expect(s2['shallow_clone']).to eq(nil)
    end

    it "should stop including shallow clones, whether starred or edited, when removed" do
      token_user
      ub = Board.create(:user => @user)
      u = User.create
      b = Board.create(:user => u, public: true)
      post :star, params: {:board_id => b.global_id}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})

      post :star, params: {:board_id => "#{b.global_id}-#{@user.global_id}"}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      # liked_boards counts the stored list plus this like; the first like's list update is a queued job here.
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})
      Worker.process_queues
      expect(@user.reload.settings['starred_board_ids']).to eq([b.global_id, "#{b.global_id}-#{@user.global_id}"])

      @user.settings['preferences']['sync_starred_boards'] = true
      @user.save
      expect(@user.starred_board_refs.length).to eq(2)

      b2 = Board.create(user: u, public: true)
      @user.settings['preferences']['home_board'] = {'id' => "#{b2.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}/my:#{b2.key.sub(/\//, ':')}"}
      @user.save

      b3 = Board.create(user: u, public: true)
      b4 = Board.create(user: u, public: true)
      b3.process({'buttons' => [
        {'id' => 1, 'label' => 'can', 'load_board' => {'key' => b4.key, 'id' => b4.global_id}}
      ]}, {'user' => u})
      b4.settings['copy_id'] = b3.global_id
      b4.save_subtly
      Worker.process_queues
      b3.reload.track_downstream_boards!
      expect(b3.reload.downstream_board_ids).to eq([b4.global_id])

      put :update, params: {:id => "#{b4.global_id}-#{@user.global_id}", :board => {:name => "cool board 2", :buttons => [{'id' => 1, 'label' => 'cat'}]}}
      bb4 = Board.find_by_global_id("#{b4.global_id}-#{@user.global_id}")
      expect(bb4.id).to_not eq(b4.id)
      expect(bb4.settings['name']).to eq('cool board 2')
      assert_success_json
      Worker.process_queues
      Worker.process_queues
      ue = UserExtra.find_by(user: @user)
      expect(ue.settings['replaced_roots']).to eq({"#{b3.global_id}" => {'id' => "#{b3.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}/my:#{b3.key.sub(/\//, ':')}"}})

      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(5)
      expect(json['board'].map{|b| b['id'] }).to match_array([ub.global_id, "#{b.global_id}-#{@user.global_id}", "#{b2.global_id}-#{@user.global_id}", "#{b3.global_id}-#{@user.global_id}", "#{b4.global_id}-#{@user.global_id}"])
      expect(json['board'][0]['id']).to eq(ub.global_id)
      expect(json['board'][1]['id']).to eq("#{b4.global_id}-#{@user.global_id}")
      s1 = json['board'].detect{|b| b['id'] == "#{b3.global_id}-#{@user.global_id}"}
      s2 = json['board'].detect{|b| b['id'] == "#{b4.global_id}-#{@user.global_id}"}
      expect(s1['copy_id']).to eq(nil)
      expect(s1['shallow_clone']).to eq(true)
      expect(s2['copy_id']).to eq(b3.global_id)
      expect(s2['shallow_clone']).to eq(nil)
      expect(b4.reload.settings['name']).to_not eq('cool board 2')
      expect(bb4.reload.settings['name']).to eq('cool board 2')
      expect(s2['name']).to eq('cool board 2')

      delete :unstar, params: {:board_id => "#{b.global_id}-#{@user.global_id}"}
      json = assert_success_json
      Worker.process_queues

      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(4)

      delete :destroy, params: {:id => "#{b3.global_id}-#{@user.global_id}"}
      json = assert_success_json

      get :index, params: {:user_id => @user.global_id}
      json = assert_success_json
      expect(json['board'].length).to eq(3)
      expect(json['board'].map{|b| b['id'] }).to match_array([ub.global_id, "#{b2.global_id}-#{@user.global_id}", "#{b4.global_id}-#{@user.global_id}"])
      expect(json['board'][0]['id']).to eq(ub.global_id)
    end

    # The shared list comes from Board.all_shared_board_ids_for, which caches it on the user
    # (app/models/concerns/sharing.rb). An unshare, or any other settings change, that commits
    # while a request is rebuilding that list must not survive the rebuild.
    describe "with shared boards changing while the list is rebuilt" do
      include SharedBoardRebuildHelpers

      def board_shared_with_user
        u = User.create
        b = Board.create(:user => u)
        b.share_with(@user)
        Worker.process_queues
        b
      end

      def index_ids(params)
        get :index, params: {:user_id => @user.global_id}.merge(params)
        json = assert_success_json
        json['board'].map { |r| r['id'] }
      end

      it "lists a shared board until it is unshared" do
        token_user
        b = board_shared_with_user
        expect(index_ids(:shared => 1)).to eq([b.global_id])

        b.reload.unshare_with(User.find(@user.id))
        Worker.process_queues

        expect(index_ids(:shared => 1)).to eq([])
      end

      it "does not list a board unshared during the request's rebuild on the next read" do
        token_user
        b = board_shared_with_user
        unshare_mid_rebuild(b, @user)
        get :index, params: {:user_id => @user.global_id, :shared => 1}
        expect(@unshared_mid_rebuild).to eq(true)
        expect(@ran_inside_rebuild).to eq(true)

        # read before the unshare's jobs run: the rebuilt list must not be served as fresh
        expect(index_ids(:shared => 1)).to eq([])
      end

      it "drops an include_shared board unshared during the request's rebuild on the next read" do
        token_user
        ub = Board.create(:user => @user)
        b = board_shared_with_user
        unshare_mid_rebuild(b, @user)
        get :index, params: {:user_id => @user.global_id, :include_shared => 1}
        expect(@unshared_mid_rebuild).to eq(true)
        expect(@ran_inside_rebuild).to eq(true)

        expect(index_ids(:include_shared => 1)).to eq([ub.global_id])
      end

      it "does not list or show a board unshared during the request's rebuild once the unshare's jobs have run" do
        token_user
        b = board_shared_with_user
        unshare_mid_rebuild(b, @user)
        get :index, params: {:user_id => @user.global_id, :shared => 1}
        expect(@unshared_mid_rebuild).to eq(true)
        expect(@ran_inside_rebuild).to eq(true)
        Worker.process_queues

        expect(index_ids(:shared => 1)).to eq([])
        get :show, params: {:id => b.global_id}
        assert_unauthorized
      end

      it "keeps the user's own boards and drops a board unshared during an include_shared rebuild once the unshare's jobs have run" do
        token_user
        ub = Board.create(:user => @user)
        b = board_shared_with_user
        unshare_mid_rebuild(b, @user)
        get :index, params: {:user_id => @user.global_id, :include_shared => 1}
        expect(@unshared_mid_rebuild).to eq(true)
        expect(@ran_inside_rebuild).to eq(true)
        Worker.process_queues

        expect(index_ids(:include_shared => 1)).to eq([ub.global_id])
        get :show, params: {:id => b.global_id}
        assert_unauthorized
      end

      it "keeps a preference saved during the request's rebuild" do
        token_user
        b = board_shared_with_user
        ran = false
        during_rebuild do
          ran = true
          other = User.find(@user.id)
          other.settings['preferences'] ||= {}
          other.settings['preferences']['spec_marker'] = 'changed elsewhere'
          other.save
        end

        expect(index_ids(:shared => 1)).to eq([b.global_id])

        expect(ran).to eq(true)
        expect(@ran_inside_rebuild).to eq(true)
        expect(User.find(@user.id).settings['preferences']['spec_marker']).to eq('changed elsewhere')
      end
    end
  end

  describe "show" do
    it "should not require api token" do
      u = User.create
      b = Board.create(:user => u, :public => true)
      get :show, params: {:id => b.global_id}
      expect(response).to be_successful
    end
    
    it "should require existing object" do
      u = User.create
      b = Board.create(:user => u)
      get :show, params: {:id => '1_19999'}
      assert_not_found
    end

    it "should require authorization" do
      u = User.create
      b = Board.create(:user => u)
      get :show, params: {:id => b.global_id}
      assert_unauthorized
    end
    
    it "should return a json response" do
      token_user
      b = Board.create(:user => @user)
      get :show, params: {:id => b.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['id']).to eq(b.global_id)
    end
    
    it "should return deleted status if the information is allowed" do
      token_user
      b = Board.create(:user => @user)
      key = b.key
      b.destroy
      Worker.process_queues
      get :show, params: {:id => key}
      assert_not_found(key)
      json = JSON.parse(response.body)
      expect(json['deleted']).to eq(true)
    end
    
    it "should not return deleted status for non-existent boards" do
      token_user
      Worker.process_queues
      get :show, params: {:id => "#{@user.user_name}/not-a-board"}
      assert_not_found("#{@user.user_name}/not-a-board")
      json = JSON.parse(response.body)
      expect(json['deleted']).to eq(nil)
    end

    it "should return deleted status if the information is allowed when searching by id" do
      token_user
      b = Board.create(:user => @user)
      key = b.global_id
      b.destroy
      Worker.process_queues
      get :show, params: {:id => key}
      assert_not_found(key)
      json = JSON.parse(response.body)
      expect(json['deleted']).to eq(true)
    end
    
    it "should not return deleted status if not allowed" do
      token_user
      u = User.create
      b = Board.create(:user => u, :public => true)
      key = b.key
      b.destroy
      Worker.process_queues
      get :show, params: {:id => key}
      assert_not_found
      json = JSON.parse(response.body)
      expect(json['deleted']).to eq(nil)
    end
    
    it "should return never_existed status if allowed" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u)
      get :show, params: {:id => "#{u.user_name}/bacon"}
      assert_not_found("#{u.user_name}/bacon")
      json = JSON.parse(response.body)
      expect(json['deleted']).to eq(nil)
      expect(json['never_existed']).to eq(true)
    end
    
    it "should not return never_existed status if not allowed" do
      token_user
      u = User.create
      get :show, params: {:id => "#{u.user_name}/bacon"}
      assert_not_found
      json = JSON.parse(response.body)
      expect(json['deleted']).to eq(nil)
      expect(json['never_existed']).to eq(nil)
    end

    it "should return a shallow clone if specified" do
      u = User.create
      b = Board.create(user: u, public: true)
      b.settings['name'] = 'a'
      b.save
      token_user
      get :show, params: {id: "#{b.global_id}-#{@user.global_id}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("a")

      get :show, params: {id: "#{@user.user_name}/my:#{b.key.sub(/\//, ':')}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("a")
    end

    it "should not allow access to an unauthorized shallow clone" do
      u = User.create
      b = Board.create(user: u)
      token_user
      get :show, params: {id: "#{b.global_id}-#{@user.global_id}"}
      assert_unauthorized
      
      get :show, params: {id: "#{@user.user_name}/my:#{b.key.sub(/\//, ':')}"}
      assert_unauthorized
    end

    it "should retrieve an updated shallow clone if edited" do
      u = User.create
      b = Board.create(user: u)
      b.settings['name'] = 'a'
      b.save
      token_user
      bb = Board.find_by_path("#{b.global_id}-#{@user.global_id}")
      b2 = bb.copy_for(@user)
      b2.settings['name'] = 'b'
      b2.save

      get :show, params: {id: "#{b.global_id}-#{@user.global_id}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("b")

      get :show, params: {id: "#{@user.user_name}/my:#{b.key.sub(/\//, ':')}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("b")
    end

    it "should retrieve the original shallow clone if the updated clone is deleted" do
      u = User.create
      b = Board.create(user: u, public: true)
      b.settings['name'] = 'a'
      b.save
      token_user
      bb = Board.find_by_path("#{b.global_id}-#{@user.global_id}")
      b2 = bb.copy_for(@user)
      b2.settings['name'] = 'b'
      b2.save

      get :show, params: {id: "#{b.global_id}-#{@user.global_id}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("b")

      get :show, params: {id: "#{@user.user_name}/my:#{b.key.sub(/\//, ':')}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("b")

      b2.destroy
      get :show, params: {id: "#{b.global_id}-#{@user.global_id}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("a")

      get :show, params: {id: "#{@user.user_name}/my:#{b.key.sub(/\//, ':')}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("a")
    end
  end
  
  describe "create" do
    it "should require api token" do
      post :create
      assert_missing_token
    end

    it "should not raise when board param is omitted (legacy clients)" do
      token_user
      expect {
        post :create, params: {}
      }.not_to raise_error
      expect(response.status).to_not eq(500)
    end
    
    it "should create a new board" do
      token_user
      post :create, params: {:board => {:name => "my board"}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['name']).to eq('my board')
    end
    
    it "should error gracefully on board creation fail" do
      expect_any_instance_of(Board).to receive(:process_params){|u| u.add_processing_error("bacon") }.and_return(false)
      token_user
      post :create, params: {:board => {:name => "my board"}}
      json = JSON.parse(response.body)
      expect(json['error']).to eq("board creation failed")
      expect(json['errors']).to eq(["bacon"])
    end
    
    it "should allow creating a board for a supervisee" do
      token_user
      com = User.create
      User.link_supervisor_to_user(@user, com, nil, true)
      post :create, params: {:board => {:name => "my board", :for_user_id => com.global_id}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['name']).to eq('my board')
      expect(json['board']['user_name']).to eq(com.user_name)
    end
    
    it "should not allow creating a board from a protected board" do
      token_user
      com = User.create
      bb = Board.create(user: @user)
      bb.settings['protected'] = {'vocabulary' => true}
      bb.save
      b = Board.create(user: @user, parent_board: bb)
      b.settings['protected'] = {'vocabulary' => true}
      b.save
      User.link_supervisor_to_user(@user, com, nil, true)
      post :create, params: {:board => {:name => "my board", :for_user_id => com.global_id, :parent_board_id => b.global_id}}
      expect(response).to_not be_successful
      json = JSON.parse(response.body)
      expect(json['errors']).to eq(["cannot copy protected boards"])
    end

    it "should allow creating a board for a supervisee from a protected board" do
      token_user
      b = Board.create(user: @user)
      b.settings['protected'] = {'vocabulary' => true}
      b.save
      com = User.create
      User.link_supervisor_to_user(@user, com, nil, true)
      post :create, params: {:board => {:name => "my board", :for_user_id => com.global_id, :parent_board_id => b.global_id}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['name']).to eq('my board')
      expect(json['board']['user_name']).to eq(com.user_name)
    end

    it "should allow links if the author can access the links but not the supervisee" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, true)
      b = Board.create(:user => @user)
      post :create, params: {:board => {:name => "copy", :for_user_id => u.global_id, :buttons => [{'id' => '1', 'load_board' => {'id' => b.global_id}, 'label' => 'farce'}]}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['id']).to_not eq(nil)
      Worker.process_queues
      b2 = Board.find_by_path(json['board']['id'])
      expect(b2).to_not eq(b)
      expect(b2.settings['downstream_board_ids']).to eq([b.global_id])
    end

    it "should allow links if the supervisee can access the links but not the author" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, true)
      b = Board.create(:user => u)
      post :create, params: {:board => {:name => "copy", :for_user_id => u.global_id, :buttons => [{'id' => '1', 'load_board' => {'id' => b.global_id}, 'label' => 'farce'}]}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['id']).to_not eq(nil)
      Worker.process_queues
      b2 = Board.find_by_path(json['board']['id'])
      expect(b2).to_not eq(b)
      expect(b2.settings['downstream_board_ids']).to eq([b.global_id])
    end
    
    it "should not allow links if the supervisee can access the links but not the author" do
      token_user
      u = User.create
      u2 = User.create
      User.link_supervisor_to_user(@user, u, nil, true)
      b = Board.create(:user => u2)
      post :create, params: {:board => {:name => "copy", :for_user_id => u.global_id, :buttons => [{'id' => '1', 'load_board' => {'id' => b.global_id}, 'label' => 'farce'}]}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['id']).to_not eq(nil)
      Worker.process_queues
      b2 = Board.find_by_path(json['board']['id'])
      expect(b2).to_not eq(b)
      expect(b2.downstream_board_ids).to eq([])
    end
    
    it "should not allow creating a board for a random someone else" do
      token_user
      com = User.create
      post :create, params: {:board => {:name => "my board", :for_user_id => com.global_id}}
      assert_unauthorized
    end
    
    it "should not allow creating a board for a supervisee if you don't have edit privileges" do
      token_user
      com = User.create
      User.link_supervisor_to_user(@user, com, nil, false)
      post :create, params: {:board => {:name => "my board", :for_user_id => com.global_id}}
      assert_unauthorized
    end

    # The board-picker home-board flow (models/board.js create_copy) posts create
    # with parent_board_id, so a supervise-only supervisor must be able to COPY a
    # board for a communicatee. The spec above pins the other half: without a
    # parent_board_id it is authoring a brand-new board, which stays edit-only.
    it "should allow a supervise-only supervisor to copy a board for a supervisee" do
      token_user
      com = User.create
      b = Board.create(:user => @user, :public => true)
      User.link_supervisor_to_user(@user, com, nil, false)
      post :create, params: {:board => {:name => "my board", :for_user_id => com.global_id, :parent_board_id => b.global_id}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['user_name']).to eq(com.user_name)
    end

    it "should not allow a supervise-only supervisor to copy a board for a non-supervisee" do
      token_user
      com = User.create
      b = Board.create(:user => @user, :public => true)
      post :create, params: {:board => {:name => "my board", :for_user_id => com.global_id, :parent_board_id => b.global_id}}
      assert_unauthorized
    end

    it "should preserve grid order" do
      token_user
      request.headers['Content-Type'] = 'application/json'
      post :create, params: {}, body: 
      {
        :board => {
          :name => "cool board 2",
          :buttons => [{'id' => '1', 'label' => 'can'}, {'id' => '2', 'label' => 'span'}],
          :grid => {
            'rows' => 1, 'columns' => 3,
            'order' => [[1, nil, 2]]
          }
        }
      }.to_json
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['name']).to eq("cool board 2")
      expect(json['board']['grid']['order']).to eq([[1, nil, 2]])
    end

    it "should reject non-object JSON body" do
      token_user
      request.headers['Content-Type'] = 'application/json'
      post :create, params: {}, body: '[]'
      expect(response).to have_http_status(:bad_request)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('JSON body must be an object')
    end

    it "keeps a non-English locale when the create payload includes English translations" do
      token_user
      post :create, params: {
        board: {
          name: "Mi tablero",
          locale: "es",
          buttons: [{ "id" => 1, "label" => "sombrero" }],
          grid: { "rows" => 1, "columns" => 1, "order" => [[1]] },
          translations: {
            "default" => "es",
            "current_label" => "es",
            "current_vocalization" => "es",
            "1" => {
              "es" => { "label" => "sombrero", "vocalization" => "sombrero" },
              "en" => { "label" => "hat", "vocalization" => "hat" }
            }
          }
        }
      }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['locale']).to eq('es')
      board = Board.find_by_path(json['board']['id'])
      expect(board.settings['locale']).to eq('es')
      trans = BoardContent.load_content(board, 'translations')
      expect(trans['1']['en']['label']).to eq('hat')
      expect(trans['1']['es']['label']).to eq('sombrero')
    end

    it "keeps a non-English locale on a blank board when translations carry only the language header" do
      token_user
      post :create, params: {
        board: {
          name: "Mi tablero",
          locale: "es",
          translations: {
            "default" => "es",
            "current_label" => "es",
            "current_vocalization" => "es",
            "board_name" => { "es" => "Mi tablero" }
          }
        }
      }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['locale']).to eq('es')
      board = Board.find_by_path(json['board']['id'])
      trans = BoardContent.load_content(board, 'translations')
      expect(trans['current_vocalization']).to eq('es')
    end

    it "rewrites a non-English locale to en when english_first is on and translations are blank" do
      token_user
      post :create, params: { board: { name: "Mi tablero", locale: "es" } }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['locale']).to eq('en')
    end

    it "keeps the language of a copy when the source board has no translations" do
      token_user
      source = Board.process_new({ 'name' => "Fuente", 'locale' => "es", 'buttons' => [{ 'id' => 1, 'label' => "sombrero" }],
        'grid' => { 'rows' => 1, 'columns' => 1, 'order' => [[1]] } }, { user: @user })
      post :create, params: { board: { name: "Fuente", locale: "es", parent_board_id: source.global_id } }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['locale']).to eq('es')
    end
  end

  describe "create (Art.50(2) marker persistence)" do
    it "verifies and persists a valid AI-generated marker onto the saved board" do
      token_user
      marker = Art50Marker.build(provider: 'claude', model: 'claude-haiku-4-5-20251001')
      request.headers['Content-Type'] = 'application/json'
      post :create, params: {}, body: {board: {name: 'AI board', ai_generated: marker}}.to_json
      expect(response).to be_successful
      json = JSON.parse(response.body)
      board = Board.find_by_path(json['board']['id'])
      # full signed marker is persisted server-side (verifiable on re-save)
      expect(board.settings['ai_generated']).to eq(marker)
      expect(Art50Marker.verify(board.settings['ai_generated'])).to eq(true)
      # but the create response exposes only the non-secret provenance view
      expect(json['board']['ai_generated']['marked']).to eq(true)
      expect(json['board']['ai_generated']['provider']).to eq(marker['provider'])
      expect(json['board']['ai_generated']).not_to have_key('signature')
    end

    it "verifies and persists a valid marker via the form-encoded param path (string 'true' + string values)" do
      # The JSON-body path sends marked:true (boolean); the Rails form-param path arrives
      # with every value stringified, so marked becomes "true". Art50Marker.verify accepts
      # both. This exercises that path + indifferent-access key handling end to end.
      token_user
      marker = Art50Marker.build(provider: 'claude', model: 'claude-haiku-4-5-20251001')
      post :create, params: {board: {name: 'AI board', ai_generated: marker}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      board = Board.find_by_path(json['board']['id'])
      expect(Art50Marker.verify(board.settings['ai_generated'])).to eq(true)
    end

    it "silently drops a forged marker but still saves the board" do
      token_user
      marker = Art50Marker.build(provider: 'claude', model: 'm')
      forged = marker.merge('provider' => 'evil-corp')
      request.headers['Content-Type'] = 'application/json'
      post :create, params: {}, body: {board: {name: 'b', ai_generated: forged}}.to_json
      expect(response).to be_successful
      json = JSON.parse(response.body)
      board = Board.find_by_path(json['board']['id'])
      expect(board.settings['ai_generated']).to be_nil
    end
  end

  describe "generate_labels" do
    it "should reject non-object JSON body" do
      token_user
      expect(FeatureFlags).to receive(:ai_feature_enabled_for?).with('ai_board_generation', anything).and_return(true)
      request.headers['Content-Type'] = 'application/json'
      post :generate_labels, params: {}, body: '[]'
      expect(response).to have_http_status(:bad_request)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('JSON body must be an object')
    end

    it "should pass the authenticated user through to the generator" do
      token_user
      expect(FeatureFlags).to receive(:ai_feature_enabled_for?).with('ai_board_generation', anything).and_return(true)
      captured = nil
      allow(AiBoardGenerator).to receive(:generate_words) do |**kw|
        captured = kw
        { words: %w[apple banana carrot drink], name: 'Snacks', description: 'Snack words', error: nil }
      end
      request.headers['Content-Type'] = 'application/json'
      post :generate_labels, params: {}, body: { prompt: 'snacks', rows: 2, columns: 2 }.to_json
      expect(response).to be_successful
      expect(captured[:user]).to be_present
      expect(captured[:user].global_id).to eq(@user.global_id)
    end

    # 2026-11-13: a short list is no longer refused; the labels found are returned with the count
    # left to fill, so the client can make the board and say so.
    it "returns the labels found and the shortfall for a partial list" do
      token_user
      expect(FeatureFlags).to receive(:ai_feature_enabled_for?).with('ai_board_generation', anything).and_return(true)
      allow(AiBoardGenerator).to receive(:generate_words).and_return(
        { words: %w[apple banana carrot], shortfall: 1, name: 'Snacks', description: 'Snack words', error: nil }
      )
      request.headers['Content-Type'] = 'application/json'
      post :generate_labels, params: {}, body: { prompt: 'snacks', rows: 2, columns: 2 }.to_json
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['labels']).to eq('apple, banana, carrot')
      expect(json['shortfall']).to eq(1)
    end

    it "should return 403 and skip generation when AI is disabled for the org" do
      token_user
      expect(FeatureFlags).to receive(:ai_feature_enabled_for?).with('ai_board_generation', anything).and_return(false)
      expect(AiBoardGenerator).not_to receive(:generate_words)
      request.headers['Content-Type'] = 'application/json'
      post :generate_labels, params: {}, body: { prompt: 'snacks', rows: 2, columns: 2 }.to_json
      expect(response).to have_http_status(:forbidden)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Feature not available')
    end

    # Every other example in this block stubs ai_feature_enabled_for? outright,
    # so the user PREFERENCE half of the gate was never exercised through the
    # endpoint that actually returned "Feature not available" in production.
    # These drive the real FeatureFlags.ai_feature_enabled_for? and stub only the
    # layers around the preference check: the flag registry and ai_enabled_for?.
    describe "user preference gate (end to end through the endpoint)" do
      def stub_ai_layers_except_prefs
        allow(FeatureFlags).to receive(:ai_enabled_for?).and_return(true)
        allow(FeatureFlags).to receive(:feature_enabled_for?).and_call_original
        allow(FeatureFlags).to receive(:feature_enabled_for?)
          .with('ai_board_generation', anything).and_return(true)
      end

      def post_generate
        request.headers['Content-Type'] = 'application/json'
        post :generate_labels, params: {}, body: { prompt: 'snacks', rows: 2, columns: 2 }.to_json
      end

      it "should 403 when the master preference holds an unreadable value" do
        token_user
        stub_ai_layers_except_prefs
        @user.settings['preferences']['ai_features_enabled'] = ''
        @user.settings['preferences']['ai_board_generation'] = true
        @user.save!
        expect(AiBoardGenerator).not_to receive(:generate_words)
        post_generate
        expect(response).to have_http_status(:forbidden)
        expect(JSON.parse(response.body)['error']).to eq('Feature not available')
      end

      it "should 403 when the master preference is an explicit numeric opt-out" do
        token_user
        stub_ai_layers_except_prefs
        @user.settings['preferences']['ai_features_enabled'] = 0
        @user.save!
        expect(AiBoardGenerator).not_to receive(:generate_words)
        post_generate
        expect(response).to have_http_status(:forbidden)
        expect(JSON.parse(response.body)['error']).to eq('Feature not available')
      end

      it "should 403 when the master is enabled but the feature was never opted into" do
        token_user
        stub_ai_layers_except_prefs
        @user.settings['preferences']['ai_features_enabled'] = true
        @user.settings['preferences'].delete('ai_board_generation')
        @user.save!
        expect(AiBoardGenerator).not_to receive(:generate_words)
        post_generate
        expect(response).to have_http_status(:forbidden)
      end

      # The recovery path for the affected production rows: ticking the box in
      # preferences writes a real boolean, and generation works from then on.
      it "should succeed once the user has affirmatively opted in" do
        token_user
        stub_ai_layers_except_prefs
        @user.settings['preferences']['ai_features_enabled'] = true
        @user.settings['preferences']['ai_board_generation'] = true
        @user.save!
        allow(AiBoardGenerator).to receive(:generate_words).and_return(
          { words: %w[apple banana carrot drink], name: 'Snacks', description: 'Snack words', error: nil }
        )
        post_generate
        expect(response).to be_successful
      end

      # AI features default to off (2026-09-30): an account that never wrote the
      # preference gets no AI until it is turned on.
      it "should 403 for an account that never wrote the preference" do
        token_user
        stub_ai_layers_except_prefs
        User::EU_AI_PREF_KEYS.each { |k| @user.settings['preferences'].delete(k) }
        @user.save!
        expect(AiBoardGenerator).not_to receive(:generate_words)
        post_generate
        expect(response).to have_http_status(:forbidden)
        expect(JSON.parse(response.body)['error']).to eq('Feature not available')
      end
    end

    describe "article_50_disclosure backstop (Phase 3 Plan 03-04, T-03-04-01)" do
      it "should proceed normally when feature_enabled_for? is false, regardless of jurisdiction or acknowledgement (code-default path, not the production state)" do
        token_user
        expect(FeatureFlags).to receive(:ai_feature_enabled_for?).with('ai_board_generation', anything).and_return(true)
        # Pins the CODE-DEFAULT path. CORRECTED 2026-08-25: this comment said
        # article_50_disclosure "is not in AVAILABLE_FRONTEND_FEATURES on this branch" and
        # called that "the shipping state". Both are false -- the flag IS registered in
        # AVAILABLE_FRONTEND_FEATURES, and production enables it via the
        # default_enabled_features DB Setting (verified 2026-08-23,
        # docs/legal/2026-08-23_article-50-production-flag-verification.md). What makes
        # feature_enabled_for? false here is that the TEST DB carries no such Setting row.
        # Any jurisdiction/acknowledgement combination must be unaffected on this path.
        # Guard: pin the code-default explicitly so seeding a default_enabled_features
        # row in test cannot silently invert this assertion.
        expect(FeatureFlags).to receive(:feature_enabled_for?).with('article_50_disclosure', anything).at_least(:once).and_return(false)
        allow(EuJurisdiction).to receive(:disclosure_required?).and_return(true)
        allow_any_instance_of(User).to receive(:article_50_disclosure_shown?).and_return(false)
        allow(AiBoardGenerator).to receive(:generate_words).and_return(
          { words: %w[apple banana carrot drink], name: 'Snacks', description: 'Snack words', error: nil }
        )
        request.headers['Content-Type'] = 'application/json'
        post :generate_labels, params: {}, body: { prompt: 'snacks', rows: 2, columns: 2 }.to_json
        expect(response).to be_successful
        expect(AiBoardGenerator).to have_received(:generate_words)
      end

      it "should return 403 with a distinguishable error code and never call the generator when the flag is enabled, the user is in scope, and unacknowledged" do
        token_user
        expect(FeatureFlags).to receive(:ai_feature_enabled_for?).with('ai_board_generation', anything).and_return(true)
        allow(FeatureFlags).to receive(:feature_enabled_for?).and_call_original
        allow(FeatureFlags).to receive(:feature_enabled_for?).with('article_50_disclosure', anything).and_return(true)
        allow(EuJurisdiction).to receive(:disclosure_required?).and_return(true)
        allow_any_instance_of(User).to receive(:article_50_disclosure_shown?).and_return(false)
        expect(AiBoardGenerator).not_to receive(:generate_words)
        request.headers['Content-Type'] = 'application/json'
        post :generate_labels, params: {}, body: { prompt: 'snacks', rows: 2, columns: 2 }.to_json
        expect(response).to have_http_status(:forbidden)
        json = JSON.parse(response.body)
        expect(json['error']).to eq('article_50_disclosure_required')
      end

      it "should proceed normally when the flag is enabled and the user has already acknowledged at the current version" do
        token_user
        expect(FeatureFlags).to receive(:ai_feature_enabled_for?).with('ai_board_generation', anything).and_return(true)
        allow(FeatureFlags).to receive(:feature_enabled_for?).and_call_original
        allow(FeatureFlags).to receive(:feature_enabled_for?).with('article_50_disclosure', anything).and_return(true)
        allow(EuJurisdiction).to receive(:disclosure_required?).and_return(true)
        allow_any_instance_of(User).to receive(:article_50_disclosure_shown?).and_return(true)
        allow(AiBoardGenerator).to receive(:generate_words).and_return(
          { words: %w[apple banana carrot drink], name: 'Snacks', description: 'Snack words', error: nil }
        )
        request.headers['Content-Type'] = 'application/json'
        post :generate_labels, params: {}, body: { prompt: 'snacks', rows: 2, columns: 2 }.to_json
        expect(response).to be_successful
        expect(AiBoardGenerator).to have_received(:generate_words)
      end

      it "should proceed normally when the flag is enabled but the user is authoritatively non-EU" do
        token_user
        expect(FeatureFlags).to receive(:ai_feature_enabled_for?).with('ai_board_generation', anything).and_return(true)
        allow(FeatureFlags).to receive(:feature_enabled_for?).and_call_original
        allow(FeatureFlags).to receive(:feature_enabled_for?).with('article_50_disclosure', anything).and_return(true)
        allow(EuJurisdiction).to receive(:disclosure_required?).and_return(false)
        allow_any_instance_of(User).to receive(:article_50_disclosure_shown?).and_return(false)
        allow(AiBoardGenerator).to receive(:generate_words).and_return(
          { words: %w[apple banana carrot drink], name: 'Snacks', description: 'Snack words', error: nil }
        )
        request.headers['Content-Type'] = 'application/json'
        post :generate_labels, params: {}, body: { prompt: 'snacks', rows: 2, columns: 2 }.to_json
        expect(response).to be_successful
        expect(AiBoardGenerator).to have_received(:generate_words)
      end
    end
  end
  
  describe "update" do
    it "should require api token" do
      put :update, params: {:id => "1_1"}
      assert_missing_token
    end
    
    it "should error on not found" do
      u = User.create
      token_user
      put :update, params: {:id => "1_19999"}
      assert_not_found('1_19999')
    end

    it "should require edit permissions" do
      u = User.create
      b = Board.create(:user => u)
      token_user
      put :update, params: {:id => b.global_id}
      assert_unauthorized
    end

    it "should not be allowed in valet mode" do
      valet_token_user
      b = Board.create(:user => @user)
      put :update, params: {:id => b.global_id, :board => {:name => "cool board 2"}}
      assert_unauthorized
    end
    
    it "should update the board" do
      token_user
      b = Board.create(:user => @user)
      put :update, params: {:id => b.global_id, :board => {:name => "cool board 2"}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['name']).to eq("cool board 2")
    end
    
    it "should allow linking to private boards with access permission" do
      token_user
      b = Board.create(:user => @user)
      b2 = Board.create(:user => @user)
      button = {:id => 123, :load_board => {:id => b2.global_id, :key => b2.key}}
      put :update, params: {:id => b.global_id, :board => {:name => "cool board 2", :buttons => [button]}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['name']).to eq("cool board 2")
      expect(json['board']['buttons'].length).to eq(1)
      expect(json['board']['buttons'][0]['load_board']).to eq({'id' => b2.global_id, 'key' => b2.key})
    end
    
    it "should now allow linking to private boards without access permission" do
      token_user
      @u2 = User.create
      b = Board.create(:user => @user)
      b2 = Board.create(:user => @u2)
      button = {:id => 123, :load_board => {:id => b2.global_id, :key => b2.key}}
      put :update, params: {:id => b.global_id, :board => {:name => "cool board 2", :buttons => [button]}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['name']).to eq("cool board 2")
      expect(json['board']['buttons'].length).to eq(1)
      expect(json['board']['buttons'][0]['load_board']).to eq(nil)
    end
    
    it "should error gracefully on board update fail" do
      expect_any_instance_of(Board).to receive(:process_params){|u| u.add_processing_error("bacon") }.and_return(false)
      token_user
      b = Board.create(:user => @user)
      put :update, params: {:id => b.global_id, :board => {:name => "cool board 2"}}

      json = JSON.parse(response.body)
      expect(json['error']).to eq("board update failed")
      expect(json['errors']).to eq(["bacon"])
    end
    
    it "should properly share with a second user" do
      token_user
      u2 = User.create
      u3 = User.create
      b = Board.create(:user => @user)
      b.share_with(u2)
      b = Board.find(b.id)
      @user = User.find(@user.id)
      
      put :update, params: {:id => b.global_id, :board => {:sharing_key => "add_shallow-#{@user.user_name}"}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['shared_users'].length).to eq(2)
      
      b = Board.find(b.id)
      expect(b.shared_users.length).to eq(2)
    end
    
    it "should preserve grid order" do
      token_user
      b = Board.create(:user => @user)
      request.headers['Content-Type'] = 'application/json'
      put :update, params: {:id => b.global_id}, body: 
      {
        :board => {
          :name => "cool board 2",
          :buttons => [{'id' => '1', 'label' => 'can'}, {'id' => '2', 'label' => 'span'}],
          :grid => {
            'rows' => 1, 'columns' => 3,
            'order' => [[1, nil, 2]]
          }
        }
      }.to_json
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['name']).to eq("cool board 2")
      expect(json['board']['grid']['order']).to eq([[1, nil, 2]])
    end

    it "should reject non-object JSON body" do
      token_user
      b = Board.create(:user => @user)
      request.headers['Content-Type'] = 'application/json'
      put :update, params: {:id => b.global_id}, body: '[]'
      expect(response).to have_http_status(:bad_request)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('JSON body must be an object')
    end
    
    it "should support single-button updating" do
      token_user
      b = Board.create(:user => @user)
      b.settings['buttons'] = [
        {'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}
      ]
      b.save
      put :update, params: {:id => b.global_id, 'button' => {
        'id' => '2',
        'sound_id' => '12345'
      }}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['buttons'][1]).to eq({'id' => '2', 'label' => 'drop dead', 'sound_id' => '12345'})
    end

    it "should allow restoring a deleted board" do
      token_user
      b = Board.create(user: @user)
      b.settings['buttons'] = [
        {'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}
      ]
      b.save
      get :show, params: {id: b.global_id}
      json = assert_success_json
      expect(json['board']['id']).to eq(b.global_id)
      b.destroy
      expect(Board.find_by_global_id(b.global_id)).to eq(nil)
      get :show, params: {id: b.global_id}
      assert_error('Record not found')
      put :update, params: {
        id: b.global_id, board: {key: b.key, buttons: [{'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}]}
      }
      json = assert_success_json
      b.reload
      expect(Board.find_by_global_id(b.global_id)).to_not eq(nil)
    end

    it "should not allow restoring a deleted board without supervise permission" do
      u = User.create
      token_user
      b = Board.create(user: u)
      b.settings['buttons'] = [
        {'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}
      ]
      b.save
      b.destroy
      put :update, params: {
        id: b.global_id, board: {key: b.key, buttons: [{'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}]}
      }
      assert_unauthorized
      expect(Board.find_by_global_id(b.global_id)).to eq(nil)
    end

    it "should not allow restoring a deleted board when the board has been replaced already" do
      token_user
      b = Board.create(user: @user)
      DeletedBoard.create(key: b.key, board_id: b.id, user: @user)
      put :update, params: {
        id: b.related_global_id(b.id - 1), board: {key: b.key, buttons: [{'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}]}
      }
      assert_unauthorized
    end

    it "should save image_urls and sound_urls to the board when restoring for reliable access" do
      token_user
      b = Board.create(user: @user)
      b.settings['buttons'] = [
        {'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}
      ]
      b.save
      get :show, params: {id: b.global_id}
      json = assert_success_json
      expect(json['board']['id']).to eq(b.global_id)
      b.destroy
      expect(Board.find_by_global_id(b.global_id)).to eq(nil)
      get :show, params: {id: b.global_id}
      assert_error('Record not found')
      put :update, params: {
        id: b.global_id, board: {
          key: b.key, 
          buttons: [{'id' => '1', 'label' => 'fred', 'image_id' => '123'}, {'id' => '2', 'label' => 'drop dead', 'image_id' => '234', 'sound_id' => '345'}],
          image_urls: {
            '123' => 'https://www.example.com/pic.png',
            '234' => 'https://www.example.com/pic2.png'
          },
          sound_urls: {
            '345' => 'https://www.example.com/sound.mp3'
          }
        }
      }
      json = assert_success_json
      expect(json['board']['image_urls']).to eq({
        '123' => 'https://www.example.com/pic.png',
        '234' => 'https://www.example.com/pic2.png'
      })
      expect(json['board']['sound_urls']).to eq({
        '345' => 'https://www.example.com/sound.mp3'
      })
      b.reload
      expect(b.settings['image_urls']).to_not eq(nil)
      expect(b.settings['sound_urls']).to_not eq(nil)
      expect(b.settings['undeleted']).to eq(true)
      expect(Board.find_by_global_id(b.global_id)).to_not eq(nil)
    end

    it "should allow editing a clone" do
      token_user
      author = User.create
      b = Board.new(user: author, public: true)
      b.settings = {}
      b.settings['buttons'] = [
        {'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}
      ]
      b.save
      get :show, params: {id: b.global_id}
      json = assert_success_json
      expect(json['board']['id']).to eq(b.global_id)
      expect(json['board']['key']).to eq(b.key)
      expect(json['board']['permissions']).to eq({'user_id' => @user.global_id, 'view' => true})
      expect(json['board']['shallow_clone']).to eq(nil)

      get :show, params: {id: "#{b.global_id}-#{@user.global_id}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['shallow_clone']).to eq(true)
      expect(json['board']['permissions']).to eq({'user_id' => @user.global_id, 'view' => true, 'edit' => true})

      put :update, params: {
        id: "#{b.global_id}-#{@user.global_id}", board: {
          name: 'best board',
          buttons: [
            {'id' => '2', 'label' => 'fred'}
          ]
        }
      }
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("best board")
      b.reload
      expect(b.settings['name']).to_not eq('best board')
      expect(json['board']['shallow_clone']).to eq(nil)
      expect(json['board']['permissions']).to eq({'user_id' => @user.global_id, 'view' => true, 'edit' => true, 'share' => true, 'delete' => true})
      b2 = Board.last
      expect(b2).to_not eq(b)
      expect(b2.shallow_source).to_not eq(nil)
      expect(b2.shallow_source[:id]).to eq(json['board']['id'])
      expect(b2.shallow_source[:key]).to eq(json['board']['key'])
      ue = @user.reload.user_extra
      expect(ue.settings['replaced_boards']).to_not eq(nil)
      expect(ue.settings['replaced_boards']["#{b.global_id}"]).to eq(b2.global_id)
      expect(Board.find_by_global_id("#{b.global_id}-#{@user.global_id}")).to eq(b2)
    end

    it "should set copy_id to match on an edited shallow clone" do
      token_user
      author = User.create
      b = Board.new(user: author, public: true)
      b.settings = {'copy_id' => '1_456'}
      b.settings['buttons'] = [
        {'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}
      ]
      b.save
      get :show, params: {id: b.global_id}
      json = assert_success_json
      expect(json['board']['id']).to eq(b.global_id)
      expect(json['board']['key']).to eq(b.key)
      expect(json['board']['permissions']).to eq({'user_id' => @user.global_id, 'view' => true})
      expect(json['board']['shallow_clone']).to eq(nil)

      get :show, params: {id: "#{b.global_id}-#{@user.global_id}"}
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['shallow_clone']).to eq(true)
      expect(json['board']['permissions']).to eq({'user_id' => @user.global_id, 'view' => true, 'edit' => true})
      expect(json['board']['buttons'].map{|b| b['label']}).to eq(['fred', 'drop dead'])

      put :update, params: {
        id: "#{b.global_id}-#{@user.global_id}", board: {
          name: 'best board',
          buttons: [
            {'id' => '2', 'label' => 'fred'}
          ]
        }
      }
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("best board")
      expect(json['board']['buttons'].map{|b| b['label']}).to eq(['fred', 'fred'])
      b.reload
      expect(b.settings['name']).to_not eq('best board')
      expect(json['board']['shallow_clone']).to eq(nil)
      expect(json['board']['permissions']).to eq({'user_id' => @user.global_id, 'view' => true, 'edit' => true, 'share' => true, 'delete' => true})
      b2 = Board.last
      expect(b2).to_not eq(b)
      expect(b2.settings['copy_id']).to eq('1_456')
      expect(b2.shallow_source).to_not eq(nil)
      expect(b2.shallow_source[:id]).to eq(json['board']['id'])
      expect(b2.shallow_source[:key]).to eq(json['board']['key'])
      ue = @user.reload.user_extra
      expect(ue.settings['replaced_boards']).to_not eq(nil)
      expect(ue.settings['replaced_boards']["#{b.global_id}"]).to eq(b2.global_id)
      expect(Board.find_by_global_id("#{b.global_id}-#{@user.global_id}")).to eq(b2)
    end    

    it "should not allow an unauthorized user to access another user's shallow clones" do
      token_user
      author = User.create
      b = Board.new(user: author, public: true)
      b.settings = {}
      b.settings['buttons'] = [
        {'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}
      ]
      b.save
      get :show, params: {id: b.global_id}
      json = assert_success_json
      expect(json['board']['id']).to eq(b.global_id)
      expect(json['board']['key']).to eq(b.key)
      expect(json['board']['permissions']).to eq({'user_id' => @user.global_id, 'view' => true})
      expect(json['board']['shallow_clone']).to eq(nil)

      get :show, params: {id: "#{b.global_id}-#{author.global_id}"}
      assert_unauthorized

      put :update, params: {
        id: "#{b.global_id}-#{author.global_id}", board: {
          buttons: [
            {'id' => '2', 'label' => 'fred'}
          ]
        }
      }
      assert_unauthorized
    end

    it "should copy instead of trying to edit a shallow clone" do
      token_user
      author = User.create
      b = Board.new(user: author, public: true)
      b.settings = {}
      b.settings['buttons'] = [
        {'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}
      ]
      b.save
      put :update, params: {
        id: "#{b.global_id}-#{@user.global_id}", board: {
          buttons: [
            {'id' => '2', 'label' => 'fred'}
          ]
        }
      }
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b.key.sub(/\//, ':')}")
      expect(json['board']['buttons'].map{|b| b['label']}).to eq(['fred', 'fred'])
    end
    
    it "should copy boards with existing edited board_content instead of trying to edit a shallow clone" do
      token_user
      author = User.create
      author2 = User.create
      b = Board.new(user: author, public: true)
      b.settings = {}
      b.settings['buttons'] = [
        {'id' => '1', 'label' => 'fred'}, {'id' => '2', 'label' => 'drop dead'}
      ]
      b.save
      b2 = b.copy_for(author2, make_public: true)
      Worker.process_queues
      b2.reload
      expect(b2.board_content).to_not eq(nil)
      b2.settings['content_overrides']['a'] = 'asdf'
      b2.save

      put :update, params: {
        id: "#{b2.global_id}-#{@user.global_id}", board: {
          name: 'best board',
          buttons: [
            {'id' => '2', 'label' => 'fred'}
          ]
        }
      }
      json = assert_success_json
      expect(json['board']['id']).to eq("#{b2.global_id}-#{@user.global_id}")
      expect(json['board']['key']).to eq("#{@user.user_name}/my:#{b2.key.sub(/\//, ':')}")
      expect(json['board']['name']).to eq("best board")
      expect(json['board']['buttons'].map{|b| b['label']}).to eq(['fred', 'fred'])
    end

    # See the sibling "should preserve grid order" spec in `describe "create"` for
    # the same reasoning: `params:` in a controller spec stringifies scalars, so
    # every other spec in this block exercises the OLD form-encoded shape rather
    # than the JSON one the adapter sends now (6df5b1bbc). Boards carry the most
    # type-sensitive payload in the app — an integer grid, boolean button flags —
    # so the update path is pinned here explicitly.
    describe "update with a raw JSON body" do
      it "should keep grid dimensions and button ids as numbers" do
        token_user
        b = Board.create(:user => @user)
        request.headers['Content-Type'] = 'application/json'
        put :update, params: {:id => b.global_id}, body: {
          :board => {
            :name => "typed board",
            :buttons => [{'id' => 1, 'label' => 'can'}, {'id' => 2, 'label' => 'span'}],
            :grid => {'rows' => 1, 'columns' => 3, 'order' => [[1, nil, 2]]}
          }
        }.to_json
        json = assert_success_json
        expect(json['board']['name']).to eq("typed board")
        expect(json['board']['grid']['rows']).to eq(1)
        expect(json['board']['grid']['columns']).to eq(3)
        # Integer ids and the nil hole both survive; a form-encoded body would
        # deliver [["1", "", "2"]] and an index-keyed Hash instead of the Array.
        expect(json['board']['grid']['order']).to eq([[1, nil, 2]])
        expect(b.reload.buttons.map{|btn| btn['id'] }).to eq([1, 2])
      end

      it "should keep false button flags false rather than the truthy string 'false'" do
        # board.rb normalizes hidden/link_disabled/hide_label/text_only precisely
        # because a form-encoded "false" is truthy. That normalization must not
        # invert a real boolean on the way through.
        token_user
        b = Board.create(:user => @user)
        request.headers['Content-Type'] = 'application/json'
        put :update, params: {:id => b.global_id}, body: {
          :board => {
            :name => "flag board",
            # Both buttons carry a url: board.rb:2313 deletes link_disabled from
            # any button with no link at all, so an unlinked button could not
            # exercise that flag.
            :buttons => [
              {'id' => 1, 'label' => 'shown',  'url' => 'https://example.com/a', 'hidden' => false, 'link_disabled' => false, 'text_only' => false},
              {'id' => 2, 'label' => 'hidden', 'url' => 'https://example.com/b', 'hidden' => true,  'link_disabled' => true,  'text_only' => true}
            ],
            :grid => {'rows' => 1, 'columns' => 2, 'order' => [[1, 2]]}
          }
        }.to_json
        assert_success_json
        buttons = b.reload.buttons
        expect(buttons[0]['hidden']).to eq(false)
        expect(buttons[0]['link_disabled']).to eq(false)
        expect(buttons[0]['text_only']).to eq(false)
        expect(buttons[1]['hidden']).to eq(true)
        expect(buttons[1]['link_disabled']).to eq(true)
        expect(buttons[1]['text_only']).to eq(true)
      end

      it "should keep a boolean public flag as a boolean" do
        token_user
        b = Board.create(:user => @user)
        expect(b.public).to eq(false)
        request.headers['Content-Type'] = 'application/json'
        put :update, params: {:id => b.global_id}, body: {
          :board => {:name => "pub board", :public => true}
        }.to_json
        assert_success_json
        expect(b.reload.public).to eq(true)
      end
    end
  end

  describe "star" do
    it "should require api token" do
      post :star, params: {:board_id => "1_1"}
      assert_missing_token
    end
    
    it "should error on not found" do
      token_user
      post :star, params: {:board_id => "1_1"}
      assert_not_found('1_1')
    end
    
    it "should star the board and return a json response" do
      token_user
      b = Board.create(:user => @user)
      post :star, params: {:board_id => b.global_id}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      json = JSON.parse(response.body)
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})
    end

    # Only the first LIKED_BOARD_REFS_LIMIT liked boards are kept offline (User#starred_board_refs). The answer
    # carries the person's count after this like and whether this board is kept, so the app can say when a
    # like is past the limit (Traci, 2026-11-10).
    it "should say a like past the limit is not kept offline, and count the liked boards" do
      token_user
      owner = User.create
      earlier = User::LIKED_BOARD_REFS_LIMIT.times.map { Board.create(:user => owner, :public => true) }
      @user.settings['starred_board_ids'] = earlier.map(&:global_id)
      @user.settings['starred_boards'] = earlier.length
      @user.save
      b = Board.create(:user => owner, :public => true)
      post :star, params: {:board_id => b.global_id}
      json = JSON.parse(response.body)
      expect(json['starred']).to eq(true)
      expect(json['liked_boards']).to eq(User::LIKED_BOARD_REFS_LIMIT + 1)
      expect(json['liked_limit']).to eq(User::LIKED_BOARD_REFS_LIMIT)
      expect(json['kept_offline']).to eq(false)
      Worker.process_queues
      # Liking one of the first ones again changes nothing: it keeps its place and is still kept.
      post :star, params: {:board_id => earlier[0].global_id}
      json = JSON.parse(response.body)
      expect(json['liked_boards']).to eq(User::LIKED_BOARD_REFS_LIMIT + 1)
      expect(json['kept_offline']).to eq(true)
      Worker.process_queues
      delete :unstar, params: {:board_id => b.global_id}
      json = JSON.parse(response.body)
      expect(json['starred']).to eq(false)
      expect(json['liked_boards']).to eq(User::LIKED_BOARD_REFS_LIMIT)
      expect(json['kept_offline']).to eq(false)
    end
  end
  
  describe "unstar" do
    it "should require api token" do
      delete :star, params: {:board_id => "1_1"}
      assert_missing_token
    end

    it "should error on not found" do
      token_user
      delete :star, params: {:board_id => "1_1"}
      assert_not_found('1_1')
    end

    it "should unstar the board and return a json response" do
      token_user
      b = Board.create(:user => @user, :settings => {'starred_user_ids' => [@user.global_id]})
      delete :unstar, params: {:board_id => b.global_id}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq([])
      json = JSON.parse(response.body)
      expect(json).to eq({'starred' => false, 'stars' => 0, 'user_id' => @user.global_id, 'liked_boards' => 0, 'liked_limit' => 50, 'kept_offline' => false})
    end

    it "should unstar a starred shallow clone" do
      token_user
      u = User.create
      b = Board.create(:user => u, public: true)
      delete :destroy, params: {:id => "#{b.global_id}-#{@user.global_id}"}

      post :star, params: {:board_id => "#{b.global_id}-#{@user.global_id}"}
      expect(response).to be_successful
      expect(@user.reload.settings['starred_board_ids']).to eq(nil)
      Worker.process_queues
      expect(b.reload.settings['starred_user_ids']).to eq(["en:" + @user.global_id])
      expect(@user.reload.settings['starred_board_ids']).to eq(["#{b.global_id}-#{@user.global_id}"])
      json = JSON.parse(response.body)
      expect(json).to eq({'starred' => true, 'stars' => 1, 'user_id' => @user.global_id, 'liked_boards' => 1, 'liked_limit' => 50, 'kept_offline' => true})

      delete :unstar, params: {:board_id => "#{b.global_id}-#{@user.global_id}"}
      expect(response).to be_successful
      expect(b.reload.settings['starred_user_ids']).to eq([])
      expect(@user.reload.settings['starred_board_ids']).to eq(["#{b.global_id}-#{@user.global_id}"])
      Worker.process_queues
      expect(@user.reload.settings['starred_board_ids']).to eq([])
      json = JSON.parse(response.body)
      expect(json).to eq({'starred' => false, 'stars' => 0, 'user_id' => @user.global_id, 'liked_boards' => 0, 'liked_limit' => 50, 'kept_offline' => false})
    end

  end
  
  describe "destroy" do
    it "should require api token" do
      delete :destroy, params: {:id => "1_1"}
      assert_missing_token
    end

    it "should error on not found" do
      token_user
      delete :destroy, params: {:id => "1_1"}
      assert_not_found
    end
    
    it "should require permission" do
      u = User.create
      b = Board.create(:user => u)
      token_user
      delete :destroy, params: {:id => b.global_id}
      assert_unauthorized
    end
    
    it "should delete the board and return a json response" do
      token_user
      b = Board.create(:user => @user)
      delete :destroy, params: {:id => b.global_id}
      expect(response).to be_successful
      expect(Board.find_by(:id => b.id)).to eq(nil)
      json = JSON.parse(response.body)
      expect(json['board']['id']).to eq(b.global_id)
    end

    it "should not error when deleting a shallow clone" do
      token_user
      user = User.create
      b = Board.create(:user => user, public: true)
      delete :destroy, params: {:id => "#{b.global_id}-#{@user.global_id}"}
      expect(response).to be_successful
      expect(Board.find_by(:id => b.id)).to_not eq(nil)
      json = JSON.parse(response.body)
      expect(json['board']['id']).to eq("#{b.global_id}-#{@user.global_id}")
    end

    it "should revert to the originals when deleting an edited shallow clone" do
      token_user
      user = User.create
      b = Board.create(:user => user, public: true)
      bb = Board.find_by_global_id("#{b.global_id}-#{@user.global_id}")
      b2 = bb.copy_for(@user)
      b2.settings['name'] = "better board"
      b2.save
      expect(b2.id).to_not eq(b.id)
      delete :destroy, params: {:id => "#{b.global_id}-#{@user.global_id}"}
      expect(response).to be_successful
      expect(Board.find_by(:id => b2.id)).to eq(nil)
      expect(Board.find_by(:id => b.id)).to_not eq(nil)
      json = JSON.parse(response.body)
      expect(json['board']['id']).to eq(bb.global_id)
      expect(json['board']['name']).to eq("better board")
      expect(json['board']['shallow_clone']).to eq(nil)

      get :show, params: {id: "#{b.global_id}-#{@user.global_id}"}
      json = JSON.parse(response.body)
      expect(json['board']['shallow_clone']).to eq(true)
      expect(json['board']['name']).to eq("Unnamed Board")
      expect(json['board']['id']).to eq(bb.global_id)
    end

    it "should remove a replaced root for a root that was added when a shallow clone was created" do
      u = User.create
      token_user
      b1 = Board.create(user: u, public: true)
      b2 = Board.create(user: u, public: true)
      b1.process({'buttons' => [
        {'id' => 1, 'label' => 'cat', 'load_board' => {'id' => b2.global_id, 'key' => b2.key}}
      ]}, {'user' => u})
      b2.process({'copy_key' => b1.global_id}, {'user' => u})
      expect(b2.settings['copy_id']).to eq(b1.global_id)
      expect(b2.root_board).to eq(b1)
      Worker.process_queues
      bb2 = Board.find_by_global_id("#{b2.global_id}-#{@user.global_id}")
      bb2 = bb2.copy_for(@user, {copy_id: b1.global_id})
      expect(bb2.settings['copy_id']).to eq(b1.global_id)
      Worker.process_queues
      ue = UserExtra.find_by(user: @user)
      expect(ue).to_not eq(nil)
      expect(ue.settings['replaced_roots']).to_not eq(nil)
      expect(ue.settings['replaced_roots'][b1.global_id]).to eq({'id' => "#{b1.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}\/my:#{b1.key.sub(/\//, ':')}"})
      delete :destroy, params: {id: "#{b1.global_id}-#{@user.global_id}"}
      json = assert_success_json
      ue.reload
      expect(ue.settings['replaced_roots']).to_not eq(nil)
      expect(ue.settings['replaced_roots'][b1.global_id]).to eq(nil)
    end
    
    it "should remove replaced_roots reference for an edited shallow clone when deleting" do
      u = User.create
      token_user
      b1 = Board.create(user: u, public: true)
      b2 = Board.create(user: u, public: true)
      b1.process({'buttons' => [
        {'id' => 1, 'label' => 'cat', 'load_board' => {'id' => b2.global_id, 'key' => b2.key}}
      ]}, {'user' => u})
      b2.process({'copy_key' => b1.global_id}, {'user' => u})
      expect(b2.settings['copy_id']).to eq(b1.global_id)
      expect(b2.root_board).to eq(b1)
      Worker.process_queues
      bb1 = Board.find_by_global_id("#{b2.global_id}-#{@user.global_id}")
      bb1 = bb1.copy_for(@user, {copy_id: b1.global_id})
      expect(bb1.settings['copy_id']).to eq(b1.global_id)
      Worker.process_queues
      ue = UserExtra.find_by(user: @user)
      expect(ue).to_not eq(nil)
      expect(ue.settings['replaced_roots']).to_not eq(nil)
      expect(ue.settings['replaced_roots'][b1.global_id]).to eq({'id' => "#{b1.global_id}-#{@user.global_id}", 'key' => "#{@user.user_name}\/my:#{b1.key.sub(/\//, ':')}"})
      delete :destroy, params: {id: "#{b1.global_id}-#{@user.global_id}"}
      json = assert_success_json
      ue.reload
      expect(ue.settings['replaced_roots']).to_not eq(nil)
      expect(ue.settings['replaced_roots'][b1.global_id]).to eq(nil)
    end
  end
  
  describe "stats" do
    it "should require api token" do
      get :stats, params: {:board_id => '1_1'}
      assert_missing_token
    end
    
    it "should require permission" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      get :stats, params: {:board_id => b.global_id}
      assert_unauthorized
    end
    
    it "should return basic stats" do
      token_user
      b = Board.create(:user => @user)
      b.settings['stars'] = 4
      b.settings['uses'] = 3
      b.settings['home_uses'] = 4
      b.settings['forks'] = 1
      b.save
      
      get :stats, params: {:board_id => b.global_id}
      expect(response).to be_successful
      hash = JSON.parse(response.body)
      expect(hash['uses']).to eq(4)
    end
  end
  
  describe "download" do
    it "should not error on not found" do
      post :download, params: {:board_id => "1_19999"}
      assert_not_found
    end

    it "should not require api token" do
      u = User.create
      b = Board.create(:user => u, :public => true)
      post :download, params: {:board_id => b.global_id}
      expect(response).to be_successful
    end
    
    it "should require permission" do
      u = User.create
      b = Board.create(:user => u)
      post :download, params: {:board_id => b.global_id}
      assert_unauthorized
    end
    
    it "should allow unauthenticated user to download if public"
    
    it "should return a progress record" do
      u = User.create
      b = Board.create(:user => u, :public => true)
      post :download, params: {:board_id => b.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).not_to eq(nil)
    end

    it "should schedule the correct parameters" do
      u = User.create
      b = Board.create(:user => u, :public => true)
      post :download, params: {:board_id => b.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).not_to eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(progress.settings['class']).to eq('Board')
      expect(progress.settings['id']).to eq(b.id)
      expect(progress.settings['method']).to eq('generate_download')
      expect(progress.settings['arguments']).to eq([nil, nil, {
        'include' => nil, 
        'headerless' => false, 
        'text_on_top' => false, 
        'transparent_background' => false,
        'symbol_background' => nil,
        'text_only' => false,
        'text_case' => nil,
        'font' => nil
      }])

      token_user
      post :download, params: {:board_id => b.global_id, 'type' => 'bacon', 'include' => 'something', 'headerless' => '1', 'text_on_top' => '0', 'transparent_background' => '1', 'text_only' => '1', 'text_case' => 'lower', 'font' => 'cheddar'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).not_to eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(progress.settings['class']).to eq('Board')
      expect(progress.settings['id']).to eq(b.id)
      expect(progress.settings['method']).to eq('generate_download')
      expect(progress.settings['arguments']).to eq([@user.global_id, 'bacon', {
        'include' => 'something', 
        'headerless' => true, 
        'text_on_top' => false, 
        'transparent_background' => true,
        'symbol_background' => nil,
        'text_only' => true,
        'text_case' => 'lower',
        'font' => 'cheddar'
      }])
    end
  end

  
  describe "rename" do
    it "should require api token" do
      post :rename, params: {:board_id => "1_1"}
      assert_missing_token
    end
    
    it "should error on not found" do
      token_user
      post :rename, params: {:board_id => "1_19999"}
      assert_not_found
    end

    it "should require edit permissions" do
      u = User.create
      b = Board.create(:user => u)
      token_user
      post :rename, params: {:board_id => b.global_id}
      assert_unauthorized
    end
    
    it "should rename the board" do
      token_user
      b = Board.create(:user => @user)
      post :rename, params: {:board_id => b.global_id, :old_key => b.key, :new_key => "#{@user.user_name}/bacon"}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'rename' => true, 'key' => "#{@user.user_name}/bacon"})
    end

    it "should resolve an old key after rename for board detail lookups" do
      token_user
      b = Board.create(:user => @user)
      old_key = b.key
      post :rename, params: {:board_id => b.global_id, :old_key => old_key, :new_key => "#{@user.user_name}/bacon"}
      expect(response).to be_successful

      get :show, params: { id: old_key }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['id']).to eq(b.global_id)
      expect(json['board']['key']).to eq("#{@user.user_name}/bacon")
    end

    it "should resolve an old key after rename for board detail tree lookups" do
      token_user
      b = Board.create(:user => @user)
      old_key = b.key
      post :rename, params: {:board_id => b.global_id, :old_key => old_key, :new_key => "#{@user.user_name}/bacon"}
      expect(response).to be_successful

      get :tree, params: { board_id: old_key }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['root']['board']['id']).to eq(b.global_id)
      expect(json['root']['board']['key']).to eq("#{@user.user_name}/bacon")
    end

    it "should require the correct old_key" do
      token_user
      b = Board.create(:user => @user)
      post :rename, params: {:board_id => b.global_id, :old_key => b.key + "asdf", :new_key => "#{@user.user_name}/bacon"}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['error']).to eq('board rename failed')
    end
    
    it "should require a valid new_key" do
      token_user
      b = Board.create(:user => @user)
      post :rename, params: {:board_id => b.global_id, :old_key => b.key}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['error']).to eq('board rename failed')
    end
    
    it "should report if there was a new_key name collision" do
      token_user
      b = Board.create(:user => @user)
      b2 = Board.create(:user => @user)
      post :rename, params: {:board_id => b.global_id, :old_key => b.key, :new_key => b2.key}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['error']).to eq('board rename failed')
      expect(json['collision']).to eq(true)
    end
    
    it "should not allow changing the username prefix for the new_key" do
      token_user
      b = Board.create(:user => @user)
      post :rename, params: {:board_id => b.global_id, :old_key => b.key, :new_key => "#{@user.user_name}x/bacon"}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).not_to eq(nil)
      expect(json['error']).to eq('board rename failed')
    end
  end
  
  describe "import" do
    it "should require api token" do
      post :import, params: {:url => 'http://www.example.com/file.obf'}
      assert_missing_token
    end
    
    # Changed 2026-12-22 with Traci's approval: import now accepts only the importer's own upload
    # URL (the one the no-url branch below hands out), like from_json_bundle.
    it "should schedule processing for the importer's own upload url" do
      token_user
      uploads_bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      url = "https://#{uploads_bucket}.s3.amazonaws.com/imports/boards/#{@user.global_id}/upload-abc123.obz"
      p = Progress.create
      expect(Progress).to receive(:schedule).with(Board, :import, @user.global_id, url, {}, for_user: @user).and_return(p)
      post :import, params: {:url => url}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).to eq(p.global_id)
    end

    it "should refuse a url outside the importer's own uploads" do
      token_user
      uploads_bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      expect(Progress).not_to receive(:schedule)
      [
        'http://www.example.com/file.obf',
        'https://www.example.com/file.obz',
        "https://www.example.com/imports/boards/#{@user.global_id}/upload-abc123.obz",
        "https://#{uploads_bucket}.s3.amazonaws.com/imports/boards/#{@user.global_id}0/upload-abc123.obz",
        "https://#{uploads_bucket}.s3.amazonaws.com/imports/sounds/#{@user.global_id}/upload-abc123.zip",
        "https://#{uploads_bucket}.s3.amazonaws.com/imports/boards/#{@user.global_id}/bundle-abc123.json"
      ].each do |url|
        post :import, params: {:url => url}
        expect(response.status).to eq(400), url
        expect(JSON.parse(response.body)['error']).to eq('invalid import URL')
      end
    end
    
    it "should return import upload parameters for no url" do
      token_user
      post :import, params: {:type => 'obf'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['remote_upload']).to_not eq(nil)
      expect(json['remote_upload']['upload_url']).to_not eq(nil)
    end
  end

  describe "from_json_bundle" do
    it "should require api token" do
      post :from_json_bundle, params: { url: 'https://www.example.com/bundle.json' }
      assert_missing_token
    end

    it "should require the paste_html_import feature flag" do
      token_user
      allow(FeatureFlags).to receive(:feature_enabled_for?).and_call_original
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('paste_html_import', @user).and_return(false)
      post :from_json_bundle, params: { url: 'https://www.example.com/bundle.json' }
      expect(response.status).to eq(403)
    end

    it "should reject bundle URLs outside the importer upload prefix" do
      token_user
      allow(FeatureFlags).to receive(:feature_enabled_for?).and_call_original
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('paste_html_import', @user).and_return(true)
      post :from_json_bundle, params: { url: 'https://www.example.com/imports/boards/evil/bundle-abc.json' }
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('invalid import bundle URL')
    end

    it "should report invalid URL when sanitization fails" do
      token_user
      allow(FeatureFlags).to receive(:feature_enabled_for?).and_call_original
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('paste_html_import', @user).and_return(true)
      post :from_json_bundle, params: { url: 'file:///tmp/bundle.json' }
      expect(response.status).to eq(400)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('invalid URL')
    end

    it "should schedule processing for a valid bundle upload URL" do
      token_user
      allow(FeatureFlags).to receive(:feature_enabled_for?).and_call_original
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('paste_html_import', @user).and_return(true)
      uploads_bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      url = "https://#{uploads_bucket}.s3.amazonaws.com/imports/boards/#{@user.global_id}/bundle-abc123.json"
      p = Progress.create
      expect(Progress).to receive(:schedule).with(Board, :import_json_bundle, @user.global_id, url, {}, for_user: @user).and_return(p)
      post :from_json_bundle, params: { url: url }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).to eq(p.global_id)
    end
  end
  
  describe "unlink" do
    it "should require api token" do
      post :unlink
      assert_missing_token
    end
    
    it "should require a valid board" do
      token_user
      post :unlink, params: {:board_id => 'asdf'}
      assert_not_found
    end
    
    it "should require user edit permission" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      post :unlink, params: {:board_id => b.global_id, :user_id => u.global_id}
      assert_unauthorized
    end
    
    it "should require delete permission to delete a board" do
      token_user
      u = User.create
      u2 = User.create
      b = Board.create(:user => u2)
      User.link_supervisor_to_user(@user, u, nil, true)
      post :unlink, params: {:board_id => b.global_id, :user_id => u.global_id, :type => 'delete'}
      assert_unauthorized
    end
    
    it "should delete a board if allowed" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      User.link_supervisor_to_user(@user, u, nil, true)
      post :unlink, params: {:board_id => b.global_id, :user_id => u.global_id, :type => 'delete'}
      expect(response).to be_successful
    end
    
    it "should unstar a board for the specified user" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      b.star!(u, true)
      expect(b.starred_by?(u)).to eq(true)
      User.link_supervisor_to_user(@user, u, nil, true)
      post :unlink, params: {:board_id => b.global_id, :user_id => u.global_id, :type => 'unstar'}
      expect(response).to be_successful
      expect(b.reload.starred_by?(u)).to eq(false)
    end
    
    it "should error on an unrecognized action" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      b.star!(u, true)
      User.link_supervisor_to_user(@user, u, nil, true)
      post :unlink, params: {:board_id => b.global_id, :user_id => u.global_id, :type => 'bacon'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('unrecognized type')
    end
    
    it "should unlink a shared board for the specified user" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      b.share_with(@user)
      expect(b.shared_with?(@user)).to eq(true)
      post :unlink, params: {:board_id => b.global_id, :user_id => @user.global_id, :type => 'unlink'}
      expect(response).to be_successful
      expect(b.reload.shared_with?(@user.reload)).to eq(false)
    end

    it "should untag a tagged board for the specified user" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      e = UserExtra.create(user: @user)
      e.settings['board_tags'] = {
        'bacon' => [b.global_id],
        'cheddar' => ['a', 'b', b.global_id, 'c']
      }
      e.save
      post :unlink, params: {:board_id => b.global_id, :user_id => @user.global_id, :type => 'untag', :tag => 'bacon'}
      expect(response).to be_successful
      expect(e.reload.settings['board_tags']).to eq({
        'bacon' => [],
        'cheddar' => ['a', 'b', b.global_id, 'c']
      })

      post :unlink, params: {:board_id => b.global_id, :user_id => @user.global_id, :type => 'untag', :tag => 'cheddar'}
      expect(response).to be_successful
      expect(e.reload.settings['board_tags']).to eq({
        'bacon' => [],
        'cheddar' => ['a', 'b', 'c']
      })

    end
  end
  
  describe "history" do
    it "should require an access token" do
      get :history, params: {:board_id => "asdf/asdf"}
      assert_missing_token
    end
    
    it "should require a valid board" do
      token_user
      get :history, params: {:board_id => "asdf/asdf"}
      assert_not_found
    end
    
    it "should require permission" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      get :history, params: {:board_id => b.key}
      assert_unauthorized
    end
    
    with_versioning do
      it "should return a list of versions" do
        token_user
        PaperTrail.request.whodunnit = "user:#{@user.global_id}"
        b = Board.create(:user => @user, :settings => {'buttons' => []})
        get :history, params: {:board_id => b.key}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['boardversion']).not_to eq(nil)
        expect(json['boardversion'].length).to be >= 1
        created = json['boardversion'].find { |v| v['action'] == 'created' }
        expect(created).to_not eq(nil)
        expect(created['modifier']['user_name']).to eq(@user.user_name)
      end
    
      it "should return a list of versions for a deleted board" do
        token_user
        PaperTrail.request.whodunnit = "user:#{@user.global_id}"
        b = Board.create(:user => @user, :settings => {'buttons' => []})
        key = b.key

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 1
        vs.update_all(:created_at => 5.seconds.ago)
        
        b.destroy

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 2
        
        get :history, params: {:board_id => key}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['boardversion']).not_to eq(nil)
        expect(json['boardversion'].length).to be >= 2
        expect(json['boardversion'][0]['action']).to eq('deleted')
        created = json['boardversion'].find { |v| v['action'] == 'created' }
        expect(created).to_not eq(nil)
        expect(created['modifier']['user_name']).to eq(@user.user_name)
      end
      
      it "should include board copy as a version" do
        token_user
        PaperTrail.request.whodunnit = "user:#{@user.global_id}"
        u = User.create
        b = Board.create(:user => u, :public => true)
        b2 = Board.create(:user => u, :public => true)
        b.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b2.global_id}}]
        b.instance_variable_set('@buttons_changed', true)
        b.save
        Worker.process_queues
        new_b = b.reload.copy_for(@user)
        Worker.process_queues
        
        @user.copy_board_links(old_board_id: b.global_id, new_board_id: new_b.global_id, ids_to_copy: [], user_for_paper_trail: "user:#{@user.global_id}")
        Worker.process_queues
        
        new_b.reload
        expect(new_b.settings['downstream_board_ids'].length).to eq(1)
        expect(new_b.settings['downstream_board_ids'][0]).to_not eq(b2.global_id)
        new_b2 = Board.find_by_global_id(new_b.settings['downstream_board_ids'][0])
        expect(new_b2).to_not eq(nil)
        expect(new_b2.parent_board_id).to eq(b2.id)
        
        vs = Board.user_versions(new_b.global_id)
        expect(vs.length).to be >= 2
        vs2 = Board.user_versions(new_b2.global_id)
        expect(vs2.length).to be >= 1
        
        get :history, params: {:board_id => new_b2.key}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['boardversion']).not_to eq(nil)
        expect(json['boardversion'].length).to be >= 1
        initial = json['boardversion'].find { |v| ['created', 'copied'].include?(v['action']) }
        expect(initial).to_not eq(nil)
        expect(initial['modifier']).to_not eq(nil)
        expect(initial['modifier']['user_name']).to eq(@user.user_name)
        
        new_b2.save!
        vs2 = Board.user_versions(new_b2.global_id)
        expect(vs2.length).to be >= 2
        get :history, params: {:board_id => new_b2.key}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['boardversion']).not_to eq(nil)
        expect(json['boardversion'].length).to be >= 2
        updated = json['boardversion'].find { |v| v['action'] == 'updated' }
        expect(updated).to_not eq(nil)
        expect(updated['modifier']).not_to eq(nil)
        expect(updated['modifier']['user_name']).to eq(@user.user_name)
        copied = json['boardversion'].find { |v| v['action'] == 'copied' }
        expect(copied).to_not eq(nil)
        expect(copied['modifier']).not_to eq(nil)
        expect(copied['modifier']['user_name']).to eq(@user.user_name)
      end
    
      it "should not return a list of versions for a deleted board if not allowed" do
        token_user
        u = User.create
        b = Board.create(:user => u, :settings => {'buttons' => []}, :public => true)
        key = b.key
        b.destroy
        get :history, params: {:board_id => key}
        assert_unauthorized
      end
    end
  end
  
  describe "share_response" do
    it "should require api token" do
      post :share_response, params: {:board_id => "asdf/asdf"}
      assert_missing_token
    end
    
    it "should require a valid board" do
      token_user
      post :share_response, params: {:board_id => "asdf/asdf"}
      assert_not_found
    end
    
    it "should require view permission" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      post :share_response, params: {:board_id => b.key}
      assert_unauthorized
    end
    
    it "should approve if specified" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      b.share_with(@user, true, true)
      Worker.process_queues
      Worker.process_queues
      post :share_response, params: {:board_id => b.key, :approve => 'true'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['approved']).to eq(true)
      expect(json['updated']).to eq(true)
    end
    
    it "should reject if specified" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      b.share_with(@user, true, true)
      Worker.process_queues
      Worker.process_queues
      post :share_response, params: {:board_id => b.key, :approve => 'false'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['approved']).to eq(false)
      expect(json['updated']).to eq(true)
    end
    
    it "should error if unexpected response" do
      token_user
      u = User.create
      b = Board.create(:user => u, :public => true)
      post :share_response, params: {:board_id => b.key, :approve => 'true'}
      assert_error('board share update failed', 400)
    end
  end
  
  describe "copies" do
    it "should require api token" do
      get :copies, params: {:board_id => "asdf/asdf"}
      assert_missing_token
    end
    
    it "should require a valid board" do
      token_user
      get :copies, params: {:board_id => "asdf/asdf"}
      assert_not_found
    end
    
    it "should require view permission" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      get :copies, params: {:board_id => b.key}
      assert_unauthorized
    end
    
    it "should return a list of copies for the user" do
      token_user
      b = Board.create(:user => @user)
      b2 = b.copy_for(@user)
      get :copies, params: {:board_id => b.key}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board'].length).to eq(1)
    end
  end
  
  describe "translate" do
    it "should require api token" do
      post 'translate', params: {:board_id => '1_1234'}
      assert_missing_token
    end
    
    it "should require a valid board" do
      token_user
      post 'translate', params: {:board_id => '1_1234'}
      assert_not_found('1_1234')
    end
    
    it "should require permission" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      post 'translate', params: {:board_id => b.global_id}
      assert_unauthorized
    end
    
    it "should schedule a translation" do
      token_user
      b = Board.create(:user => @user)
      post 'translate', params: {:board_id => b.global_id, 'translations' => {}, 'source_lang' => 'en', 'destination_lang' => 'es', 'board_ids_to_translate' => []}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(Worker.scheduled_for?('priority', Progress, :perform_action, progress.id)).to eq(true)
      expect(progress.settings['method']).to eq('translate_set')
    end

    it "should schedule a translation from a JSON body" do
      token_user
      b = Board.create(:user => @user)
      request.headers['Content-Type'] = 'application/json'
      post 'translate', params: {:board_id => b.global_id}, body: {
        'translations' => {'hat' => 'sombrero'},
        'source_lang' => 'en',
        'destination_lang' => 'es',
        'board_ids_to_translate' => []
      }.to_json
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(progress.settings['method']).to eq('translate_set')
      expect(progress.settings['arguments'][0]).to eq({'hat' => 'sombrero'})
      expect(progress.settings['arguments'][1]['source']).to eq('en')
      expect(progress.settings['arguments'][1]['dest']).to eq('es')
    end

    it "should accept a JSON translation map larger than Rack's form-param cap" do
      token_user
      b = Board.create(:user => @user)
      translations = {}
      4100.times { |i| translations["w#{i.to_s.rjust(4, '0')}"] = 'x' }
      request.headers['Content-Type'] = 'application/json'
      post 'translate', params: {:board_id => b.global_id}, body: {
        'translations' => translations,
        'source_lang' => 'en',
        'destination_lang' => 'es',
        'board_ids_to_translate' => []
      }.to_json
      expect(response).to be_successful
      json = JSON.parse(response.body)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(progress.settings['arguments'][0].length).to eq(4100)
      expect(progress.settings['arguments'][0]['w0000']).to eq('x')
      expect(progress.settings['arguments'][0]['w4099']).to eq('x')
    end
  end
  
  describe "update_privacy" do
    it "should require api token" do
      post 'update_privacy', params: {:board_id => '1_1234'}
      assert_missing_token
    end
    
    it "should require a valid board" do
      token_user
      post 'update_privacy', params: {:board_id => '1_1234'}
      assert_not_found('1_1234')
    end
    
    it "should require permission" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      post 'update_privacy', params: {:board_id => b.global_id}
      assert_unauthorized
    end
    
    it "should schedule an update" do
      token_user
      b = Board.create(:user => @user)
      post 'update_privacy', params: {:board_id => b.global_id, 'privacy' => 'public', 'board_ids_to_update' => []}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(Worker.scheduled_for?('priority', Progress, :perform_action, progress.id)).to eq(true)
      expect(progress.settings['method']).to eq('update_privacy')
    end
  end

  describe "swap_images" do
    it "should require api token" do
      post 'swap_images', params: {:board_id => '1_1234'}
      assert_missing_token
    end
    
    it "should require a valid board" do
      token_user
      post 'swap_images', params: {:board_id => '1_1234'}
      assert_not_found('1_1234')
    end
    
    it "should require permission" do
      token_user
      u = User.create
      b = Board.create(:user => u)
      post 'swap_images', params: {:board_id => b.global_id}
      assert_unauthorized
    end
    
    it "should schedule a swap" do
      token_user
      b = Board.create(:user => @user)
      post 'swap_images', params: {:board_id => b.global_id, 'library' => 'asdf', 'board_ids_to_translate' => []}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']).to_not eq(nil)
      progress = Progress.find_by_global_id(json['progress']['id'])
      expect(Worker.scheduled_for?('priority', Progress, :perform_action, progress.id)).to eq(true)
      expect(progress.settings['method']).to eq('swap_images')
    end
  end

  
  describe "protected image use" do
    it "should correctly mark a board as protected" do
      token_user
      post :create, params: {"board":
        {"name": "lptest","key": nil,"description": nil,"created": nil,"updated": nil,"user_name": nil,"locale": "en_US","full_set_revision": nil,"current_revision": nil,"for_user_id": "self","parent_board_id": nil,"parent_board_key": nil,"link": nil,"image_url": nil,"grid": {"rows": 2,"columns": 4},"license": {"type": "private"},"copies": nil,"word_suggestions": false,"public": true,"brand_new": false,"protected": false,"non_author_uses": nil,"downstream_boards": nil,"immediately_upstream_boards": nil,"unlinked_buttons": nil,"forks": nil,"total_buttons": nil,"sharing_key": nil,"starred": false,"stars": nil,"non_author_starred": false,"retrieved": nil,"images": []}
      }
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['name']).to eq('lptest')
      expect(json['board']['public']).to eq(true)
      b = Board.find_by_path(json['board']['id'])
      expect(b).to_not eq(nil)
      Worker.process_queues

      bi1 = ButtonImage.process_new({"url": "http://localhost:3000/api/v1/users/1_1/protected_image/lessonpix/30983","content_type": nil,"width": nil,"height": nil,"pending": false,"avatar": false,"badge": false,"protected": true,"suggestion": "cat","external_id": nil,"search_term": nil,"license": {"type": "private","source_url": "https://lessonpix.com/pictures/30983/cat","author_name": "LessonPix","author_url": "https://lessonpix.com","uneditable": true},"file": false,"retrieved": nil}, {:user => @user, :remote_upload_possible => true})
      expect(bi1.protected?).to eq(true)
      bi2 = ButtonImage.create(:settings => {'protected' => true})
      bi3 = ButtonImage.create(:settings => {'protected' => false})
      Worker.process_queues
      put :update, params: {:id => b.global_id, "board":{"name": "lptest","key": "example/lptest_2","description": nil,"created": "2017-02-24T20:12:01.000Z","updated": "2017-02-24T20:12:01.000Z","user_name": "example","locale": "en_US","full_set_revision": "0b5d2fa3a4f31f42301f34fa6e288f97","current_revision": "0b5d2fa3a4f31f42301f34fa6e288f97","for_user_id": "self","parent_board_id": nil,"parent_board_key": nil,"link": "http://localhost:3000/example/lptest_2","image_url": "https://opensymbols.s3.amazonaws.com/libraries/arasaac/board_3.png","buttons": [{"label": "cat","image_id": bi1.global_id,"background_color": "rgb(255, 204, 170)","border_color": "rgb(255, 112, 17)","hidden": false,"link_disabled": false,"add_to_vocalization": false,"home_lock": false,"blocking_speech": false,"part_of_speech": "noun","suggested_part_of_speech": "noun","id": 1,"dark_border_color": "rgb(246, 98, 0)","dark_background_color": "rgb(255, 189, 144)","text_color": "rgb(0, 0, 0)"}],"grid": {"rows": 2,"columns": 4,"order": [[1,nil,nil,nil],[nil,nil,nil,nil]]},"license": {"type": "private"},"permissions": {"user_id": "1_1","view": true,"edit": true,"delete": true,"share": true},"copies": 0,"word_suggestions": false,"public": true,"brand_new": false,"protected": false,"non_author_uses": 0,"downstream_boards": 0,"immediately_upstream_boards": 0,"unlinked_buttons": 0,"forks": 0,"total_buttons": 0,"shared_users": [],"sharing_key": nil,"starred": false,"stars": 0,"non_author_starred": false,"retrieved": 1487967122808,"images": []}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['protected']).to eq(true)
      expect(json['board']['public']).to eq(true)

      b.reload
      b.settings['protected']['vocabulary'] = true
      b.save

      put :update, params: {:id => b.global_id, :board => {
        'public' => true,
        'buttons' => [
          {'id' => 1, 'image_id' => bi1.global_id, 'label' => 'a'},
          {'id' => 2, 'image_id' => bi2.global_id, 'label' => 'b'}
        ],
        'grid' => {
          rows: 2,
          columns: 4,
          order: [
            [1, 2, nil, nil],
            [nil, nil, nil, nil]
          ]
        }
      }}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['protected']).to eq(true)
      expect(json['board']['public']).to eq(false)

      b.reload
      b.settings['protected'].delete('vocabulary')
      b.save

      put :update, params: {:id => b.global_id, :board => {
        'public' => true,
        'buttons' => [
          {'id' => 1, 'image_id' => bi3.global_id, 'label' => 'a'}
        ],
        'grid' => {
          rows: 2,
          columns: 4,
          order: [
            [1, nil, nil, nil],
            [nil, nil, nil, nil]
          ]
        }
      }}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['board']['protected']).to eq(false)
      expect(json['board']['public']).to eq(true)
    end
  end

  describe "tag" do
    it "should require an api token" do
      post :tag, params: {board_id: 'asdf/asdf'}
      assert_missing_token
    end

    it "should require a valid board" do
      token_user
      post :tag, params: {board_id: 'asdf/asdf'}
      assert_not_found('asdf/asdf')
    end

    it "should require board authorization" do
      token_user
      u = User.create
      b = Board.create(user: u)
      post :tag, params: {board_id: b.global_id}
      assert_unauthorized
    end
    
    it "should not generate a blank tag" do
      token_user
      b = Board.create(user: @user)
      post :tag, params: {board_id: b.global_id, tag: ''}
      json = assert_success_json
      expect(json['tagged']).to eq(false)
      expect(json['board_tags']).to eq(nil)
    end

    it "should generate a tag" do
      token_user
      b = Board.create(user: @user)
      post :tag, params: {board_id: b.global_id, tag: 'bacon'}
      json = assert_success_json
      expect(json['tagged']).to eq(true)
      expect(json['board_tags']).to eq(['bacon'])
      expect(json['board_tag_map']).to eq({'bacon' => [b.global_id]})
      expect(@user.reload.user_extra.settings['board_tags']['bacon']).to eq([b.global_id])
    end

    it "should tag downstream boards as well if specified" do
      token_user
      b = Board.create(user: @user)
      b2 = Board.create(user: @user)
      b3 = Board.create(user: @user)
      b4 = Board.create(user: @user)
      b5 = Board.create(user: @user)
      b6 = Board.create(user: @user)
      b.settings['downstream_board_ids'] = [b2.global_id, b3.global_id, b5.global_id, b6.global_id]
      b.save
      post :tag, params: {board_id: b.global_id, tag: 'bacon', downstream: true}
      json = assert_success_json
      expect(json['tagged']).to eq(true)
      expect(json['board_tags']).to eq(['bacon'])
      expect(@user.reload.user_extra.settings['board_tags']['bacon']).to eq([b.global_id, b2.global_id, b3.global_id, b5.global_id, b6.global_id])
    end

    it "should remove a tag" do
      token_user
      b = Board.create(user: @user)
      post :tag, params: {board_id: b.global_id, tag: 'bacon', remove: true}
      json = assert_success_json
      expect(json['tagged']).to eq(true)
      expect(json['board_tags']).to eq([])

      post :tag, params: {board_id: b.global_id, tag: 'bacon'}
      json = assert_success_json
      expect(json['tagged']).to eq(true)
      expect(json['board_tags']).to eq(['bacon'])
      expect(json['board_tag_map']).to eq({'bacon' => [b.global_id]})
      expect(@user.reload.user_extra.settings['board_tags']['bacon']).to eq([b.global_id])

      post :tag, params: {board_id: b.global_id, tag: 'bacon', remove: true}
      json = assert_success_json
      expect(json['tagged']).to eq(true)
      expect(json['board_tags']).to eq(['bacon'])
      expect(json['board_tag_map']).to eq({'bacon' => []})
      expect(@user.reload.user_extra.settings['board_tags']['bacon']).to eq([])
    end

    it "should return a list of tags on success" do
      token_user
      b = Board.create(user: @user)
      e = UserExtra.create(user: @user)
      e.settings['board_tags'] = {'chocolate' => ['a', 'b'], 'alt' => ['cc']}
      e.save
      post :tag, params: {board_id: b.global_id, tag: 'bacon'}
      json = assert_success_json
      expect(json['tagged']).to eq(true)
      expect(json['board_tags']).to eq(['alt', 'bacon', 'chocolate'])
    end
  end

  describe "rollback" do
    it "should require a valid token" do
      post 'rollback', params: {:board_id => '1_123'}
      assert_missing_token
    end

    it "should require a valid board" do
      token_user
      post 'rollback', params: {board_id: '1_123'}
      assert_not_found('1_123')
    end

    it "should allow a valid deleted board" do
      token_user
      b = Board.create(user: @user)
      id = b.global_id
      b.destroy
      post 'rollback', params: {board_id: id}
      assert_error('invalid date')
    end

    it "should require a valid date" do
      token_user
      b = Board.create(user: @user)
      post 'rollback', params: {board_id: b.global_id, date: 'abcdefg'}
      assert_error('invalid date')
    end

    it "should require a valid date" do
      token_user
      b = Board.create(user: @user)
      post 'rollback', params: {board_id: b.global_id, date: '2000-01-01'}
      assert_error('only 6 months history allowed')
    end

    it "should require permission to restore a deleted board" do
      token_user
      u = User.create
      b = Board.create(user: u)
      id = b.global_id
      b.destroy
      post 'rollback', params: {board_id: id, date: Date.today.iso8601}
      assert_unauthorized
    end

    it "should require permission to rollback a board" do
      token_user
      u = User.create
      b = Board.create(user: u)
      id = b.global_id
      post 'rollback', params: {board_id: id, date: Date.today.iso8601}
      assert_unauthorized
    end

    with_versioning do
      it "should roll back for an active board" do
        token_user
        PaperTrail.request.whodunnit = "user:#{@user.global_id}"
        b = Board.create(:user => @user, :settings => {'buttons' => [{'id' => 1}, {'id' => 2}]})
        key = b.key

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 1
        vs.update_all(:created_at => 5.seconds.ago)
        
        b.settings['buttons'] = [{'id' => 3}]
        b.save

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 2

        b.settings['buttons'] = [{'id' => 5}]
        b.save

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 3

        get :history, params: {:board_id => key}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['boardversion']).not_to eq(nil)
        expect(json['boardversion'].length).to be >= 3
        expect(json['boardversion'][0]['action']).to eq('updated')
        expect(json['boardversion'][1]['action']).to eq('updated')
        created = json['boardversion'].find { |v| v['action'] == 'created' }
        expect(created).to_not eq(nil)
        expect(json['boardversion'][1]['modifier']['user_name']).to eq(@user.user_name)
        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 3
        dt = 6.weeks.ago
        first_update_v = vs.find { |v| (loaded = Board.load_version(v) rescue nil) && loaded.settings['buttons'] == [{'id' => 3}] }
        first_update_v ||= vs[1]
        PaperTrail::Version.where(id: vs[0].id).update_all(created_at: 1.week.ago)
        PaperTrail::Version.where(id: first_update_v.id).update_all(created_at: dt)
        post 'rollback', params: {board_id: b.global_id, date: 2.weeks.ago.to_date.iso8601}
        json = assert_success_json
        expect(json).to eq({'board_id' => b.global_id, 'key' => b.key, 'restored' => false, 'reverted' => dt.iso8601})
        expect(b.reload.settings['buttons']).to eq([{'id' => 3}])
      end

      it "should roll back for an active board" do
        token_user
        PaperTrail.request.whodunnit = "user:#{@user.global_id}"
        b = Board.create(:user => @user, :settings => {'buttons' => [{'id' => 1}, {'id' => 2}]})
        key = b.key

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 1
        vs.update_all(:created_at => 5.seconds.ago)
        
        b.settings['buttons'] = [{'id' => 3}]
        b.save

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 2

        b.settings['buttons'] = [{'id' => 5}]
        b.save

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 3

        get :history, params: {:board_id => key}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['boardversion']).not_to eq(nil)
        expect(json['boardversion'].length).to be >= 3
        expect(json['boardversion'][0]['action']).to eq('updated')
        expect(json['boardversion'][1]['action']).to eq('updated')
        created = json['boardversion'].find { |v| v['action'] == 'created' }
        expect(created).to_not eq(nil)
        expect(json['boardversion'][1]['modifier']['user_name']).to eq(@user.user_name)
        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 3
        dt = 6.weeks.ago
        first_update_v = vs.find { |v| (loaded = Board.load_version(v) rescue nil) && loaded.settings['buttons'] == [{'id' => 3}] }
        first_update_v ||= vs[1]
        PaperTrail::Version.where(id: vs[0].id).update_all(created_at: 1.week.ago)
        PaperTrail::Version.where(id: first_update_v.id).update_all(created_at: dt)
        post 'rollback', params: {board_id: b.global_id, date: 2.weeks.ago.to_date.iso8601}
        json = assert_success_json
        expect(json).to eq({'board_id' => b.global_id, 'key' => b.key, 'restored' => false, 'reverted' => dt.iso8601})
        expect(b.reload.settings['buttons']).to eq([{'id' => 3}])
      end

      it "should roll back for a deleted board" do
        token_user
        PaperTrail.request.whodunnit = "user:#{@user.global_id}"
        b = Board.create(:user => @user, :settings => {'buttons' => [{'id' => 1}, {'id' => 2}]})
        key = b.key

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 1
        vs.update_all(:created_at => 5.seconds.ago)
        
        b.settings['buttons'] = [{'id' => 3}]
        b.save

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 2

        b.destroy

        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 3

        get :history, params: {:board_id => key}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['boardversion']).not_to eq(nil)
        expect(json['boardversion'].length).to be >= 3
        expect(json['boardversion'][0]['action']).to eq('deleted')
        expect(json['boardversion'][1]['action']).to eq('updated')
        created = json['boardversion'].find { |v| v['action'] == 'created' }
        expect(created).to_not eq(nil)
        expect(json['boardversion'][1]['modifier']['user_name']).to eq(@user.user_name)
        vs = b.versions.where('whodunnit IS NOT NULL')
        expect(vs.length).to be >= 3
        dt = 6.weeks.ago
        first_update_v = vs.find { |v| (loaded = Board.load_version(v) rescue nil) && loaded.settings['buttons'] == [{'id' => 3}] }
        first_update_v ||= vs[1]
        PaperTrail::Version.where(id: vs[0].id).update_all(created_at: 1.week.ago)
        PaperTrail::Version.where(id: first_update_v.id).update_all(created_at: dt)
        post 'rollback', params: {board_id: b.global_id, date: 2.weeks.ago.to_date.iso8601}
        json = assert_success_json
        expect(json).to eq({'board_id' => b.global_id, 'key' => b.key, 'restored' => true, 'reverted' => dt.iso8601})
        expect(Board.find_by_global_id(b.global_id).settings['buttons']).to eq([{'id' => 3}])
      end

    end
  end
  
  describe "slice_locales" do
    it "should require an api token" do
      post 'slice_locales', params: {board_id: '1_1234'}
      assert_missing_token
    end

    it "should require a valid board" do
      token_user
      post 'slice_locales', params: {board_id: '1_1234'}
      assert_not_found('1_1234')
    end

    it "should require authorization" do
      token_user
      u = User.create
      b = Board.create(user: u)
      post 'slice_locales', params: {board_id: b.global_id}
      assert_unauthorized
    end

    it "should schedule a slice with the correct parameters" do
      token_user
      b = Board.create(user: @user)
      post 'slice_locales', params: {board_id: b.global_id, 'ids_to_update' => ['a', 'b']}
      json = assert_success_json
      expect(json['progress']).to_not eq(nil)
      p = Progress.find_by_path(json['progress']['id'])
      expect(p.settings['class']).to eq('Board')
      expect(p.settings['method']).to eq('slice_locales')
      expect(p.settings['id']).to eq(b.id)
      expect(p.settings['arguments']).to eq([nil, ['a', 'b'], @user.global_id])
    end

    it "should return a progress record" do
      token_user
      b = Board.create(user: @user)
      post 'slice_locales', params: {board_id: b.global_id, 'ids_to_update' => ['a', 'b']}
      json = assert_success_json
      expect(json['progress']).to_not eq(nil)
      p = Progress.find_by_path(json['progress']['id'])
      expect(p.settings['class']).to eq('Board')
      expect(p.settings['method']).to eq('slice_locales')
      expect(p.settings['id']).to eq(b.id)
      expect(p.settings['arguments']).to eq([nil, ['a', 'b'], @user.global_id])
    end
  end

  # Lite serialization for #tree and #bulk (RCA 2026-05-24, issue #286).
  # These endpoints fan out as_json across up to MAX_TREE / MAX_BULK boards
  # to warm the client prefetch cache. The full as_json path issues several
  # unindexed per-board lookups (parent_board x2, find_copies_by, shared_users,
  # per-image ButtonImage), which turned #tree into a Rack::Timeout source once
  # PR #281 started firing it at every login. The :as_lite arg drops that
  # enrichment so query count is O(1) in descendant count.

  # Counts non-schema, non-transaction SQL queries fired while the block runs.
  # Returned as an array so failures can print the offending statements.
  def count_board_sql
    queries = []
    sub = ActiveSupport::Notifications.subscribe('sql.active_record') do |_name, _start, _finish, _id, payload|
      sql = payload[:sql].to_s
      label = payload[:name].to_s
      next if label == 'SCHEMA' || label == 'TRANSACTION'
      next if payload[:cached]
      next if sql =~ /\A\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)/i
      queries << sql
    end
    yield
    queries
  ensure
    ActiveSupport::Notifications.unsubscribe(sub) if sub
  end

  # An owned board carrying one real image button. Image-bearing fixtures
  # matter for the query-count specs: the kept-by-lite images_and_sounds_for
  # call only touches the DB when a board actually has images, so empty grids
  # would hide the surviving per-board cost and make a regression test
  # meaningless.
  def board_with_image(owner)
    board = Board.create(user: owner)
    img = ButtonImage.create(url: "http://example.com/#{SecureRandom.hex(4)}.png")
    board.settings['buttons'] = [{ 'id' => 1, 'label' => 'x', 'image_id' => img.global_id }]
    board.settings['grid'] = { 'rows' => 1, 'columns' => 1, 'order' => [[1]] }
    board.instance_variable_set('@buttons_changed', true)
    board.save
    board.reload
  end

  # An owned board whose buttons reference the given image ids (#1219 preload specs).
  def board_with_image_ids(owner, image_ids)
    board = Board.create(user: owner)
    board.settings['buttons'] = image_ids.each_with_index.map { |id, i| { 'id' => i + 1, 'label' => "b#{i}", 'image_id' => id } }
    board.settings['grid'] = { 'rows' => 1, 'columns' => image_ids.length, 'order' => [image_ids.each_index.map { |i| i + 1 }] }
    board.instance_variable_set('@buttons_changed', true)
    board.save
    board.reload
  end

  # The image ids a lite-serialized board carries: its image_urls keys without the <id>-<library> alternates.
  def own_image_ids(wrapped)
    (wrapped['board']['image_urls'] || {}).keys.reject { |k| k.include?('-') }
  end

  def tree_of(owner, children)
    root = Board.create(user: owner)
    root.settings['downstream_board_ids'] = children.map(&:global_id)
    root.save
    root.reload
  end

  # Builds a root with +count+ owned, image-bearing descendants and wires
  # downstream_board_ids directly (the controller reads it straight from
  # settings; no linking machinery needed).
  def build_owned_tree(owner, count)
    root = Board.create(user: owner)
    children = Array.new(count) { board_with_image(owner) }
    root.settings['downstream_board_ids'] = children.map(&:global_id)
    root.save
    root.reload
    expect(root.settings['downstream_board_ids'].length).to eq(count) # guard: persisted
    [root, children]
  end

  describe "#tree" do
    it "returns the root plus permission-filtered descendants" do
      token_user
      root, children = build_owned_tree(@user, 3)
      get :tree, params: { board_id: root.global_id }
      json = assert_success_json
      expect(json['root']['board']['id']).to eq(root.global_id)
      expect(json['descendants'].map { |d| d['board']['id'] }.sort).to eq(children.map(&:global_id).sort)
    end

    it "returns root only when root_only=1 (skips descendant serialize)" do
      token_user
      root, children = build_owned_tree(@user, 3)
      expect(Board).to_not receive(:find_all_by_global_id)
      get :tree, params: { board_id: root.global_id, root_only: '1' }
      json = assert_success_json
      expect(json['root']['board']['id']).to eq(root.global_id)
      expect(json['descendants']).to eq([])
      expect(children.length).to eq(3) # fixture guard; full tree covered by sibling examples
    end

    it "404s when the board is missing" do
      token_user
      get :tree, params: { board_id: 'no/such-board' }
      assert_error("Record not found", 404)
    end

    it "drops descendants the caller is not allowed to view" do
      token_user
      other = User.create
      root = Board.create(user: @user)
      mine = Board.create(user: @user)
      theirs = Board.create(user: other) # private, not shared with @user
      root.settings['downstream_board_ids'] = [mine.global_id, theirs.global_id]
      root.save
      get :tree, params: { board_id: root.global_id }
      json = assert_success_json
      ids = json['descendants'].map { |d| d['board']['id'] }
      expect(ids).to include(mine.global_id)
      expect(ids).to_not include(theirs.global_id)
    end

    it "caps the descendant list at MAX_TREE" do
      token_user
      root, children = build_owned_tree(@user, 3)
      stub_const("Api::BoardsController::MAX_TREE", 2)
      get :tree, params: { board_id: root.global_id }
      json = assert_success_json
      expect(json['descendants'].length).to eq(2)
      expect(json['descendants'].map { |d| d['board']['id'] }).to eq(children.first(2).map(&:global_id))
    end

    it "omits the heavy per-board enrichment keys (lite serialization)" do
      token_user
      root = Board.create(user: @user)
      child = Board.create(user: @user)
      root.settings['downstream_board_ids'] = [child.global_id]
      root.save
      get :tree, params: { board_id: root.global_id }
      json = assert_success_json
      board = json['descendants'][0]['board']
      # Skipped by :as_lite: parent linkage, copy info, share info.
      expect(board).to_not have_key('parent_board_id')
      expect(board).to_not have_key('parent_board_key')
      expect(board).to_not have_key('copy')
      expect(board).to_not have_key('copies')
      expect(board).to_not have_key('original')
      expect(board).to_not have_key('shared_users')
      # Still present: the core identity the client cache needs.
      expect(board['id']).to eq(child.global_id)
      expect(board['key']).to eq(child.key)
      expect(board).to have_key('permissions')
    end

    it "honors the deploy-free kill-switch to fall back to full serialization" do
      token_user
      root = Board.create(user: @user)
      child = Board.create(user: @user)
      root.settings['downstream_board_ids'] = [child.global_id]
      root.save
      # Stub the Setting rather than writing it: avoids leaking a Redis cache
      # entry into sibling examples (Redis is not rolled back between specs).
      allow(Setting).to receive(:get_cached).and_call_original
      allow(Setting).to receive(:get_cached).with('tree_lite_serialization').and_return('false')
      get :tree, params: { board_id: root.global_id }
      json = assert_success_json
      board = json['descendants'][0]['board']
      # Full as_json path restored: the copy enrichment (skipped by lite) is
      # present again, even when its count is zero.
      expect(board).to have_key('copies')
    end

    it "does not run the per-board enrichment that caused the timeout" do
      # Behavioral guard for remediation #1: lite must skip the unindexed
      # per-board lookups (parent_board, find_copies_by, shared_users) and the
      # per-image ButtonImage.find_by_global_id skin lookup. This is the real
      # regression guard and does not depend on absolute query counts.
      token_user
      root, _children = build_owned_tree(@user, 3)
      expect_any_instance_of(Board).to_not receive(:find_copies_by)
      expect_any_instance_of(Board).to_not receive(:shared_users)
      expect(ButtonImage).to_not receive(:find_by_global_id)
      get :tree, params: { board_id: root.global_id }
      assert_success_json
    end

    # NOTE: lite is NOT O(1). It removes the ~4-queries-per-board fan-out
    # (parent_board x2 + find_copies_by + the delete/admin using_user_names
    # block) but keeps images_and_sounds_for, which still issues ~1 query per
    # image-bearing board (known_button_images). That residual is remediation
    # #3 (request-scoped image cache), tracked separately in issue #286. This
    # spec therefore asserts the per-descendant marginal cost is a small bounded
    # constant, well under the pre-fix path, rather than claiming O(1).
    it "keeps the per-descendant query cost to a small bounded constant" do
      token_user
      small_root, _small = build_owned_tree(@user, 3)
      large_root, _large = build_owned_tree(@user, 18)

      # Warm permission caches (Redis, not counted here) so the measurement
      # reflects steady-state serialization, not cold-cache permission reads.
      get :tree, params: { board_id: small_root.global_id }
      get :tree, params: { board_id: large_root.global_id }

      small_q = count_board_sql { get :tree, params: { board_id: small_root.global_id } }
      large_q = count_board_sql { get :tree, params: { board_id: large_root.global_id } }

      # 15 extra image-bearing descendants. Lite measures ~1 query/board, so
      # a ceiling of 2/board (<= 30) passes lite while the pre-fix ~5/board
      # fan-out (>= 75) blows past it. The previous empty-grid version masked
      # the surviving images_and_sounds_for cost (adversary review, 2026-05-26).
      delta = large_q.length - small_q.length
      expect(delta).to(be <= 30, lambda {
        "tree query count grew by #{delta} for 15 extra descendants " \
        "(small=#{small_q.length}, large=#{large_q.length}); expected <= 30 " \
        "(~2/board ceiling).\nlarge-tree SQL:\n#{large_q.join("\n")}"
      })
    end

    # #1219 (PR #1268): the button images of the whole tree are loaded once (Board.preload_button_images), so the
    # number of button_images queries does not grow with the number of boards. Before, images_and_sounds_for ran
    # ButtonImage.find_all_by_global_id once per image-bearing board: 145 lookups and 312 queries on one 145-board
    # tree, the cause of the Rack::Timeout mode of the issue.
    it "loads the tree's button images in one lookup, however many boards there are" do
      token_user
      small_root, _small = build_owned_tree(@user, 3)
      large_root, _large = build_owned_tree(@user, 18)
      get :tree, params: { board_id: small_root.global_id }
      get :tree, params: { board_id: large_root.global_id }
      image_queries = lambda { |queries| queries.select { |sql| sql =~ /FROM "button_images"/ } }
      user_queries = lambda { |queries| queries.select { |sql| sql =~ /FROM "users"/ } }
      expect(ButtonImage).to_not receive(:find_all_by_global_id)
      small_all = count_board_sql { get :tree, params: { board_id: small_root.global_id } }
      large_all = count_board_sql { get :tree, params: { board_id: large_root.global_id } }
      json = assert_success_json
      small_q = image_queries.call(small_all)
      large_q = image_queries.call(large_all)
      expect(small_q.length).to be >= 1
      expect(large_q.length).to(eq(small_q.length), lambda {
        "button_images queries grew from #{small_q.length} to #{large_q.length} for 15 extra image boards:\n#{large_q.join("\n")}"
      })
      expect(user_queries.call(large_all).length).to eq(user_queries.call(small_all).length)
      # Each board gets its own images, not the tree's, and not none.
      expect(json['descendants'].length).to eq(18)
      json['descendants'].each do |d|
        expect(own_image_ids(d)).to eq(d['board']['buttons'].map { |b| b['image_id'] }.compact)
      end
    end

    # #1219 unit B (PR #1268): descendants come in pages. `offset` indexes the capped id list; a page loads at most
    # TREE_PAGE_IDS ids and stops adding boards once their JSON passes TREE_PAGE_BYTES (always at least one);
    # `next_offset` is present while ids remain. A page can never reach Cloud Run's 32 MiB cap unless one board
    # is that large by itself, whatever the data holds (inline pictures included).
    def walk_tree_pages(root, extra = {})
      pages = []
      offset = 0
      20.times do
        params = { board_id: root.global_id }.merge(extra)
        params[:offset] = offset
        get :tree, params: params
        json = assert_success_json
        pages << json
        offset = json['next_offset']
        break if offset.nil?
      end
      pages
    end

    it "pages descendants by a byte budget and walks the whole set in the list's own order with next_offset" do
      token_user
      root, children = build_owned_tree(@user, 4)
      # The list's order is not the database's: find_all_by_global_id answers in database order, and a page that
      # followed that order with a positional next_offset would skip boards.
      root.settings['downstream_board_ids'] = children.reverse.map(&:global_id)
      root.save
      stub_const("Api::BoardsController::TREE_PAGE_BYTES", 1)
      pages = walk_tree_pages(root)
      expect(pages.map { |p| p['descendants'].length }).to eq([1, 1, 1, 1])
      expect(pages.map { |p| p['next_offset'] }).to eq([1, 2, 3, nil])
      expect(pages.flat_map { |p| p['descendants'].map { |d| d['board']['id'] } }).to eq(children.reverse.map(&:global_id))
      expect(pages[0]['root']['board']['id']).to eq(root.global_id)
      expect(pages[1..].map { |p| p['root'] }.uniq).to eq([nil]) # the root travels with the first page only
    end

    it "ends the page at the chunk where the budget trips, so no id of that chunk is skipped" do
      # A page loads ids in chunks; when the budget trips inside a chunk the page must end there, or the ids after
      # the stop in that chunk would be counted as consumed and never sent.
      token_user
      root, children = build_owned_tree(@user, 5)
      stub_const("Api::BoardsController::TREE_PAGE_CHUNK", 2)
      stub_const("Api::BoardsController::TREE_PAGE_BYTES", 1)
      pages = walk_tree_pages(root)
      expect(pages.flat_map { |p| p['descendants'].map { |d| d['board']['id'] } }).to eq(children.map(&:global_id))
      expect(pages.map { |p| p['next_offset'] }).to eq([1, 2, 3, 4, nil])
      expect(pages[0]['root']['board']['id']).to eq(root.global_id)
      expect(pages[1]['root']).to eq(nil)
    end

    # Nearest folders first: the boards the root's own buttons open come first, in the order a person reads the
    # grid (row by row), then every other descendant in the stored order. The stored list itself is unchanged.
    def root_opening(owner, grid_order, links, stored)
      root = Board.create(user: owner)
      root.settings['buttons'] = links.map { |button_id, board| { 'id' => button_id, 'label' => "f#{button_id}", 'load_board' => { 'id' => board.global_id, 'key' => board.key } } }
      root.settings['grid'] = { 'rows' => grid_order.length, 'columns' => grid_order[0].length, 'order' => grid_order }
      root.save
      root.settings['downstream_board_ids'] = stored.map(&:global_id)
      root.save
      root.reload
    end

    it "lists the root's own folders first, in grid reading order, then the rest in stored order" do
      token_user
      deep1, deep2, near_a, near_b = Array.new(4) { board_with_image(@user) }
      # Grid reads button 2 (near_b) before button 1 (near_a); the stored list has both folders last.
      root = root_opening(@user, [[2, 1]], { 1 => near_a, 2 => near_b }, [deep1, deep2, near_a, near_b])
      stub_const("Api::BoardsController::TREE_PAGE_BYTES", 1)
      pages = walk_tree_pages(root)
      expect(pages.flat_map { |p| p['descendants'].map { |d| d['board']['id'] } }).to eq([near_b, near_a, deep1, deep2].map(&:global_id))
      expect(root.reload.settings['downstream_board_ids']).to eq([deep1, deep2, near_a, near_b].map(&:global_id))
    end

    it "ignores a button that opens a board outside the stored list, and lists a folder opened twice once" do
      token_user
      deep, near, outside = Array.new(3) { board_with_image(@user) }
      root = root_opening(@user, [[1, 2, 3]], { 1 => outside, 2 => near, 3 => near }, [deep, near])
      # One board per page, so a folder listed twice would be sent on two pages (a page only dedupes within itself).
      stub_const("Api::BoardsController::TREE_PAGE_BYTES", 1)
      pages = walk_tree_pages(root)
      expect(pages.flat_map { |p| p['descendants'].map { |d| d['board']['id'] } }).to eq([near, deep].map(&:global_id))
    end

    it "lists the root's own folders first when the root is opened as a shallow clone (suffixed id)" do
      # Board#buttons rewrites each load_board id with the viewer's suffix on a shallow clone, while the stored list
      # keeps the plain ids (Codex review of #1493).
      token_user
      deep, near = Array.new(2) { board_with_image(@user) }
      author = User.create
      root = root_opening(author, [[1]], { 1 => near }, [deep, near])
      root.public = true
      root.save
      get :tree, params: { board_id: "#{root.global_id}-#{@user.global_id}", offset: 0 }
      json = assert_success_json
      expect(json['descendants'].map { |d| d['board']['id'] }).to eq([near, deep].map(&:global_id))
    end

    it "keeps the root's own folders inside the cap when the set is larger than MAX_TREE" do
      token_user
      deep1, deep2, near = Array.new(3) { board_with_image(@user) }
      root = root_opening(@user, [[1]], { 1 => near }, [deep1, deep2, near])
      stub_const("Api::BoardsController::MAX_TREE", 2)
      get :tree, params: { board_id: root.global_id }
      json = assert_success_json
      expect(json['descendants'].map { |d| d['board']['id'] }).to eq([near, deep1].map(&:global_id))
    end

    it "keeps a sub-board the viewer has replaced, under the replacement's own id" do
      token_user
      source = User.create(user_name: 'lingolinq')
      original = Board.process_new({name: 'Shared Folder', public: true}, {user: source, key: 'shared-folder'})
      replacement = board_with_image(@user)
      extra = UserExtra.find_or_create_by(user: @user)
      extra.settings ||= {}
      extra.settings['replaced_boards'] = { original.global_id => replacement.global_id }
      extra.save!
      mine = board_with_image(@user)
      root = tree_of(@user, [mine])
      root.settings['downstream_board_ids'] = ["#{original.global_id}-#{@user.global_id}", mine.global_id]
      root.save
      get :tree, params: { board_id: root.global_id, offset: 0 }
      json = assert_success_json
      # The replacement travels in the replaced id's list position.
      expect(json['descendants'].map { |d| d['board']['id'] }).to eq([replacement.global_id, mine.global_id])
      expect(json).to_not have_key('next_offset')
    end

    it "sends a replacement with the id that produced it, even when the budget stops the page there" do
      token_user
      source = User.create(user_name: 'lingolinq')
      original = Board.process_new({name: 'Shared Folder', public: true}, {user: source, key: 'shared-folder'})
      replacement = board_with_image(@user)
      extra = UserExtra.find_or_create_by(user: @user)
      extra.settings ||= {}
      extra.settings['replaced_boards'] = { original.global_id => replacement.global_id }
      extra.save!
      mine1 = board_with_image(@user)
      mine2 = board_with_image(@user)
      root = tree_of(@user, [mine1])
      root.settings['downstream_board_ids'] = ["#{original.global_id}-#{@user.global_id}", mine1.global_id, mine2.global_id]
      root.save
      stub_const("Api::BoardsController::TREE_PAGE_CHUNK", 2)
      stub_const("Api::BoardsController::TREE_PAGE_BYTES", 1)
      pages = walk_tree_pages(root)
      expect(pages.map { |p| p['descendants'].map { |d| d['board']['id'] } }).to eq([[replacement.global_id], [mine1.global_id], [mine2.global_id]])
    end

    it "sends a board listed twice once per page" do
      token_user
      mine = board_with_image(@user)
      other = board_with_image(@user)
      root = tree_of(@user, [mine])
      root.settings['downstream_board_ids'] = [mine.global_id, other.global_id, mine.global_id]
      root.save
      get :tree, params: { board_id: root.global_id, offset: 0 }
      json = assert_success_json
      expect(json['descendants'].map { |d| d['board']['id'] }).to eq([mine.global_id, other.global_id])
      expect(json).to_not have_key('next_offset')
    end

    it "treats an offset that is not a number as the first page" do
      token_user
      root, children = build_owned_tree(@user, 2)
      get :tree, params: { board_id: root.global_id, offset: ['1'] }
      expect(assert_success_json['descendants'].length).to eq(2)
    end

    it "loads at most TREE_PAGE_IDS ids per page" do
      token_user
      root, children = build_owned_tree(@user, 5)
      stub_const("Api::BoardsController::TREE_PAGE_IDS", 2)
      pages = walk_tree_pages(root)
      expect(pages.map { |p| p['descendants'].length }).to eq([2, 2, 1])
      expect(pages.map { |p| p['next_offset'] }).to eq([2, 4, nil])
      expect(pages.flat_map { |p| p['descendants'].map { |d| d['board']['id'] } }).to eq(children.map(&:global_id))
    end

    it "counts a board the viewer may not see as consumed, so no visible board is skipped or repeated" do
      token_user
      other = User.create
      mine1 = board_with_image(@user)
      theirs = Board.create(user: other)
      mine2 = board_with_image(@user)
      mine3 = board_with_image(@user)
      root = tree_of(@user, [mine1, theirs, mine2, mine3])
      stub_const("Api::BoardsController::TREE_PAGE_IDS", 2)
      pages = walk_tree_pages(root)
      expect(pages.map { |p| p['descendants'].map { |d| d['board']['id'] } }).to eq([[mine1.global_id], [mine2.global_id, mine3.global_id]])
      expect(pages.map { |p| p['next_offset'] }).to eq([2, nil])
    end

    it "advances past a page whose boards are all hidden from the viewer" do
      token_user
      other = User.create
      theirs1 = Board.create(user: other)
      theirs2 = Board.create(user: other)
      mine = board_with_image(@user)
      root = tree_of(@user, [theirs1, theirs2, mine])
      stub_const("Api::BoardsController::TREE_PAGE_IDS", 2)
      pages = walk_tree_pages(root)
      expect(pages.map { |p| p['descendants'].map { |d| d['board']['id'] } }).to eq([[], [mine.global_id]])
      expect(pages.map { |p| p['next_offset'] }).to eq([2, nil])
    end

    it "answers a request without offset (an older app build) in one response stopped at the legacy budget" do
      token_user
      root, children = build_owned_tree(@user, 4)
      get :tree, params: { board_id: root.global_id }
      json = assert_success_json
      expect(json['descendants'].length).to eq(4)
      expect(json).to_not have_key('next_offset')
      stub_const("Api::BoardsController::TREE_LEGACY_BYTES", 1)
      stub_const("Api::BoardsController::TREE_PAGE_BYTES", 1_000_000)
      get :tree, params: { board_id: root.global_id }
      json = assert_success_json
      expect(json['descendants'].length).to eq(1)
      expect(json['descendants'][0]['board']['id']).to eq(children[0].global_id)
      get :tree, params: { board_id: root.global_id, offset: 0 }
      expect(assert_success_json['descendants'].length).to eq(4)
    end

    it "clamps offset to the list" do
      token_user
      root, children = build_owned_tree(@user, 3)
      get :tree, params: { board_id: root.global_id, offset: '-5' }
      expect(assert_success_json['descendants'].length).to eq(3)
      get :tree, params: { board_id: root.global_id, offset: '99999999999999999999' }
      json = assert_success_json
      expect(json['descendants']).to eq([])
      expect(json).to_not have_key('next_offset')
    end

    it "sends every descendant in one page when they fit, with no next_offset, and a root_only answer never pages" do
      token_user
      root, children = build_owned_tree(@user, 18)
      get :tree, params: { board_id: root.global_id, offset: 0 }
      json = assert_success_json
      expect(json['descendants'].length).to eq(children.length)
      expect(json).to_not have_key('next_offset')
      expect(response.body.bytesize).to be < Api::BoardsController::TREE_PAGE_BYTES
      stub_const("Api::BoardsController::TREE_PAGE_BYTES", 1)
      get :tree, params: { board_id: root.global_id, root_only: '1' }
      json = assert_success_json
      expect(json['descendants']).to eq([])
      expect(json).to_not have_key('next_offset')
    end

    it "gives each board only the images its own ids name, by find_all_by_global_id's nonce rule" do
      # A lookup over the whole tree's ids would keep or drop a record by the FIRST id that names it; a board
      # referencing an image with a stale nonce must not get it, and must not take it from a board whose id is right.
      token_user
      img = ButtonImage.create(url: 'http://example.com/shared.png')
      good_id = img.global_id
      stale_id = "#{img.global_id.split('_')[0, 2].join('_')}_notthenonce"
      expect(stale_id).to_not eq(good_id)
      stale_first = board_with_image_ids(@user, [stale_id])
      good = board_with_image_ids(@user, [good_id])
      root = tree_of(@user, [stale_first, good])
      get :tree, params: { board_id: root.global_id }
      json = assert_success_json
      by_key = {}
      json['descendants'].each { |d| by_key[d['board']['key']] = d }
      expect(own_image_ids(by_key[stale_first.key])).to eq([])
      expect(own_image_ids(by_key[good.key])).to eq([good_id])
    end

    it "serializes a protected image shared by two boards exactly as the per-board lookup did, licensed or not" do
      token_user
      protected_url = 'http://localhost:3000/api/v1/users/1_1/protected_image/lessonpix/30983'
      fallback_url = 'https://lessonpix.com/drawings/30983/100x100/30983.png'
      img = ButtonImage.create(url: protected_url, settings: { 'protected' => true, 'protected_source' => 'lessonpix', 'fallback' => { 'url' => fallback_url }, 'license' => { 'type' => 'private', 'source_url' => 'https://lessonpix.com/pictures/30983/cat' } })
      expect(img.protected?).to eq(true)
      a = board_with_image_ids(@user, [img.global_id])
      b = board_with_image_ids(@user, [img.global_id])
      root = tree_of(@user, [a, b])
      descendants = lambda { |preload|
        if preload
          allow(Board).to receive(:preload_button_images).and_call_original
        else
          allow(Board).to receive(:preload_button_images) { |boards, _user| boards }
        end
        get :tree, params: { board_id: root.global_id }
        assert_success_json['descendants']
      }
      # Unlicensed viewer: both boards get the fallback, and the preload changes nothing.
      allow_any_instance_of(User).to receive(:enabled_protected_sources).and_return([])
      with_fb = descendants.call(true)
      without_fb = descendants.call(false)
      expect(with_fb.length).to eq(2)
      expect(with_fb).to eq(without_fb)
      with_fb.each do |d|
        expect(d['board']['has_fallbacks']).to eq(true)
        expect(d['board']['image_urls'][img.global_id]).to eq(fallback_url)
      end
      # Licensed viewer: both boards get the protected image, and the preload changes nothing.
      allow_any_instance_of(User).to receive(:enabled_protected_sources).and_return(['lessonpix'])
      with_lic = descendants.call(true)
      without_lic = descendants.call(false)
      expect(with_lic).to eq(without_lic)
      with_lic.each do |d|
        expect(d['board']['has_fallbacks']).to_not eq(true)
        expect(d['board']['image_urls'][img.global_id]).to start_with(protected_url)
      end
    end
  end

  describe "#bulk" do
    # #1219 (PR #1268): the same one-lookup rule for the bulk prefetch.
    it "loads the requested boards' button images in one lookup, however many boards there are" do
      token_user
      _small_root, small = build_owned_tree(@user, 3)
      _large_root, large = build_owned_tree(@user, 18)
      post :bulk, params: { keys: small.map(&:global_id) }
      post :bulk, params: { keys: large.map(&:global_id) }
      image_queries = lambda { |queries| queries.select { |sql| sql =~ /FROM "button_images"/ } }
      expect(ButtonImage).to_not receive(:find_all_by_global_id)
      small_q = image_queries.call(count_board_sql { post :bulk, params: { keys: small.map(&:global_id) } })
      large_q = image_queries.call(count_board_sql { post :bulk, params: { keys: large.map(&:global_id) } })
      json = assert_success_json
      expect(small_q.length).to be >= 1
      expect(large_q.length).to(eq(small_q.length), lambda {
        "button_images queries grew from #{small_q.length} to #{large_q.length} for 15 extra image boards:\n#{large_q.join("\n")}"
      })
      expect(json['boards'].length).to eq(18)
      json['boards'].each do |d|
        expect(own_image_ids(d)).to eq(d['board']['buttons'].map { |b| b['image_id'] }.compact)
      end
    end

    it "returns the requested boards, permission-filtered" do
      token_user
      other = User.create
      mine_a = Board.create(user: @user)
      mine_b = Board.create(user: @user)
      theirs = Board.create(user: other)
      post :bulk, params: { keys: [mine_a.global_id, theirs.global_id, mine_b.global_id] }
      json = assert_success_json
      ids = json['boards'].map { |b| b['board']['id'] }
      expect(ids).to match_array([mine_a.global_id, mine_b.global_id])
      expect(ids).to_not include(theirs.global_id)
    end

    it "returns an empty list when no keys are given" do
      token_user
      post :bulk, params: { keys: [] }
      json = assert_success_json
      expect(json['boards']).to eq([])
    end

    it "caps the request at MAX_BULK keys" do
      token_user
      boards = Array.new(3) { Board.create(user: @user) }
      stub_const("Api::BoardsController::MAX_BULK", 2)
      post :bulk, params: { keys: boards.map(&:global_id) }
      json = assert_success_json
      expect(json['boards'].length).to eq(2)
    end

    it "uses the same lite serialization (no per-board copy/share enrichment)" do
      token_user
      board = Board.create(user: @user)
      post :bulk, params: { keys: [board.global_id] }
      json = assert_success_json
      b = json['boards'][0]['board']
      expect(b).to_not have_key('copies')
      expect(b).to_not have_key('shared_users')
      expect(b['id']).to eq(board.global_id)
    end

    it "does not run the per-board enrichment that caused the timeout" do
      token_user
      board = board_with_image(@user)
      expect_any_instance_of(Board).to_not receive(:find_copies_by)
      expect_any_instance_of(Board).to_not receive(:shared_users)
      expect(ButtonImage).to_not receive(:find_by_global_id)
      post :bulk, params: { keys: [board.global_id] }
      assert_success_json
    end

    # NOTE: #bulk is inherently O(n) in keys: it resolves each key with its own
    # Board.find_by_path, and lite still pays ~1 image query per image-bearing
    # board (images_and_sounds_for, remediation #3). The guarantee under test is
    # that as_json adds no heavy per-board fan-out on top of the unavoidable
    # per-key lookup. The behavioral guard above is the precise check; this one
    # bounds the marginal cost (~2/board) so a regression to the full path
    # (~5/board on top of lookups) fails.
    it "keeps the per-key query cost to a small bounded constant" do
      token_user
      small = Array.new(3) { board_with_image(@user) }
      large = Array.new(18) { board_with_image(@user) }

      post :bulk, params: { keys: small.map(&:global_id) }
      post :bulk, params: { keys: large.map(&:global_id) }

      small_q = count_board_sql { post :bulk, params: { keys: small.map(&:global_id) } }
      large_q = count_board_sql { post :bulk, params: { keys: large.map(&:global_id) } }

      delta = large_q.length - small_q.length
      expect(delta).to(be <= 45, lambda {
        "bulk query count grew by #{delta} for 15 extra keys " \
        "(small=#{small_q.length}, large=#{large_q.length}); expected <= 45 " \
        "(~3/key: one find_by_path + one image query + slack).\n" \
        "large SQL:\n#{large_q.join("\n")}"
      })
    end
  end
end
