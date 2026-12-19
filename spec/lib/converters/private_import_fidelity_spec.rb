require 'spec_helper'

describe 'Private import fidelity' do
  let(:owner) { User.create }

  def page(id, links = [])
    { 'id' => id, 'buttons' => links.map { |target| { 'load_board' => { 'id' => target } } } }
  end

  it 'keeps independent pages and shared children but drops descendants reached only through a blocked page' do
    root = page('a', ['b'])
    blocked = page('b', %w[c d])
    blocked['protected'] = true
    independent = page('e', %w[d b])
    allowed = Converters::ImportProtection.permitted([root, blocked, page('c'), page('d'), independent])
    expect(allowed.map { |b| b['id'] }).to eq(%w[a d e])
    expect(independent['buttons'].map { |b| b.dig('load_board', 'id') }).to eq(['d', nil])
  end

  it 'preserves an authorized library symbol in the original OBF picker without the new flag' do
    image = ButtonImage.create!(url: 'https://example.com/libraries/original.png',
                                settings: { 'protected' => true, 'protected_source' => 'pcs' })
    allow(owner).to receive(:enabled_protected_sources).and_return(['pcs'])
    allow(FeatureFlags).to receive(:feature_enabled_for?).and_return(false)
    file = { 'format' => 'open-board-0.1', 'name' => 'Test', 'id' => 'home',
             'grid' => { 'rows' => 1, 'columns' => 1, 'order' => [[1]] },
             'buttons' => [{ 'id' => 1, 'label' => 'Open', 'image_id' => 'img' }],
             'images' => [{ 'id' => 'img', 'ext_lingolinq_protected' => true,
                            'ext_lingolinq_protected_source' => 'pcs',
                            'data_url' => "#{JsonApi::Json.current_host}/api/v1/images/#{image.global_id}" }] }
    response = OpenStruct.new(body: file.to_json, headers: { 'Content-Type' => 'application/obf' }, success?: true)
    expect(SafeHttp).to receive(:get).with('https://example.com/home.obf').and_return(response)
    board = Converters::Utils.remote_to_boards(owner, 'https://example.com/home.obf').first.reload
    expect(board.public).to be(false)
    expect(board.buttons.first['image_id']).to eq(image.global_id)
  end

  def import_image(image, user)
    obj = { 'format' => 'open-board-0.1', 'name' => 'Test', 'id' => 'test',
            'grid' => { 'rows' => 1, 'columns' => 1, 'order' => [[1]] },
            'buttons' => [{ 'id' => 1, 'label' => 'Open', 'image_id' => 'img' }],
            'images' => [{ 'id' => 'img', 'ext_lingolinq_protected' => true,
                           'ext_lingolinq_protected_source' => 'pcs',
                           'data_url' => "#{JsonApi::Json.current_host}/api/v1/images/#{image.global_id}" }] }
    Converters::LingoLinq.from_external(obj, { 'user' => user, 'private_import' => true }).reload.buttons.first['image_id']
  end

  it 'reuses a licensed local original only with permission on both the record and its source' do
    image = ButtonImage.create!(user: owner, url: 'https://example.com/original.png',
                                settings: { 'protected' => true, 'protected_source' => 'pcs' })
    other = User.create
    allow(other).to receive(:enabled_protected_sources).and_return(['pcs'])
    expect(import_image(image, other)).not_to eq(image.global_id)
    allow(owner).to receive(:enabled_protected_sources).and_return([])
    expect(import_image(image, owner)).not_to eq(image.global_id)
    allow(owner).to receive(:enabled_protected_sources).and_return(['pcs'])
    expect(import_image(image, owner)).to eq(image.global_id)
  end
end
