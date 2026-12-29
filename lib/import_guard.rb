# Ceilings on one board or sound import job, whatever it spends its memory or time on.
#
# Progress.perform_action runs a board or sound import (Board.import, Board.import_json_bundle,
# ButtonSound.import_for) inside `watch`, in the Resque child that runs the job (the worker forks one
# per job: FORK_PER_JOB is not set, resque worker.rb:829-831). `watch` forks a watcher that reads the job's resident memory from
# /proc once per poll. Past the memory or time ceiling it kills the job with SIGKILL and marks the
# progress errored. It is a separate process because a thread inside the job cannot run while C code
# holds the GVL. SIGKILL, not TERM: TERM raises Resque::TermException, which BoyBand re-enqueues, so
# the same import would run again. A killed job is a DirtyExit in Resque's failed queue.
#
# ImportLimits (lib/import_limits.rb) still refuses most oversized files early and cheaply; these
# ceilings catch what it does not. The largest public example set peaked at 977 MB with Rails
# loaded (task log, 2026-12-28); the worker container has 2 GiB.
module ImportGuard
  MAX_RSS_MB = (ENV['IMPORT_MAX_RSS_MB'].presence || 1536).to_i
  MAX_SECONDS = (ENV['IMPORT_MAX_SECONDS'].presence || 1800).to_i
  POLL_SECONDS = 1.0

  GUARDED = { 'Board' => %w[import import_json_bundle], 'ButtonSound' => %w[import_for] }.freeze

  MESSAGES = {
    memory: "the import used too much memory and was stopped",
    time: "the import took too long and was stopped"
  }.freeze

  def self.guarded?(class_name, method)
    GUARDED.fetch(class_name.to_s, []).include?(method.to_s)
  end

  def self.watch(progress_id, max_rss_kb: MAX_RSS_MB * 1024, max_seconds: MAX_SECONDS, poll: POLL_SECONDS)
    job_pid = Process.pid
    watcher = fork do
      monitor(job_pid, max_rss_kb: max_rss_kb, max_seconds: max_seconds, poll: poll) do |reason|
        on_breach(progress_id, reason)
      end
      exit!(0)
    end
    begin
      yield
    ensure
      stop(watcher)
    end
  end

  # Polls `pid` until it ends or passes a ceiling. On a breach: SIGKILL, then the block with the
  # reason (:memory or :time), which is returned. Returns nil when the process ended by itself.
  def self.monitor(pid, max_rss_kb:, max_seconds:, poll:)
    started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    loop do
      rss = rss_kb(pid)
      return nil if rss.nil?

      elapsed = Process.clock_gettime(Process::CLOCK_MONOTONIC) - started
      reason = if rss > max_rss_kb
        :memory
      elsif elapsed > max_seconds
        :time
      end
      if reason
        begin
          Process.kill(:KILL, pid)
        rescue Errno::ESRCH
          return nil
        end
        yield reason if block_given?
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

  # Runs in the watcher, after the job is killed: the job's database connection died with it.
  def self.on_breach(progress_id, reason)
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
end
