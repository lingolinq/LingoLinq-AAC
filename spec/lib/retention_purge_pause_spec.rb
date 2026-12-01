require 'spec_helper'

# The pause switch for the two retention purges (#1282, Scot 2026-11-10: "a simple on/off flag
# for both purges so we can pause them without a deploy. They delete for good"). It is a stored
# Setting, not an env var: the deploy sets the scheduler Job's env with --set-env-vars, which
# replaces the whole set, so a pause set by hand on the Job would be lifted silently by the next
# deploy.
describe RetentionPurgePause do
  describe '.paused?' do
    it 'is false when the setting was never written' do
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(false)
      expect(RetentionPurgePause.paused?('cluster_locations')).to eq(false)
    end

    it 'is true for the documented pause value' do
      RetentionPurgePause.pause!('ai_api_logs')
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(true)
    end

    it 'is false again after resume!' do
      RetentionPurgePause.pause!('ai_api_logs')
      RetentionPurgePause.resume!('ai_api_logs')
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(false)
    end

    it 'reads only the named purge: pausing one leaves the other running' do
      RetentionPurgePause.pause!('cluster_locations')
      expect(RetentionPurgePause.paused?('cluster_locations')).to eq(true)
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(false)
    end

    # A hand-written value from the console can take any shape. Only an explicit "off" value
    # lets the purge run; anything else that is present pauses it, because the purge deletes
    # for good and a pause that silently does nothing is the worse failure.
    it 'treats an explicit off value as not paused' do
      ['false', 'FALSE', ' false ', '0', 'off', 'no', ''].each do |value|
        Setting.set(RetentionPurgePause.key('ai_api_logs'), value)
        expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(false), "expected #{value.inspect} not to pause"
      end
    end

    it 'treats any other present value as paused, including data written as a hash' do
      ['true', 'yes', '1', 'paused', 'legal hold'].each do |value|
        Setting.set(RetentionPurgePause.key('ai_api_logs'), value)
        expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(true), "expected #{value.inspect} to pause"
      end
      Setting.set(RetentionPurgePause.key('ai_api_logs'), {'paused' => true, 'by' => 'test'}, true)
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(true)
    end

    # Setting.set clears the Redis copy, but a row changed any other way (a hand edit, a
    # restore) does not, so reading through the cache could miss a pause for up to an hour.
    it 'reads the database each time, so a pause written straight to the row applies at once' do
      RetentionPurgePause.resume!('ai_api_logs')
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(false)
      Setting.find_by(key: RetentionPurgePause.key('ai_api_logs')).update!(value: 'true')
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(true)
    end

    it 'resumes a pause that was written as data' do
      Setting.set(RetentionPurgePause.key('ai_api_logs'), {'paused' => true, 'by' => 'test'}, true)
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(true)
      RetentionPurgePause.resume!('ai_api_logs')
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(false)
    end

    # The save must clear data itself, not rely on how the record was loaded: a record whose data
    # was already read keeps that hash unless resume! sets it to nil.
    it 'resumes a data pause even when the record has already read its data' do
      key = RetentionPurgePause.key('ai_api_logs')
      Setting.set(key, {'paused' => true}, true)
      record = Setting.find_by(key: key)
      expect(record.data).to eq({'paused' => true})
      allow(Setting).to receive(:find_or_initialize_by).with(key: key).and_return(record)
      RetentionPurgePause.resume!('ai_api_logs')
      expect(Setting.find_by(key: key).data).to be_nil
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(false)
    end

    # Setting.get returns `data || value`, so an off value stored as data would hide a pause
    # written to value, and the next run would delete rows the operator meant to keep.
    it 'pauses even when an off value was stored as data' do
      key = RetentionPurgePause.key('ai_api_logs')
      Setting.set(key, 'false', true)
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(false)
      RetentionPurgePause.pause!('ai_api_logs')
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(true)
    end

    it 'pauses even when the record has already read an off value from its data' do
      key = RetentionPurgePause.key('ai_api_logs')
      Setting.set(key, 'false', true)
      record = Setting.find_by(key: key)
      expect(record.data).to eq('false')
      allow(Setting).to receive(:find_or_initialize_by).with(key: key).and_return(record)
      RetentionPurgePause.pause!('ai_api_logs')
      expect(Setting.find_by(key: key).data).to be_nil
      expect(RetentionPurgePause.paused?('ai_api_logs')).to eq(true)
    end

    it 'refuses an unknown purge name rather than reporting it as running' do
      expect { RetentionPurgePause.paused?('ai_api_log') }.to raise_error(ArgumentError)
      expect { RetentionPurgePause.pause!('everything') }.to raise_error(ArgumentError)
    end
  end

  describe 'AiApiLog.purge_old_logs!' do
    let!(:old_row) do
      log = AiApiLog.create!(ai_provider: 'claude', request_type: 'word_prediction')
      log.update_column(:created_at, 13.months.ago)
      log
    end

    it 'deletes nothing and returns 0 while paused' do
      RetentionPurgePause.pause!('ai_api_logs')
      expect(AiApiLog.purge_old_logs!).to eq(0)
      expect(AiApiLog.exists?(old_row.id)).to eq(true)
    end

    it 'logs that it was skipped while paused' do
      RetentionPurgePause.pause!('ai_api_logs')
      expect(Rails.logger).to receive(:warn).with(/AiApiLog\.purge_old_logs! paused/)
      AiApiLog.purge_old_logs!
    end

    it 'deletes the old row again once resumed' do
      RetentionPurgePause.pause!('ai_api_logs')
      AiApiLog.purge_old_logs!
      RetentionPurgePause.resume!('ai_api_logs')
      expect(AiApiLog.purge_old_logs!).to eq(1)
      expect(AiApiLog.exists?(old_row.id)).to eq(false)
    end

    it 'is not paused by the location cluster switch' do
      RetentionPurgePause.pause!('cluster_locations')
      expect(AiApiLog.purge_old_logs!).to eq(1)
    end
  end

  # A zero or negative window from the console would match every row.
  it 'refuses a window under one month on either purge' do
    [0, -1, 1.5, '12', nil, 1.second, 12.months].each do |months|
      expect { AiApiLog.purge_old_logs!(months: months) }.to raise_error(ArgumentError)
      expect { ClusterLocation.purge_unused!(months: months) }.to raise_error(ArgumentError)
    end
  end

  describe 'AiFocusWordSet.purge_old_sets!' do
    let!(:old_set) do
      set = AiFocusWordSet.create!(scrubbed_prompt: 'zoo animals', locale: 'en', words: ['go'])
      set.update_columns(created_at: 13.months.ago)
      set
    end

    it 'deletes nothing and returns 0 while paused' do
      RetentionPurgePause.pause!('ai_focus_word_sets')
      expect(AiFocusWordSet.purge_old_sets!).to eq(0)
      expect(AiFocusWordSet.exists?(old_set.id)).to eq(true)
    end

    it 'deletes the old set again once resumed, and is not paused by the other switches' do
      RetentionPurgePause.pause!('ai_api_logs')
      RetentionPurgePause.pause!('cluster_locations')
      expect(AiFocusWordSet.purge_old_sets!).to eq(1)
      expect(AiFocusWordSet.exists?(old_set.id)).to eq(false)
    end
  end

  describe 'ClusterLocation.purge_unused!' do
    let!(:old_cluster) do
      c = ClusterLocation.create(user: User.create, cluster_type: 'ip_address', data: {'ip_address' => '10.0.0.1'})
      c.update_columns(updated_at: 13.months.ago, created_at: 13.months.ago)
      c
    end

    it 'deletes nothing and returns 0 while paused' do
      RetentionPurgePause.pause!('cluster_locations')
      expect(ClusterLocation.purge_unused!).to eq(0)
      expect(ClusterLocation.exists?(old_cluster.id)).to eq(true)
    end

    it 'logs that it was skipped while paused' do
      RetentionPurgePause.pause!('cluster_locations')
      expect(Rails.logger).to receive(:warn).with(/ClusterLocation\.purge_unused! paused/)
      ClusterLocation.purge_unused!
    end

    it 'deletes the old cluster again once resumed' do
      RetentionPurgePause.pause!('cluster_locations')
      ClusterLocation.purge_unused!
      RetentionPurgePause.resume!('cluster_locations')
      expect(ClusterLocation.purge_unused!).to eq(1)
      expect(ClusterLocation.exists?(old_cluster.id)).to eq(false)
    end

    it 'is not paused by the AI log switch' do
      RetentionPurgePause.pause!('ai_api_logs')
      expect(ClusterLocation.purge_unused!).to eq(1)
    end
  end
end
