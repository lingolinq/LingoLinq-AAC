require 'spec_helper'

describe 'CoughDrop public URL bundle' do
  it 'creates private boards from the first save, then maps links in both directions' do
    user = User.create
    entries = %w[home food].map.with_index do |name, index|
      key = "example/#{name}"
      target = index.zero? ? 'food' : 'home'
      { 'key' => key, 'data' => { 'board' => {
        'id' => "1_#{index + 10}", 'key' => key, 'name' => name,
        'public' => false, 'visibility' => 'private',
        'grid' => { 'rows' => 1, 'columns' => 1, 'order' => [[1]] },
        'buttons' => [{ 'id' => 1, 'label' => target, 'load_board' => { 'key' => "example/#{target}" } }]
      } } }
    end
    initial_visibility = []
    allow(Board).to receive(:process_new).and_wrap_original do |original, *args|
      original.call(*args).tap { |board| initial_visibility << board.public }
    end
    boards = Converters::ApiJsonBundle.import({ 'root' => 'example/home', 'boards' => entries.reverse }, user)
    expect(boards.map { |b| b.reload.settings['name'] }).to eq(%w[home food])
    expect(boards.map(&:public)).to eq([false, false])
    expect(boards.map { |b| b.buttons.first.dig('load_board', 'id') }).to eq(boards.reverse.map(&:global_id))
    expect(initial_visibility).to eq([false, false])
  end

  it 'keeps imported boards private even for public or unspecified source visibility and a public account default' do
    owner = User.create
    unrelated = User.create
    allow_any_instance_of(User).to receive(:any_premium_or_grace_period?).and_return(false)
    entries = [{ 'public' => true, 'visibility' => 'public' }, {}, { 'visibility' => 'unlisted' }].map.with_index do |privacy, i|
      key = "example/page-#{i}"
      board = privacy.merge(
        'id' => "1_#{i + 50}", 'key' => key, 'name' => "Page #{i}", 'buttons' => [],
        'grid' => { 'rows' => 1, 'columns' => 1, 'order' => [[nil]] }
      )
      { 'key' => key, 'data' => { 'board' => board } }
    end

    first_saves = []
    allow(Board).to receive(:process_new).and_wrap_original do |original, *args|
      original.call(*args).tap { |board| first_saves << Board.find(board.id).public }
    end
    boards = Converters::ApiJsonBundle.import({ 'root' => 'example/page-0', 'boards' => entries }, owner)
    expect(first_saves).to eq([false, false, false])
    expect(boards.size).to eq(3)
    boards.each do |board|
      expect(board.reload.public).to be(false)
      expect(board.allows?(nil, 'view')).to be(false)
      expect(board.allows?(unrelated, 'view')).to be(false)
      expect(board.allows?(owner, 'view')).to be(true)
    end
  end
end
