require 'spec_helper'

# settings is one encrypted column, so a job that changes one key writes the buttons too. Each
# example loads the job's copy, then lets another connection commit an edit while the job runs.
describe "board jobs that overlap an edit" do
  self.use_transactional_tests = false

  SCOPED_TABLES = [Board, BoardContent, BoardDownstreamButtonSet, JobStash, PaperTrail::Version, RemoteAction, User, UserLink].freeze

  # Nothing rolls back here, so remove only the rows the example added.
  before(:each) do
    @last_ids = SCOPED_TABLES.map { |table| [table, table.maximum(:id) || 0] }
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

  it "keeps the edit when current_library stores the board's library" do
    during_an_edit(board) { board.current_library(true) }
    expect(expect_edit_kept.settings['common_library']).to eq('opensymbols')
  end

  it "counts current_library from the edited buttons" do
    counted = nil
    allow(board).to receive(:known_button_images) { counted = board.buttons.map { |b| b['label'] }; [] }
    during_an_edit(board) { board.current_library(true) }
    expect(counted).to eq(['new', 'more'])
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

  it "keeps the edit when touch_upstream_revisions marks a board" do
    during_an_edit(board) { board.touch_upstream_revisions }
    expect(expect_edit_kept.settings['full_set_revision']).to match(/s/)
  end

  it "keeps the edit when update_setting overlaps it, and stores the setting in a job" do
    res = during_an_edit(board) { board.update_setting({'image_ids_hash' => 'abc'}, nil, :save_without_post_processing) }
    expect(res).to eq('pending')
    expect_edit_kept
    Worker.process_queues
    expect(expect_edit_kept.settings['image_ids_hash']).to eq('abc')
  end
end
