require 'spec_helper'

describe 'Compact board media' do
  let(:owner) { User.create }

  def bundle
    board = { 'id' => '1_10', 'key' => 'test/home', 'name' => 'Test', 'protected_settings' => { 'media' => true, 'media_sources' => ['pcs'] },
              'grid' => { 'rows' => 1, 'columns' => 2, 'order' => [[1, 2]] },
              'buttons' => [{ 'id' => 1, 'label' => 'Open', 'image_id' => '1_1', 'hide_label' => true },
                            { 'id' => 2, 'label' => 'Close', 'image_id' => '1_2', 'sound_id' => '1_2' }],
              'image_urls' => { '1_1' => 'https://example.com/free.png', '1_2' => 'https://example.com/paid.png' },
              'sound_urls' => { '1_2' => 'https://example.com/paid.mp3' } }
    { 'root' => 'test/home', 'boards' => [{ 'key' => 'test/home', 'data' => { 'board' => board } }] }
  end

  it 'reports affected buttons once each for an older export, keeps labels visible and withholds unknown URLs' do
    expect_any_instance_of(ButtonImage).not_to receive(:upload_to_remote)
    result = Board.import_json_bundle(owner.global_id, bundle)
    board = Board.find_by_global_id(result.first['id'])
    expect(board.public).to be(false)
    expect(board.buttons.first['hide_label']).to be_falsey
    expect(board.buttons.map { |b| b['label'] }).to eq(%w[Open Close])
    expect(board.images_and_sounds_for(nil).to_json).not_to include('example.com/')
    expect(result.first['media_fallback_buttons']).to eq(2)
  end

  it 'preserves free metadata through normalization and reports just the affected button' do
    # Simulate storage and verify the exact URL passed to the upload boundary.
    expect_any_instance_of(ButtonImage).to receive(:upload_to_remote).with('https://example.com/free.png') do |image, url|
      image.update!(url: url)
    end
    data = bundle
    data['boards'].first['data']['images'] = [{ 'id' => '1_1', 'protected' => false },
                                              { 'id' => '1_2', 'protected' => true, 'protected_source' => 'pcs' }]
    result = Board.import_json_bundle(owner.global_id, data)
    board = Board.find_by_global_id(result.first['id'])
    expect(ButtonImage.find_by_global_id(board.buttons.first['image_id']).url).to eq('https://example.com/free.png')
    expect(result.first['media_fallback_buttons']).to eq(1)
  end
end
