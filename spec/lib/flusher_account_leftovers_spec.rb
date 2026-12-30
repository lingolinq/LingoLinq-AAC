require 'spec_helper'

# What account deletion and "delete logs" have to remove besides the records covered in
# spec/lib/flusher_spec.rb. Each example builds the rows through the code that writes them in use.
describe Flusher, "records left behind" do
  let(:uploads_bucket) { ENV['UPLOADS_S3_BUCKET'].presence || 'lingolinq-dev-uploads' }

  def user_with_email(name)
    User.process_new({ 'name' => name, 'user_name' => name, 'email' => "#{name}@example.com", 'password' => 'spec-password-1' }, {})
  end

  def board_with_image(owner, image, opts = {})
    board = Board.create!(user: owner)
    board.process_buttons([{ 'id' => '1', 'label' => 'dog', 'image_id' => image.global_id }], owner)
    board.save!
    board
  end

  def delete_account(user)
    Flusher.flush_user_completely(user.global_id, user.user_name)
    expect(User.where(id: user.id).count).to eq(0)
  end

  def add_profile_summary(user)
    session = LogSession.create!(user: user, author: user, device: Device.create!(user: user), log_type: 'profile',
                                 profile_id: 'cole', started_at: 1.hour.ago)
    session.data['profile'] = { 'id' => 'cole', 'template_id' => nil, 'summary' => 'needs support', 'summary_color' => [1, 2, 3] }
    session.save!
    LogSession.where(id: session.id).update_all(log_type: 'profile', profile_id: 'cole')
    extra = UserExtra.find_or_create_by(user: user)
    extra.process_profile('cole')
    extra.reload
  end

  describe "deleting an account" do
    it "removes the user's extras and saved phone contacts, and only theirs" do
      user = User.create
      other = User.create
      [user, other].each do |u|
        extra = UserExtra.find_or_create_by(user: u)
        extra.process_focus_words('Snack' => { 'updated' => Time.now.to_i, 'words' => 'apple' })
        RemoteTarget.find_or_assert('sms', '+15555550123', u)
      end
      delete_account(user)
      expect(UserExtra.pluck(:user_id)).to eq([other.id])
      expect(RemoteTarget.pluck(:user_id)).to eq([other.id])
    end

    it "removes the user's usage events, and only theirs" do
      user = User.create
      other = User.create
      [user, other, nil].each { |u| TelemetryEvent.process_new({ 'event_type' => 'route_visit', 'route' => 'index' }, user: u) }
      delete_account(user)
      expect(TelemetryEvent.pluck(:user_id)).to match_array([other.id, nil])
    end

    it "removes supervision records when either side deletes their account" do
      communicator = user_with_email('comm_one')
      supervisor = user_with_email('sup_one')
      SupervisorConsentService.new.request_access(supervisor: supervisor, lookup_key: communicator.user_name)
      kept = SupervisorRelationship.create!(supervisor_user: User.create, communicator_user: User.create)
      row = SupervisorRelationship.find_by(communicator_user_id: communicator.id)
      expect(row.consent_email_sent_to).to eq('comm_one@example.com')

      delete_account(communicator)
      expect(SupervisorRelationship.pluck(:id)).to eq([kept.id])
      delete_account(kept.supervisor_user)
      expect(SupervisorRelationship.count).to eq(0)
    end

    it "removes links other people hold that name the user, and keeps their other links" do
      supervisor = User.create
      other_supervisor = User.create
      communicator = User.create
      User.link_supervisor_to_user(supervisor, communicator)
      User.link_supervisor_to_user(other_supervisor, communicator)
      board = Board.create!(user: supervisor)
      board.share_with(communicator)
      expect(UserLink.where(user_id: communicator.id).count).to eq(3)
      delete_account(supervisor)
      links = UserLink.where(user_id: communicator.id)
      expect(links.map { |l| l.data['state']['supervisor_user_name'] }).to eq([other_supervisor.user_name])
      expect(communicator.reload.supervisors).to eq([other_supervisor])
    end

    it "keeps a share of a board that moved to another account in a merge" do
      source = User.create
      target = User.create
      friend = User.create
      board = Board.create!(user: source)
      board.share_with(friend)
      Flusher.transfer_user_content(source.global_id, source.user_name, target.global_id, target.user_name)
      delete_account(source)
      expect(UserLink.where(user_id: friend.id).count).to eq(1)
      expect(board.reload.shared_with?(friend.reload)).to eq(true)
    end

    it "removes deleted-board rows, board search text, old names and board versions", versioning: true do
      PaperTrail.request.whodunnit = 'user:spec'
      user = User.create
      other = User.create
      gone, live, theirs = [user, user, other].map { |u| Board.create!(user: u, public: true, settings: { 'name' => 'Snacks', 'locale' => 'en' }) }
      [gone, live, theirs].each { |b| BoardLocale.find_or_create_by!(board_id: b.id, locale: 'en') }
      theirs_deleted = Board.create!(user: other)
      theirs_deleted.destroy
      old_board_key = live.key
      old_user_name = user.user_name
      expect(live.rename_to("#{user.user_name}/renamed-board")).to eq(true)
      expect(user.rename_to('brand-new-name')).to eq(true)
      gone.reload.destroy
      expect(DeletedBoard.where(user_id: user.id).count).to eq(1)
      expect(OldKey.where(key: [old_board_key, old_user_name]).count).to eq(2)

      delete_account(user)
      expect(DeletedBoard.pluck(:user_id)).to eq([other.id])
      expect(BoardLocale.pluck(:board_id).uniq).to eq([theirs.id])
      expect(OldKey.count).to eq(0)
      expect(PaperTrail::Version.where(item_type: 'Board', item_id: [gone.id, live.id]).count).to eq(0)
      expect(PaperTrail::Version.where(item_type: 'Board', item_id: theirs_deleted.id).count).to be > 0
    end

    it "removes the versions of every board deleted under the same name", versioning: true do
      PaperTrail.request.whodunnit = 'user:spec'
      user = User.create
      ids = Array.new(3) do
        board = Board.create!(user: user, key: "#{user.user_name}/snacks")
        board.destroy
        board.id
      end
      expect(DeletedBoard.where(user_id: user.id).count).to eq(1)
      expect(PaperTrail::Version.where(item_type: 'Board', item_id: ids).pluck(:item_id).uniq).to match_array(ids)
      delete_account(user)
      expect(PaperTrail::Version.where(item_type: 'Board', item_id: ids).count).to eq(0)
    end

    it "keeps the versions of a deleted board that was restored and now belongs to someone else", versioning: true do
      PaperTrail.request.whodunnit = 'user:spec'
      user = User.create
      other = User.create
      board = Board.create!(user: user)
      board.destroy
      restored = DeletedBoard.find_by(board_id: board.id).restore!
      restored.user = other
      restored.save!
      delete_account(user)
      expect(DeletedBoard.count).to eq(0)
      expect(PaperTrail::Version.where(item_type: 'Board', item_id: restored.id).count).to be > 0
    end
  end

  describe "button pictures" do
    def picture(owner, name)
      url = "https://#{uploads_bucket}.s3.amazonaws.com/images/abc123/#{name}-pic.png"
      ButtonImage.create!(user: owner, removable: true, url: url)
    end

    it "removes the pictures the user uploaded, with their files" do
      user = User.create
      on_board = picture(user, 'one')
      loose = picture(user, 'two')
      theirs = picture(User.create, 'three')
      board_with_image(user, on_board)
      expect(BoardButtonImage.count).to eq(0)
      delete_account(user)
      expect(ButtonImage.pluck(:id)).to eq([theirs.id])
      expect(Worker.scheduled?(Uploader, :remote_remove, on_board.url)).to eq(true)
      expect(Worker.scheduled?(Uploader, :remote_remove, loose.url)).to eq(true)
    end

    it "keeps a picture that is on another person's board" do
      user = User.create
      other = User.create
      shared = picture(user, 'shared')
      board = board_with_image(other, shared)
      delete_account(user)
      expect(board.reload.known_button_images.map(&:id)).to eq([shared.id])
      expect(Worker.scheduled?(Uploader, :remote_remove, shared.url)).to eq(false)
    end

    it "keeps a picture that is on another person's board whose buttons are stored as shared content" do
      user = User.create
      other = User.create
      shared = picture(user, 'shared')
      board = board_with_image(other, shared)
      BoardContent.generate_from(board)
      expect(Board.find(board.id).settings['buttons']).to be_blank
      expect(Board.find(board.id).board_content_id).not_to eq(nil)
      delete_account(user)
      expect(ButtonImage.pluck(:id)).to eq([shared.id])
    end

    it "keeps pictures used by address: board icon, organization logo, goal badge and profile picture" do
      user = User.create
      other = User.create
      icon, logo, badge, avatar, unused = %w[icon logo badge avatar unused].map { |name| picture(user, "a&b-#{name}") }
      Board.create!(user: other, settings: { 'image_url' => icon.url })
      Organization.create!(settings: { 'image_url' => logo.url })
      goal = UserGoal.create!(user: other)
      goal.settings['badges'] = [{ 'image_url' => badge.url }]
      goal.save!
      other.settings['avatar_url'] = avatar.url
      other.save!
      delete_account(user)
      expect(ButtonImage.pluck(:id)).to match_array([icon.id, logo.id, badge.id, avatar.id])
      expect(ButtonImage.where(id: unused.id).count).to eq(0)
    end

    it "keeps a picture in a sentence another person shared, after their board is gone" do
      user = User.create
      other = User.create
      shared, own = %w[shared own].map { |name| picture(user, name) }
      Utterance.create!(user: other, data: { 'button_list' => [{ 'label' => 'park', 'image' => shared.url }], 'sentence' => 'park' })
      Utterance.create!(user: user, data: { 'button_list' => [{ 'label' => 'home', 'image' => own.url }], 'sentence' => 'home' })
      delete_account(user)
      expect(ButtonImage.pluck(:id)).to eq([shared.id])
    end

    it "removes only pictures older than the given time" do
      user = User.create
      old = picture(user, 'old')
      old.update_column(:created_at, 1.day.ago)
      recent = picture(user, 'recent')
      expect(Flusher.flush_user_images(user.id, 1.hour.ago.to_i)).to eq(1)
      expect(ButtonImage.pluck(:id)).to eq([recent.id])
    end

    it "removes an evaluation account's pictures when it is reset for the next person" do
      user = User.create
      user.settings['subscription'] = { 'eval_account' => true }
      user.save!
      device = Device.create!(user: user)
      old = picture(user, 'client')
      old.update_column(:created_at, 1.day.ago)
      expect(user.eval_account?).to eq(true)
      expect(user.reset_eval(device.global_id)).to eq(true)
      Worker.process_queues
      expect(ButtonImage.where(id: old.id).count).to eq(0)
      expect(User.where(id: user.id).count).to eq(1)
    end
  end

  describe "deleting logs" do
    it "removes the assessment summaries copied from the logs, and keeps the user's other extras" do
      user = User.create
      org = Organization.create!(settings: { 'total_licenses' => 1, 'communicator_profile' => { 'profile_id' => 'cole', 'frequency' => 1000 } })
      org.add_user(user.user_name, false, false)
      other = User.create
      extra = add_profile_summary(user.reload)
      add_profile_summary(other)
      extra.process_focus_words('Snack' => { 'updated' => Time.now.to_i, 'words' => 'apple' })
      link = UserLink.where(user_id: user.id).detect { |l| l.data['type'] == 'org_user' }
      link.data['state']['profile_id'] = 'cole'
      link.data['state']['profile_history'] = extra.settings['recent_profiles']['cole']
      link.save!
      expect(extra.settings['recent_profiles']['cole'].length).to eq(1)

      Flusher.flush_user_logs(user.global_id, user.user_name)
      expect(extra.reload.settings['recent_profiles']).to eq(nil)
      expect(extra.settings['focus_words'].keys).to eq(['Snack'])
      expect(link.reload.data['state']).not_to have_key('profile_history')
      expect(link.data['state']['profile_id']).to eq('cole')
      expect(UserExtra.find_by(user_id: other.id).settings['recent_profiles']['cole'].length).to eq(1)
    end
  end

  describe "flush_profile_summaries" do
    it "touches the user's row only after the link's own save has committed" do
      user = User.create
      org = Organization.create!(settings: { 'total_licenses' => 1 })
      org.add_user(user.user_name, false, false)
      link = UserLink.where(user_id: user.id).detect { |l| l.data['type'] == 'org_user' }
      link.data['state']['profile_history'] = [{ 'added' => 1 }]
      link.save!
      User.where(id: user.id).update_all(boards_updated_at: 2.days.ago)

      outside = UserLink.connection.open_transactions
      depths = []
      watcher = ActiveSupport::Notifications.subscribe('sql.active_record') do |*, payload|
        depths << UserLink.connection.open_transactions if payload[:sql].start_with?('UPDATE "users"')
      end
      begin
        Flusher.flush_profile_summaries(user)
      ensure
        ActiveSupport::Notifications.unsubscribe(watcher)
      end
      expect(depths).to eq([outside])
      expect(link.reload.data['state']).not_to have_key('profile_history')
      expect(user.reload.boards_updated_at).to be > 1.minute.ago
    end
  end

  describe "flush_leftovers" do
    it "removes these rows for accounts deleted earlier, and keeps the rows of live accounts" do
      gone = User.create
      live = User.create
      supervisor = User.create
      [gone, live].each do |u|
        UserExtra.find_or_create_by(user: u)
        RemoteTarget.find_or_assert('sms', '+15555550123', u)
        SupervisorRelationship.create!(supervisor_user: supervisor, communicator_user: u)
      end
      User.where(id: gone.id).delete_all
      counts = Flusher.flush_leftovers
      expect(counts.slice('user_extras', 'remote_targets', 'supervisor_relationships').values).to eq([1, 1, 1])
      expect(UserExtra.pluck(:user_id)).to eq([live.id])
      expect(RemoteTarget.pluck(:user_id)).to eq([live.id])
      expect(SupervisorRelationship.pluck(:communicator_user_id)).to eq([live.id])
    end
  end
end
