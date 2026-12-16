require 'spec_helper'

describe 'Protected board imports' do
  let(:owner) { User.create }

  def page(n, children = [], settings = {})
    buttons = children.each_with_index.map do |child, index|
      { 'id' => index + 1, 'label' => 'Open', 'load_board' => { 'id' => "1_#{child}", 'key' => "test/b#{child}" } }
    end
    buttons << { 'id' => 1, 'label' => 'Eat' } if buttons.empty?
    { 'format' => 'open-board-0.1', 'id' => "1_#{n}", 'key' => "test/b#{n}", 'name' => "Page #{n}",
      'grid' => { 'rows' => 1, 'columns' => buttons.size, 'order' => [buttons.map { |b| b['id'] }] },
      'buttons' => buttons, 'images' => [], 'sounds' => [] }.merge(settings)
  end

  def bundle(*pages)
    { 'root' => 'test/b1', 'boards' => pages.map { |p| { 'key' => p['key'], 'data' => { 'board' => p } } } }
  end

  it 'excludes protected pages, unreachable descendants and their links before any board is created' do
    root = page(1, [2, 3, 2])
    root['buttons'][0]['load_board'].delete('id')
    root['buttons'][2]['load_board'].delete('key')
    blocked = page(2, [4, 3], 'protected' => true)
    data = bundle(blocked, root, page(3, [1]), page(4))
    expect(Board).to receive(:process_new).twice.and_call_original
    boards = Converters::ApiJsonBundle.import(data, owner)
    expect(boards.map { |b| b.reload.settings['name'] }).to eq(['Page 1', 'Page 3'])
    expect(boards.map(&:public)).to eq([false, false])
    expect(boards.first.buttons.map { |button| button.dig('load_board', 'id') }).to eq([nil, boards.last.global_id, nil])
    expect(boards.last.buttons.first.dig('load_board', 'id')).to eq(boards.first.global_id)
  end

  it 'rejects protected roots even if a different page is listed first or copyable is true' do
    expect(Board).not_to receive(:process_new)
    [{ 'protected' => true }, { 'protected_settings' => { 'vocabulary' => true, 'copyable' => true } },
     { 'protected_settings' => { 'media' => true } }, { 'categories' => ['protected_vocabulary'] }].each do |flags|
      data = bundle(page(2), page(1, [2], flags))
      expect { Converters::ApiJsonBundle.import(data, owner) }.to raise_error(/protected boards/)
    end
  end

  it 'reports omissions to the JSON upload client' do
    result = Board.import_json_bundle(owner.global_id, bundle(page(1, [2]), page(2, [], 'protected' => true)))
    expect(result.length).to eq(1)
    expect(result.first['skipped_protected']).to eq(1)
  end

  it 'rejects protected CoughDrop OBF data even if its key matches the importing account' do
    root = page(1, [], 'ext_coughdrop_settings' => { 'protected' => true, 'key' => "#{owner.user_name}/home" })
    expect(Board).not_to receive(:process_new)
    expect { Converters::LingoLinq.from_obf(root, { 'user' => owner, 'private_import' => true }) }.to raise_error(/protected boards/)
  end

  it 'reads the original SweetSuite flag from an actual OBZ archive before any board is created' do
    locked = page(2, [], 'ext_sweetsuite_settings' => { 'protected' => true, 'key' => 'test/b2' })
    content = { 'boards' => [page(1, [2, 3]), locked, page(3)], 'images' => [], 'sounds' => [] }
    expect(Board).to receive(:process_new).twice.and_call_original
    Tempfile.create(['test-set', '.obz']) do |file|
      file.close
      OBF::External.to_obz(content, file.path, {})
      boards = Converters::LingoLinq.from_obz(file.path, { 'user' => owner, 'private_import' => true })
      expect(boards.map { |b| b.reload.settings['name'] }).to eq(['Page 1', 'Page 3'])
      expect(boards.first.buttons.map { |b| b.dig('load_board', 'id') }).to eq([nil, boards.last.global_id])
    end
  end

  it 'excludes protected OBZ pages before preloading, preserving navigation to the other pages' do
    content = { 'boards' => [page(1, [2, 3]), page(2, [], 'ext_coughdrop_settings' => { 'protected' => true }), page(3)], 'images' => [], 'sounds' => [] }
    expect(Board).to receive(:process_new).twice.and_call_original
    boards = Converters::LingoLinq.from_external_nested(content, { 'user' => owner, 'private_import' => true })
    expect(boards.map { |b| b.reload.settings['name'] }).to eq(['Page 1', 'Page 3'])
    expect(boards.first.buttons.map { |b| b.dig('load_board', 'id') }).to eq([nil, boards.last.global_id])
  end
end
