require 'spec_helper'

describe 'Open Board Format uploads' do
  let(:owner) { User.create }
  let(:other) { User.create }

  def page(id, name, target = nil)
    button = { 'id' => 1, 'label' => target ? 'Open' : 'Eat' }
    button['load_board'] = { 'id' => target } if target
    {
      'format' => 'open-board-0.1', 'id' => id, 'name' => name, 'locale' => 'en',
      'buttons' => [button], 'grid' => { 'rows' => 1, 'columns' => 1, 'order' => [[1]] },
      'images' => [], 'sounds' => []
    }
  end

  def import_file(type, bytes)
    url = "https://example.com/boards/test.#{type}"
    response = OpenStruct.new(body: bytes, headers: { 'Content-Type' => "application/#{type}" }, success?: true, code: 200)
    expect(SafeHttp).to receive(:get).with(url).and_return(response)
    Converters::Utils.remote_to_boards(owner, url)
  end

  it 'imports a standard OBF with no vendor extensions as a private board' do
    board = import_file('obf', page('meal', 'Meal').to_json).fetch(0).reload
    expect(board.buttons.first['label']).to eq('Eat')
    expect(board.public).to be(false)
    expect(board.allows?(nil, 'view')).to be(false)
    expect(board.allows?(other, 'view')).to be(false)
    expect(board.allows?(owner, 'view')).to be(true)
  end

  it 'keeps OBZ pages private from creation and remaps the folder to its imported child' do
    allow_any_instance_of(User).to receive(:any_premium_or_grace_period?).and_return(false)
    root = page('start', 'Start', 'meal')
    root['ext_lingolinq_settings'] = { 'private' => false }
    content = { 'boards' => [root, page('meal', 'Meal')], 'images' => [], 'sounds' => [] }
    initial = []
    allow(Board).to receive(:process_new).and_wrap_original do |original, *args|
      original.call(*args).tap { |board| initial << Board.find(board.id).public }
    end
    Tempfile.create(['open-board-set', '.obz']) do |file|
      file.close
      OBF::External.to_obz(content, file.path, {})
      boards = import_file('obz', File.binread(file.path))
      expect(boards.map { |board| board.reload.settings['name'] }).to eq(%w[Start Meal])
      expect(boards.first.buttons.first.dig('load_board', 'id')).to eq(boards.last.global_id)
      expect(initial).to eq([false, false])
      expect(boards.map(&:public)).to eq([false, false])
      expect(boards.none? { |board| board.allows?(other, 'view') }).to be(true)
    end
  end
end
