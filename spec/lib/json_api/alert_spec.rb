require 'spec_helper'

describe JsonApi::Alert do
  it 'should generate a valid alert' do
    u = User.create
    d = Device.create(user: u)
    utterance = Utterance.create(user: u, data: {'sentence' => 'how are you'})
    note = LogSession.create(user: u, author: u, device: d, log_type: 'note', data: {'note' => {'text' => 'ok cool'}})
    contact_note = LogSession.create(user: u, author: u, device: d, log_type: 'note', data: {'author_contact' => {'name' => 'Prius', 'bacon' => true}, 'note' => {'text' => 'ok whatevs'}})
    json = JsonApi::Alert.build_json(utterance)
    expect(json['id']).to eq(Webhook.get_record_code(utterance))
    expect(json['text']).to eq('how are you')
    expect(json['author']['name']).to eq(u.user_name)

    json = JsonApi::Alert.build_json(note)
    expect(json['id']).to eq(Webhook.get_record_code(note))
    expect(json['text']).to eq('ok cool')
    expect(json['author']['name']).to eq(u.user_name)

    json = JsonApi::Alert.build_json(contact_note)
    expect(json['id']).to eq(Webhook.get_record_code(contact_note))
    expect(json['text']).to eq('ok whatevs')
    expect(json['author']['name']).to eq('Prius')
    expect(json['author']['bacon']).to eq(nil)
  end

  describe "quoted earlier message" do
    def reply_quoting(communicator, quoted, device)
      LogSession.create(user: communicator, author: communicator, device: device, log_type: 'note', data: {'notify_user' => true, 'note' => {
        'text' => 'my reply', 'prior' => quoted.data['note']['text'],
        'prior_contact' => {'id' => quoted.author.global_id, 'name' => quoted.author.user_name},
        'prior_record_code' => Webhook.get_record_code(quoted)
      }})
    end

    it "keeps the message but drops the quote for a supervisor when the communicator logs privately" do
      communicator = User.create
      communicator.settings['preferences']['private_logging'] = true
      communicator.save
      sup = User.create
      User.link_supervisor_to_user(sup, communicator)
      d = Device.create(user: communicator)
      quoted = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'note' => {'text' => 'private words'}})
      reply = reply_quoting(communicator, quoted, d)
      json = JsonApi::Alert.build_json(reply, permissions: sup.reload)
      expect(json['text']).to eq('my reply')
      expect(json['prior']).to eq(nil)
      expect(json['prior_author']).to eq(nil)
      json = JsonApi::Alert.build_json(reply, permissions: communicator.reload)
      expect(json['prior']).to eq('private words')
      expect(json['prior_author']['id']).to eq(communicator.global_id)
    end

    it "drops the quote for a supervisor when the quoted note is older than the logging cutoff" do
      communicator = User.create
      communicator.settings['preferences']['logging_cutoff'] = 24
      communicator.save
      sup = User.create
      User.link_supervisor_to_user(sup, communicator)
      d = Device.create(user: communicator)
      quoted = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'note' => {'text' => 'old words'}})
      quoted.update_columns(started_at: 3.days.ago)
      reply = reply_quoting(communicator, quoted, d)
      expect(JsonApi::Alert.build_json(reply, permissions: sup.reload)['prior']).to eq(nil)
      quoted.update_columns(started_at: 1.hour.ago)
      expect(JsonApi::Alert.build_json(reply, permissions: sup.reload)['prior']).to eq('old words')
    end

    it "keeps the quote for the supervisor who wrote the quoted note, even under private logging" do
      communicator = User.create
      communicator.settings['preferences']['private_logging'] = true
      communicator.save
      sup = User.create
      User.link_supervisor_to_user(sup, communicator)
      d = Device.create(user: sup)
      quoted = LogSession.create(user: communicator, author: sup, device: d, log_type: 'note', data: {'note' => {'text' => 'from the supervisor'}})
      reply = reply_quoting(communicator, quoted, d)
      expect(JsonApi::Alert.build_json(reply, permissions: sup.reload)['prior']).to eq('from the supervisor')
    end

    it "drops a quote whose earlier record cannot be found" do
      communicator = User.create
      d = Device.create(user: communicator)
      quoted = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'note' => {'text' => 'gone'}})
      reply = reply_quoting(communicator, quoted, d)
      quoted.destroy
      expect(JsonApi::Alert.build_json(reply, permissions: communicator.reload)['prior']).to eq(nil)
    end

    it "drops the quote without failing when the saved record code is not text" do
      communicator = User.create
      d = Device.create(user: communicator)
      [5, {'a' => 1}, true, ['LogSession:1_1']].each do |code|
        reply = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'my reply', 'prior' => 'words', 'prior_record_code' => code}})
        json = JsonApi::Alert.build_json(reply, permissions: communicator.reload)
        expect(json['text']).to eq('my reply')
        expect(json['prior']).to eq(nil)
      end
    end

    it "drops a quote whose record code names anything but a note or a shared sentence" do
      communicator = User.create
      d = Device.create(user: communicator)
      session = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'session', data: {})
      ["User:#{communicator.global_id}", Webhook.get_record_code(session)].each do |code|
        reply = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'my reply', 'prior' => 'words', 'prior_record_code' => code}})
        expect(JsonApi::Alert.build_json(reply, permissions: communicator.reload)['prior']).to eq(nil)
      end
    end

    it "drops the quoted author too, even when there is no quoted text" do
      communicator = User.create
      communicator.settings['preferences']['private_logging'] = true
      communicator.save
      sup = User.create
      User.link_supervisor_to_user(sup, communicator)
      d = Device.create(user: communicator)
      quoted = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'note' => {'text' => 'private words'}})
      reply = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'my reply', 'prior_contact' => {'id' => 'abc', 'name' => 'Private Contact'}, 'prior_record_code' => Webhook.get_record_code(quoted)}})
      expect(JsonApi::Alert.build_json(reply, permissions: sup.reload)['prior_author']).to eq(nil)
      expect(JsonApi::Alert.build_json(reply, permissions: communicator.reload)['prior_author']['name']).to eq('Private Contact')
    end

    it "quotes a shared sentence to the communicator and to the supervisor it was shared with, not to another supervisor" do
      communicator = User.create
      communicator.settings['preferences']['private_logging'] = true
      communicator.save
      shared = User.create
      other = User.create
      User.link_supervisor_to_user(shared, communicator)
      User.link_supervisor_to_user(other, communicator)
      d = Device.create(user: communicator)
      sentence = Utterance.create(user: communicator, data: {'sentence' => 'want juice', 'share_user_ids' => [shared.global_id]})
      reply = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'notify_user' => true, 'note' => {'text' => 'my reply', 'prior' => 'want juice', 'prior_record_code' => Webhook.get_record_code(sentence)}})
      expect(JsonApi::Alert.build_json(reply, permissions: communicator.reload)['prior']).to eq('want juice')
      expect(JsonApi::Alert.build_json(reply, permissions: shared.reload)['prior']).to eq('want juice')
      expect(JsonApi::Alert.build_json(reply, permissions: other.reload)['prior']).to eq(nil)
    end

    it "always shows the communicator quotes in their own inbox when they hide all logs (0-hour cutoff)" do
      communicator = User.create
      communicator.settings['preferences']['logging_cutoff'] = 0
      communicator.save
      sup = User.create
      User.link_supervisor_to_user(sup, communicator)
      d = Device.create(user: sup)
      quoted = LogSession.create(user: communicator, author: sup, device: d, log_type: 'note', data: {'note' => {'text' => 'from the supervisor'}})
      quoted.update_columns(started_at: 2.hours.ago)
      reply = reply_quoting(communicator, quoted, d)
      expect(JsonApi::Alert.build_json(reply, permissions: communicator.reload)['prior']).to eq('from the supervisor')
    end

    it "gives only the communicator that exemption: a supervisor gets no quote at a 0-hour cutoff" do
      communicator = User.create
      communicator.settings['preferences']['logging_cutoff'] = 0
      communicator.save
      sup = User.create
      User.link_supervisor_to_user(sup, communicator)
      d = Device.create(user: communicator)
      quoted = LogSession.create(user: communicator, author: communicator, device: d, log_type: 'note', data: {'note' => {'text' => 'child words'}})
      quoted.update_columns(started_at: 2.hours.ago)
      reply = reply_quoting(communicator, quoted, d)
      expect(JsonApi::Alert.build_json(reply, permissions: sup.reload)['prior']).to eq(nil)
      expect(JsonApi::Log.build_json(reply, viewer: sup)['note']['prior']).to eq(nil)
      expect(LogSession.reply_quote_readable?(quoted, communicator, sup)).to eq(false)
    end

    it "holds the communicator to a cutoff other than 0, as the logs list does" do
      communicator = User.create
      communicator.settings['preferences']['logging_cutoff'] = 24
      communicator.save
      sup = User.create
      User.link_supervisor_to_user(sup, communicator)
      d = Device.create(user: sup)
      quoted = LogSession.create(user: communicator, author: sup, device: d, log_type: 'note', data: {'note' => {'text' => 'from the supervisor'}})
      quoted.update_columns(started_at: 3.days.ago)
      reply = reply_quoting(communicator, quoted, d)
      expect(JsonApi::Alert.build_json(reply, permissions: communicator.reload)['prior']).to eq(nil)
      quoted.update_columns(started_at: 1.hour.ago)
      expect(JsonApi::Alert.build_json(reply, permissions: communicator.reload)['prior']).to eq('from the supervisor')
    end
  end
end
