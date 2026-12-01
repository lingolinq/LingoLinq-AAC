# Nothing in this repo invokes this task (git grep): scheduler:dispatch runs the same operational
# calls through an inline copy ("Daily tasks" below). Live state, per read-only gcloud on 2026-09-13
# (not derivable from this tree): the prod scheduler Cloud Run Job (lingolinq-scheduler) runs
# scheduler:dispatch on an hourly Cloud Scheduler trigger, so the daily block runs at 06:00 UTC;
# the staging Job (lingolinq-scheduler-staging) has no trigger and has never executed. Keep the
# copy in sync. rake -T prints only the first sentence of a desc, which is why the detail lives here.
desc "Check for expiring subscriptions; no code path invokes this task (see the comment above)"

task :check_for_expiring_subscriptions => :environment do
  puts "Checking for expiring subscriptions..."
  res = User.check_for_subscription_updates
  User.schedule_for('slow', :check_for_subscription_updates)
  BoardContent.schedule_for('whenever', :link_clones, 1000)
  puts "done."
  puts JSON.pretty_generate(res)
end

task :generate_log_summaries => :environment do
  puts "Generating log summaries..."
  res = LogSession.generate_log_summaries
  puts "done. found #{res[:found]}, notified #{res[:notified]}"
end

task :check_for_log_mergers => :environment do
  puts "Checking for logs to merge..."
  res = LogSession.check_possible_mergers
  puts "done. found #{res} possible logs"
end

task :push_remote_logs => :environment do
  puts "Finding and pushing remote logs..."
  res = LogSession.push_logs_remotely
  Uploader.remote_remove_batch
  puts "done. updated #{res} logs"
end

task :flush_users => :environment do
  puts "Finding users that need to be deleted..."
  res = Flusher.flush_deleted_users
  Utterance.clear_old_nonces
  puts "done, deleted #{res} users" 
end

task :clean_old_deleted_boards => :environment do
  User.schedule_for(:slow, :flush_old_versions)
  Worker.schedule(Flusher, :flush_resque_errors)
  Worker.schedule_for(:slow, Flusher, :flush_leftovers)
  puts "Cleaning old deleted boards..."
  count = DeletedBoard.flush_old_records
  JobStash.flush_old_records
  puts "done, #{count} deleted."
end

task :advance_goals => :environment do
  puts "Advancing goals..."
  count = UserGoal.advance_goals.count
  puts "done, #{count} advanced."
end

task :transcode_errored_records => :environment do
  puts "Transcoding records that didn't get properly transcoded"
  count = ButtonSound.schedule_missing_transcodings
  puts "done, #{count} scheduled"
end

task :expire_stale_supervisor_consent_requests => :environment do
  puts "Expiring stale supervisor consent requests..."
  count = SupervisorConsentExpirationWorker.perform
  puts "done, #{count} expired."
end

desc "Unified scheduler dispatch for the scheduler Cloud Run Job (lingolinq-scheduler*) - runs all hourly tasks, daily tasks at 6 AM UTC"
task "scheduler:dispatch" => :environment do
  # One task's failure must not skip the rest (that is why each is rescued), but the RUN must
  # still fail. Before this, every task could raise and the process still exited 0.
  #
  # WHAT THIS DOES AND DOES NOT BUY, stated precisely, because an earlier version of this
  # comment overclaimed it. It makes the Cloud Run Job EXECUTION go red. It does NOT make the
  # failure reach a human:
  #   * Cloud Scheduler's target is `...jobs/lingolinq-scheduler:run`, which returns a
  #     long-running Operation with HTTP 200 BEFORE the rake task runs. Scheduler reports
  #     success no matter what this process exits with. That half is not fixed here and
  #     cannot be fixed from this file.
  #   * As of 2026-09-03 lingolinq-prod has exactly one alert policy ("Cloud Armor ROLLBACK
  #     TRIGGER"). Nothing watches Cloud Run Job execution failure, and the Job runs
  #     maxRetries=0 with no catch-up.
  # So until a log-based alert on execution failure exists, this is exit-code HYGIENE, not a
  # control: a failed GDPR/FERPA/COPPA purge is now recorded rather than reported. Do not read
  # a quiet inbox as evidence the purges ran.
  #
  # Non-execution is a separate hole this does not close either: the daily block is gated on
  # `hour == 6`, so a missed or delayed 06:00 fire skips those purges with `failed` empty and
  # an exit 0. Closing that needs a per-task last-run timestamp and a staleness alert.
  failed = []
  run_task = Proc.new do |name, &block|
    puts "  [#{name}] starting..."
    result = block.call
    puts "  [#{name}] done: #{result}"
  # StandardError is not enough for the stated promise. A ScriptError (e.g. a LoadError from a
  # `require_relative` inside a task body) is NOT a StandardError, so a bare `rescue` would let
  # it escape the Proc and kill the dispatch, skipping every later task -- including
  # purge_old_eu_ai_api_logs and expire_offboarding_coppa_consents. SignalException and
  # SystemExit are deliberately NOT caught: those mean "stop now", and `abort` below is itself
  # a SystemExit.
  rescue StandardError, ScriptError => e
    failed << name
    puts "  [#{name}] ERROR: #{e.class}: #{e.message}"
    Rails.logger.error("[Scheduler] #{name} failed: #{e.class}: #{e.message}")
    Rails.logger.error("[Scheduler] #{e.backtrace&.first(5)&.join("\n")}")
  end

  hour = Time.now.utc.hour
  puts "[#{Time.now.utc.iso8601}] === Scheduler Dispatch (hour=#{hour} UTC) ==="

  # --- Hourly tasks (every run) ---
  puts "--- Hourly tasks ---"

  run_task.call("generate_log_summaries") do
    res = LogSession.generate_log_summaries
    "found #{res[:found]}, notified #{res[:notified]}"
  end

  run_task.call("push_remote_logs") do
    res = LogSession.push_logs_remotely
    Uploader.remote_remove_batch
    "updated #{res} logs"
  end

  run_task.call("check_for_log_mergers") do
    res = LogSession.check_possible_mergers
    "found #{res} possible logs"
  end

  run_task.call("advance_goals") do
    count = UserGoal.advance_goals.count
    "#{count} advanced"
  end

  # Permanent bounces and complaints from the SES events queue -> email_disabled. No-op
  # unless SES_EVENTS_QUEUE_URL is set (production only; see app/workers/ses_events_worker.rb).
  # The result is counts only, never an address.
  run_task.call("process_ses_events") do
    res = SesEventsWorker.perform
    if res[:skipped]
      "skipped (SES_EVENTS_QUEUE_URL unset)"
    else
      "received #{res[:received]}, disabled #{res[:disabled_addresses]} address(es), " \
        "malformed #{res[:malformed]}, failed #{res[:failed]}"
    end
  end

  # --- Daily tasks (run once at 6 AM UTC) ---
  if hour == 6
    puts "--- Daily tasks (6 AM UTC) ---"

    # Inline copy of the operational calls of the top-level :check_for_expiring_subscriptions task
    # (its puts lines are omitted); keep the two in sync.
    run_task.call("check_for_expiring_subscriptions") do
      res = User.check_for_subscription_updates
      User.schedule_for('slow', :check_for_subscription_updates)
      BoardContent.schedule_for('whenever', :link_clones, 1000)
      JSON.pretty_generate(res)
    end

    run_task.call("transcode_errored_records") do
      count = ButtonSound.schedule_missing_transcodings
      "#{count} scheduled"
    end

    run_task.call("flush_users") do
      res = Flusher.flush_deleted_users
      Utterance.clear_old_nonces
      "deleted #{res} users"
    end

    run_task.call("clean_old_deleted_boards") do
      User.schedule_for(:slow, :flush_old_versions)
      Worker.schedule(Flusher, :flush_resque_errors)
      Worker.schedule_for(:slow, Flusher, :flush_leftovers)
      count = DeletedBoard.flush_old_records
      JobStash.flush_old_records
      "#{count} deleted"
    end

    run_task.call("enforce_data_retention_policies") do
      # Deliberately loaded HERE, inside the task, not at rake-file load time. Rake loads every
      # .rake file for ANY invocation (`rake -T`, asset tasks, unrelated tasks) BEFORE the
      # :environment prerequisite runs, so a top-level require makes this file a load-time
      # dependency of the whole rake surface: the day it gains a Rails-dependent top-level
      # reference, every rake task in the app breaks, and breaks before any rescue here can
      # see it. Keeping it in the body bounds the blast radius to this one task, and the
      # `rescue StandardError, ScriptError` above now records a LoadError and lets the
      # remaining tasks run -- which is what the earlier hoist was reaching for.
      require_relative '../data_policy_enforcer'
      count = DataPolicyEnforcer.enforce_retention!
      "#{count} stale sessions purged"
    end

    # AiFocusWordSet retention: AI-generated sets are deleted 12 months after creation, the same
    # rule as AI request logs (#1282). See AiFocusWordSet.purge_old_sets!.
    run_task.call("purge_old_ai_focus_word_sets") do
      count = AiFocusWordSet.purge_old_sets!
      "#{count} AI focus word sets purged (12-month retention)"
    end

    run_task.call("redact_old_ai_api_log_ips") do
      count = AiApiLog.redact_old_ip_addresses!
      "#{count} AI log IPs redacted"
    end

    # AiApiLog tiered retention (reconciled with docs/legal/2026-09-22_data-retention.md
    # and docs/legal/2026-08-25_ai-data-flow-classification.md section 6; keep these
    # three surfaces identical). Windows: 24 months general, 12 months rolling children (under-13),
    # up to 5 years EU-jurisdiction, up to 6 years for healthcare-linked accounts
    # (disclosed window; the earlier "45 CFR 164.316(b)(2) six-year floor" framing
    # was retracted 2026-08-30, #888). NOT a flat 24-month purge. Both windows are
    # open for counsel.
    #
    # WIRED here today (per-item status below; the EU purge currently matches zero rows):
    #   - EU 5-year purge (purge_old_eu_ai_api_logs below): scans jurisdiction = 'EU'
    #     rows, which the Art50 Phase 4 shared call-context helper stamps at the three
    #     AI call sites. CORRECTED 2026-08-25: this said the purge is "functional
    #     wherever Phase 4 is deployed (staged on staging; effective in production only
    #     after the Phase 4/5 prod deploy)". Phase 4 IS in production. The purge is
    #     WIRED but currently deletes NOTHING: the stamp writes 'EU' only for a
    #     user resolving to :eu, production had none as of the 2026-08-23 audited read,
    #     and the filter is
    #     created_at < 5.years.ago while the jurisdiction column dates from
    #     2026-06-21 -- so a write-time-stamped row cannot match before ~2031-06
    #     (the ai_api_logs table itself dates from 2026-02-21, so ~2031-02 is the
    #     earliest conceivable match at all). This is an absence of eligible DATA,
    #     not a broken control: the mechanism is verified end to end by
    #     spec/models/ai_api_log_spec.rb:550-586, which drives a real EU user
    #     through EuJurisdiction.retention_stamp and sees the row purged while an
    #     :unknown row is spared. See
    #     docs/legal/2026-08-23_article-50-production-flag-verification.md.
    #   - 90-day IP redaction (redact_old_ai_api_log_ips above).
    #   - Row-lifecycle deletion when the owning account is deleted (Flusher cascade).
    #
    # DECIDED, NOT YET ENFORCED (no task here on purpose): the 24-month general and
    # 12-month children tiers. ai_api_logs carries no per-row child-subject or
    # HIPAA-covered marker (only jurisdiction / user_global_id / organization_global_id),
    # so a purge cannot safely tell child or healthcare-linked rows from the rest without
    # first stamping those classes at write time (a schema + call-site change). A blanket
    # 24-month delete is not shipped: it would cut the disclosed up-to-6-years healthcare
    # window to 24 months. That window is a stated maximum, not a floor, but ai_api_log.rb
    # says a shorter default is a separate decision that must weigh it, and the window is
    # open for counsel. Tracked in
    # docs/legal/2026-09-22_data-retention.md and
    # docs/legal/2026-08-25_ai-data-flow-classification.md section 6.
    run_task.call("purge_old_eu_ai_api_logs") do
      count = AiApiLog.purge_old_eu_logs!
      "#{count} EU AI logs purged (5-year retention)"
    end

    run_task.call("expire_stale_supervisor_consent_requests") do
      count = SupervisorConsentExpirationWorker.perform
      "#{count} expired"
    end

    # Reports the MODE alongside the count. Without it "0 export-then-delete
    # scheduled" is ambiguous between "nothing was due" and "the sweep is off",
    # which are opposite operational facts. Default is disabled -- see the header
    # of app/workers/offboarding_coppa_expiration_worker.rb for why.
    run_task.call("expire_offboarding_coppa_consents") do
      mode = OffboardingCoppaExpirationWorker.mode
      count = OffboardingCoppaExpirationWorker.perform
      "mode=#{mode}, #{count} export-then-delete scheduled"
    end

    run_task.call("flush_expired_beta_feedback_recordings") do
      count = BetaFeedbackRecording.flush_expired
      "#{count} recordings deleted"
    end

    run_task.call("expire_licenses") do
      count = License.expire_stale_licenses!
      "#{count} licenses expired"
    end

    # Rolls the Demo School District's synthetic activity forward through yesterday
    # (America/Los_Angeles). Writes only into the organization flagged
    # settings['demo_data'] == true and only for @demoschooldistrict.org users; with no
    # flagged organization (staging, dev) it logs and does nothing. See lib/demo_district.rb.
    # Loaded in the body for the same reason as data_policy_enforcer above.
    run_task.call("refresh_demo_district") do
      require_relative '../demo_district'
      res = DemoDistrict.refresh!
      if res[:skipped_org]
        "no flagged demo organization"
      elsif res[:skipped_busy]
        # Another run (rake demo:refresh, create_district!) holds the lock and does the work.
        "another demo run is in progress; skipped"
      else
        "#{res[:sessions_created]} sessions, #{res[:summaries_updated]} summaries, #{res[:goals_tracked]} goals, #{res[:profiles_refreshed]} profiles through #{res[:through]}; skipped #{res[:skipped_users].length} users"
      end
    end
  end

  # Hourly, after the daily block. Only enqueues: the sweep loads embedded pictures one at a
  # time, which belongs on a worker, not in this 512Mi Job (Uploadable.retry_failed_uploads).
  run_task.call("retry_failed_uploads") do
    ButtonImage.schedule_for(:slow, :retry_failed_uploads)
    ButtonSound.schedule_for(:slow, :retry_failed_uploads)
    "enqueued for images and sounds"
  end

  if failed.any?
    msg = "#{failed.size} scheduled task(s) FAILED: #{failed.join(', ')}"
    puts "[#{Time.now.utc.iso8601}] === Scheduler Dispatch FAILED: #{msg} ==="
    Rails.logger.error("[Scheduler] #{msg}")
    abort(msg)
  end
  puts "[#{Time.now.utc.iso8601}] === Scheduler Dispatch Complete ==="
end