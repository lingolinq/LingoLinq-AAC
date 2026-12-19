require 'spec_helper'

describe 'Missing and substitute import media' do
  let(:owner) { User.create }

  it 'withholds substitute URLs even with an explicit false protection marker and reports missing records' do
    page = { 'id' => '1_30', 'key' => 'test/home', 'name' => 'Test',
             'protected_settings' => { 'media' => true },
             'grid' => { 'rows' => 1, 'columns' => 3, 'order' => [[1, 2, 3]] },
             'buttons' => [{ 'id' => 1, 'label' => 'Look', 'image_id' => '1_1' },
                           { 'id' => 2, 'label' => 'Open', 'image_id' => '1_2', 'hide_label' => true },
                           { 'id' => 3, 'label' => 'Speak', 'sound_id' => '1_3' }] }
    payload = { 'board' => page,
                'images' => [{ 'id' => '1_1', 'protected' => false, 'fallback' => true, 'url' => 'https://example.com/sub.png' }],
                'sounds' => [{ 'id' => '1_3', 'protected' => false, 'fallback' => true, 'url' => 'https://example.com/sub.mp3' }] }
    bundle = { 'root' => 'test/home', 'boards' => [{ 'key' => 'test/home', 'data' => payload }] }
    expect_any_instance_of(ButtonImage).not_to receive(:upload_to_remote)
    expect_any_instance_of(ButtonSound).not_to receive(:upload_to_remote)
    result = Board.import_json_bundle(owner.global_id, bundle)
    expect(result.first['media_fallback_buttons']).to eq(3)
    board = Board.find_by_global_id(result.first['id'])
    expect(board.buttons[1]['hide_label']).to be_falsey
    expect(board.buttons.map { |b| b['label'] }).to eq(%w[Look Open Speak])
    expect(board.images_and_sounds_for(nil).to_json).not_to include('example.com/sub')
  end

  it 'treats a fallback marker as restricted independently of board and library settings' do
    expect(Converters::ImportMedia.gated?({ 'fallback' => true, 'protected' => false }, nil)).to be_truthy
  end
end
