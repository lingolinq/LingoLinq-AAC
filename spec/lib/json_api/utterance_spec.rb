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
      json = JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: supervisor)
      expect(json['prior']['text']).to eq('time for lunch')
      expect(json['prior']['author']).to eq({
        'id' => supervisor.global_id,
        'name' => supervisor.user_name,
        'image_url' => "#{JsonApi::Json.absolute_host}/avatars/avatar-#{supervisor.id % 10}.png"
      })
    end

    it "does not quote the earlier note on a reply page shared with an outside contact" do
      communicator = User.create
      author = User.create
      d = Device.create(user: author)
      note = LogSession.create(log_type: 'note', user: communicator, author: author, device: d, data: {'note' => {'text' => 'time for lunch'}})
      utterance = Utterance.create(user: communicator, data: {'sentence' => 'ok', 'share_user_ids' => ["#{communicator.global_id}xabc123"], 'reply_ids' => {'0' => note.global_id}})
      json = JsonApi::Utterance.build_json(utterance, reply_code: 'abcA')
      expect(json['prior']).to eq(nil)
      expect(json['sentence']).to eq('ok')
    end

    it "quotes the earlier note on the reply page only to a signed-in viewer who may read it" do
      communicator = User.create
      author = User.create
      modeler = User.create
      User.link_supervisor_to_user(modeler, communicator, nil, 'modeling_only')
      d = Device.create(user: author)
      note = LogSession.create(log_type: 'note', user: communicator, author: communicator, device: d, data: {'note' => {'text' => 'time for lunch'}})
      # The share target is the communicator, who wrote the note; the page must still judge the viewer.
      utterance = Utterance.create(user: communicator, data: {'sentence' => 'ok', 'share_user_ids' => [communicator.global_id], 'reply_ids' => {'0' => note.global_id}})
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA')['prior']).to eq(nil)
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: modeler.reload)['prior']).to eq(nil)
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: communicator.reload)['prior']['text']).to eq('time for lunch')
    end

    it "does not quote the account's own note to a valet session viewing the reply page" do
      communicator = User.create
      d = Device.create(user: communicator)
      note = LogSession.create(log_type: 'note', user: communicator, author: communicator, device: d, data: {'note' => {'text' => 'time for lunch'}})
      utterance = Utterance.create(user: communicator, data: {'sentence' => 'ok', 'share_user_ids' => [communicator.global_id], 'reply_ids' => {'0' => note.global_id}})
      valet = User.find(communicator.id)
      valet.assert_valet_mode!
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: valet)['prior']).to eq(nil)
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: User.find(communicator.id))['prior']['text']).to eq('time for lunch')
    end

    it "does not quote a sentence shared with the account to a valet session viewing the reply page" do
      speaker = User.create
      viewer = User.create
      earlier = Utterance.create(user: speaker, data: {'sentence' => 'want juice', 'share_user_ids' => [viewer.global_id]})
      utterance = Utterance.create(user: speaker, data: {'sentence' => 'ok', 'share_user_ids' => [viewer.global_id], 'reply_ids' => {'0' => earlier.global_id}})
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: User.find(viewer.id))['prior']['text']).to eq('want juice')
      valet = User.find(viewer.id)
      valet.assert_valet_mode!
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: valet)['prior']).to eq(nil)
    end

    it "quotes a note someone else wrote to a full supervisor viewing the reply page" do
      communicator = User.create
      author = User.create
      supervisor = User.create
      User.link_supervisor_to_user(supervisor, communicator)
      d = Device.create(user: author)
      note = LogSession.create(log_type: 'note', user: communicator, author: author, device: d, data: {'note' => {'text' => 'time for lunch'}})
      utterance = Utterance.create(user: communicator, data: {'sentence' => 'ok', 'share_user_ids' => [supervisor.global_id], 'reply_ids' => {'0' => note.global_id}})
      prior = JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: supervisor.reload)['prior']
      expect(prior['text']).to eq('time for lunch')
      expect(prior['author']['id']).to eq(author.global_id)
    end

    it "does not quote a private note to someone acting as its owner on the reply page" do
      communicator = User.create
      communicator.settings['preferences']['private_logging'] = true
      communicator.save
      admin = User.create
      author = User.create
      d = Device.create(user: author)
      note = LogSession.create(log_type: 'note', user: communicator, author: author, device: d, data: {'note' => {'text' => 'private'}})
      utterance = Utterance.create(user: communicator, data: {'sentence' => 'ok', 'share_user_ids' => [communicator.global_id], 'reply_ids' => {'0' => note.global_id}})
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: communicator.reload, true_user: admin)['prior']).to eq(nil)
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: communicator)['prior']['text']).to eq('private')
    end

    it "does not quote the owner's own private note to someone acting as the owner" do
      communicator = User.create
      communicator.settings['preferences']['private_logging'] = true
      communicator.save
      admin = User.create
      d = Device.create(user: communicator)
      note = LogSession.create(log_type: 'note', user: communicator, author: communicator, device: d, data: {'note' => {'text' => 'my own'}})
      utterance = Utterance.create(user: communicator, data: {'sentence' => 'ok', 'share_user_ids' => [communicator.global_id], 'reply_ids' => {'0' => note.global_id}})
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: communicator.reload, true_user: admin)['prior']).to eq(nil)
      expect(JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: communicator)['prior']['text']).to eq('my own')
    end

    it "judges a shared sentence by the person acting, and only an exact user id or that user's contacts" do
      communicator = User.create
      communicator.settings['preferences']['private_logging'] = true
      communicator.save
      supervisor = User.create
      User.link_supervisor_to_user(supervisor, communicator)
      admin = User.create
      earlier = Utterance.create(user: communicator, data: {'sentence' => 'want juice', 'share_user_ids' => [supervisor.global_id]})
      reply = Utterance.create(user: communicator, data: {'sentence' => 'ok', 'share_user_ids' => [supervisor.global_id], 'reply_ids' => {'0' => earlier.global_id}})
      expect(JsonApi::Utterance.build_json(reply, reply_code: 'abcA', permissions: supervisor.reload)['prior']['text']).to eq('want juice')
      expect(JsonApi::Utterance.build_json(reply, reply_code: 'abcA', permissions: supervisor, true_user: admin)['prior']).to eq(nil)
      # "<id>0x..." is another user's contact, not this user's.
      earlier.data['share_user_ids'] = ["#{supervisor.global_id}0xabc"]
      earlier.save
      expect(JsonApi::Utterance.build_json(reply.reload, reply_code: 'abcA', permissions: supervisor)['prior']).to eq(nil)
    end

    it "keeps the earlier author on the reply page when the earlier note has no text" do
      communicator = User.create
      supervisor = User.create
      d = Device.create(user: supervisor)
      note = LogSession.create(log_type: 'note', user: communicator, author: supervisor, device: d, data: {'note' => {}})
      utterance = Utterance.create(user: communicator, data: {'sentence' => 'ok', 'share_user_ids' => [supervisor.global_id], 'reply_ids' => {'0' => note.global_id}})
      prior = JsonApi::Utterance.build_json(utterance, reply_code: 'abcA', permissions: supervisor)['prior']
      expect(prior['text']).to eq(nil)
      expect(prior['author']['id']).to eq(supervisor.global_id)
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
