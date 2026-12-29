require 'spec_helper'
require 'rake'

# ImportGuard watches a board or sound import from a separate process and stops it past a memory or
# time ceiling. `watch` changes the process it runs in (process group, TMPDIR), so it always runs in a
# forked stand-in for the Resque job child, never in the spec process.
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

  # Runs the block in a stand-in job process; returns the block's value (nil if the stand-in was
  # killed) and the stand-in's exit status.
  def in_job(&block)
    reader, writer = IO.pipe
    pid = stand_in do
      reader.close
      value = begin
        block.call
      rescue Exception => e # rubocop:disable Lint/RescueException -- report anything to the spec
        "raised #{e.class}: #{e.message}"
      end
      writer.write(Marshal.dump(value))
      writer.close
      exit!(0)
    end
    writer.close
    data = reader.read
    reader.close
    status = reap(pid)
    [data.empty? ? nil : Marshal.load(data), status]
  end

  def wait_for(seconds = 5)
    deadline = Time.now + seconds
    sleep 0.05 until yield || Time.now > deadline
    yield
  end

  def gone?(pid)
    Process.kill(0, pid)
    false
  rescue Errno::ESRCH
    true
  end

  # Records on_breach calls in a file, since they happen in the watcher process.
  def record_breaches(dir)
    allow(ImportGuard).to receive(:on_breach) { |_id, reason, **| File.write(File.join(dir, 'breach'), reason.to_s) }
  end

  let(:scratch) { Dir.mktmpdir }
  after(:each) { FileUtils.rm_rf(scratch) }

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
      record_breaches(scratch)
      pid = stand_in do
        ImportGuard.watch(123, max_rss_kb: 10**9, max_seconds: 0.3, poll: 0.05) { sleep 30 }
        exit!(0)
      end
      status = reap(pid)
      expect(status.termsig).to eq(Signal.list['KILL'])
      expect(wait_for { File.exist?(File.join(scratch, 'breach')) }).to eq(true)
      expect(File.read(File.join(scratch, 'breach'))).to eq('time')
    end

    it "on a stop, also kills the commands the import started and removes its temp folder" do
      record_breaches(scratch)
      _, status = in_job do
        ImportGuard.watch(123, max_rss_kb: 10**9, max_seconds: 0.5, poll: 0.05) do
          File.write(File.join(scratch, 'tmpdir'), Dir.tmpdir)
          File.write(File.join(Dir.tmpdir, 'download'), 'x' * 1024)
          File.write(File.join(scratch, 'command'), Process.spawn('sleep', '30').to_s)
          sleep 30
        end
      end
      expect(status.termsig).to eq(Signal.list['KILL'])
      expect(wait_for { File.exist?(File.join(scratch, 'breach')) }).to eq(true)
      import_tmp = File.read(File.join(scratch, 'tmpdir'))
      expect(File.basename(import_tmp)).to start_with('import-guard-')
      expect(wait_for { !File.exist?(import_tmp) }).to eq(true)
      command = File.read(File.join(scratch, 'command')).to_i
      expect(wait_for { ImportGuard.rss_kb(command).nil? }).to eq(true)
    end

    it "marks the import errored, ends its commands and removes its temp folder when the job vanishes without a stop" do
      record_breaches(scratch)
      pid = stand_in do
        ImportGuard.watch(123, max_rss_kb: 10**9, max_seconds: 60, poll: 0.05) do
          File.write(File.join(scratch, 'command'), Process.spawn('sleep', '30').to_s)
          File.write(File.join(scratch, 'tmpdir'), Dir.tmpdir)
          sleep 30
        end
        exit!(0)
      end
      expect(wait_for { File.exist?(File.join(scratch, 'tmpdir')) }).to eq(true)
      Process.kill(:KILL, pid)
      reap(pid)
      expect(wait_for { File.exist?(File.join(scratch, 'breach')) }).to eq(true)
      expect(File.read(File.join(scratch, 'breach'))).to eq('gone')
      expect(wait_for { !File.exist?(File.read(File.join(scratch, 'tmpdir'))) }).to eq(true)
      command = File.read(File.join(scratch, 'command')).to_i
      expect(wait_for { ImportGuard.rss_kb(command).nil? }).to eq(true)
    end

    it "returns the block's value, stops its watcher and removes its temp folder when the block finishes" do
      record_breaches(scratch)
      value, status = in_job do
        watcher = nil
        allow(ImportGuard).to receive(:stop).and_wrap_original { |original, pid| watcher = pid; original.call(pid) }
        before = ENV['TMPDIR']
        inside = nil
        result = ImportGuard.watch(123, max_rss_kb: 10**9, max_seconds: 60, poll: 0.05) { inside = Dir.tmpdir; 42 }
        { result: result, watcher_gone: gone?(watcher), inside: inside, kept: File.exist?(inside), tmpdir_restored: ENV['TMPDIR'] == before }
      end
      expect(status.exitstatus).to eq(0)
      expect(value[:result]).to eq(42)
      expect(value[:watcher_gone]).to eq(true)
      expect(File.basename(value[:inside])).to start_with('import-guard-')
      expect(value[:kept]).to eq(false)
      expect(value[:tmpdir_restored]).to eq(true)
      sleep 0.2
      expect(File.exist?(File.join(scratch, 'breach'))).to eq(false)
    end

    it "stops its watcher and removes its temp folder when the block raises" do
      value, = in_job do
        watcher = nil
        allow(ImportGuard).to receive(:stop).and_wrap_original { |original, pid| watcher = pid; original.call(pid) }
        inside = nil
        begin
          ImportGuard.watch(123, max_rss_kb: 10**9, max_seconds: 60, poll: 0.05) { inside = Dir.tmpdir; raise "boom" }
        rescue RuntimeError => e
          raised = e.message
        end
        { raised: raised, watcher_gone: gone?(watcher), kept: File.exist?(inside) }
      end
      expect(value).to eq(raised: "boom", watcher_gone: true, kept: false)
    end

    it "removes import temp folders left behind by an earlier job" do
      value, = in_job do
        # Under this example's own folder, so a failure leaves nothing in the shared /tmp.
        ENV['TMPDIR'] = scratch
        old = Dir.mktmpdir('import-guard-')
        fresh = Dir.mktmpdir('import-guard-')
        File.utime(Time.now - ImportGuard::STALE_DIR_SECONDS - 60, Time.now - ImportGuard::STALE_DIR_SECONDS - 60, old)
        ImportGuard.watch(123, max_rss_kb: 10**9, max_seconds: 60, poll: 0.05) { nil }
        result = { old: File.exist?(old), fresh: File.exist?(fresh) }
        FileUtils.rm_rf(fresh)
        result
      end
      expect(value).to eq(old: false, fresh: true)
    end

    it "logs the job's peak memory and duration when it finishes" do
      value, = in_job do
        lines = []
        allow(Rails.logger).to receive(:info) { |msg| lines << msg.to_s }
        ImportGuard.watch(77, max_rss_kb: 10**9, max_seconds: 60, poll: 0.05) { nil }
        lines.grep(/ImportGuard/)
      end
      expect(value.length).to eq(1)
      expect(value[0]).to match(/progress=77 peak_rss_kb=\d+ seconds=\d/)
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

    it "marks a vanished job errored" do
      progress = Progress.create(settings: { 'state' => 'started' })
      allow(ActiveRecord::Base).to receive(:establish_connection)
      ImportGuard.on_breach(progress.id, :gone)
      progress.reload
      expect(progress.settings['state']).to eq('errored')
      expect(progress.settings['error']).to eq("the import stopped unexpectedly")
    end

    it "leaves a progress that already finished alone" do
      progress = Progress.create(settings: { 'state' => 'finished' }, finished_at: Time.now)
      allow(ActiveRecord::Base).to receive(:establish_connection)
      ImportGuard.on_breach(progress.id, :time)
      expect(progress.reload.settings['state']).to eq('finished')
    end

    it "logs why and how far the job got, without user data" do
      progress = Progress.create(settings: { 'state' => 'started' })
      allow(ActiveRecord::Base).to receive(:establish_connection)
      expect(Rails.logger).to receive(:warn).with("[ImportGuard] stopped progress=#{progress.id} reason=memory rss_kb=2048 seconds=3.0")
      ImportGuard.on_breach(progress.id, :memory, rss_kb: 2048, seconds: 3.04)
    end
  end

  describe "reap_orphans" do
    it "reaps finished child processes without waiting for running ones" do
      value, = in_job do
        done = fork { exit!(0) }
        running = fork { sleep 30 }
        sleep 0.3
        zombie_before = File.read("/proc/#{done}/status").match?(/^State:\s+Z/)
        started = Time.now
        ImportGuard.reap_orphans
        took = Time.now - started
        result = { zombie_before: zombie_before, reaped: !File.exist?("/proc/#{done}"), quick: took < 1, running_alive: !gone?(running) }
        Process.kill(:KILL, running)
        result
      end
      expect(value).to eq(zombie_before: true, reaped: true, quick: true, running_alive: true)
    end
  end

  describe "arming" do
    after(:each) { ImportGuard.instance_variable_set(:@armed, false) }

    it "is armed only by the Resque after_fork hook, in the job child" do
      expect(ImportGuard.armed?).to eq(false)
      load Rails.root.join('lib/tasks/resque.rake').to_s unless Rake::Task.task_defined?('resque:setup')
      before_fork = Resque.before_fork.dup
      after_fork = Resque.after_fork.dup
      begin
        Rake::Task['resque:setup'].execute
        expect(ImportGuard.armed?).to eq(false)
        allow(ActiveRecord::Base).to receive(:establish_connection)
        expect(ImportGuard).to receive(:reap_orphans)
        (Resque.before_fork - before_fork).each { |hook| hook.call(nil) }
        expect(ImportGuard.armed?).to eq(false)
        (Resque.after_fork - after_fork).each { |hook| hook.call(nil) }
        expect(ImportGuard.armed?).to eq(true)
      ensure
        Resque.before_fork = nil
        Resque.before_fork = before_fork unless before_fork.empty?
        Resque.after_fork = nil
        Resque.after_fork = after_fork unless after_fork.empty?
      end
    end
  end

  describe "Progress.perform_action" do
    it "lists board and sound imports as guarded" do
      expect(ImportGuard.guarded?('Board', 'import')).to eq(true)
      expect(ImportGuard.guarded?('ButtonSound', 'import_for')).to eq(true)
      expect(ImportGuard.guarded?('Board', 'import_json_bundle')).to eq(true)
      expect(ImportGuard.guarded?('Board', 'export')).to eq(false)
    end

    it "lists the log import as guarded" do
      expect(ImportGuard.guarded?('Exporter', 'process_log')).to eq(true)
      expect(ImportGuard.guarded?('Exporter', 'export_user')).to eq(false)
    end

    it "runs an import inside the guard when armed" do
      allow(ImportGuard).to receive(:armed?).and_return(true)
      progress = Progress.create(settings: { 'class' => 'Board', 'method' => 'import', 'arguments' => ['1_1', 'https://example.com/a.obz'] })
      inside = false
      expect(ImportGuard).to receive(:watch).with(progress.id) do |_id, &block|
        inside = true
        result = block.call
        inside = false
        result
      end
      expect(Board).to receive(:import).with('1_1', 'https://example.com/a.obz') do
        expect(inside).to eq(true)
        'imported'
      end
      Progress.perform_action(progress.id)
      expect(progress.reload.settings['result']).to eq('imported')
    end

    it "runs an import without the guard outside a Resque job child" do
      progress = Progress.create(settings: { 'class' => 'Board', 'method' => 'import', 'arguments' => ['1_1', 'https://example.com/a.obz'] })
      expect(ImportGuard).not_to receive(:watch)
      expect(Board).to receive(:import).and_return('imported')
      Progress.perform_action(progress.id)
      expect(progress.reload.settings['result']).to eq('imported')
    end

    it "runs other jobs without the guard" do
      allow(ImportGuard).to receive(:armed?).and_return(true)
      progress = Progress.create(settings: { 'class' => 'Board', 'method' => 'refresh_stats', 'arguments' => [] })
      expect(ImportGuard).not_to receive(:watch)
      expect(Board).to receive(:refresh_stats).and_return(true)
      Progress.perform_action(progress.id)
    end
  end
end
