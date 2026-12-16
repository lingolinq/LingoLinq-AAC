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
     { 'protected_settings' => { 'media' => true, 'vocabulary' => true } }, { 'categories' => ['protected_vocabulary'] }].each do |flags|
      data = bundle(page(2), page(1, [2], flags))
      expect { Converters::ApiJsonBundle.import(data, owner) }.to raise_error(/protected boards/)
    end
  end

  it 'keeps a media-only home and its links, skips mixed protection and falls back to text for protected voice audio' do
    root = page(1, [2, 3], 'protected' => true, 'protected_settings' => { 'media' => true })
    root['buttons'][1].merge!('sound_id' => '1_24', 'vocalization' => 'Open more')
    root['sound_urls'] = { '1_24' => 'https://example.com/restricted.mp3' }
    locked = page(2, [4], 'protected_settings' => { 'media' => true, 'vocabulary' => true })
    child = page(3, [1], 'protected_settings' => { 'media' => true })
    expect(ButtonSound).not_to receive(:create)
    boards = Converters::ApiJsonBundle.import(bundle(root, locked, child, page(4)), owner)
    expect(boards.map { |b| b.reload.settings['name'] }).to eq(['Page 1', 'Page 3'])
    expect(boards.map(&:public)).to eq([false, false])
    expect(boards.first.buttons.first['load_board']).to be_nil
    button = boards.first.buttons.last
    expect(button.dig('load_board', 'id')).to eq(boards.last.global_id)
    expect(button['sound_id']).to be_nil
    expect(button['vocalization']).to eq('Open more')
    expect(boards.last.buttons.first.dig('load_board', 'id')).to eq(boards.first.global_id)
  end

  it 'uses local free or premium symbols according to the current viewer, without fetching a restricted URL' do
    free = 'https://example.com/open.png'
    paid = 'https://example.com/licensed.png'
    %w[opensymbols pcs].each do |library|
      cache = LibraryCache.create!(library: library, locale: 'en')
      cache.add_word('Eat', { 'default' => true, 'url' => library == 'pcs' ? paid : free,
                              'protected' => library == 'pcs', 'protected_source' => library == 'pcs' ? 'pcs' : nil })
      cache.save!
    end
    root = page(1, [], 'protected' => true, 'protected_settings' => { 'media' => true, 'media_sources' => ['pcs'] })
    root['buttons'].first['image_id'] = '1_33'
    root['image_urls'] = { '1_33' => 'https://example.com/restricted.png' }
    expect_any_instance_of(ButtonImage).not_to receive(:upload_to_remote)
    board = Converters::ApiJsonBundle.import(bundle(root), owner).first.reload
    expect(board.buttons.first['image_id']).to be_present
    allow(owner).to receive(:enabled_protected_sources).and_return([])
    expect(board.images_and_sounds_for(owner)['images'].first['url']).to eq(free)
    allow(owner).to receive(:enabled_protected_sources).and_return(['pcs'])
    allow(owner).to receive(:subscription_hash).and_return({ 'extras_enabled' => true })
    expect(board.images_and_sounds_for(owner)['images'].first['url']).to eq(paid)
    expect(board.images_and_sounds_for(nil)['images'].to_json).not_to include(paid)
  end

  it 'accepts explicit media-only archive settings but refuses vocabulary ownership markers' do
    settings = { 'protected' => true, 'protected_settings' => { 'media' => true } }
    obj = page(1, [], 'ext_sweetsuite_settings' => settings)
    expect(Converters::ImportProtection.restricted?(obj)).to be_falsey
    settings['protected_user_id'] = '1_99'
    expect(Converters::ImportProtection.restricted?(obj)).to be_truthy
  end

  it 'uses text if a symbol is missing and preserves free media with the same id as gated audio' do
    root = page(1, [2, 2], 'protected_settings' => { 'media' => true })
    root['buttons'].first.merge!('image_id' => '1_55', 'hide_label' => true)
    root['buttons'].last.merge!('image_id' => '1_56', 'sound_id' => '1_56')
    data = bundle(root, page(2))
    payload = data['boards'].first['data']
    payload['images'] = [{ 'id' => '1_55', 'protected' => true },
                         { 'id' => '1_56', 'protected' => false, 'url' => 'https://example.com/free.png' }]
    payload['sounds'] = [{ 'id' => '1_56', 'protected' => true, 'url' => 'https://example.com/paid.mp3' }]
    expect_any_instance_of(ButtonImage).to receive(:upload_to_remote).with('https://example.com/free.png')
    expect(ButtonSound).not_to receive(:create)
    buttons = Converters::ApiJsonBundle.import(data, owner).first.reload.buttons
    expect(buttons.first['label']).to eq('Open')
    expect(buttons.first['hide_label']).to be_falsey
    expect(buttons.last['image_id']).to be_present
    expect(buttons.last['sound_id']).to be_nil
  end

  it 'does not let a media flag neutralize an outer vocabulary marker' do
    data = bundle(page(1, [], 'protected_settings' => { 'media' => true }))
    data['boards'].first['protected_settings'] = { 'vocabulary' => true }
    expect(Board).not_to receive(:process_new)
    expect { Converters::ApiJsonBundle.import(data, owner) }.to raise_error(/protected boards/)
  end

  it 'accepts an explicitly media-only CoughDrop archive for a different account' do
    settings = { 'key' => 'test/b1', 'protected' => true, 'protected_settings' => { 'media' => true } }
    root = page(1, [], 'ext_coughdrop_settings' => settings)
    imported = Converters::LingoLinq.from_obf(root, { 'user' => owner, 'private_import' => true })
    expect(imported.reload.public).to be(false)
    expect(imported.buttons.first['label']).to eq('Eat')
  end

  it 'redacts archive media markers before flattening a JSON bundle even without a board flag' do
    root = page(1)
    root['buttons'].first.merge!('image_id' => '1_20', 'sound_id' => '1_30')
    data = bundle(root)
    payload = data['boards'].first['data']
    payload['images'] = [{ 'id' => '1_20', 'ext_sweetsuite_protected_source' => 'pcs', 'url' => 'https://example.com/paid.png' }]
    payload['sounds'] = [{ 'id' => '1_30', 'ext_coughdrop_protected' => true, 'url' => 'https://example.com/paid.mp3' }]
    content = Converters::ApiJsonBundle.build_nested_content(data.with_indifferent_access)
    expect(content.to_json).not_to include('example.com/paid')
    expect(content['images'].first['protected_source']).to eq('pcs')
    expect(content['sounds'].first['protected']).to be(true)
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
