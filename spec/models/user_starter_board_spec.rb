require 'spec_helper'

# THE STARTER BOARD IS LIKED AT SIGN-UP (Traci, 2026-11-11; PR #1268, proposals doc section 16). The sign-up
# provisioner copies the library sets for the new account in jobs; the starter's copy job (Vocal Flair 60) also
# likes the person's own copy, so the offline sync keeps it from the first sync. The person can unlike it later.
# The like rides on the copy job as a flag in its board argument, so a worker still on older code during a
# deploy copies the starter as before and only skips the like (review of fe22582ea).
describe User, "#copy_board_to_library with like_copy" do
  def source_and_starter
    source = User.create(user_name: 'lingolinq')
    starter = Board.process_new({name: 'Vocal Flair 60', public: true}, {user: source, key: 'vocal-flair-60'})
    [source, starter]
  end

  it "copies the starter board into the user's library and likes the copy" do
    source, starter = source_and_starter
    user = User.create
    expect(user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)).to eq(true)
    copy = user.boards.where(parent_board: starter).order('id DESC').first
    expect(copy).to_not eq(nil)
    expect(copy.reload.starred_by?(user)).to eq(true)
    # Board#star schedules the liked-list update (User#remember_starred_board!) as a job of its own.
    Worker.process_queues
    user.reload
    expect(user.settings['starred_board_ids']).to eq([copy.global_id])
    expect(user.settings['starred_boards']).to eq(1)
  end

  it "does not like the copy without the flag (every other library set)" do
    source, starter = source_and_starter
    user = User.create
    expect(user.copy_board_to_library({'id' => starter.global_id}, source.global_id, nil)).to eq(true)
    copy = user.boards.where(parent_board: starter).first
    expect(copy.reload.starred_by?(user)).to eq(false)
    Worker.process_queues
    expect(user.reload.settings['starred_board_ids']).to eq(nil)
  end

  it "does not save the user row it was loaded with (the liked list is written by a job on a fresh row)" do
    # Progress.perform_action loads the user when the job starts; the copy takes seconds, and a save of that
    # row afterwards would write over a home board chosen on the welcome card in the meantime.
    source, starter = source_and_starter
    user = User.create
    expect(user).to_not receive(:save)
    expect(user).to_not receive(:save!)
    expect(user).to_not receive(:save_with_sync)
    expect(user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)).to eq(true)
  end

  it "likes the home board when the person already made a copy of the starter their home, not the newest copy" do
    source, starter = source_and_starter
    user = User.create
    job_user = User.find_by(id: user.id)
    home_copy = starter.copy_for(user)
    newer_copy = starter.copy_for(user)
    user.reload
    user.settings['preferences']['home_board'] = {'id' => home_copy.global_id, 'key' => home_copy.key}
    user.save
    expect(newer_copy.id).to be > home_copy.id
    expect(job_user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)).to eq(true)
    expect(home_copy.reload.starred_by?(user)).to eq(true)
    expect(newer_copy.reload.starred_by?(user)).to eq(false)
  end

  it "likes an existing copy on a retry without listing it twice" do
    source, starter = source_and_starter
    user = User.create
    user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)
    user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)
    Worker.process_queues
    user.reload
    expect(user.boards.where(parent_board: starter).count).to eq(1)
    copy = user.boards.where(parent_board: starter).first
    expect(user.settings['starred_board_ids']).to eq([copy.global_id])
  end

  # P8 (2026-12-13 staging check): the like's save built the copy's button set inline, and that build walked
  # the whole copied set once per board (a 9-minute job on staging). The like now saves without that build;
  # the copy's set comes from the :slow job the copy already queued, as for every other library copy.
  describe "with a starter that links to other boards" do
    include ActiveSupport::Testing::TimeHelpers

    def linked_starter
      source = User.create(user_name: 'lingolinq')
      leaf = Board.create(user: source, public: true)
      leaf.settings['buttons'] = [{'id' => 1, 'label' => 'leafword'}]
      leaf.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [[1]]}
      leaf.save
      middle = Board.create(user: source, public: true)
      middle.settings['buttons'] = [{'id' => 1, 'label' => 'more', 'load_board' => {'id' => leaf.global_id, 'key' => leaf.key}}]
      middle.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [[1]]}
      middle.save
      starter = Board.process_new({name: 'Vocal Flair 60', public: true}, {user: source, key: 'vocal-flair-60'})
      starter.settings['buttons'] = [{'id' => 1, 'label' => 'go', 'load_board' => {'id' => middle.global_id, 'key' => middle.key}}]
      starter.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [[1]]}
      starter.save
      RemoteAction.process_all
      Worker.process_queues
      Worker.process_queues
      Worker.flush_queues
      RemoteAction.delete_all
      [source, starter]
    end

    it "builds no button set inside the copy job" do
      source, starter = linked_starter
      user = User.create
      expect(BoardDownstreamButtonSet).to_not receive(:update_for)
      Board.transaction(requires_new: true) do
        expect(user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)).to eq(true)
      end
      copy = user.boards.where(parent_board: starter).order('id DESC').first
      expect(copy.reload.starred_by?(user)).to eq(true)
      expect(Worker.scheduled?(User, :perform_action, {'id' => user.id, 'method' => 'remember_starred_board!', 'arguments' => [copy.global_id]})).to eq(true)
    end

    it "leaves the copy's button set to the queued job, which builds it for the person's own copies" do
      source, starter = linked_starter
      user = User.create
      Board.transaction(requires_new: true) do
        user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)
      end
      copy = user.boards.where(parent_board: starter).order('id DESC').first
      expect(copy.reload.board_downstream_button_set).to eq(nil)
      expect(Worker.scheduled_for?(:slow, BoardDownstreamButtonSet, :perform_action, {'method' => 'update_for', 'arguments' => [copy.global_id, true]})).to eq(true)
      RemoteAction.process_all
      Worker.process_queues
      Worker.process_queues
      copy.reload
      expect(copy.board_downstream_button_set).to_not eq(nil)
      own_ids = user.boards.where.not(id: copy.id).map(&:global_id)
      expect(own_ids.length).to eq(2)
      expect(copy.settings['downstream_board_ids'].sort).to eq(own_ids.sort)
      expect(user.reload.settings['starred_board_ids']).to eq([copy.global_id])
    end

    # Find a Button compares the button set's revision with the BOARD RECORD's full_set_revision
    # (app/frontend/app/components/find-button.js) and walks at most 60 boards in the browser when they differ. On
    # develop the like's inline build tracked the copy, so the board JSON served a tracked revision from the start;
    # fix B dropped that with the build. The like now tracks the copy itself, with set builds deferred.
    it "leaves the liked copy tracked when the sign-up job ends, so its board JSON serves a set-style revision" do
      source, starter = linked_starter
      user = User.create
      expect(BoardDownstreamButtonSet).to_not receive(:update_for)
      user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)
      copy = user.boards.where(parent_board: starter).order('id DESC').first.reload
      expect(copy.settings['full_set_revision']).to match(/\A[0-9a-f]{10}-\d+\z/)
      json = JsonApi::Board.as_json(copy, permissions: user, wrapper: true)['board']
      expect(json['full_set_revision']).to eq(copy.settings['full_set_revision'])
      expect(Thread.current[:bulk_copy_in_progress]).to eq(nil)
    end

    it "tracks an already-liked copy that was left untracked (a retry after the job died between the like and the track)" do
      source, starter = linked_starter
      user = User.create
      user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)
      copy = user.boards.where(parent_board: starter).order('id DESC').first
      copy.reload.settings.delete('full_set_revision')
      copy.save_without_post_processing
      expect(copy.reload.starred_by?(user)).to eq(true)
      expect(user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)).to eq(true)
      expect(copy.reload.settings['full_set_revision']).to match(/\A[0-9a-f]{10}-\d+\z/)
    end

    it "keeps the copy job a success when tracking fails, and puts the bulk-copy flag back" do
      source, starter = linked_starter
      user = User.create
      allow_any_instance_of(Board).to receive(:track_downstream_boards!).and_raise(RuntimeError, 'tracking failed')
      Thread.current[:bulk_copy_in_progress] = nil
      expect(user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)).to eq(true)
      copy = user.boards.where(parent_board: starter).order('id DESC').first
      expect(copy.reload.starred_by?(user)).to eq(true)
      expect(Thread.current[:bulk_copy_in_progress]).to eq(nil)
    end

    # Find a Button on a new account (Traci, 2026-12-15). Opening a board asks for its set right after the board is
    # drawn (routes/user/board-detail.js, load_button_set); a missing set is built then by
    # BoardDownstreamButtonSet.generate_for in a :priority job, before the copy's queued :slow work. That build used to
    # rebuild the root's set once per board in the copy (minutes for the starter); it must build each set once and
    # list every board's buttons.
    [true, false].each do |liked|
      it "the first open builds the #{liked ? 'liked starter' : 'library'} copy's set once, with every board's buttons" do
        source, starter = linked_starter
        user = User.create
        library_board = {'id' => starter.global_id}
        library_board['like_copy'] = true if liked
        Board.transaction(requires_new: true) do
          user.copy_board_to_library(library_board, source.global_id, nil)
        end
        copy = user.boards.where(parent_board: starter).order('id DESC').first
        served_before_open = JsonApi::Board.as_json(copy.reload, permissions: user, wrapper: true)['board']['full_set_revision']
        builds = Hash.new(0)
        allow_any_instance_of(BoardDownstreamButtonSet).to receive(:generate_defaults).and_wrap_original do |m, *a|
          builds[m.receiver.board_id] += 1 if a[0] == true
          m.call(*a)
        end
        # the S3 copy the answer points to (no network in specs)
        allow(Uploader).to receive(:remote_upload).and_return({url: 'https://www.example.com/set.json'})
        # The person opens the board seconds after the copy: its :priority build runs before the copy's queued :slow
        # work, which waits behind the other library copies on the single worker.
        res = BoardDownstreamButtonSet.generate_for(copy.global_id, user.global_id)
        expect(res[:success]).to eq(true)
        expect(builds[copy.id]).to eq(1)
        expect(builds.values.max).to eq(1)
        set = copy.reload.board_downstream_button_set
        expect(set.data['full_set_revision']).to eq(copy.full_set_revision)
        expect(set.buttons.map { |b| b['label'] }.sort).to eq(['go', 'leafword', 'more'])
        expect(set.buttons.map { |b| b['board_id'] }.uniq.sort).to eq(user.boards.map(&:global_id).sort)
        # what Find a Button compares: the set against the board record the app loaded before the open
        expect(set.data['full_set_revision']).to eq(served_before_open) if liked
        # the copy's queued work, run late: the set keeps every board's buttons
        travel(60.seconds) do
          RemoteAction.process_all
          Worker.process_queues
          Worker.process_queues
        end
        expect(copy.reload.board_downstream_button_set.buttons.map { |b| b['label'] }.sort).to eq(['go', 'leafword', 'more'])
        # the root's next tracking (a RemoteAction, 24 to 72 hours later): its revision, and so its set, still match
        travel(73.hours) do
          RemoteAction.process_all
          Worker.process_queues
          Worker.process_queues
        end
        copy.reload
        expect(copy.board_downstream_button_set.data['full_set_revision']).to eq(copy.full_set_revision)
        expect(copy.full_set_revision).to eq(served_before_open) if liked
      end
    end
  end

  # A copy starts with its original's downstream_board_ids, and relinking remaps only the root's direct children
  # (app/models/concerns/relinking.rb), so tracking a copy 4+ levels deep listed and hashed an original board: its
  # revision then changed at the next re-track and its built set no longer matched (Find a Button's 60-board walk).
  it "tracks a deep starter copy with only the person's own boards" do
    source = User.create(user_name: 'lingolinq')
    chain = nil
    ['leaf', 'third', 'second'].each do |label|
      b = Board.create(user: source, public: true)
      btn = {'id' => 1, 'label' => label}
      btn['load_board'] = {'id' => chain.global_id, 'key' => chain.key} if chain
      b.settings['buttons'] = [btn]
      b.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [[1]]}
      b.save
      chain = b
    end
    starter = Board.process_new({name: 'Vocal Flair 60', public: true}, {user: source, key: 'vocal-flair-60'})
    starter.settings['buttons'] = [{'id' => 1, 'label' => 'go', 'load_board' => {'id' => chain.global_id, 'key' => chain.key}}]
    starter.settings['grid'] = {'rows' => 1, 'columns' => 1, 'order' => [[1]]}
    starter.save
    RemoteAction.process_all
    Worker.process_queues
    Worker.process_queues
    Worker.flush_queues
    RemoteAction.delete_all
    user = User.create
    user.copy_board_to_library({'id' => starter.global_id, 'like_copy' => true}, source.global_id, nil)
    copy = user.boards.where(parent_board: starter).order('id DESC').first.reload
    own = user.boards.where.not(id: copy.id).map(&:global_id)
    expect(own.length).to eq(3)
    expect(copy.settings['downstream_board_ids'].sort).to eq(own.sort)
    expect(copy.settings['full_set_revision']).to match(/-4\z/)
  end

  it "does nothing when the starter board is missing" do
    source = User.create(user_name: 'lingolinq')
    user = User.create
    expect(user.copy_board_to_library({'id' => 'nope', 'like_copy' => true}, source.global_id, nil)).to eq(false)
    Worker.process_queues
    expect(user.reload.settings['starred_board_ids']).to eq(nil)
  end
end
