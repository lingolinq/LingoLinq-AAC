require 'spec_helper'

# settings is one encrypted column, so a job that changes one key writes the buttons too. Each
# example loads the job's copy, then lets another connection commit an edit while the job runs.
describe "board jobs that overlap an edit" do
  self.use_transactional_tests = false

  # Nothing rolls back here, so remove only the rows the example added.
  let(:written_tables) do
    [Board, BoardButtonSound, BoardContent, BoardDownstreamButtonSet, BoardLocale, ButtonSound, JobStash,
     PaperTrail::Version, RemoteAction, User, UserLink]
  end

  before(:each) do
    @last_ids = written_tables.map { |table| [table, table.maximum(:id) || 0] }
  end

  after(:each) do
    @last_ids&.each { |table, id| table.where('id > ?', id).delete_all }
    Worker.flush_queues
  end

  def buttons(label)
    [{'id' => 1, 'label' => label}, {'id' => 2, 'label' => 'more'}]
  end

  let(:board) do
    b = Board.create(user: User.create)
    b.settings['buttons'] = buttons('old')
    b.settings['grid'] = {'rows' => 1, 'columns' => 2, 'order' => [[1, 2]]}
    b.save
    Worker.flush_queues
    Board.find(b.id)
  end

  # Edits the board on another connection, which holds the row lock until ~0.7s after this returns.
  def edit_on_another_connection(id)
    edited = Queue.new
    thread = Thread.new do
      ActiveRecord::Base.connection_pool.with_connection do
        Board.transaction do
          other = Board.lock.find(id)
          other.settings['buttons'] = buttons('new')
          other.save_without_post_processing
          edited << :edited
          sleep 0.7
          Thread.current[:committing_at] = Process.clock_gettime(Process::CLOCK_MONOTONIC)
        end
      end
    ensure
      edited << :done
    end
    edited.pop
    thread
  end

  def during_an_edit(board)
    board.settings # decrypt the job's copy before the edit
    other = edit_on_another_connection(board.id)
    res = yield
    finished_at = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    other.join(20)
    # the job really overlapped the edit
    expect(finished_at).to be > other[:committing_at]
    res
  end

  def expect_edit_kept
    stored = Board.find(board.id)
    expect(stored.buttons.map { |b| b['label'] }).to eq(['new', 'more'])
    stored
  end

  it "keeps the edit when current_library stores the library, and counts again in a job" do
    counted = []
    allow_any_instance_of(Board).to receive(:known_button_images) { |b| counted << b.buttons[0]['label']; [] }
    during_an_edit(board) { board.current_library(true) }
    expect_edit_kept
    Worker.process_queues
    expect(expect_edit_kept.settings['common_library']).to eq('opensymbols')
    expect(counted).to eq(['old', 'new'])
  end

  it "keeps the edit when schedule_track records visited boards" do
    during_an_edit(board) { board.schedule_track(['1_1']) }
    expect(expect_edit_kept.settings['tracked_visited_ids']).to eq(['1_1'])
  end

  it "keeps the edit when track_downstream_with_visited clears visited boards" do
    board.settings['tracked_visited_ids'] = ['1_1']
    board.save_subtly
    job = Board.find(board.id)
    expect(job).to receive(:track_downstream_boards!).with(['1_1'])
    during_an_edit(job) { job.track_downstream_with_visited }
    expect(expect_edit_kept.settings).not_to have_key('tracked_visited_ids')
  end

  it "keeps the edit when touch_upstream_revisions marks a board above this one" do
    below = Board.create(user: board.user)
    below.settings['immediately_upstream_board_ids'] = [board.global_id]
    below.save_subtly
    during_an_edit(board) { below.touch_upstream_revisions }
    expect(expect_edit_kept.settings['full_set_revision']).to match(/s/)
  end

  it "keeps the edit when update_setting overlaps it, and stores the setting in a job" do
    res = during_an_edit(board) { board.update_setting({'image_ids_hash' => 'abc'}, nil, :save_without_post_processing) }
    expect(res).to eq('pending')
    expect_edit_kept
    Worker.process_queues
    expect(expect_edit_kept.settings['image_ids_hash']).to eq('abc')
  end

  it "holds the row lock until update_setting has saved" do
    locked = nil
    allow(board).to receive(:save_without_post_processing).and_wrap_original do |save|
      locked = Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do
          Board.transaction { Board.lock('FOR UPDATE NOWAIT').find(board.id) }
          false
        rescue ActiveRecord::LockWaitTimeout
          true
        end
      end.value
      save.call
    end
    board.update_setting({'image_ids_hash' => 'abc'}, nil, :save_without_post_processing)
    expect(locked).to eq(true)
  end

  it "keeps the edit when check_for_parts_of_speech_and_inflections adds word details" do
    allow(WordData).to receive(:inflection_locations_for).and_return({'old' => {'types' => ['adjective'], 'v' => 1}, 'new' => {'types' => ['adjective'], 'v' => 1}})
    during_an_edit(board) { board.check_for_parts_of_speech_and_inflections }
    expect_edit_kept
    Worker.process_queues
    expect(expect_edit_kept.buttons[0]['part_of_speech']).to eq('adjective')
  end

  it "keeps the edit when generate_stats runs as a job, and counts again in a job" do
    during_an_edit(board) { board.generate_stats(true) }
    expect_edit_kept
    expect(Worker.scheduled_for?(:slow, Board, 'perform_action', {'id' => board.id, 'method' => 'generate_stats', 'arguments' => [true]})).to eq(true)
  end

  it "keeps the edit when refresh_stats updates a public board" do
    Board.where(id: board.id).update_all(public: true, updated_at: 1.minute.ago)
    job = Board.find(board.id)
    allow(Board).to receive(:find_by_global_id).with(job.global_id).and_return(job)
    during_an_edit(job) { Board.refresh_stats([job.global_id], Time.now.to_i) }
    expect_edit_kept
  end

  it "keeps an edit made while sounds are generated, and adds only sounds that still fit" do
    allow_any_instance_of(ButtonSound).to receive(:upload_to_remote)
    allow_any_instance_of(ButtonSound).to receive(:url).and_return('https://example.com/sound.mp3')
    allow(Tts).to receive(:generate_audio) do |text, *|
      if text == 'more'
        edited = Board.find(board.id)
        edited.settings['buttons'] = buttons('new')
        edited.save_without_post_processing
      end
      {body: 'audio', content_type: 'audio/mp3'}
    end

    board.process_suggested_sounds_async

    stored = expect_edit_kept
    expect(stored.buttons[0]['sound_id']).to eq(nil)
    expect(ButtonSound.find_by_global_id(stored.buttons[1]['sound_id']).settings['name']).to eq('more')
  end

  it "keeps an edit that is saving when the generated sounds are added" do
    during_an_edit(board) { board.add_suggested_sounds!('1' => ['old', '1_1'], '2' => ['more', '1_2']) }
    expect(expect_edit_kept.buttons.map { |b| b['sound_id'] }).to eq([nil, '1_2'])
  end
end
