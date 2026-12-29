require 'fileutils'
require 'tmpdir'

# Ceilings on one board or sound import job, whatever it spends its memory or time on.
#
# Progress.perform_action runs a board, sound or log import (Board.import, Board.import_json_bundle,
# ButtonSound.import_for, Exporter.process_log) inside `watch`, but only in the Resque child that runs the job: the
# worker forks one per job (FORK_PER_JOB is not set, resque worker.rb:829-831), and the after_fork
# hook in lib/tasks/resque.rake arms the guard there (resque runs it only when it forked,
# worker.rb:343-345). A console, a runner or an inline call runs the import unguarded, because
# `watch` changes the process it runs in.
#
# `watch` gives the job its own temporary folder (TMPDIR, read by Tempfile, Dir.mktmpdir and
# ImageMagick) and its own process group, then forks a watcher in a group of its own that reads the
# job's resident memory from /proc once per poll. Past the memory or time ceiling it kills the job's
# group with SIGKILL, which also ends the commands the job started but not the Resque parent or the
# watcher, then marks the progress errored and removes the folder. If the job disappears without a
# stop (the kernel's out-of-memory killer, Resque's kill after TERM_TIMEOUT), the watcher ends the
# rest of its group and marks it errored too: a normal finish stops the watcher first (`stop`, in `watch`'s ensure), so the watcher
# never sees one. The folder is removed on every path, because Resque ends a job with exit!
# (worker.rb:960), which skips Tempfile finalizers, and the container's /tmp is its memory.
#
# The watcher is a separate process because a thread inside the job cannot run while C code holds
# the GVL. SIGKILL, not TERM: TERM raises Resque::TermException, which BoyBand re-enqueues, so the
# same import would run again. A killed job is a DirtyExit in Resque's failed queue.
#
# ImportLimits (lib/import_limits.rb) still refuses most oversized files early and cheaply; these
# ceilings catch what it does not. The largest public example set peaked at 977 MB with Rails
# loaded (task log, 2026-12-28); the worker container has 2 GiB.
module ImportGuard
  MAX_RSS_MB = (ENV['IMPORT_MAX_RSS_MB'].presence || 1536).to_i
  MAX_SECONDS = (ENV['IMPORT_MAX_SECONDS'].presence || 1800).to_i
  POLL_SECONDS = 1.0
  # An import folder this old outlived its job and its watcher (both killed), so any job removes it.
  STALE_DIR_SECONDS = MAX_SECONDS * 2
  DIR_PREFIX = 'import-guard-'.freeze

  GUARDED = { 'Board' => %w[import import_json_bundle], 'ButtonSound' => %w[import_for], 'Exporter' => %w[process_log] }.freeze

  MESSAGES = {
    memory: "the import used too much memory and was stopped",
    time: "the import took too long and was stopped",
    gone: "the import stopped unexpectedly"
  }.freeze

  @armed = false

  def self.guarded?(class_name, method)
    GUARDED.fetch(class_name.to_s, []).include?(method.to_s)
  end

  # Called by the Resque after_fork hook, in the job child only.
  def self.arm!
    @armed = true
  end

  def self.armed?
    @armed
  end

  def self.watch(progress_id, max_rss_kb: MAX_RSS_MB * 1024, max_seconds: MAX_SECONDS, poll: POLL_SECONDS)
    started = monotonic
    base = Dir.tmpdir
    sweep_stale_dirs(base)
    dir = Dir.mktmpdir(DIR_PREFIX, base)
    previous_tmpdir = ENV['TMPDIR']
    watcher = nil
    begin
      ENV['TMPDIR'] = dir
      Process.setpgid(0, 0)
      job_pid = Process.pid
      watcher = fork do
        # Its own group, before it starts watching, so the group kill below never reaches it.
        Process.setpgid(0, 0)
        breach = nil
        monitor(job_pid, max_rss_kb: max_rss_kb, max_seconds: max_seconds, poll: poll, group: true) do |reason, rss_kb, seconds|
          breach = [reason, rss_kb, seconds]
        end
        unless breach
          # The job was killed from outside; end the commands it started too, so they release
          # their files. The group's id stays reserved while any member lives.
          begin
            Process.kill(:KILL, -job_pid)
          rescue Errno::ESRCH
            nil
          end
        end
        reason, rss_kb, seconds = breach || [:gone, nil, monotonic - started]
        on_breach(progress_id, reason, rss_kb: rss_kb, seconds: seconds)
        FileUtils.rm_rf(dir)
        exit!(0)
      end
      yield
    ensure
      stop(watcher) if watcher
      log_peak(progress_id, monotonic - started)
      previous_tmpdir.nil? ? ENV.delete('TMPDIR') : ENV['TMPDIR'] = previous_tmpdir
      FileUtils.rm_rf(dir)
    end
  end

  # Polls `pid` until it ends or passes a ceiling. On a breach: SIGKILL (to its process group when
  # `group`), then the block with the reason (:memory or :time), the resident KB and the seconds
  # elapsed; the reason is returned. Returns nil when the process ended by itself.
  def self.monitor(pid, max_rss_kb:, max_seconds:, poll:, group: false)
    started = monotonic
    loop do
      rss = rss_kb(pid)
      return nil if rss.nil?

      elapsed = monotonic - started
      reason = if rss > max_rss_kb
        :memory
      elsif elapsed > max_seconds
        :time
      end
      if reason
        begin
          Process.kill(:KILL, group ? -pid : pid)
        rescue Errno::ESRCH
          return nil
        end
        yield reason, rss, elapsed if block_given?
        return reason
      end
      sleep poll
    end
  end

  # Resident memory of a live process in KB; nil once it has ended (or is a zombie, which has none).
  def self.rss_kb(pid)
    status = File.read("/proc/#{pid}/status")
    return nil if status.match?(/^State:\s+Z/)

    status[/^VmRSS:\s+(\d+)/, 1]&.to_i || 0
  rescue Errno::ENOENT, Errno::ESRCH
    nil
  end

  # Runs in the watcher, after the job is killed or gone: the job's database connection died with it.
  # The log line carries ids and numbers only.
  def self.on_breach(progress_id, reason, rss_kb: nil, seconds: nil)
    Rails.logger.warn("[ImportGuard] stopped progress=#{progress_id} reason=#{reason} rss_kb=#{rss_kb} seconds=#{seconds&.round(1)}")
    ActiveRecord::Base.establish_connection
    progress = Progress.find_by(id: progress_id)
    return unless progress && !progress.finished_at

    progress.error!(Progress::ProgressError.new(MESSAGES.fetch(reason)))
  rescue StandardError => e
    Rails.logger.error("[ImportGuard] could not mark progress #{progress_id} errored: #{e.class}: #{e.message}")
  end

  def self.stop(watcher)
    Process.kill(:KILL, watcher)
  rescue Errno::ESRCH
    nil
  ensure
    begin
      Process.wait(watcher)
    rescue Errno::ECHILD
      nil
    end
  end

  # Runs in the Resque parent before each fork (lib/tasks/resque.rake). The parent is PID 1 in the
  # worker container (bin/docker-worker-entrypoint execs rake), so a watcher or command orphaned by a
  # killed job becomes its child, and Resque waits only for its own job child. Never blocks.
  def self.reap_orphans
    loop { break unless Process.wait(-1, Process::WNOHANG) }
  rescue Errno::ECHILD
    nil
  end

  # Peak resident memory of this job process (VmHWM, the same measure the ceiling uses), for tuning.
  def self.log_peak(progress_id, seconds)
    peak = File.read('/proc/self/status')[/^VmHWM:\s+(\d+)/, 1]
    Rails.logger.info("[ImportGuard] finished progress=#{progress_id} peak_rss_kb=#{peak} seconds=#{seconds.round(1)}")
  rescue StandardError
    nil
  end

  def self.sweep_stale_dirs(base)
    Dir.glob(File.join(base, "#{DIR_PREFIX}*")).each do |dir|
      FileUtils.rm_rf(dir) if File.mtime(dir) < Time.now - STALE_DIR_SECONDS
    rescue SystemCallError
      next
    end
  end

  def self.monotonic
    Process.clock_gettime(Process::CLOCK_MONOTONIC)
  end
  private_class_method :monotonic, :sweep_stale_dirs, :log_peak
end
