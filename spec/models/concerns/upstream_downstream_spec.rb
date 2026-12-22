require 'spec_helper'

describe UpstreamDownstream, :type => :model do
  describe "immediately_downstream_board_ids" do
    it "should always keep this exactly in sync with data from buttons list" do
      u = User.create
      b = Board.create(:user => u)
      b.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => '123'}},
        {'id' => 2, 'load_board' => {'id' => '234'}}
      ]
      b.save
      expect(b.settings['immediately_downstream_board_ids']).to eq(['123', '234'])
      
      b.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => '234'}},
        {'id' => 2, 'load_board' => {'id' => '345'}},
        {'id' => 3, 'load_board' => {'id' => '456'}}
      ]
      b.save
      expect(b.settings['immediately_downstream_board_ids']).to eq(['234', '345', '456'])

      b.settings['buttons'] = []
      b.save
      expect(b.settings['immediately_downstream_board_ids']).to eq([])
    end
  end
  
  describe "downstream_board_ids" do
    it "should generate the correct list of downstream boards" do
      u = User.create
      b = Board.create(:user => u)
      b2 = Board.create(:user => u)
      b3 = Board.create(:user => u)
      b2.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b3.global_id}}
      ]
      b2.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', nil, nil]]
      }
      b2.save
      Worker.flush_queues
      b.save
      b.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id}}
      ]
      b.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', nil, nil]]
      }
      b.save
      expect(RemoteAction.where(action: 'track_downstream_with_visited', path: b.global_id).count).to eq(1)
      RemoteAction.process_all      
      Worker.process_queues
      expect(b.reload.settings['downstream_board_ids']).to eq([b2.global_id, b3.global_id])
    end
    
    it "should not track downstream boards unless there was a change or it is called manually" do
      u = User.create
      b = Board.create(:user => u)
      expect(RemoteAction.where(action: 'track_downstream_with_visited', path: b.global_id).count).to eq(1)
      RemoteAction.process_all
      Worker.process_queues
      b.save
      expect(RemoteAction.where(action: 'track_downstream_with_visited', path: b.global_id).count).to eq(0)
      expect(Worker.scheduled?(Board, 'perform_action', {'id' => b.id, 'method' => 'track_downstream_boards!', 'arguments' => [[], nil, Time.now.to_i]})).to eq(false)
      b.settings['name'] = "Cool Board"
      b.save
      expect(RemoteAction.where(action: 'track_downstream_with_visited', path: b.global_id).count).to eq(0)
      expect(Worker.scheduled?(Board, 'perform_action', {'id' => b.id, 'method' => 'track_downstream_boards!', 'arguments' => [[], nil, Time.now.to_i]})).to eq(false)
      b.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => '123'}},
        {'id' => 2, 'load_board' => {'id' => '234'}}
      ]
      b.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', '3']]
      }
      b.instance_variable_set('@buttons_changed', true)
      b.save
      expect(RemoteAction.where(action: 'track_downstream_with_visited', path: b.global_id).count).to eq(1)
      RemoteAction.delete_all
      Worker.flush_queues
      b.save
      expect(RemoteAction.where(action: 'track_downstream_with_visited', path: b.global_id).count).to eq(0)
      expect(Worker.scheduled?(Board, 'perform_action', {'id' => b.id, 'method' => 'track_downstream_boards!', 'arguments' => [[], nil, Time.now.to_i]})).to eq(false)
      b.settings['buttons'] = [
        {'id' => 1},
        {'id' => 2, 'load_board' => {'id' => '234'}},
        {'id' => 3, 'load_board' => {'id' => '123'}}
      ]
      b.save
      expect(RemoteAction.where(action: 'track_downstream_with_visited', path: b.global_id).count).to eq(0)
      expect(Worker.scheduled?(Board, 'perform_action', {'id' => b.id, 'method' => 'track_downstream_boards!', 'arguments' => [[], nil, Time.now.to_i]})).to eq(false)
    end

    it "should not record downstream_board_ids for buttons that aren't part of the grid" do
      u = User.create
      b1 = Board.create(:user => u)
      b2 = Board.create(:user => u)
      b3 = Board.create(:user => u)
      b1.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id}},
        {'id' => 5, 'load_board' => {'id' => b3.global_id}}
      ]
      b1.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b1.save
      Worker.process_queues
      expect(b1.reload.settings['immediately_downstream_board_ids']).to include(b2.global_id)
      expect(b2.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b1.reload.downstream_board_ids).to include(b2.global_id)
    end
    
    it "should not run through tracking if the board has been tracked since the tracking was scheduled" do
      u = User.create
      b1 = Board.create(:user => u)
      b2 = Board.create(:user => u)
      Worker.process_queues

      b1.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id, 'key' => b2.key}},
        {'id' => 2, 'load_board' => {'id' => '234'}}
      ]
      b1.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b1.instance_variable_set('@buttons_changed', true)
      b1.save
      Worker.process_queues
      expect(b2.reload.settings['immediately_upstream_board_ids']).to eq([b1.global_id])
      
      b1.settings['last_tracked'] = Time.now.to_i - 100
      b1.save
      b2.complete_stream_checks([], Time.now.to_i - 200)
      expect(Worker.scheduled?(Board, 'perform_action', {'id' => b1.id, 'method' => 'track_downstream_boards!', 'arguments' => [[], nil, Time.now.to_i]})).to eq(false)
      expect(RemoteAction.where(action: 'track_downstream_with_visited', path: b1.global_id).count).to eq(0)
      expect(RemoteAction.where(action: 'schedule_update_available_boards', path: b1.global_id).count).to eq(1)
      b2.complete_stream_checks([], Time.now.to_i)
      expect(RemoteAction.where(action: 'track_downstream_with_visited', path: b1.global_id).count).to eq(1)
    end
    
    it "should push correct list up through all affected boards when there is a change" do
      u = User.create
      b1 = Board.create(:user => u)
      b2 = Board.create(:user => u)
      b3 = Board.create(:user => u)
      b1.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id}}
      ]
      b1.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b1.save
      RemoteAction.process_all
      Worker.process_queues
      Worker.process_queues
      b1.reload.track_downstream_boards!
      expect(b3.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b2.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id].sort)
      b2.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b3.global_id}}
      ]
      b2.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b2.save
      RemoteAction.process_all
      Worker.process_queues
      Worker.process_queues
      b1.reload.track_downstream_boards!
      b2.reload.track_downstream_boards!
      expect(b3.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b2.reload.downstream_board_ids.sort).to eq([b3.global_id].sort)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id, b3.global_id].sort)
      b3.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b1.global_id}}
      ]
      b3.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b3.save
      Worker.process_queues
      Worker.process_queues
      Worker.process_queues
      expect(b3.reload.downstream_board_ids.sort).to eq([b1.global_id, b2.global_id].sort)
      expect(b2.reload.downstream_board_ids.sort).to eq([b3.global_id, b1.global_id].sort)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id, b3.global_id].sort)
    end
    
    it "should not get stuck in a job scheduling loop when tracking streams" do
      expect(Worker.queues_empty?).to eq(true)
      u = User.create
      b1 = Board.create(:user => u)
      b2 = Board.create(:user => u)
      b3 = Board.create(:user => u)
      b1.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id}}
      ]
      b1.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b1.save
      Worker.process_queues
      Worker.process_queues
      Worker.process_queues
      Worker.process_queues
      expect(Worker.queues_empty?).to eq(true)
      expect(b3.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b2.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id].sort)
      b2.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b3.global_id}}
      ]
      b2.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b2.save
      Worker.process_queues
      Worker.process_queues
      Worker.process_queues
      Worker.process_queues
      expect(Worker.queues_empty?).to eq(true)
      expect(b3.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b2.reload.downstream_board_ids.sort).to eq([b3.global_id].sort)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id, b3.global_id].sort)
      b3.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b1.global_id}}
      ]
      b3.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b3.save
      Worker.process_queues
      Worker.process_queues
      Worker.process_queues
      Worker.process_queues
      Worker.process_queues
      Worker.process_queues
      expect(Worker.queues_empty?).to eq(true)
      expect(b3.reload.downstream_board_ids.sort).to eq([b1.global_id, b2.global_id].sort)
      expect(b2.reload.downstream_board_ids.sort).to eq([b3.global_id, b1.global_id].sort)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id, b3.global_id].sort)
    end
    
    it "should update button counts" do
      u = User.create
      b1 = Board.create(:user => u)
      b2 = Board.create(:user => u)
      b3 = Board.create(:user => u)
      b1.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id}},
        {'id' => 2}
      ]
      b1.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b1.save
      RemoteAction.process_all
      Worker.process_queues
      expect(b3.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b3.settings['total_buttons']).to eq(0)
      expect(b3.settings['unlinked_buttons']).to eq(0)
      expect(b2.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b2.settings['total_buttons']).to eq(0)
      expect(b2.settings['unlinked_buttons']).to eq(0)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id].sort)
      expect(b1.settings['total_buttons']).to eq(2)
      expect(b1.settings['unlinked_buttons']).to eq(1)
      b2.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b3.global_id}},
        {'id' => 2},
        {'id' => 3}
      ]
      b2.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', '3']]
      }
      b2.save
      b2.reload.track_downstream_boards!
      RemoteAction.process_all
      20.times { Worker.process_queues; break if Worker.queues_empty? }
      # Synchronous track ensures downstream_board_ids are fully propagated (avoids CI timing/queue-pressure flakiness)
      b1.reload.track_downstream_boards!
      b2.reload.track_downstream_boards!
      b3.reload.track_downstream_boards!
      expect(b3.reload.downstream_board_ids.sort).to eq([].sort)
      expect(b3.settings['total_buttons']).to eq(0)
      expect(b3.settings['unlinked_buttons']).to eq(0)
      expect(b2.reload.downstream_board_ids.sort).to eq([b3.global_id].sort)
      expect(b2.settings['total_buttons']).to eq(3)
      expect(b2.settings['unlinked_buttons']).to eq(2)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id, b3.global_id].sort)
      expect(b1.settings['total_buttons']).to eq(5)
      expect(b1.settings['unlinked_buttons']).to eq(3)
      b3.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b1.global_id}},
        {'id' => 6}
      ]
      b3.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', '6']]
      }
      b3.save
      RemoteAction.process_all
      20.times { Worker.process_queues; break if Worker.queues_empty? }
      expect(Worker.queues_empty?).to eq(true)
      # Synchronous track ensures downstream_board_ids are fully propagated (avoids CI timing/queue-pressure flakiness)
      b1.reload.track_downstream_boards!
      b2.reload.track_downstream_boards!
      b3.reload.track_downstream_boards!
      expect(b3.reload.downstream_board_ids.sort).to eq([b1.global_id, b2.global_id].sort)
      expect(b3.settings['total_buttons']).to eq(7)
      expect(b3.settings['unlinked_buttons']).to eq(4)
      expect(b2.reload.downstream_board_ids.sort).to eq([b3.global_id, b1.global_id].sort)
      expect(b2.settings['total_buttons']).to eq(7)
      expect(b2.settings['unlinked_buttons']).to eq(4)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id, b3.global_id].sort)
      expect(b1.settings['total_buttons']).to eq(7)
      expect(b1.settings['unlinked_buttons']).to eq(4)

      b3.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b1.global_id}},
        {'id' => 4},
        {'id' => 5}
      ]
      b3.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '4', '5']]
      }
      b3.instance_variable_set('@buttons_changed', true)
      b3.instance_variable_set('@button_links_changed', true)
      b3.save
      RemoteAction.process_all
      20.times { Worker.process_queues; break if Worker.queues_empty? }
      expect(Worker.queues_empty?).to eq(true)
      # Synchronous track ensures downstream_board_ids are fully propagated (avoids CI timing/queue-pressure flakiness)
      b1.reload.track_downstream_boards!
      b2.reload.track_downstream_boards!
      b3.reload.track_downstream_boards!
      expect(b3.reload.downstream_board_ids.sort).to eq([b1.global_id, b2.global_id].sort)
      expect(b3.settings['total_buttons']).to eq(8)
      expect(b3.settings['unlinked_buttons']).to eq(5)
      expect(b2.reload.downstream_board_ids.sort).to eq([b3.global_id, b1.global_id].sort)
      expect(b2.settings['total_buttons']).to eq(8)
      expect(b2.settings['unlinked_buttons']).to eq(5)
      expect(b1.reload.downstream_board_ids.sort).to eq([b2.global_id, b3.global_id].sort)
      expect(b1.settings['total_buttons']).to eq(8)
      expect(b1.settings['unlinked_buttons']).to eq(5)
    end
  end

  describe "immediately_upstream_board_ids" do
    it "should ping downstream only when list changes" do
      u = User.create
      b1 = Board.create(:user => u)
      b2 = Board.create(:user => u)
      
      b1.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id}}
      ]
      b1.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b1.save

      allow(Board).to receive(:find_all_by_global_id).with([b2.global_id]).and_return([b2]).at_least(1).times
      allow(Board).to receive(:find_all_by_global_id).with(['self']).and_return([]).at_least(1).times
      allow(Board).to receive(:find_all_by_global_id).with([]).and_return([]).at_least(1).times
      expect(b2).to receive(:add_upstream_board_id!).with(b1.global_id).at_least(1).times
      Worker.process_queues      

      b1.save
      expect(b2).not_to receive(:add_upstream_board_id!).with(b1.global_id)
      Worker.process_queues      
    end
    
    it "should update any_upstream attribute" do
      u = User.create
      b1 = Board.create(:user => u)
      b2 = Board.create(:user => u)
      
      b1.settings['buttons'] = [
        {'id' => 1, 'load_board' => {'id' => b2.global_id}}
      ]
      b1.settings['grid'] = {
        'rows' => 1, 'columns' => 3,
        'order' => [['1', '2', nil]]
      }
      b1.save
      Worker.process_queues

      b1.save
      Worker.process_queues
      b2.reload
      expect(b2.any_upstream).to eq(true)
    end
    
    it "should remove itself from immediately downstream boards when a button link is removed" 
  end

  describe "save_subtly" do
    it "should restore PaperTrail.enabled if save raises" do
      u = User.create
      b = Board.create(:user => u)
      expect(PaperTrail.enabled?).to eq(true)
      allow(b).to receive(:save).and_raise(RuntimeError, 'save failed')
      expect { b.save_subtly }.to raise_error(RuntimeError, 'save failed')
      expect(PaperTrail.enabled?).to eq(true)
      expect(b.instance_variable_get('@skip_post_process')).to eq(false)
    end
  end

  # The users row moved by expire_deep_shared_lists! (an UPDATE, so a Postgres row lock) must not be
  # written inside the transaction that saves the board. A star save of a new user's starter copy
  # builds the button set inline (board.rb post_process) and tracks every downstream board in that one
  # transaction, so the author's row stayed locked for minutes and every write to it timed out.
  # These run inside the spec's fixture transaction: it is opened non-joinable, so a nested
  # Board.transaction(requires_new: true) is the outermost joinable one and runs its after-commit
  # work when it is released.
  describe "save_tracked_downstream and the users row" do
    def tracked_board_with_new_downstream
      author = User.create
      b = Board.create(:user => author)
      b2 = Board.create(:user => author)
      Worker.flush_queues
      User.where(id: author.id).update_all(boards_updated_at: 1.hour.ago)
      b.reload
      b.settings['downstream_board_ids'] = [b2.global_id]
      [author, b]
    end

    # Statements that write or lock a users row.
    def users_lock_sql(log)
      log.select{|sql| sql =~ /\A\s*(UPDATE|DELETE FROM|INSERT INTO)\s+"users"/i || (sql =~ /FROM "users"/i && sql =~ /FOR (UPDATE|SHARE|NO KEY UPDATE|KEY SHARE)/i) }
    end

    def sql_during
      log = []
      sub = ActiveSupport::Notifications.subscribe('sql.active_record') {|*, payload| log << payload[:sql] }
      yield log
    ensure
      ActiveSupport::Notifications.unsubscribe(sub)
    end

    it "moves the author's boards_updated_at only after the board save commits" do
      author, b = tracked_board_with_new_downstream
      before_stamp = User.find(author.id).boards_updated_at
      inside = nil
      sql_during do |log|
        Board.transaction(requires_new: true) do
          expect(b.save_tracked_downstream).to eq(true)
          inside = users_lock_sql(log)
        end
      end
      expect(inside).to eq([])
      expect(User.find(author.id).boards_updated_at).to be > before_stamp
    end

    it "does not move it when the board save rolls back" do
      author, b = tracked_board_with_new_downstream
      before_stamp = User.find(author.id).boards_updated_at
      Board.transaction(requires_new: true) do
        b.save_tracked_downstream
        raise ActiveRecord::Rollback
      end
      expect(User.find(author.id).boards_updated_at).to eq(before_stamp)
    end

    it "still moves it at once outside a transaction" do
      author, b = tracked_board_with_new_downstream
      before_stamp = User.find(author.id).boards_updated_at
      expect(b.save_tracked_downstream).to eq(true)
      expect(User.find(author.id).boards_updated_at).to be > before_stamp
    end

    it "retries the expiry in a job when it fails after the commit" do
      author, b = tracked_board_with_new_downstream
      allow_any_instance_of(Board).to receive(:expire_deep_shared_lists!).and_raise(ActiveRecord::StatementInvalid)
      expect {
        Board.transaction(requires_new: true) { b.save_tracked_downstream }
      }.not_to raise_error
      expect(Worker.scheduled?(Board, 'perform_action', {'id' => b.id, 'method' => 'expire_deep_shared_lists!', 'arguments' => []})).to eq(true)
    end

    it "does not fail the committed save when the retry cannot be scheduled either" do
      author, b = tracked_board_with_new_downstream
      allow_any_instance_of(Board).to receive(:expire_deep_shared_lists!).and_raise(Redis::CannotConnectError)
      allow_any_instance_of(Board).to receive(:schedule).with(:expire_deep_shared_lists!).and_raise(Redis::CannotConnectError)
      expect {
        Board.transaction(requires_new: true) { b.save_tracked_downstream }
      }.not_to raise_error
      expect(Board.find(b.id).settings['downstream_board_ids']).to eq(b.settings['downstream_board_ids'])
    end

    # The real path: a star save of a copy whose button set was deferred (a starter copy) builds it
    # inline and tracks the set inside the star save's transaction.
    it "takes no users-row lock inside a star save that builds the button set inline" do
      u = User.create
      root = Board.create(:user => u)
      b2 = Board.create(:user => u)
      b3 = Board.create(:user => u)
      b2.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b3.global_id}}]
      b2.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [['1']]}
      b2.save
      root.settings['buttons'] = [{'id' => 1, 'load_board' => {'id' => b2.global_id}}]
      root.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [['1']]}
      root.save
      RemoteAction.process_all
      Worker.process_queues
      Worker.process_queues
      # the starter situation: no button sets yet, tracking not run
      BoardDownstreamButtonSet.where(board_id: [root.id, b2.id, b3.id]).delete_all
      [root, b2, b3].each do |b|
        b.reload
        b.settings.delete('full_set_revision')
        b.settings['downstream_board_ids'] = []
        b.settings.delete('board_downstream_button_set_id')
        b.save_subtly
      end
      Worker.flush_queues
      RemoteAction.delete_all
      root.reload

      inside = nil
      after = nil
      sql_during do |log|
        Board.transaction(requires_new: true) do
          root.star!(u, true)
          inside = users_lock_sql(log)
        end
        after = users_lock_sql(log)
      end
      expect(root.reload.settings['downstream_board_ids'].sort).to eq([b2.global_id, b3.global_id].sort)
      expect(inside).to eq([])
      expect(after.length).to be > 0
    end
  end

  describe "a copy's first tracking" do
    # root -> second -> third -> leaf for one user, tracked so the original's stored lists are complete.
    def tracked_chain
      u = User.create
      leaf = Board.create(user: u, public: true)
      third = Board.create(user: u, public: true)
      second = Board.create(user: u, public: true)
      root = Board.create(user: u, public: true)
      [[third, leaf], [second, third], [root, second]].each do |parent, child|
        parent.settings['buttons'] = [{'id' => 1, 'label' => 'go', 'load_board' => {'id' => child.global_id, 'key' => child.key}}]
        parent.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [[1]]}
        parent.save
      end
      2.times { RemoteAction.process_all; Worker.process_queues }
      expect(root.reload.settings['downstream_board_ids'].sort).to eq([second, third, leaf].map(&:global_id).sort)
      [u, root, third, leaf]
    end

    it "lists only the boards the copy reaches, and keeps its revision across the next tracking" do
      u, root, third, leaf = tracked_chain
      u2 = User.create
      new_root = root.copy_for(u2)
      Board.copy_board_links_for(u2, {:starting_old_board => root, :starting_new_board => new_root})
      new_root.reload
      new_root.track_downstream_boards!
      own = u2.boards.where.not(id: new_root.id).map(&:global_id).sort
      expect(own.length).to eq(3)
      expect(new_root.reload.settings['downstream_board_ids'].sort).to eq(own)
      revision = new_root.settings['full_set_revision']
      expect(revision).to match(/-4\z/)
      new_root.track_downstream_boards!
      expect(new_root.reload.settings['full_set_revision']).to eq(revision)
    end

    it "still tracks a set that links to a board since deleted" do
      u, root, third, leaf = tracked_chain
      leaf.destroy
      expect(third.reload.settings['immediately_downstream_board_ids']).to eq([leaf.global_id])
      root = Board.find(root.id)
      root.settings['downstream_board_ids'] = []
      expect { root.track_downstream_boards! }.to_not raise_error
      expect(root.reload.settings['downstream_board_ids']).to include(third.global_id)
    end
  end
end
