require 'spec_helper'

describe JsonApi::Utterance do
  it "should have defined pagination defaults" do
    expect(JsonApi::Utterance::TYPE_KEY).to eq('utterance')
    expect(JsonApi::Utterance::DEFAULT_PAGE).to eq(10)
    expect(JsonApi::Utterance::MAX_PAGE).to eq(25)
  end

  describe "build_json" do
    it "shows the earlier author's default avatar on the app's own host on the reply page" do
      communicator = User.create
      supervisor = User.create
      d = Device.create(user: supervisor)
      note = LogSession.create(log_type: 'note', user: communicator, author: supervisor, device: d, data: {'note' => {'text' => 'time for lunch'}})
      utterance = Utterance.create(user: communicator, data: {'sentence' => 'ok', 'share_user_ids' => [supervisor.global_id], 'reply_ids' => {'0' => note.global_id}})
      json = JsonApi::Utterance.build_json(utterance, reply_code: 'abcA')
      expect(json['prior']['text']).to eq('time for lunch')
      expect(json['prior']['author']).to eq({
        'id' => supervisor.global_id,
        'name' => supervisor.user_name,
        'image_url' => "#{JsonApi::Json.absolute_host}/avatars/avatar-#{supervisor.id % 10}.png"
      })
    end

    it "should not include unlisted settings" do
      user = User.create
      u = Utterance.create(:user => user, :data => {'asdf' => '1234'})
      expect(JsonApi::Utterance.build_json(u).keys).not_to be_include('asdf')
    end
    
    it "should include appropriate attributes" do
      user = User.create
      u = Utterance.create(:user => user)
      ['id', 'link', 'button_list', 'sentence', 'image_url'].each do |key|
        expect(JsonApi::Utterance.build_json(u).keys).to be_include(key)
      end
    end
  end
end
