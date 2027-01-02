require 'spec_helper'

# settings is one encrypted column, so a job that changes one key writes the buttons too. Each
# example loads the job's copy, then lets another connection commit an edit while the job runs.
describe "board jobs that overlap an edit" do
  self.use_transactional_tests = false

  # Nothing rolls back here, so remove only the rows the example added.
  let(:written_tables) do
    [Board, BoardButtonSound, BoardContent, BoardDownstreamButtonSet, BoardLocale, ButtonImage,
     ButtonSound, JobStash, LibraryCache, PaperTrail::Version, RemoteAction, User, UserLink]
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

  # Whether another connection would have to wait to save the board.
  def locked_elsewhere?(id)
    Thread.new do
      ActiveRecord::Base.connection_pool.with_connection do
        Board.transaction { Board.lock('FOR UPDATE NOWAIT').find(id) }
        false
      rescue ActiveRecord::LockWaitTimeout
        true
      end
    end.value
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
      locked = locked_elsewhere?(board.id)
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

  it "keeps the edit when update_privacy sets the privacy level" do
    during_an_edit(board) { board.update_privacy('unlisted', board.user, []) }
    stored = expect_edit_kept
    expect([stored.public, stored.settings['unlisted']]).to eq([true, true])
  end

  it "keeps the edit when translate_set overlaps it, and translates the current buttons" do
    during_an_edit(board) do
      board.translate_set({'old' => 'viejo', 'more' => 'más'},
        {'source' => 'en', 'dest' => 'es', 'allow_fallbacks' => true, 'user_key' => board.user.global_id})
    end
    stored = Board.find(board.id)
    expect(stored.buttons.map { |b| b['label'] }).to eq(['new', 'más'])
    expect(stored.settings['locale']).to eq('es')
  end

  it "keeps word forms changed while translate_set runs, and still clears untranslated ones" do
    board.settings['buttons'].each { |button| button['inflections'] = {'plural' => 'old'} }
    board.save
    job = Board.find(board.id)
    job.settings
    edited = Board.find(board.id)
    edited.settings['buttons'][0]['inflections'] = {'plural' => 'new'}
    edited.save_without_post_processing
    job.translate_set({}, {'source' => 'en', 'dest' => 'es', 'allow_fallbacks' => true, 'user_key' => board.user.global_id})
    expect(Board.find(board.id).buttons.map { |b| b.slice('label', 'inflections') }).to eq([{'label' => 'old', 'inflections' => {'plural' => 'new'}}, {}])
  end

  [false, true].each do |force|
    it "translates a board linked from two places once (force_update_default #{force})" do
      # Each links to the other, so whichever comes first, the other is reached again from the first board.
      linked = 2.times.map { Board.create(user: board.user) }
      link = lambda { |id, to| {'id' => id, 'label' => "link #{id}", 'load_board' => {'id' => to.global_id, 'key' => to.key}} }
      linked.each_with_index do |from, idx|
        from.settings['buttons'] = [{'id' => 1, 'label' => 'bread'}, {'id' => 2, 'label' => 'pain'}, link.call(3, linked[1 - idx])]
        from.save
      end
      board.settings['buttons'] = [link.call(1, linked[0]), link.call(2, linked[1])]
      board.save
      Board.find(board.id).translate_set({'bread' => 'pain', 'pain' => 'douleur'},
        {'source' => 'en', 'dest' => 'fr', 'force_update_default' => force, 'user_key' => board.user.global_id})
      linked.each do |b|
        stored = Board.find(b.id)
        expect(stored.buttons.first(2).map { |button| button['label'] }).to eq(['pain', 'douleur'])
        expect(['1', '2'].map { |id| BoardContent.load_content(stored, 'translations')[id]['fr']['label'] }).to eq(['pain', 'douleur'])
      end
    end
  end

  it "does not hold the row lock while translate_set reports pictures" do
    board.update_columns(public: true)
    locked = nil
    expect(ButtonImage).to receive(:track_images) { locked = locked_elsewhere?(board.id) }
    Board.find(board.id).translate_set({'old' => 'viejo'}, {'source' => 'en', 'dest' => 'es', 'user_key' => board.user.global_id})
    expect(locked).to eq(false)
  end

  it "goes on to the next linked board when one is deleted during the job" do
    linked = [Board.create(user: board.user), Board.create(user: board.user)]
    board.settings['buttons'].each_with_index { |button, idx| button['load_board'] = {'id' => linked[idx].global_id, 'key' => linked[idx].key} }
    board.save
    allow(Board).to receive(:find_all_by_path).and_wrap_original do |find, ids|
      find.call(ids).each(&:settings).tap { Board.where(id: linked[0].id).delete_all if ids.include?(linked[0].global_id) }
    end
    Board.find(board.id).update_privacy('unlisted', board.user, [])
    expect(linked[1].reload.settings['unlisted']).to eq(true)
  end

  # updated_at is set when a save starts, so an edit that waited for a job's save lands with an older time.
  describe "an edit stored with an older time than the job's copy" do
    let(:job) { Board.find(board.id).tap(&:settings) }

    before(:each) do
      job
      edited = Board.find(board.id)
      edited.settings['buttons'] = buttons('new')
      edited.save_without_post_processing
      edited.update_columns(updated_at: job.updated_at - 0.01)
    end

    it "is kept by with_current_copy" do
      job.update_privacy('unlisted', board.user, [])
      expect(expect_edit_kept.settings['unlisted']).to eq(true)
    end

    it "is kept by save_current_record!" do
      expect(job.update_setting({'image_ids_hash' => 'abc'}, nil, :save_without_post_processing)).to eq('pending')
      expect_edit_kept
    end
  end

  describe "swap_images" do
    let(:pictures) { ['old', 'more', 'chosen', 'swapped'].map { |label| ButtonImage.create(user: board.user, settings: {'label' => label}).global_id } }

    before(:each) do
      board.settings['buttons'].each_with_index { |button, idx| button['image_id'] = pictures[idx] }
      board.save
      Worker.flush_queues
    end

    def edit_first_button
      edited = Board.find(board.id)
      edited.settings['buttons'][0].merge!('label' => 'new', 'image_id' => pictures[2])
      edited.save_without_post_processing
    end

    it "keeps an edit made while pictures are looked up, and swaps only pictures that are still there" do
      expect(Uploader).to receive(:default_images) do
        edit_first_button
        {'old' => {'lingolinq_image_id' => pictures[3]}, 'more' => {'lingolinq_image_id' => pictures[3]}}
      end
      Board.find(board.id).swap_images('arasaac', board.user, [])
      stored = expect_edit_kept
      expect(stored.buttons.map { |b| b['image_id'] }).to eq([pictures[2], pictures[3]])
      expect(stored.settings['swapped_library']).to eq('arasaac')
    end

    it "keeps an edit to the first board made while its linked boards are swapped" do
      board.settings['swapped_library'] = 'arasaac'
      child = Board.create(user: board.user)
      child.settings['buttons'] = [{'id' => 1, 'label' => 'missing', 'image_id' => pictures[1]}]
      child.save
      board.settings['buttons'][1]['load_board'] = {'id' => child.global_id, 'key' => child.key}
      board.save
      library = 'arasaac'.dup
      library.instance_variable_set('@skip_swapped', true)
      expect(Uploader).to receive(:default_images) do
        edit_first_button
        {'_missing' => ['missing']}
      end
      Board.find(board.id).swap_images(library, board.user, [])
      expect(expect_edit_kept.settings['swap_incomplete']).to eq(true)
    end
  end

  it "keeps an edit to an imported board made before the import finishes" do
    root = Board.create(user: board.user)
    during_an_edit(board) { Converters::ApiJsonBundle.finalize_imported_boards([root, board]) }
    expect(expect_edit_kept.settings['copy_id']).to eq(root.global_id)
  end

  it "holds each imported board's row lock while its stats are counted and saved" do
    boards = [Board.create(user: board.user), board]
    locked = []
    allow_any_instance_of(Board).to receive(:generate_stats) { |b| locked << [b.id, locked_elsewhere?(b.id)] }
    Converters::ApiJsonBundle.finalize_imported_boards(boards)
    expect(locked.uniq).to match_array(boards.map { |b| [b.id, true] })
  end

  it "keeps an edit to a board from a board file made before the import finishes" do
    root = Board.create(user: board.user)
    allow(Converters::Utils).to receive(:remote_to_boards).and_return([root, board])
    during_an_edit(board) { Board.import(board.user.global_id, 'https://example.com/boards.obz') }
    expect(expect_edit_kept.settings['copy_id']).to eq(root.global_id)
  end
end
