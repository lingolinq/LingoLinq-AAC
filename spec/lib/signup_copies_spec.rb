require 'spec_helper'

# #1143: the app waits for a signup copy of a board instead of copying the same board alongside it, so it needs to
# know which signup copies are still running. SignupCopies keeps that per user in Redis (UserBoardProvisioner records
# it; JsonApi::User reports it).
describe SignupCopies do
  let(:user) { User.create }

  def progress(attrs = {})
    Progress.create(attrs.merge(settings: {'class' => 'User', 'method' => 'copy_board_to_library', 'for_user_global_id' => user.global_id}))
  end

  describe ".record" do
    it "keeps each source board's progress for the user, and expires" do
      p1 = progress
      described_class.record(user, {'lingolinq/vocal-flair-60' => p1})
      key = described_class.redis_key(user)
      expect(RedisInit.default.hgetall(key)).to eq({'lingolinq/vocal-flair-60' => p1.global_id})
      expect(RedisInit.default.ttl(key)).to be > 0
    end

    it "writes nothing when nothing was scheduled" do
      described_class.record(user, {})
      described_class.record(user, {'lingolinq/vocal-flair-60' => nil})
      expect(RedisInit.default.exists?(described_class.redis_key(user))).to eq(false)
    end

    it "never raises: the user row is already saved when it runs" do
      allow(RedisInit.default).to receive(:multi).and_raise(Redis::CannotConnectError)
      expect { described_class.record(user, {'lingolinq/vocal-flair-60' => progress}) }.to_not raise_error
    end
  end

  describe ".pending" do
    it "lists the status url of each copy that has not finished" do
      running = progress(started_at: 1.minute.ago)
      queued = progress
      described_class.record(user, {'lingolinq/vocal-flair-60' => running, 'lingolinq/quick-core-60' => queued})
      expect(described_class.pending(user)).to eq({
        'lingolinq/vocal-flair-60' => "#{JsonApi::Json.current_host}/api/v1/progress/#{running.global_id}",
        'lingolinq/quick-core-60' => "#{JsonApi::Json.current_host}/api/v1/progress/#{queued.global_id}"
      })
    end

    it "leaves out finished, errored and deleted copies" do
      finished = progress(started_at: 2.minutes.ago, finished_at: 1.minute.ago)
      errored = progress(started_at: 2.minutes.ago, finished_at: 1.minute.ago)
      errored.settings['state'] = 'errored'
      errored.save
      gone = progress
      described_class.record(user, {'lingolinq/a' => finished, 'lingolinq/b' => errored, 'lingolinq/c' => gone})
      gone.destroy
      expect(described_class.pending(user)).to eq({})
    end

    it "is empty, with no database lookup, for a user with no record" do
      expect(Progress).to_not receive(:where)
      expect(described_class.pending(user)).to eq({})
    end

    it "is empty when Redis cannot be read" do
      allow(RedisInit.default).to receive(:hgetall).and_raise(Redis::CannotConnectError)
      expect(described_class.pending(user)).to eq({})
    end
  end

  # A start code's FULL home-board copy (Organization.parse_activation_code, a copy_to_home_board job) can take
  # minutes, so the app waits for it longer than for a library copy (utils/board-copy.js signup_copy_timeout;
  # docs/task-management/2026-12-07_org-home-board-library.md, dual review round 1, fix 5).
  describe ".pending_home_copies" do
    def home_copy(attrs = {})
      Progress.create(attrs.merge(settings: {'class' => 'User', 'method' => 'copy_to_home_board', 'id' => user.id}))
    end

    it "lists the source board keys of unfinished home-board copies only" do
      running = home_copy(started_at: 1.minute.ago)
      done = home_copy(started_at: 2.minutes.ago, finished_at: 1.minute.ago)
      library = progress
      described_class.record(user, {'org/core' => running, 'org/done' => done, 'lingolinq/vocal-flair-60' => library})
      expect(described_class.pending_home_copies(user)).to eq(['org/core'])
    end

    it "is empty, with no database lookup, for a user with no record" do
      expect(Progress).to_not receive(:where)
      expect(described_class.pending_home_copies(user)).to eq([])
    end

    it "is empty when Redis cannot be read" do
      allow(RedisInit.default).to receive(:hgetall).and_raise(Redis::CannotConnectError)
      expect(described_class.pending_home_copies(user)).to eq([])
    end
  end
end
