require_relative 'job_failure_log'

module Worker
  @queue = :default
  extend BoyBand::WorkerMethods
  extend JobFailureLog

  # Clears request-scoped Thread.current caches after each background job
  # so cached data doesn't persist across jobs in the same worker process.
  # See: app/models/board_content.rb, app/models/word_data.rb
  def self.perform(*args)
    super
  ensure
    clear_request_thread_caches
    clear_scheduled_stamp(args)
  end

  # BoyBand sets the job class's last_scheduled_stamp from the job's 'scheduled' value and never
  # clears it (boy_band.rb:155). Resque forks a process per job, so production never sees it after
  # the job; clear it so in-process runs (Worker.process_queues) and a non-forking worker match.
  # Readers that would otherwise act on a stale stamp: upstream_downstream.rb:8 and :382-386.
  def self.clear_scheduled_stamp(args)
    klass_string = args.find { |a| a.is_a?(String) && !a.start_with?('domain::') }
    klass = klass_string && Object.const_get(klass_string) rescue nil
    klass.last_scheduled_stamp = nil if klass.respond_to?(:last_scheduled_stamp=)
  end

  # Single source of truth for the request/job-scoped Thread.current caches
  # populated during execution (see app/models/board_content.rb,
  # app/models/word_data.rb, lib/pii_scrubber.rb). Called from Worker.perform,
  # SlowWorker.perform, and ApplicationController so the slow queue and the web
  # path stay in sync. Add any new request-scoped cache key here only, so the
  # clear sites cannot drift apart again. Teardown-only; do not call mid-job
  # because nested callers may still need the state.
  def self.clear_request_thread_caches
    Thread.current[:board_content_cache] = nil
    Thread.current[:word_inflection_cache] = nil
    Thread.current[:bulk_copy_in_progress] = nil
    # One button-set build's scope (BoardDownstreamButtonSet.in_one_call); its ensure clears these too.
    Thread.current[BoardDownstreamButtonSet::BUILT_IN_CALL] = nil
    Thread.current[BoardDownstreamButtonSet::DOWNLOADS_IN_CALL] = nil
    # Why the last symbol search came back empty (lib/uploader.rb last_find_images_error).
    Thread.current[:uploader_find_images_error] = nil
    # PiiScrubber blocklist is per-user (configured by AiBoardGenerator,
    # AiWordPredictor) and lives in Thread.current; clearing it here prevents
    # User A's blocklist from being applied to User B's AiApiLog scrub on the
    # same Resque/Puma thread. AiApiLog#scrub_summary_columns invokes
    # PiiScrubber.redact_for_ai without re-configuring, so a stale blocklist
    # silently persists into another user's records. FERPA/HIPAA-relevant.
    PiiScrubber.reset_blocklist! if defined?(PiiScrubber)
  end

  def self.method_stats(queue='default')
    list = Worker.scheduled_actions(queue); list.length
    methods = {}
    list.each do |job|
      code = (job['args'][0] || 'Unknown') + "." + (job['args'][2]['method'] || 'unknown') rescue 'error'
      methods[code] = (methods[code] || 0) + 1
    end; list.length
    puts JSON.pretty_generate(methods.to_a.sort_by(&:last))
    methods
  end

  def self.record_ids(queue='default', method_name)
    list = Worker.scheduled_actions(queue); list.length
    classes = {}
    list.each do |job|
      method = (job['args'][2]['method'] || 'unknown') rescue 'error'
      if method == method_name
        id = job['args'][2]['id'] rescue nil
        class_name = job['args'][0]
        if id && class_name
          classes[class_name] ||= []
          classes[class_name] << id
        end
      end
    end; list.length
    classes.each do |class_name, ids|
      puts class_name
      puts ids.join(',')
    end
    classes
  end

  def self.user_board_counts(queue, method_name, cutoff=25)
    hash = record_ids(queue, method_name)
    puts "found #{(hash['Board'] || []).length}"
    user_id_attr = Board.arel_table[:user_id]
    Board.where(id: hash['Board'])
         .group(:user_id)
         .having(user_id_attr.count.gt(cutoff))
         .count(:user_id)
  end

  def self.process_queues
    RemoteAction.process_all
    super
  end

  def self.find_record(klass, id)
    obj = klass.find_by(id: id)
    ApplicationRecord.using(:master) do
      obj = obj.reload if obj
    end
    obj
  end

  def self.domain_id
    JsonApi::Json.current_host || 'default'
  end

  def note_job(hash)
    # no-op
  end

  def clear_job(hash)
    # no-op
  end

  def self.prune_jobs(queue, method)
    prunes = 0
    dos = []
    while Resque.size(queue) > 0 && (prunes + dos.length) < 100000
      job = Resque.pop(queue)
      if job
        is_match = job['args'] && job['args'][2] && job['args'][2]['method'] == method rescue nil
        if is_match
          prunes += 1
        else
          dos.push(job)
        end
      end
    end
    dos.each{|job| Resque.enqueue(queue == 'slow' ? SlowWorker : Worker, *job['args']) }; dos.length
    prunes
  end

  def self.check_for_big_entries
    lists = [[RedisInit.default, "RedisInit.default", 10000], [RedisInit.permissions, "RedisInit.permissions", 15000], [Resque.redis, "Resque.redis", 10000]]
    bigs = []
    lists.each do |queue, name, cutoff|
      name ||= queue.inspect
      puts name
      queue.keys.each do |key|
        type = queue.type(key)
        str = ""
        if type == 'set'
          str = queue.smembers(key).to_json
        elsif type == 'list'
          str = queue.lrange(key, 0, -1).to_json
        elsif type == 'hash'
          str = queue.hgetall(key).to_json
        elsif type == 'string'
          str = queue.get(key)
        elsif type == 'none'
        else
          puts "  UNKNOWN TYPE #{type}"
        end
        if str.length > cutoff
          puts "  #{str.length} #{key} #{name}\n"
          bigs << "#{key}-#{name}"
        end
      end
    end
    bigs
  end

  def self.set_domain_id(val)
    @@domain_id = val
    JsonApi::Json.set_host(val)
    JsonApi::Json.load_domain(val)
  end

  def self.requeue_failed(method)
    count = Resque::Failure.count
    count.times do |i|
      Resque::Failure.requeue(i)
    end
    count.times do |i|
      Resque::Failure.remove(0)
    end
  end

  # The queues the app schedules to (Worker's own :default, SlowWorker's :slow, and the :priority /
  # :whenever targets of schedule_for).
  KNOWN_QUEUES = %w[priority default slow whenever].freeze

  # boy_band's flush_queues empties Resque lists but leaves sizeof/{queue} cache
  # entries behind. scheduled_for? trusts that cache and returns false when it
  # still reads >500 even though the queue was just flushed — flaky scheduled? in
  # specs and any code that flushes then immediately checks scheduling. The known queues' caches
  # are cleared too, even when Resque's queue registry does not list them yet (nothing enqueued
  # since Redis was emptied), or a stale size would survive the flush.
  def self.flush_queues
    super
    return unless Resque.redis

    (Resque.queues | KNOWN_QUEUES).each do |key|
      Resque.redis.del("sizeof/#{key}")
    end
  end
end

