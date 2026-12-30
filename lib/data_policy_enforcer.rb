module DataPolicyEnforcer
  # Discrete, timestamped communication logs the retention window in
  # DATA_RETENTION.md ("Communication logs (LogSession)") applies to -- the
  # same set api/logs_controller.rb exposes as browsable per-event logs.
  # Deliberately excludes 'daily_use' and 'modeling_activities': those are
  # per-user singleton trackers (LogSession.find_or_create_by(log_type:,
  # user_id:)) whose started_at freezes at first creation and never advances
  # on later updates, so an age-based purge would delete a still-in-use
  # record for any long-tenured active user instead of a stale one.
  # Deliberately excludes 'profile': UserExtra#process_profile caches each
  # profile session's identifiable summary + global_id into
  # UserExtra.settings['recent_profiles'] and matching
  # UserLink.data['state']['profile_history'] (app/models/user_extra.rb:40-97),
  # and nothing refreshes those caches when the source LogSession is later
  # destroyed. Purging 'profile' logs here today would delete the source
  # record while leaving its identifiable summary behind in those caches --
  # tracked as a follow-up (LL-caf2528468) rather than shipped half-fixed.
  RETAINABLE_LOG_TYPES = %w[session note assessment eval journal].freeze

  # An organization may only purge sessions recorded SINCE ITS OWN SPONSORSHIP BEGAN.
  #
  # A communicator may be supported by more than one organization at a time, and
  # org.sponsored_users lists every student the organization sponsors regardless of who else
  # does. Before this bound, the query selected EVERY qualifying session those students had
  # ever recorded, so the organization with the shortest retention_months purged globally: a
  # clinic configured to one month deleted years of a district's classroom history, including
  # sessions recorded before that clinic had any relationship with the student. Flusher
  # destroys the row and purges its PaperTrail versions, so none of it is recoverable.
  #
  # The lower bound is the LATER of two readings, taking whichever is available when only one
  # is: the org_user link's 'added' stamp (when present and well-formed), and the earliest
  # granted_at among the ACTIVE seats this organization holds for that student. 'added' records
  # when the LINK was created, which can predate sponsorship: update_subscription_organization
  # writes it with ||=, so a pending invitation or an unsponsored attachment later converted by
  # a claim keeps its original stamp, and on its own it would reach back before the seat. Links
  # created by the pre-2026-09 claim path carry no 'added' stamp (UserLink.generate was called
  # with only {sponsored: true}), which is why the seat reading is needed on its own as well.
  # A student sponsored through a link alone (no seat) is bounded by the link stamp; one seated
  # later is bounded by the seat, so this organization no longer purges the link-only years
  # before that seat. That is the intended trade: the narrower window, because the purge is
  # irreversible.
  #
  # When NEITHER can be established the student is skipped and the skip is logged, because on
  # an irreversible deletion an unknown start date must not be read as "since the beginning of
  # time". That trades silent over-deletion for a visible retention gap, which is the right
  # direction for this operation but does mean the log needs watching.
  #
  # This iterates per student rather than issuing one query per organization. The job is
  # nightly and the bound is per student, so the extra queries are accepted deliberately.

  # Full ISO-8601 date and time. Deliberately stricter than Time.parse, which accepts
  # "01/02/03" and reads it as 2001-02-03. A stamp read EARLIER than the truth widens an
  # irreversible deletion, so an unrecognised format must fall through to the license fallback
  # (and from there to skipping) rather than be guessed at. update_subscription_organization
  # writes Time.now.iso8601, so a conforming value is the norm and a non-conforming one is
  # corruption.
  ISO8601_STAMP = /\A\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.freeze

  # Build the org_user 'added' stamps for a whole organization in ONE pass.
  #
  # Hoisted out of the per-student loop deliberately. UserLink.links_for(org) returns EVERY link
  # for the organization, not just org_user, and each call is a Redis GET plus a JSON.parse of the
  # whole blob followed by a linear scan. Called per student it made the nightly job O(students^2)
  # in parse and comparison work for one organization: a 10,000-student district meant 10,000
  # parses of a multi-megabyte blob. The scheduler aborts the run on failure, so a timeout here
  # takes the whole nightly dispatch down with it.
  def self.sponsorship_stamps_for(org)
    stamps = {}
    UserLink.links_for(org, true).each do |l|
      next unless l['type'] == 'org_user'
      next if l.dig('state', 'pending')

      stamps[l['user_id']] = l['state'] && l['state']['added']
    end
    stamps
  end

  def self.sponsorship_started_at(org, user, added)
    stamp = nil
    if added.is_a?(String) && added.match?(ISO8601_STAMP)
      stamp = (Time.parse(added) rescue nil)
    end

    # The earliest seat this organization CURRENTLY holds for the student.
    #
    # Scoped to status 'active', which the first version of this method omitted. A non-active
    # row that still carries user_id belongs to an ENDED sponsorship episode, so its granted_at
    # would extend the purge window backwards across the gap in which this organization had no
    # relationship with the student, and the purge is irreversible. Rows in that state are
    # reachable in practice: expire_stale_licenses! sets status before calling release_user!,
    # and scheduled dispatch was interrupted from 2026-07-21 to 2026-09-02 (LL-3e36a18199).
    seat = License.where(organization_id: org.id, user_id: user.id, status: 'active')
                  .minimum(:granted_at)

    # The later of the two, so neither reading can widen the window past the other (see the
    # header). nil only when neither exists, which the caller treats as "skip".
    [stamp, seat].compact.max
  end

  def self.enforce_retention!
    count = 0
    Organization.where("data_policy_version > 0").find_each do |org|
      policy = org.effective_data_policy
      # Organization logs a malformed stored limit once per process (MALFORMED_LIMITS_LOGGED), so
      # each run names this organization's own malformed value itself.
      own_months = org.data_policy['retention_months']
      unless own_months.nil?
        begin
          Organization.data_policy_number(own_months)
        rescue ArgumentError
          Rails.logger.warn(
            "DataPolicyEnforcer: org #{org.global_id} retention_months #{own_months.inspect} " \
            "is not a whole number, so it is not applied"
          )
        end
      end
      # An Integer above 0, or absent (Organization.normalize_data_policy_limits): a whole-number
      # string is read as its number, and a stored value that is not a whole number above 0 is
      # left out, so a parent organization's limit can still apply. With no limit, the
      # organization is skipped.
      months = policy['retention_months']
      next unless months && months > 0

      cutoff = months.months.ago

      stamps = sponsorship_stamps_for(org)

      org.sponsored_users.find_each do |user|
        # Older plans count invitations toward capacity. Only process a relationship
        # accepted at the start of this run, even if someone accepts during the sweep.
        # A present key with a nil date still gets the existing seat-date fallback.
        next unless stamps.key?(user.global_id)

        started = sponsorship_started_at(org, user, stamps[user.global_id])
        if started.nil?
          Rails.logger.warn(
            "DataPolicyEnforcer: skipping retention purge for user #{user.global_id} under " \
            "org #{org.global_id}; no sponsorship start date could be established, so the " \
            "purge window cannot be bounded"
          )
          next
        end

        # A start date at or after the cutoff makes the two predicates contradictory, so the
        # purge silently does nothing and the nightly output is indistinguishable from "nothing
        # to purge". Reachable from a clock-skewed or regenerated 'added' stamp: the ISO-8601
        # gate accepts a well-formed future date. Warn rather than stay silent, because a
        # customer's contractual retention deletion never happening is the compliance-visible
        # half of failing safe.
        if started >= cutoff
          Rails.logger.warn(
            "DataPolicyEnforcer: retention purge window is empty for user #{user.global_id} " \
            "under org #{org.global_id}; sponsorship start #{started.iso8601} is at or after " \
            "the retention cutoff #{cutoff.iso8601}, so nothing can be purged"
          )
          next
        end

        stale = LogSession.where(user_id: user.id)
                          .where(log_type: RETAINABLE_LOG_TYPES)
                          .where('started_at < ?', cutoff)
                          .where('started_at >= ?', started)

        goal_ids = []
        stale.find_each do |session|
          goal_ids << session.goal_id if session.goal_id.to_i > 0
          Flusher.flush_record(session)
          count += 1
        end
        # A goal stores stats built from its sessions; saving it rebuilds them
        # (UserGoal#generate_defaults), so they stop counting the purged ones.
        # A failure in one goal is logged and skipped: it must not stop the purge.
        UserGoal.where(id: goal_ids.uniq).find_each do |goal|
          begin
            goal.save
          rescue StandardError => e
            Rails.logger.warn("DataPolicyEnforcer: could not rebuild stats for goal #{goal.global_id}: #{e.class}")
          end
        end
      end
    end
    count
  end
end
