require 'spec_helper'

describe 'Imported folder links' do
  let(:owner) { User.create }

  def entry(id, slug, links)
    buttons = links.each_with_index.map do |(link_id, link_slug), idx|
      { 'id' => idx + 1, 'label' => link_slug, 'load_board' => { 'id' => link_id, 'key' => "source/#{link_slug}" } }
    end
    board = { 'id' => id, 'key' => "source/#{slug}", 'name' => slug, 'buttons' => buttons,
              'grid' => { 'rows' => 1, 'columns' => [buttons.length, 1].max, 'order' => [buttons.map { |b| b['id'] }] } }
    { 'key' => "source/#{slug}", 'data' => { 'board' => board } }
  end

  def bundle(*entries)
    { 'root' => 'source/home', 'boards' => entries }
  end

  def full_set
    bundle(entry('1_1', 'home', [['1_2', 'food'], ['1_3', 'play']]),
           entry('1_2', 'food', [['1_1', 'home']]),
           entry('1_3', 'play', [['1_1', 'home']]))
  end

  it 'links every folder to the board that was saved when the same set is imported twice' do
    2.times do
      results = Board.import_json_bundle(owner.global_id, full_set)
      keys = results.to_h { |board| [board['id'], board['key']] }
      links = results.flat_map { |board| board['buttons'].map { |button| button['load_board'] } }
      expect(links.length).to eq(4)
      expect(links.map { |link| link['key'] }).to eq(links.map { |link| keys[link['id']] })
      results.each do |board|
        Board.find_by_global_id(board['id']).buttons.each do |button|
          expect(Board.find_by_path(button['load_board']['key'])&.global_id).to eq(button['load_board']['id'])
        end
      end
      expect(results.first).not_to include('dropped_links', 'outside_links')
    end
  end

  it 'counts folder buttons whose board was not in the file' do
    results = Board.import_json_bundle(owner.global_id,
      bundle(entry('1_1', 'home', [['1_2', 'food'], ['1_9', 'missing']]), entry('1_2', 'food', [['1_1', 'home']])))
    expect(results.first['dropped_links']).to eq(1)
    expect(results.first['buttons'].map { |button| button['load_board'].present? }).to eq([true, false])
  end

  it 'names linked boards that were already saved outside the imported set' do
    existing = Board.process_new({ name: 'Existing' }, { user: owner, key: 'existing' })
    results = Board.import_json_bundle(owner.global_id, bundle(entry('1_1', 'home', [[existing.global_id, 'gone'], [existing.global_id, 'gone']])).tap do |data|
      data['boards'].first['data']['board']['buttons'].each { |button| button['load_board']['key'] = existing.key }
    end)
    expect(results.first['outside_links']).to eq([existing.global_id])
    expect(results.first).not_to include('dropped_links')
  end

  it 'gives a single OBF file the same link checks' do
    existing = Board.process_new({ name: 'Existing' }, { user: owner, key: 'existing' })
    obf = { 'id' => 'one', 'name' => 'One', 'format' => 'open-board-0.1', 'locale' => 'en',
            'buttons' => [{ 'id' => 1, 'label' => 'a', 'load_board' => { 'key' => existing.key } },
                          { 'id' => 2, 'label' => 'b', 'load_board' => { 'key' => 'nobody/nothing' } }],
            'grid' => { 'rows' => 1, 'columns' => 2, 'order' => [[1, 2]] }, 'images' => [], 'sounds' => [] }
    board = Converters::LingoLinq.from_obf(obf, { 'user' => owner, 'private_import' => true })
    expect(Converters::Utils).to receive(:remote_to_boards).and_return([board])
    result = Board.import(owner.global_id, 'https://example.com/one.obf').first
    expect(result['outside_links']).to eq([existing.global_id])
    expect(result['dropped_links']).to eq(1)
  end

  it 'also corrects the links of an open board set imported twice' do
    2.times do
      content = Converters::ApiJsonBundle.build_nested_content(full_set.with_indifferent_access)
      boards = Converters::LingoLinq.from_external_nested(content, { 'user' => owner, 'private_import' => true })
      allow(Converters::Utils).to receive(:remote_to_boards).and_return(boards)
      results = Board.import(owner.global_id, 'https://example.com/set.obz')
      keys = results.to_h { |board| [board['id'], board['key']] }
      links = results.flat_map { |board| board['buttons'].map { |button| button['load_board'] } }
      expect(links.map { |link| link['key'] }).to eq(links.map { |link| keys[link['id']] })
    end
  end

  it "does not vouch for somebody else's board" do
    other = Board.process_new({ name: 'Other', public: true }, { user: User.create, key: 'other' })
    data = bundle(entry('1_1', 'home', [[other.global_id, 'x']]))
    data['boards'].first['data']['board']['buttons'].first['load_board'].delete('key')
    result = Board.import_json_bundle(owner.global_id, data).first
    expect(result['buttons'].first['load_board']['id']).to eq(other.global_id)
    expect(result).not_to include('outside_links')
  end

  it 'does not count hidden buttons or empty links' do
    data = bundle(entry('1_1', 'home', [['1_8', 'missing'], ['1_9', 'missing']]))
    buttons = data['boards'].first['data']['board']['buttons']
    buttons.first['hidden'] = true
    buttons.last['load_board'] = {}
    expect(Board.import_json_bundle(owner.global_id, data).first).not_to include('dropped_links')
  end

  it 'counts a lost link when the file has no grid and the server places the button' do
    data = bundle(entry('1_1', 'home', [['1_9', 'missing']]))
    data['boards'].first['data']['board'].delete('grid')
    expect(Board.import_json_bundle(owner.global_id, data).first['dropped_links']).to eq(1)
  end

  # Reads the saved boards, not the import result: both passes must agree on every key.
  def expect_saved_links_to_match(results)
    links = Board.find_all_by_global_id(results.map { |board| board['id'] }).flat_map { |board| board.buttons.map { |button| button['load_board'] } }
    expect(links).to all(be_present)
    expect(links.map { |link| link['key'] }).to eq(links.map { |link| Board.find_by_global_id(link['id']).key })
    links
  end

  it 'keeps links right on a first import when a page name is already taken' do
    Board.process_new({ name: 'Food' }, { user: owner, key: 'food' })
    data = bundle(entry('1_1', 'home', [['1_2', 'food'], ['1_3', 'food_1']]),
                  entry('1_2', 'food', [['1_1', 'home']]),
                  entry('1_3', 'food_1', [['1_1', 'home']]))
    expect(expect_saved_links_to_match(Board.import_json_bundle(owner.global_id, data)).length).to eq(4)
  end

  it 'keeps links right on a repeat import when they match a page only by its key' do
    results = nil
    2.times do
      results = Board.import_json_bundle(owner.global_id,
        bundle(entry('1_1', 'home', [['1_77', 'food']]), entry('1_2', 'food', [['1_88', 'home']])))
    end
    expect(expect_saved_links_to_match(results).length).to eq(2)
  end
end
