require 'spec_helper'

# ImportGuard watches a board or sound import from a separate process and stops it past a memory or
# time ceiling. The job under watch here is always a forked stand-in, never the spec process.
describe ImportGuard do
  def rss_kb(pid)
    File.read("/proc/#{pid}/status")[/VmRSS:\s+(\d+)/, 1].to_i
  end

  def reap(pid)
    Process.wait2(pid)[1]
  rescue Errno::ECHILD
    nil
  end

  # Stand-ins this example forked; any still running at the end are killed and reaped.
  def stand_in(&block)
    pid = fork(&block)
    (@stand_ins ||= []) << pid
    pid
  end

  after(:each) do
    (@stand_ins || []).each do |pid|
      begin
        Process.kill(:KILL, pid)
      rescue Errno::ESRCH
        nil
      end
      reap(pid)
    end
  end

  # Runs `watch` and returns the watcher's pid alongside the block's value.
  def watch_capturing_watcher(&block)
    watcher = nil
    allow(ImportGuard).to receive(:stop).and_wrap_original { |original, pid| watcher = pid; original.call(pid) }
    value = ImportGuard.watch(123, max_rss_kb: 10**9, max_seconds: 60, poll: 0.05, &block)
    [value, watcher]
  end

  def gone?(pid)
    Process.kill(0, pid)
    false
  rescue Errno::ESRCH
    true
  end

  describe "monitor" do
    it "kills a job past its time ceiling and reports why" do
      pid = stand_in { sleep 30; exit!(0) }
      reasons = []
      reason = ImportGuard.monitor(pid, max_rss_kb: 10**9, max_seconds: 0.3, poll: 0.05) { |r| reasons << r }
      expect(reason).to eq(:time)
      expect(reasons).to eq([:time])
      status = reap(pid)
      expect(status.signaled?).to eq(true)
      expect(status.termsig).to eq(Signal.list['KILL'])
    end

    it "kills a job past its memory ceiling and reports why" do
      limit = rss_kb(Process.pid) + 100 * 1024
      pid = stand_in { s = 'x' * (300 * 1024 * 1024); sleep 30; exit!(s.length > 0 ? 0 : 1) }
      reasons = []
      reason = ImportGuard.monitor(pid, max_rss_kb: limit, max_seconds: 60, poll: 0.05) { |r| reasons << r }
      expect(reason).to eq(:memory)
      expect(reasons).to eq([:memory])
      expect(reap(pid).termsig).to eq(Signal.list['KILL'])
    end

    it "leaves a job that stays under its ceilings alone and returns when it ends" do
      pid = stand_in { sleep 0.3; exit!(0) }
      reasons = []
      waiter = Thread.new { reap(pid) }
      reason = ImportGuard.monitor(pid, max_rss_kb: 10**9, max_seconds: 60, poll: 0.05) { |r| reasons << r }
      expect(reason).to eq(nil)
      expect(reasons).to eq([])
      expect(waiter.value.exitstatus).to eq(0)
    end
  end

  describe "watch" do
    it "stops the job from outside when the block runs past the ceiling, and runs the breach handler" do
      marker = File.join(Dir.mktmpdir, 'breach')
      allow(ImportGuard).to receive(:on_breach) { |_id, reason| File.write(marker, reason.to_s) }
      pid = stand_in do
        ImportGuard.watch(123, max_rss_kb: 10**9, max_seconds: 0.3, poll: 0.05) { sleep 30 }
        exit!(0)
      end
      status = reap(pid)
      expect(status.termsig).to eq(Signal.list['KILL'])
      deadline = Time.now + 5
      sleep 0.05 until File.exist?(marker) || Time.now > deadline
      expect(File.read(marker)).to eq('time')
    end

    it "returns the block's value and stops its watcher when the block finishes" do
      expect(ImportGuard).not_to receive(:on_breach)
      value, watcher = watch_capturing_watcher { 42 }
      expect(value).to eq(42)
      expect(watcher).to be_a(Integer)
      expect(gone?(watcher)).to eq(true)
    end

    it "stops its watcher when the block raises" do
      watcher = nil
      allow(ImportGuard).to receive(:stop).and_wrap_original { |original, pid| watcher = pid; original.call(pid) }
      expect {
        ImportGuard.watch(123, max_rss_kb: 10**9, max_seconds: 60, poll: 0.05) { raise "boom" }
      }.to raise_error("boom")
      expect(gone?(watcher)).to eq(true)
    end
  end

  describe "on_breach" do
    it "marks the progress errored with a plain message" do
      progress = Progress.create(settings: { 'state' => 'started' })
      expect(ActiveRecord::Base).to receive(:establish_connection)
      ImportGuard.on_breach(progress.id, :memory)
      progress.reload
      expect(progress.settings['state']).to eq('errored')
      expect(progress.settings['error']).to eq(ImportGuard::MESSAGES[:memory])
      expect(progress.finished_at).not_to eq(nil)
    end

    it "leaves a progress that already finished alone" do
      progress = Progress.create(settings: { 'state' => 'finished' }, finished_at: Time.now)
      allow(ActiveRecord::Base).to receive(:establish_connection)
      ImportGuard.on_breach(progress.id, :time)
      expect(progress.reload.settings['state']).to eq('finished')
    end
  end

  describe "Progress.perform_action" do
    it "runs board and sound imports under the guard" do
      expect(ImportGuard.guarded?('Board', 'import')).to eq(true)
      expect(ImportGuard.guarded?('ButtonSound', 'import_for')).to eq(true)
      expect(ImportGuard.guarded?('Board', 'import_json_bundle')).to eq(true)
      expect(ImportGuard.guarded?('Board', 'export')).to eq(false)
      progress = Progress.create(settings: { 'class' => 'Board', 'method' => 'import', 'arguments' => ['1_1', 'https://example.com/a.obz'] })
      expect(ImportGuard).to receive(:watch).with(progress.id).and_return(nil)
      Progress.perform_action(progress.id)
    end

    it "runs other jobs without the guard" do
      progress = Progress.create(settings: { 'class' => 'Board', 'method' => 'refresh_stats', 'arguments' => [] })
      expect(ImportGuard).not_to receive(:watch)
      expect(Board).to receive(:refresh_stats).and_return(true)
      Progress.perform_action(progress.id)
    end
  end
end
