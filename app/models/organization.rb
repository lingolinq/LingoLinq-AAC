class Organization < ApplicationRecord
  include Permissions
  include Processable
  include GlobalId
  include Async
  include SecureSerialize
  include Notifier
  secure_serialize :settings
  before_save :generate_defaults
  after_save :touch_parent
  after_save :note_domain_list_change
  after_destroy :schedule_destroyed_org_cleanup
  after_destroy :note_domain_list_change
  has_many :licenses
  include Replicate

  # Is this user already attached to us as a communicator? Read from UserLink, which is what
  # Organization#attached_users and Organization.attached_orgs both derive from, so it is the
  # operative grant. Used to keep a repeat claim from re-running the attach routine, which
  # would re-enqueue billing work for an attachment that already exists.
  def attached_as_communicator?(user)
    return false unless user

    code = Webhook.get_record_code(self)
    link = UserLink.links_for(user, true).detect { |l| l['type'] == 'org_user' && l['record_code'] == code }
    return false unless link

    # An invitation is a RELATIONSHIP, not a completed attachment. Treating any link as
    # attached skipped the attach routine on exactly the legitimate transfer path, where the
    # receiving district invites the student first: the seat was assigned while sponsorship
    # state, the subscription handling and added_org_id were all left unset, and the
    # post-attach verification was skipped too, so it failed silently. Caught by the spec that
    # asserts the new link is sponsored and non-pending.
    #
    # An eval link is not a completed attachment either. It is sponsored and accepted, but
    # attached_users('user') excludes it, so a student seat claimed over it has to run the
    # attach, which writes the link's eval flag false and clears the subscription's
    # eval_account. Skipping it left the student counted as an eval while holding a paid seat.
    state = link['state'] || {}
    !state['pending'] && !!state['sponsored'] && !state['eval']
  end

  # This organization's org_user link for the user, as {'state' => ...}, or nil when there is
  # none. Read from the table rather than the links_for cache, because it is compared against
  # a write made moments later.
  def org_user_link_state(user)
    link = UserLink.where(user_id: user.id, record_code: Webhook.get_record_code(self))
                   .detect { |l| l.data['type'] == 'org_user' }
    link && {'state' => (link.data['state'] || {}).deep_dup}
  end

  # Put this organization's org_user link back to a state captured by org_user_link_state:
  # removed when there was no link, otherwise its prior state rewritten.
  def restore_org_user_link_state!(user, prior)
    if prior.nil?
      UserLink.remove(user, self, 'org_user')
    else
      link = UserLink.generate(user, self, 'org_user')
      link.data['state'] = prior['state']
      link.save!
    end
    # A refresh that ran while the failed attach's link was in place granted this organization's
    # home boards (attached_orgs), so view access is recomputed for the restored link.
    User.schedule_board_cache_refresh(user, true)
  end

  def can_manage_user?(user)
    # District can see data ONLY if they have an active license for this user
    self.licenses.where(user_id: user.id, status: 'active').exists?
  end

  # Creation covers first placement and renewals until an explicit disconnect. Otherwise
  # only an accepted link permits seating without an invitation (add_user). Read from
  # the table rather than the links_for cache, like org_user_link_state.
  def claim_without_approval?(user)
    return false unless user
    return true if user.creation_allows_attachment?(self)
    state = org_user_link_state(user)
    !!(state && !state['state']['pending'])
  end

  class InvalidInvitation < StandardError; end

  def seat_reserved_for?(user)
    licenses.reservations.where(user_id: user.id).exists?
  end

  def withdraw_reservation(user, invitation_id: nil)
    user.with_lock do
      seat = licenses.reservations.lock.find_by(user_id: user.id)
      raise InvalidInvitation unless seat && (invitation_id.nil? || seat.reservation_id == invitation_id)

      seat.relinquish_reservation!
      user.touch(:sync_stamp)
    end
  end

  def answer_legacy_invitation(user, invitation_id, approve)
    account = User.find(user.id)
    state, offer, accepted = account.with_lock do
      link = UserLink.generate(account, self, 'org_user')
      pending = link.data['state']
      options = link.data.delete('seat_offer')
      unless link.persisted? && pending['pending'] && invitation_id == "legacy:#{pending['added']}" && !seat_reserved_for?(account)
        raise InvalidInvitation
      end
      if approve
        # Link-only plans use this date for the earliest communication the school's
        # retention policy can touch. The invitation may be months older than approval.
        approved_state = pending.merge('pending' => false, 'added' => Time.current.iso8601(6))
        link.data['state'] = approved_state
        link.save!
      elsif options
        link.destroy!
      end
      account.touch(:sync_stamp)
      [pending, options, approved_state]
    end
    user.reload
    if approve
      begin
        user.update_subscription_organization(self, false, state['sponsored'], state['eval'],
                                              retry_on_stale: false)
      rescue StandardError
        # Restore only this decision. A later withdrawal or a replacement invitation wins.
        account.with_lock do
          link = UserLink.generate(account, self, 'org_user')
          if link.persisted? && link.data['state'] == accepted
            link.data['state'] = state
            link.data['seat_offer'] = offer if offer
            link.save!
            account.touch(:sync_stamp)
          end
        end
        User.schedule_board_cache_refresh(account, true)
        raise
      end
      apply_seat_options(user, offer) if offer
    elsif !offer
      user.update_subscription_organization("r#{global_id}")
    end
    UserLink.invalidate_cache_for(self)
    true
  end

  # Direct manager claims have no approval options. Only an account decision names
  # an invitation, and only trusted activation paths can supply family_approved.
  def claim_user(user, seat_type='student', family_approved: false, request_approval: false, invitation_id: nil)
    # 1. Only student seats are claimed through this method. The attach below is the
    # COMMUNICATOR routine: it cancels the family's subscription and sets the communicator
    # role, so running it for a supervisor seat turned a paying supporter into a communicator.
    # Before that, this method gave a supervisor a sponsored org_user link and the managing
    # column, which is communicator treatment too, so there is no supervisor behaviour to
    # restore. Refused before any seat or user write, and an allow-list, so a missing or
    # unrecognised seat type is refused as well. The API passes params['seat_type'] through,
    # defaulting a missing value to 'student' (api/organizations_controller.rb, claim_user), so
    # the nil case is reachable only from Ruby callers.
    raise "Only student seats can be claimed through this path" unless seat_type.to_s == 'student'

    license = nil
    existing = nil
    reserved = false
    notify_invitee = false
    accepted_offer = nil
    previous_expiry = nil

    # Another organization already supporting this student is NOT a conflict, and this method
    # deliberately leaves one alone: no seat release, no link removal, no revocation of
    # classroom membership. Concurrent support is a state the product wants (a student
    # transitioning between districts, or attending one school in the morning and another in
    # the afternoon) and the model is built for it. Organization.attached_orgs returns one
    # entry per org_user link with its own pending and sponsored flags, and licenses.user_id
    # carries no unique index, so each organization seats the student from its own pool.
    #
    # Sponsorship needs no rule of its own because it follows the seat: this method is the
    # only writer of managing_organization_id, and it reaches that write only after assigning
    # a seat, so an organization the student adds without spending a license does not become
    # the sponsor. Decided by Scot, 2026-09-23.

    # 2. Choose and assign the seat, both INSIDE a lock on the user row.
    #
    # The "already ours" lookup has to be inside the lock, not before it. Read outside, two
    # concurrent claims of the same student by this district both see no existing seat, then
    # each takes a DIFFERENT empty license and each compare-and-set succeeds, so the district
    # consumes two seats for one student and is billed twice. The compare-and-set only defends
    # a single row; it cannot see that this student was seated by a sibling request. An earlier
    # revision of this method read it outside the lock while claiming in a comment that the
    # lock made it race-safe, which it did not.
    #
    # Hand back an existing seat rather than allocating a second one: a repeat claim used to
    # allocate ANOTHER empty seat while the first stayed assigned, so the district paid twice
    # for one student, or it raised "No seats available" while already holding them.
    #
    # The assignment is still a compare-and-set, because the lock serializes claims of the same
    # STUDENT, not claims against the same empty SEAT: two students seated by one district lock
    # different rows and race for the same license. An unconditional write let the second claim
    # overwrite the first, leaving one student with no seat while the roster and the seat count
    # both still looked correct. db/schema.rb:410 indexes licenses.user_id but NOT uniquely, so
    # the database does not catch it either. The predicates mirror the SELECT that chose the
    # row, so a concurrent status, seat_type or organization change cannot be overwritten.
    user.with_lock do
      if invitation_id || (family_approved && seat_reserved_for?(user))
        license = licenses.reservations.unexpired.lock.find_by(user_id: user.id)
        raise InvalidInvitation unless license && license.reservation_id.present?
        raise InvalidInvitation if invitation_id && license.reservation_id != invitation_id

        accepted_offer = license.metadata
        license.update!(status: 'active', granted_at: Time.current, metadata: accepted_offer['previous'])
        next
      end
      unless family_approved || claim_without_approval?(user)
        raise "The account has to accept this organization before a seat can be assigned" unless request_approval

        # Acceptance makes the seat active before the subscription routine saves the
        # relationship. A simultaneous manager request must not spend a second seat.
        raise InvalidInvitation if licenses.active.exists?(user_id: user.id, seat_type: 'student')
        reserved = true
        license = licenses.reservations.lock.find_by(user_id: user.id)
        if license
          raise InvalidInvitation if license.expires_at && license.expires_at <= Time.current
        else
          license = licenses.available.unexpired.where(seat_type: 'student').lock.first
          raise "No seats available in this district" unless license

          UserLink.remove(user, self, 'org_user') if org_user_link_state(user)&.dig('state', 'pending')
          license.reserve_for!(user, assignment: @assignment_action, extras: !!@assignment_extras)
          notify_invitee = true
        end
        next
      end
      existing = self.licenses.where(user_id: user.id, seat_type: seat_type, status: 'active').first
      license = existing
      unless existing
        license = self.licenses.where(user_id: nil, seat_type: seat_type, status: 'active').unexpired.first
        raise "No seats available in this district" unless license

        taken = License.where(id: license.id, organization_id: self.id, seat_type: seat_type,
                              status: 'active', user_id: nil)
                       .update_all(user_id: user.id, granted_at: Time.now, updated_at: Time.now)
        if taken == 0
          # Name the reason the row no longer matched rather than assuming a competing claim:
          # License.expire_stale_licenses! and suspension change status on their own schedule.
          # Every branch raises; only the message differs.
          current = License.find_by(id: license.id)
          if current && current.status != 'active'
            raise "Seat #{license.global_id} is no longer active (#{current.status}); re-run the claim"
          elsif current && current.user_id
            raise "Seat #{license.global_id} was claimed by another request; re-run the claim"
          else
            raise "Seat #{license.global_id} changed before it could be assigned; re-run the claim"
          end
        end

        license.reload
      end
    end

    if reserved
      if notify_invitee
        UserMailer.schedule_delivery(:organization_invitation, user.global_id, global_id, license.reservation_id)
      end
      return license
    end

    # 3. Attach through the established routine, AFTER the transaction has committed.
    #
    # It must NOT run inside the transaction. The routine enqueues irreversible billing work
    # through plain Resque.enqueue, which fires immediately rather than on commit:
    # Purchasing.cancel_subscription from clear_existing_subscription, and
    # process_subscription_token 'unsubscribe' on every sponsored attach. Inside a
    # transaction, any later failure would roll the seat back while a paying family's Stripe
    # subscription had ALREADY been cancelled, with nothing able to undo it. That is worse
    # than the defect this method fixes, and add_user never had a transaction here.
    attached_now = false
    prior_link_state = nil
    attempt_stamp = nil
    unless attached_as_communicator?(user)
      attached_now = true
      # Remember this organization's link as it was, so a failed attach can put it back (see
      # step 4). The routine saves the link before it saves the user.
      prior_link_state = org_user_link_state(user)

      # Do not let ANOTHER organization's seat time be banked as the family's own credit.
      # update_subscription_organization calls
      # clear_existing_subscription(:track_seconds_left => true), which banks whatever
      # expires_at holds and performs NO check on expiration_source: it writes
      # seconds_left = max(seconds_left, expires_at - now). A prior organization's claim set
      # expires_at to ITS license expiry, so without this a second organization's claim credits
      # the family with the first organization's unused seat time, which User#update_subscription
      # later returns to them as their own time on their next paid purchase or a 'restore'
      # purchase. (License#release_user! restores a bank when the last seat goes, but only one
      # whose recorded source is present and not 'org_license' and that outlasts the two-month
      # hand-back; see perform_release!.) Supporting more than one organization at a time makes
      # that a routine path rather than an edge case, so it is cleared here.
      # The predicate is an explicit 'org_license' stamp, NOT the managing-organization column.
      #
      # An earlier revision keyed this on the column and justified it by claiming step 6 writes
      # the column and expires_at in the same statement, so a set column meant a license-derived
      # expiry. That invariant is false. The column PERSISTS after step 6, while
      # User#update_subscription later moves expires_at forward on a purchase
      # (app/models/concerns/subscription.rb: "self.expires_at = [self.expires_at, Time.now]
      # .compact.max" then "+= args['seconds_to_add']", setting expiration_source to 'purchase')
      # and subscription_override('add_5_years') does the same. Neither touches the column.
      # So a family that bought five years while sponsored by organization A had that expiry
      # silently destroyed, and NOT banked, by organization B's claim: the banking in
      # clear_existing_subscription is exactly what this guard skips.
      #
      # Gating on expiration_source == 'purchase' is not enough either, because the source
      # survives a claim: nothing resets it, so a pre-claim 'purchase' would wrongly suppress the
      # guard. The value has to be STAMPED by step 6, which is what makes it mean "this expiry
      # was granted by a seat and nothing has replaced it since".
      #
      # The decision and the clear run inside the user lock, which reloads the row first. Read
      # from the in-memory copy, a purchase saved after that copy was loaded was wiped here:
      # update_columns does not check or advance updated_at, so the stale write replaced the
      # purchased expiry with nil and nothing noticed until the attach raised on the stale row.
      # Under the lock, a purchase that committed first is seen (its source is no longer
      # 'org_license', so nothing is cleared), and one that saves later waits for the lock and
      # then writes its own expiry. The attach itself stays outside the lock (see above).
      user.with_lock do
        if user.expires_at && user.settings.dig('subscription', 'expiration_source') == 'org_license'
          previous_expiry = [user.managing_organization_id, user.expires_at]
          user.update_columns(expires_at: nil)
        end
      end

      stamp_before = user.updated_at
      begin
        if accepted_offer
          user.update_subscription_organization(self, false, true, retry_on_stale: false)
        else
          user.update_subscription_organization(self, false, true)
        end
      rescue StandardError
        restore_org_user_link_state!(user, prior_link_state)
        restore_reservation(user, license, accepted_offer, previous_expiry) if accepted_offer
        raise
      end
      # The routine saves this user object once, at its end, and nothing before that save
      # writes the row through it. Rails sets updated_at on the object only when that save
      # runs, so a new value means this attempt's save happened (checked in step 4).
      attempt_stamp = user.updated_at unless user.updated_at == stamp_before
    end

    user.reload

    # 4. Confirm the attach actually applied before treating the claim as done.
    #
    # update_subscription_organization rescues ActiveRecord::StaleObjectError, saves only the
    # link, reschedules ITSELF and returns normally. A half-applied attach would otherwise
    # look like success: seat assigned and link saved, but added_org_id, the communicator
    # role, the pending flag and the seconds_left banking all lost. Worse, the rescheduled
    # retry runs later, after the column write below has set expires_at to the licence expiry,
    # so its clear_existing_subscription would bank the DISTRICT's seat time as family credit.
    #
    # The link the routine saved is put back the way it was before raising. Left in place, a
    # sponsored non-pending link satisfies attached_as_communicator?, so the re-run this error
    # asks for skipped the attach and this check and reported success with the attach still
    # incomplete. Restored rather than deleted, so an invitation or unsponsored link this
    # organization already had is not lost with the failed attach.
    #
    # added_org_id alone cannot show that THIS attempt applied: detaching never deletes it, so
    # a student this organization attached before already carries its id, and a re-attach that
    # hit the stale-record rescue passed the check with nothing saved. The check therefore also
    # requires that this attempt's save ran (attempt_stamp, set in step 3). This method must not
    # run inside a transaction (step 3), so a save that ran has been stored.
    if attached_now && (attempt_stamp.nil? || user.settings.dig('subscription', 'added_org_id') != self.global_id)
      restore_org_user_link_state!(user, prior_link_state)
      restore_reservation(user, license, accepted_offer, previous_expiry) if accepted_offer
      raise "Seat claim for #{user.global_id} did not complete the organization attach; re-run the claim"
    end

    # 5 and 6 run inside ONE lock on the user row, the same lock License#release_user! takes
    # before it frees a seat and repoints the column (license.rb, release_user!). Checked and
    # written separately, a release landing between the check and the write let this claim
    # write back the id of an organization whose seat had just been freed and report success.
    # The lock order is user then license, matching release_user!.
    lost_seat = false
    inactive_status = nil
    user.with_lock do
      # 5. Confirm we still hold the seat, and that it is still active, BEFORE writing the
      # managing-organization column.
      #
      # Checked before the write, not after: a claim that lost a concurrent race used to write
      # its own id over the winner's and only then notice, leaving the column pointing at a
      # district with no seat. Status is checked too because License.expire_stale_licenses!
      # sets it to 'expired' BEFORE it takes this lock and keeps user_id, so user_id alone would
      # let this claim write sponsorship from a seat that has already expired.
      license.reload
      if license.user_id != user.id
        lost_seat = true
        next
      end
      if license.status != 'active'
        inactive_status = license.status
        next
      end

      # 6. Set the managing-organization COLUMN. It is a separate field from the link-derived
      # User#managing_organization, and several consumers read the column directly
      # (telemetry_event.rb, user.rb, the word predictor), so the link write does not cover them.
      # Stamp the expiry's provenance in the same write. The guard above depends on this: it is
      # the only signal that distinguishes an expiry this method granted from one the family paid
      # for. Assigned as a new hash rather than mutated in place so dirty tracking sees it through
      # secure_serialize. Built after with_lock has reloaded the row, so nothing is lost.
      subscription = (user.settings['subscription'] || {}).merge('expiration_source' => 'org_license')
      user.settings = (user.settings || {}).merge('subscription' => subscription)
      user.update!(managing_organization_id: self.id, expires_at: license.expires_at)
    end

    if lost_seat || inactive_status
      # Cleanup is conditional on losing the SEAT, not on whether we attached in this call.
      # Gating it on attached_now left a district that had been invited and had accepted holding
      # an accepted org_user link with no license when it lost the race, and
      # Organization.manager_for? reads that link while ignoring seats: the losing district's
      # managers would keep managing a student it does not pay for. Scoped to self, so it never
      # touches another organization's link. A seat that stopped being active is treated the
      # same way: this organization no longer holds a live seat for the student.
      #
      # This organization has ONE org_user link per student, so it is shared with any sibling
      # claim by this organization that seated the student on a different seat and succeeded.
      # The link is removed only when no active student seat of this organization still holds the
      # student, and that re-check and the removal run in a fresh user lock: step 2 assigns
      # seats under the same lock, so a sibling's seat is either already visible here or is
      # assigned after the removal, in which case its own attach recreates the link. Removing it
      # unconditionally left a successful claim holding a seat with no link. The raise below
      # stays outside the lock.
      user.with_lock do
        still_seated = self.licenses.where(user_id: user.id, status: 'active', seat_type: 'student').exists?
        UserLink.remove(user, self, 'org_user') unless still_seated
      end
      # The removed link may have given the student this organization's home boards (an earlier
      # invitation or unsponsored attach that a refresh had already turned into view access).
      User.schedule_board_cache_refresh(user, true)
      if inactive_status
        raise "Seat #{license.global_id} is no longer active (#{inactive_status}); re-run the claim"
      end
      raise "Seat claim for #{user.global_id} lost a concurrent race; re-run the claim"
    end

    # 7. Refresh the student's available boards. update_subscription_organization does not do
    # this, while every other attach and detach path in this model does. A claim changes which
    # district's shared boards the student should see, so a stale set means a newly claimed
    # student can miss this district's boards.
    user.schedule(:update_available_boards)
    apply_seat_options(user, accepted_offer) if accepted_offer
    license
  end


  # UserLink.joins("LEFT OUTER JOIN users on users.id = user_links.user_id").where('users.user_name IS NULL').map(&:id)
  
  # cache should be invalidated if:
  # - a manager/assistant is added or removed
  add_permissions('view') { self.settings && self.settings['public'] == true }
  add_permissions('view', 'edit') {|user| self.settings['org_access'] != false && self.assistant?(user) && !user.valet_mode? }
  add_permissions('view', 'edit', 'manage') {|user| self.settings['org_access'] != false && self.manager?(user) && !user.valet_mode? }
  add_permissions('view', 'edit', 'manage') {|user| self.upstream_manager?(user) && !user.valet_mode? }
  add_permissions('view', 'edit', 'manage', 'update_licenses', 'manage_subscription') {|user| Organization.admin && Organization.admin.manager?(user) && !user.valet_mode? }
  add_permissions('view') {|user| self.supervisor?(user) }
  add_permissions('view') {|user| self.settings['org_access'] == false && self.manager?(user) }
  add_permissions('delete') {|user| Organization.admin && !self.admin && Organization.admin.manager?(user) && !user.valet_mode? }
  cache_permissions

  def generate_defaults
    self.settings ||= {}
    self.settings['name'] ||= "Unnamed Organization"
    if self.settings['saml_metadata_url']
      self.external_auth_key = GoSecure.sha512(self.settings['saml_metadata_url'], 'external_auth_key')
    else
      self.external_auth_key = nil
    end
    if self.settings['support_target'] && self.settings['support_target']['email']
      self.settings['support_target']['name'] = self.settings['name']
    end
    @processed = false
    true
  end

  # Org-level legal region for offboarding age laws (US COPPA vs EU Art. 8 AI).
  # Stored in settings['jurisdiction'] as 'US' or 'EU' only.
  JURISDICTIONS = %w[US EU].freeze

  def self.normalize_jurisdiction(raw)
    val = raw.to_s.strip.upcase
    return 'US' if val == 'USA' || val == 'US'
    return 'EU' if val == 'EU'
    nil
  end

  def jurisdiction
    raw = (self.settings || {})['jurisdiction'].presence || (self.settings || {})['country']
    self.class.normalize_jurisdiction(raw)
  end

  def eu_jurisdiction?
    jurisdiction == 'EU'
  end

  def us_jurisdiction?
    jurisdiction == 'US'
  end
  
  # Data policy: org-level privacy floor for all managed users.
  # Stored in settings['data_policy'] as a hash.
  # Boolean "allowed" keys: false means the org forbids it (users cannot enable).
  # Numeric limit keys: sets a ceiling (lower = more restrictive).
  DATA_POLICY_KEYS = %w[
    logging_allowed geo_logging_allowed log_reports_allowed
    log_publishing_allowed max_logging_cutoff_hours
    retention_months research_opt_in_allowed
  ].freeze

  def data_policy
    (self.settings || {})['data_policy'] || {}
  end

  def effective_data_policy
    @effective_data_policy ||= begin
      policy = Organization.normalize_data_policy_limits(data_policy, self)
      if self.parent_organization_id
        parent = Organization.find_by(id: self.parent_organization_id)
        if parent
          # Already normalized: it is the result of this method.
          parent_policy = parent.effective_data_policy
          %w[logging_allowed geo_logging_allowed log_reports_allowed
             log_publishing_allowed research_opt_in_allowed].each do |key|
            policy[key] = false if parent_policy[key] == false
          end
          %w[max_logging_cutoff_hours retention_months].each do |key|
            if parent_policy[key] && (policy[key].nil? || parent_policy[key] < policy[key])
              policy[key] = parent_policy[key]
            end
          end
        end
      end
      policy
    end
  end

  # Booleans and numerics in the data policy, for coercion on write. Values arrive from
  # Api::OrganizationsController#update_data_policy as `policy_params.permit!.to_h` and from
  # process_params as `policy_hash.stringify_keys`, neither of which casts, and a form-encoded
  # client sends every value as a String. Stored uncast, two organizations could hold
  # retention_months as 12 and "3", and the strictest-wins intersections in this class and in
  # User#effective_data_policy compare them with `<`: "3" < 12 raises ArgumentError inside
  # LogSession's before_save, failing every log upload for that student, and "3" < "12" is
  # lexicographically false so the LONGER window would be chosen as the stricter one.
  DATA_POLICY_BOOLEAN_KEYS = %w[logging_allowed geo_logging_allowed log_reports_allowed
                                log_publishing_allowed research_opt_in_allowed].freeze
  DATA_POLICY_NUMERIC_KEYS = %w[max_logging_cutoff_hours retention_months].freeze

  # A numeric data-policy value as an Integer: nil stays nil, a whole number of 0 or more (an
  # Integer, or a String of digits with optional surrounding spaces) is returned, and anything
  # else raises ArgumentError. Used on write (update_data_policy refuses the request) and on
  # read (normalize_data_policy_limits), so a malformed value is never read as 0 retention_months.
  # It used to be coerced with to_i, which turned "abc" into 0, and DataPolicyEnforcer treats 0
  # retention_months as "no retention policy", so the purge stopped with no error.
  WHOLE_NUMBER = /\A\s*\d+\s*\z/.freeze

  def self.data_policy_number(value)
    return nil if value.nil?
    return value if value.is_a?(Integer) && value >= 0
    return value.strip.to_i if value.is_a?(String) && value.match?(WHOLE_NUMBER)

    raise ArgumentError, "#{value.inspect} is not a whole number of 0 or more"
  end

  # The cutoff read for a max_logging_cutoff_hours that is not a whole number (see
  # normalize_data_policy_limits).
  MALFORMED_CUTOFF_HOURS = 1

  # [org global_id, key, value.inspect] for each malformed limit already logged by this process.
  # A log save reads the policy from freshly loaded organizations
  # (User#policy_governing_organizations), so the per-instance memo in effective_data_policy does
  # not stop a stored malformed value from being logged on every save.
  MALFORMED_LIMITS_LOGGED = Concurrent::Set.new

  # The numeric limits of org's stored policy, read for the strictest-wins merges here and in
  # User#effective_data_policy, which compare them with `<`. update_data_policy casts on write,
  # but a policy stored before it did can hold a String or a value that is not a whole number.
  # A whole number is read as its Integer. retention_months is kept only when it is above 0:
  # DataPolicyEnforcer purges only for a positive number of months, so 0 means no retention
  # policy and must not win the merge, and a malformed value is left out rather than allowed to
  # start an irreversible purge. A malformed max_logging_cutoff_hours is read as
  # MALFORMED_CUTOFF_HOURS, a short cutoff, because hiding log history is reversible; it is not 0,
  # which Api::LogsController#index waives for a user viewing their own logs. A malformed value is
  # logged with the organization, the key and the value, once per process for each of those
  # (MALFORMED_LIMITS_LOGGED). Returns a copy; the stored policy is not changed.
  def self.normalize_data_policy_limits(policy, org)
    normalized = policy.dup
    DATA_POLICY_NUMERIC_KEYS.each do |key|
      next if normalized[key].nil?

      number = begin
        data_policy_number(normalized[key])
      rescue ArgumentError
        if MALFORMED_LIMITS_LOGGED.add?([org.global_id, key, normalized[key].inspect])
          Rails.logger.warn(
            "Organization data policy: org #{org.global_id} #{key} #{normalized[key].inspect} " \
            "is not a whole number"
          )
        end
        nil
      end
      case key
      when 'retention_months'
        if number && number > 0
          normalized[key] = number
        else
          normalized.delete(key)
        end
      when 'max_logging_cutoff_hours'
        normalized[key] = number || MALFORMED_CUTOFF_HOURS
      end
    end
    normalized
  end

  # A boolean data-policy value: nil stays nil, a recognised true or false value is returned as
  # that boolean, and anything else raises ArgumentError. Unrecognised values used to be stored
  # as !!value, so "no", "off" or "" became true, the permissive setting for an "allowed" key.
  def self.data_policy_boolean(value)
    return nil if value.nil?
    return false if [false, 'false', '0', 0].include?(value)
    return true if [true, 'true', '1', 1].include?(value)

    raise ArgumentError, "#{value.inspect} is not true or false"
  end

  def self.cast_data_policy_value(key, value)
    if DATA_POLICY_BOOLEAN_KEYS.include?(key)
      data_policy_boolean(value)
    elsif DATA_POLICY_NUMERIC_KEYS.include?(key)
      data_policy_number(value)
    else
      value
    end
  end

  # The processing error for each key in policy_params whose value cannot be stored, or an
  # empty list when every value is acceptable.
  def self.data_policy_errors(policy_params)
    (DATA_POLICY_BOOLEAN_KEYS + DATA_POLICY_NUMERIC_KEYS).filter_map do |key|
      next unless policy_params.key?(key)

      begin
        cast_data_policy_value(key, policy_params[key])
        nil
      rescue ArgumentError
        if DATA_POLICY_NUMERIC_KEYS.include?(key)
          "#{key} must be a whole number of 0 or more"
        else
          "#{key} must be true or false"
        end
      end
    end
  end

  # Returns true when applied. Returns false, with a processing error per bad key and nothing
  # changed, when a numeric key is not a whole number of 0 or more or a boolean key is not a
  # recognised true or false value.
  def update_data_policy(policy_params, updater)
    errors = Organization.data_policy_errors(policy_params)
    if errors.any?
      errors.each { |error| add_processing_error(error) }
      return false
    end

    self.settings ||= {}
    self.settings['data_policy'] ||= {}
    DATA_POLICY_KEYS.each do |key|
      if policy_params.key?(key)
        self.settings['data_policy'][key] = Organization.cast_data_policy_value(key, policy_params[key])
      end
    end
    self.settings['data_policy']['updated_at'] = Time.now.iso8601
    self.settings['data_policy']['updated_by'] = updater.global_id
    self.data_policy_version = (self.data_policy_version || 0) + 1

    @effective_data_policy = nil # clear memoized cache

    AuditEvent.log_command(updater.global_id, {
      'type' => 'data_policy_update',
      'organization_id' => self.global_id,
      'policy' => self.settings['data_policy'],
      'version' => self.data_policy_version
    })
    true
  end

  def self.admin
    self.where(:admin => true).first
  end

  def log_sessions
    sessions = LogSession.where(:log_type => 'session')
    if !self.admin
      user_ids = self.users.select{|u| !u.private_logging? }.map(&:id)
      sessions = sessions.where(:user_id => user_ids)
    end
    sessions.where(['started_at > ? AND started_at <= ?', 6.months.ago, Time.now]).order('started_at DESC')
  end
  
  def purchase_history
    ((self.settings || {})['purchase_events'] || []).reverse
  end
  
  def add_manager(user_key, full=false)
    user = User.find_by_path(user_key)
    raise "invalid user, #{user_key}" unless user
#     user.settings ||= {}
#     user.settings['manager_for'] ||= {}
#     user.settings['manager_for'][self.global_id] = {'full_manager' => !!full, 'added' => Time.now.iso8601}
    user.settings['preferences']['role'] = 'supporter'
    user.settings['possible_admin'] = true
    user.assert_current_record!
    user.save_with_sync('add_manager')
    user.schedule(:update_available_boards)
#     self.attach_user(user, 'manager')
    # TODO: trigger notification
    if (user.grace_period? || user.modeling_only?) && !Organization.sponsored?(user)
      user.update_subscription({
        'subscribe' => true,
        'subscription_id' => "free_auto_adjusted:#{self.global_id}",
        'token_summary' => "Automatically-set Supporter Account",
        'plan_id' => 'slp_monthly_granted'
      })
    end

    link = UserLink.generate(user, self, 'org_manager')
    link.data['state']['added'] ||= Time.now.iso8601
    link.data['state']['full_manager'] = true if full
    link.save!
    self.schedule(:org_assertions, user.global_id, 'manager')
    self.touch
    true
  rescue ActiveRecord::StaleObjectError
    self.schedule(:add_manager, user_key, full)
  end

  def org_assertions(user_id, user_type)
    if user_type == 'manager'
      user = User.find_by_path(user_id)
      if user && user.org_supporter?(true)
        user.settings['possibly_premium_supporter'] = true
        user.settings['pending'] = false
        user.save
      end
    end
    links = UserLink.where(record_code: Webhook.get_record_code(self))
    # TODO: Sharding
    user_ids = User.where(id: links.map(&:user_id)).map(&:id)
    links.each do |link|
      if !user_ids.include?(link.user_id)
        # User is missing from the db, remove the link
        link.destroy
      end
    end
    if user_type == 'user' || user_type == 'supervisor' || user_id == 'all'  
      if self.settings['include_extras']
        # users = []
        # if user_id == 'all'
        #   users += self.supervisors.select{|u| !self.pending_supervisor?(u) }
        #   users += self.sponsored_users.select{|u| !self.pending_user?(u) }
        #   users += self.eval_users.select{|u| !self.pending_user?(u) }
        # else
        #   user = User.find_by_global_id(user_id)
        #   if user
        #     if user_type == 'user' && self.sponsored_users.include?(user) && !self.pending_user?(user)
        #       users = [user]
        #     elsif user_type == 'supervisor' && self.supervisors.include?(user) && !self.pending_supervisor?(user)
        #       users = [user]
        #     end
        #   end
        # end
        # users.each do |user|
        #   # self.settings['extras_activations'] ||= []
        #   # if !user.reload.subscription_hash['extras_enabled']
        #   #   User.purchase_extras({'user_id' => user.global_id, 'source' => 'org_added'})
        #   #   self.settings['extras_activations'] << {user_id: user.global_id, activated_at: Time.now.iso8601}
        #   # end
        #   # self.save
        # end
      end
    end
  end
  
  # Making someone a full manager, or removing a full manager, takes this
  # organization's 'manage' permission (the add_permissions rules above);
  # assistants hold only 'view' and 'edit'. A missing user fails as it always has.
  def require_manage_for_manager_change(user_key, updater, making_manager)
    user = User.find_by_path(user_key)
    raise "invalid user, #{user_key}" unless user
    return if !making_manager && !self.manager?(user)
    raise "only managers can add or remove managers" unless self.allows?(updater, 'manage')
  end

  def remove_manager(user_key)
    user = User.find_by_path(user_key)
    raise "invalid user, #{user_key}" unless user
#     user.settings ||= {}
#     user.settings['manager_for'] ||= {}
#     user.settings['manager_for'].delete(self.global_id)
    self.detach_user(user, 'manager')
    # TODO: trigger notification
#     user.assert_current_record!
#     user.save_with_sync('remove_manager')
    self.touch
    true
  rescue ActiveRecord::StaleObjectError
    self.schedule(:remove_manager, user_key)
  end
  
  def add_supervisor(user_key, pending=true, premium=false)
    user = User.find_by_path(user_key)
    raise "invalid user, #{user_key}" unless user
    if user.creation_allows_attachment?(self) && user.created_at > 2.weeks.ago
      pending = false
    end
    if premium
      premium_supporter_count = self.premium_supervisors.count
      raise "no premium supporter licenses available" if ((self.settings || {})['total_supervisor_licenses'] || 0) <= premium_supporter_count
    end

    #     user.settings ||= {}
#     user.settings['supervisor_for'] ||= {}
#     user.settings['supervisor_for'][self.global_id] = {'pending' => pending, 'added' => Time.now.iso8601}
    user.settings['preferences']['role'] = 'supporter' if !pending
    user.settings['possibly_premium_supporter'] = true if premium
    user.settings['pending'] = false
    user.assert_current_record!
    user.save_with_sync('add_supervisor')
    user.schedule(:update_available_boards) unless @skip_user_available_boards_check
#     self.attach_user(user, 'supervisor')
    if !pending
      if (user.grace_period? || user.modeling_only?) && !Organization.sponsored?(user)
        user.update_subscription({
          'subscribe' => true,
          'subscription_id' => "free_auto_adjusted:#{self.global_id}",
          'token_summary' => "Automatically-set Supporter Account",
          'plan_id' => 'slp_monthly_free'
        })
      end
    end
    link = UserLink.generate(user, self, 'org_supervisor')
    link.data['state']['pending'] = pending unless link.data['state']['pending'] == false
    link.data['state']['premium'] = premium unless link.data['state']['premium'] == true
    link.data['state']['added'] ||= Time.now.iso8601
    link.save
    self.schedule(:org_assertions, user.global_id, 'supervisor')
    self.touch
    true
  rescue ActiveRecord::StaleObjectError
    self.schedule(:add_supervisor, user_key, pending, premium)
  end
  
  def approve_supervisor(user)
    links = UserLink.links_for(user).select{|l| l['type'] == 'org_supervisor' && l['record_code'] == Webhook.get_record_code(self) }
    user.settings['preferences']['role'] = 'supporter'
    user.settings['pending'] = false
    user.assert_current_record!
    user.save_with_sync('add_supervisor')
    if (user.grace_period? || user.modeling_only?) && !Organization.sponsored?(user)
      user.update_subscription({
        'subscribe' => true,
        'subscription_id' => "free_auto_adjusted:#{self.global_id}",
        'token_summary' => "Automatically-set Supporter Account",
        'plan_id' => 'slp_monthly_free'
      })
    end
    if links.length > 0
      link = UserLink.generate(user, self, 'org_supervisor')
      link.data['state']['pending'] = false
      link.save
      self.schedule(:org_assertions, user.global_id, 'supervisor')
      # an approved supervisor now sees this org's home boards (attached_orgs, pending check)
      User.schedule_board_cache_refresh(user)
    end
#     if user.settings['supervisor_for'] && user.settings['supervisor_for'][self.global_id]
#       self.add_supervisor(user.user_name, false)
#       user.settings['supervisor_for'][self.global_id]['pending'] = false
#     end
  end
  
  def reject_supervisor(user)
    # If subscription_id == free_auto_adjusted:#{self.global_id} then remove premium status
    if user.billing_state == :org_supporter && (user.settings['subscription'] || {})['subscription_id'] == "free_auto_adjusted:#{self.global_id}"
      user.update_subscription({
        'unsubscribe' => true,
        'subscription_id' => "free_auto_adjusted:#{self.global_id}"
      })
    end
    # Before the school link goes, and not queued: if a room fails, the staff member is still
    # listed here and can leave again. After the plan ends: leaving a room updates the user's row,
    # and update_subscription refuses a copy older than the row.
    OrganizationUnit.remove_as_member(user.global_id, 'supervisor', global_id)
    UserLink.remove(user, self, 'org_supervisor')
    self.schedule(:org_assertions, user.global_id, 'supervisor')
    User.schedule_board_cache_refresh(user, true)
#     if user.settings['supervisor_for'] && user.settings['supervisor_for'][self.global_id]
#       self.remove_supervisor(user.user_name)
#       user.settings['supervisor_for'].delete(self.global_id)
#     end
  end
  
  def remove_supervisor(user_key)
    user = User.find_by_path(user_key)
    raise "invalid user, #{user_key}" unless user
    pending = !!UserLink.links_for(user).detect{|l| l['type'] == 'org_supervisor' && l['record_code'] == Webhook.get_record_code(self) && l['state']['pending'] }
    if !pending
      user.settings['past_purchase_durations'] ||= []
      org_code = Webhook.get_record_code(self)
      links = UserLink.links_for(user)
      links.select{|l| l['type'] == 'org_supervisor' && l['state']['added'] }.each do |link|
        added = (link['state']['added'] && Time.parse(link['state']['added'])) rescue nil
        if added
          user.settings['past_purchase_durations'] << {role: 'supporter', type: 'org', started: link['state']['added'], duration: (Time.now.to_i - added.to_i)}
        end
      end
      user.save
      # If subscription_id == free_auto_adjusted:#{self.global_id} then remove premium status
      if user.billing_state == :org_supporter && (user.settings['subscription'] || {})['subscription_id'] == "free_auto_adjusted:#{self.global_id}"
        user.update_subscription({
          'unsubscribe' => true,
          'subscription_id' => "free_auto_adjusted:#{self.global_id}"
        })
      end
    end
    self.detach_user(user, 'supervisor')

    notify('org_removed', {
      'user_id' => user.global_id,
      'user_type' => 'supervisor',
      'removed_at' => Time.now.iso8601
    }) unless pending
    OrganizationUnit.schedule(:remove_as_member, user_key, 'supervisor', self.global_id)
    true
  rescue ActiveRecord::StaleObjectError
    self.schedule(:remove_supervisor, user_key)
  end

  def add_subscription(user_key)
    user = User.find_by_path(user_key)
    raise "invalid user, #{user_key}" unless user
    link = UserLink.generate(user, self, 'org_subscription')
    link.save
#     self.attach_user(user, 'subscription')
    self.log_purchase_event({
      'type' => 'add_subscription',
      'user_name' => user.user_name,
      'user_id' => user.global_id
    })
    true
  end
  
  def remove_subscription(user_key)
    user = User.find_by_path(user_key)
    raise "invalid user, #{user_key}" unless user
    UserLink.remove(user, self, 'org_subscription')
    self.detach_user(user, 'subscription')
    self.log_purchase_event({
      'type' => 'remove_subscription',
      'user_name' => user.user_name,
      'user_id' => user.global_id
    })
    true
  end
  
  def log_purchase_event(args, do_save=true)
    self.settings ||= {}
    self.settings['purchase_events'] ||= []
    args['logged_at'] = Time.now.iso8601
    self.settings['purchase_events'] << args
    self.save if do_save
  end
  
  def manager?(user)
    links = UserLink.links_for(user)
    !!links.detect{|l| l['type'] == 'org_manager' && l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == user.global_id && l['state']['full_manager'] }
  end

  def upstream_manager?(user)
    org_record_codes = self.upstream_orgs.map{|o| Webhook.get_record_code(o) }
    links = UserLink.links_for(user)
    !!links.detect{|l| l['type'] == 'org_manager' && org_record_codes.include?(l['record_code']) && l['user_id'] == user.global_id && l['state']['full_manager'] }
  end
  
  def assistant?(user)
    links = UserLink.links_for(user)
    !!links.detect{|l| l['type'] == 'org_manager' && l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == user.global_id }
  end
  
  def supervisor?(user)
    links = UserLink.links_for(user)
    !!links.detect{|l| l['type'] == 'org_supervisor' && l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == user.global_id }
  end
  
  def managed_user?(user)
    links = UserLink.links_for(user)
    res = !!links.detect{|l| l['type'] == 'org_user' && l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == user.global_id }
    res
  end
  
  def sponsored_user?(user)
    links = UserLink.links_for(user)
    !!links.detect{|l| l['type'] == 'org_user' && l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == user.global_id && l['state']['sponsored'] }
  end
  
  def eval_user?(user)
    links = UserLink.links_for(user)
    !!links.detect{|l| l['type'] == 'org_user' && l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == user.global_id && l['state']['eval'] }
  end
  
  def pending_user?(user)
    link = UserLink.links_for(user).detect { |l| l['type'] == 'org_user' && l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == user.global_id }
    link ? !!link.dig('state', 'pending') : seat_reserved_for?(user)
  end

  def pending_roster_ids(role = 'org_user')
    ids = UserLink.links_for(self).filter_map do |link|
      link['user_id'] if link['type'] == role && link.dig('state', 'pending')
    end
    User.local_ids(ids).map(&:to_i).to_set
  end
  
  def pending_supervisor?(user)
    links = UserLink.links_for(user)
    !!links.detect{|l| l['type'] == 'org_supervisor' && l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == user.global_id && l['state']['pending'] }
  end
  
  def self.sponsored?(user)
    links = UserLink.links_for(user)
    existing_record_codes(links.select{|l| l['type'] == 'org_user' && l['user_id'] == user.global_id && l['state']['sponsored'] }.map{|l| l['record_code'] }).any?
  end
  
  def self.managed?(user)
    links = UserLink.links_for(user)
    existing_record_codes(links.select{|l| l['type'] == 'org_user' }.map{|l| l['record_code'] }).any?
  end
  
  def self.supervisor?(user, premium=false)
    links = UserLink.links_for(user)
    existing_record_codes(links.select{|l| l['type'] == 'org_supervisor' && (!premium || l['state']['premium'])}.map{|l| l['record_code'] }).any?
  end
  
  def self.manager?(user)
    links = UserLink.links_for(user)
    res = existing_record_codes(links.select{|l| l['type'] == 'org_manager' }.map{|l| l['record_code'] }).any?
    if res && !user.settings['possible_admin']
      user.schedule(:update_setting, 'possible_admin', true)
    end
    res
  end
  
#   def self.upgrade_management_settings
#     User.where('managed_organization_id IS NOT NULL').each do |user|
#       org = user.managed_organization
#       user.settings['manager_for'] ||= {}
#       if org && !user.settings['manager_for'][org.global_id]
#         user.settings['manager_for'][org.global_id] = {
#           'full_manager' => !!user.settings['full_manager']
#         }
#       end
#       user.settings.delete('full_manager')
#       user.managed_organization_id = nil
#       user.save_with_sync('upgrade')
#     end
#     User.where('managing_organization_id IS NOT NULL').each do |user|
#       org = user.managing_organization
#       user.settings['managed_by'] ||= {}
#       if org && !user.settings['managed_by'][org.global_id]
#         user.settings['managed_by'][org.global_id] = {
#           'pending' => !!(user.settings['subscription'] && user.settings['subscription']['org_pending']),
#           'sponsored' => true
#         }
#       end
#       user.settings['subscription'].delete('org_pending') if user.settings['subscription']
#       user.managing_organization_id = nil
#       user.save_with_sync('upgrade2')
#     end
#     Organization.all.each do |org|
#       org.sponsored_users.each do |user|
#         org.attach_user(user, 'sponsored_user')
#       end
#       org.approved_users.each do |user|
#         org.attach_user(user, 'approved_user')
#       end
#     end
#   end
  
  def note_templates
    self.settings['note_templates'] || [
      {title: "Session Notes", text: "" + 
      "======= Session Summary ====================\n\n\n" + 
      "======= What Went Well =====================\n\n\n" + 
      "======= What to Change for Next Time =======\n\n", default: true},
      {title: "Training Session", text: "" + 
      "======= Who Attended =======================\n\n\n" + 
      "======= Topics Covered =====================\n\n\n" + 
      "======= Practice Assigned ==================\n\n", default: true},
      {title: "Goal Notes", text: "" + 
      "======= Targeted Outcome ===================\n\n\n" + 
      "======= Supports Provided ==================\n\n\n" + 
      "======= Ideas for Next Time=================\n\n", default: true},
    ]
  end

  def self.manager_for?(manager, user, include_admin_managers=true)
    return false unless manager && user
    manager_orgs = existing_record_codes(UserLink.links_for(manager).select{|l| l['type'] == 'org_manager' && l['user_id'] == manager.global_id && l['state']['full_manager'] }.map{|l| l['record_code'] })
    user_orgs = UserLink.links_for(user).select{|l| (l['type'] == 'org_user' || l['type'] == 'org_supervisor') && l['user_id'] == user.global_id && !l['state']['pending'] }.map{|l| l['record_code'] }
    if (manager_orgs & user_orgs).length > 0
      # if user and manager are part of the same org
      return true
    elsif manager_orgs.length > 0
      return true if include_admin_managers && admin_manager?(manager)
      if user_orgs.length > 0
        # check for any user orgs higher in the hierarchy
        more_user_record_codes = user_orgs.dup
        last_user_record_codes = []
        while last_user_record_codes.length != more_user_record_codes.length
          last_user_record_codes = more_user_record_codes.dup
          orgs = Organization.find_all_by_global_id(more_user_record_codes.map{|c| c.split(/:/)[1] })
          parent_ids = orgs.map{|o| o.parent_org_id }.compact.uniq
          more_user_record_codes += parent_ids.map{|id| "Organization:#{id}" }
          more_user_record_codes.uniq!
        end
        return true if (manager_orgs & more_user_record_codes).length > 0
      end
    end
    return true if include_admin_managers && admin_manager?(manager)
    return false
  end
  
  def touch_parent
    return unless self.parent_organization_id
    Organization.where(id: self.parent_organization_id).update_all(updated_at: Time.now)
    true
  end
  
  def parent_org_id
    return nil unless self.parent_organization_id
    self.related_global_id(self.parent_organization_id)
  end
  
  def upstream_orgs
    return [] unless self.parent_organization_id
    org_ids = []
    org = self
    while org && org.parent_org_id && !org_ids.include?(org.parent_org_id)
      org = Organization.find_by_global_id(org.parent_org_id)
      org_ids << org.global_id if org
      org_ids.uniq!
    end
    Organization.find_all_by_global_id(org_ids - [self.global_id])
  end
  
  def has_children?
    cache_key = "org/has_children/#{self.global_id}/#{self.updated_at.to_f}"
    cached_data = JSON.parse(Permissable.permissions_redis.get(cache_key)) rescue nil
    return cached_data['result'] if cached_data != nil
    # TODO: sharding
    res = Organization.where(parent_organization_id: self.id).count > 0
    expires = 72.hours.to_i
    Permissions.setex(Permissable.permissions_redis, cache_key, expires, {result: res}.to_json)
    res
  end
  
  def children_orgs
    return [] unless self.has_children?
    # TODO: sharding
    Organization.where(parent_organization_id: self.id).sort_by{|o| o.settings['name'] }
  end
  
  def downstream_orgs
    return [] unless self.has_children?
    list = [self]
    last_list = []
    while list.length != last_list.length
      last_list = list.dup
      list += list.map(&:children_orgs).flatten.compact
      list.uniq!
    end
    list - [self]
  end
  
  def self.admin_manager?(manager)
    manager_orgs = UserLink.links_for(manager).select{|l| l['type'] == 'org_manager' && l['user_id'] == manager.global_id && l['state']['full_manager'] }.map{|l| l['record_code'] }
    
    if manager_orgs.length > 0
      # if manager is part of the global org (the order of lookups seems weird, but should be a little more efficient)
      org = self.admin
      return true if org && manager_orgs.include?(Webhook.get_record_code(org))
    end
    false
  end
  
  def detach_user(user, user_type)
    user_types = [user_type]
    UserLink.remove(user, self, "org_#{user_type}")
    key = nil
    if user_type == 'user'
      user_types += ['sponsored_user', 'approved_user', 'eval_user']
      key = 'managed_by'
    elsif user_type == 'supervisor'
      key = 'supervisor_for'
    elsif user_type == 'manager'
      key = 'manager_for'
    end
    user.log_subscription_event(:log => 'org detached', :args => {type: user_type})
    if key && user.settings[key] && user.settings[key][self.global_id]
      user.settings[key].delete(self.global_id)
      user.save
    end
    user.schedule(:update_available_boards)
    user_types.each do |type|
      self.settings['attached_user_ids'] ||= {}
      self.settings['attached_user_ids'][type] ||= []
      self.settings['attached_user_ids'][type].select!{|id| id != user.global_id }
    end
    self.save
    self.remove_extras_from_user(user.user_name)
  end
  
  def self.detach_user(user, user_type, except_org=nil)
    Organization.attached_orgs(user, true).each do |org|
      if org['type'] == user_type
        if !except_org || org['id'] != except_org.global_id
          org['org'].detach_user(user, user_type)
        end
      end
    end
  end
  
  def attached_users(user_type)
    links = UserLink.links_for(self)
    if user_type == 'user'
      links = links.select{|l| l['type'] == 'org_user' && !l['state']['eval'] }
    elsif user_type == 'manager'
      links = links.select{|l| l['type'] == 'org_manager' }
    elsif user_type == 'supervisor'
      links = links.select{|l| l['type'] == 'org_supervisor' }
    elsif user_type == 'premium_supervisor'
      links = links.select{|l| l['type'] == 'org_supervisor' && l['state']['premium'] }
    elsif user_type == 'eval'
      links = links.select{|l| l['type'] == 'org_user' && l['state']['eval'] }
    elsif user_type == 'subscription'
      links = links.select{|l| l['type'] == 'org_subscription' }
    elsif user_type == 'approved_user'
      links = links.select{|l| l['type'] == 'org_user' && !l['state']['pending'] }
    elsif user_type == 'sponsored_user'
      links = links.select{|l| l['type'] == 'org_user' && l['state']['sponsored'] }
    elsif user_type == 'all'
      links = links.select{|l| ['org_user', 'org_manager', 'org_supervisor'].include?(l['type']) }
    else
      raise "unrecognized type, #{user_type}"
    end
    user_ids = links.map{|l| l['user_id'] }.uniq
    User.where(:id => User.local_ids(user_ids))
  end
  
  def users
    self.attached_users('user')
  end
  
  def sponsored_users(chainable=true)
    # TODO: get rid of this double-lookup
    users = self.attached_users('user').select{|u| self.sponsored_user?(u) }
    if chainable
      User.where(:id => users.map(&:id))
    else
      users
    end
  end

  def eval_users(chainable=true)
    # TODO: get rid of this double-lookup
    users = self.attached_users('eval')
    if chainable
      User.where(:id => users.map(&:id))
    else
      users
    end
  end
  
  def approved_users(chainable=true)
    # TODO: get rid of this double-lookup
    users = self.attached_users('user').select{|u| !self.pending_user?(u) }
    if chainable
      User.where(:id => users.map(&:id))
    else
      users
    end
  end
  
  def managers
    self.attached_users('manager')
  end
  
  def evals
    self.attached_users('eval')
  end
  
  def supervisors
    self.attached_users('supervisor')
  end  

  def premium_supervisors
    self.attached_users('premium_supervisor')
  end  

  def subscriptions
    self.attached_users('subscription')
  end

  def self.find_by_saml_issuer(eid)
    return nil unless eid
    key = GoSecure.sha512(eid, 'external_auth_key')
    res = Organization.find_by(external_auth_key: key)
    res ||= Organization.find_by(external_auth_shortcut: GoSecure.sha512(eid, 'external_auth_shortcut'))
    res
  end

  def find_saml_user(external_id, email=nil)
    return nil unless external_id && self.settings['saml_metadata_url']
    codes = ["ext:#{GoSecure.sha512(external_id, 'external_auth_user_id')}"]
    codes << "ext:#{GoSecure.sha512(email, "external_alias_for_#{self.global_id}")}" if email
    links = UserLink.where(record_code: codes)
    auth_links = links.select{|l| l.data['type'] == 'saml_auth' && l.data['state']['org_id'] == self.global_id }
    alias_links = links.select{|l| l.data['type'] == 'saml_alias' && l.data['state']['org_id'] == self.global_id }
    return nil if auth_links.empty? && alias_links.empty?
    # TODO: sharding
    res = self.attached_users('all').where(id: auth_links.map(&:user_id)).first
    res ||= self.attached_users('all').where(id: alias_links.map(&:user_id)).first
    res
  end

  def find_saml_alias(uid, email)
    return nil unless uid || email
    return nil unless self.settings['saml_metadata_url']
    codes = []
    codes << "ext:#{GoSecure.sha512(uid, "external_alias_for_#{self.global_id}")}" if uid
    codes << "ext:#{GoSecure.sha512(email, "external_alias_for_#{self.global_id}")}" if email
    user_ids = UserLink.where(record_code: codes).select{|l| l.data['type'] == 'saml_alias' }.map(&:user_id)
    # if user_ids.empty?
    #   user_ids = UserLink.links_for()  
    # end
    return nil if user_ids.empty?
    # TODO: sharding
    self.attached_users('all').where(id: user_ids).first
  end

  def import_saml_users(csv_str)
    require 'csv'
    csv = CSV.parse(csv_str, headers: true)
    csv.each do |row|
      if row['email'] && row['role']
        role = 'communicator'
        if row['role'] = 'Staff'
          role = 'supporter'
        end
      end
    end
  end

  def link_saml_user(existing_user, data)
    return false unless existing_user
    return false unless self.settings['saml_metadata_url']
    return false unless data && data[:external_id]
    record_code = GoSecure.sha512(data[:external_id], 'external_auth_user_id')
    state = {
      'org_id' => self.global_id,
      'external_id' => data[:external_id],
      'email' => data[:email],
      'user_name' => data[:user_name],
      'roles' => data[:roles]
    }
    existing_user.settings['possibly_external_auth'] = true
    existing_user.save
    # TODO: sharding
    UserLink.where(record_code: "ext:#{record_code}").where(['user_id != ?', existing_user.id]).each do |link|
      # ensure auth is tied to only one user at a time
      if link.data['state']['org_id'] == self.global_id && link.data['type'] == 'saml_auth'
        link.destroy
      end
    end
    ul = UserLink.generate_external(existing_user, record_code, 'saml_auth', state)
    ul.save
    link_saml_alias(existing_user, data[:user_name], false) if data[:user_name]
    link_saml_alias(existing_user, data[:email], false) if data[:email]
    ul
  end

  def link_saml_alias(user, external_alias, clear_existing=true)
    return false unless user
    return false unless self.settings['saml_metadata_url']
    record_code = GoSecure.sha512(external_alias, "external_alias_for_#{self.global_id}")
    found = nil
    skip_add = false
    UserLink.links_for(user).select{|l| l['type'] == 'saml_alias' && l['state']['org_id'] == self.global_id }.each do |link|
      if link['record_code'] != "ext:#{record_code}"
        if clear_existing || external_alias.blank?
          UserLink.remove(user, link['record_code'], 'saml_alias') 
        else
          skip_add = true
        end
      else
      end
    end
    UserLink.where(record_code: "ext:#{record_code}").select do |link|
      if link.data['type'] == 'saml_alias' && link.data['state']['org_id'] == self.global_id
        if link.user == user
          found = link
        elsif clear_existing || external_alias.blank?
          link.destroy
        else
          skip_add = true
        end
      end
    end
    if external_alias.blank?
      return true
    elsif !found && !skip_add
      found = UserLink.generate_external(user, record_code, 'saml_alias', {'org_id' => self.global_id, 'alias' => external_alias})
      found.save
    end
    found
  end

  def self.unlink_saml_user(user, hashed_external_id)
    return false unless user && hashed_external_id
    record_code = hashed_external_id
    UserLink.remove(user, record_code, 'saml_auth')
    if UserLink.links_for(user).none?{|l| l['type'] == 'saml_auth' }
      user.settings.delete('possibly_external_auth')
      user.save
    end
    true
  end

  def self.external_auth_for(user, allow_unenforced=false)
    user = User.find_by_path(user) if user.is_a?(String)
    return nil unless user
    org = nil
#    return nil if !user.settings['possibly_external_auth']
    links = UserLink.links_for(user).select{|l| !l['state']['pending'] && ['org_user', 'org_supervisor', 'org_manager'].include?(l['type']) }.sort_by{|l| l['record_code'] }
    org_ids = []
    links.each do |link|
      # TODO: Sharding
      klass, global_id = link['record_code'].split(/:/)
      org_ids << User.local_ids([global_id])[0] if klass == 'Organization'
    end
    orgs = Organization.where(id: org_ids).where('external_auth_key IS NOT NULL').order('id ASC')
    orgs.detect{|o| o.settings['saml_metadata_url'] && (o.settings['saml_enforced'] || allow_unenforced) }
  end

  def home_board_keys
    res = []
    if self.settings['default_home_boards']
      res = self.settings['default_home_boards']
    elsif self.settings['default_home_board']
      res = [self.settings['default_home_board']]
    end
    return res.map{|b| b['key'] }
  end
  
  def self.attached_orgs(user, include_org=false)
    return [] unless user
    links = UserLink.links_for(user)
    org_ids = []
    alias_hash = {}
    auth_hash = {}
    links.each do |link|
      if link['type'] == 'org_user' || link['type'] == 'org_manager' || link['type'] == 'org_supervisor'
        org_ids << link['record_code'].split(/:/)[1]
      end
      if link['type'] == 'saml_alias'
        alias_hash[link['state']['org_id']] ||= []
        alias_hash[link['state']['org_id']] << link['state']['alias']
      end
      if link['type'] == 'saml_auth'
        auth_hash[link['state']['org_id']] = true
      end
    end
    res = []
    orgs = {}
    Organization.find_all_by_global_id(org_ids.uniq).each do |org|
      orgs[Webhook.get_record_code(org)] = org
    end
    links.each do |link|
      org = orgs[link['record_code']]
      if link['type'] == 'org_user' && org
        e = {
          'id' => org.global_id,
          'name' => org.settings['name'],
          'image_url' => org.settings['image_url'],
          'type' => 'user',
          'added' => link['state']['added'],
          'pending' => !!link['state']['pending'],
          'sponsored' => !!link['state']['sponsored']
        }
        e['profile'] = org.settings['communicator_profile'].slice('profile_id', 'template_id', 'frequency') if org.settings['communicator_profile']
        e['lesson_ids'] = (org.settings['lessons'] || []).select{|l| l['types'].include?('user') }.map{|l| l['id'] }
        e['status'] = link['state']['status']
        e['status'] ||= (user.settings['preferences'] && user.settings['preferences']['home_board'] ? 'tree-deciduous' : 'unchecked')
        e['eval'] = link['state']['eval']
        e['home_board_keys'] = org.home_board_keys if e['eval'] || !e['pending']
        e['external_auth'] = true if org.settings['saml_metadata_url']
        e['external_auth_connected'] = true if e['external_auth'] && auth_hash[org.global_id]
        e['external_auth_alias'] = alias_hash[org.global_id].join(', ') if e['external_auth'] && alias_hash[org.global_id]
        e['login_timeout'] = org.settings['inactivity_timeout'] if org.settings['inactivity_timeout']
        e['premium'] = true if org.settings['premium']
        e['org'] = org if include_org
        res << e
      elsif link['type'] == 'org_manager' && org
        e = {
          'id' => org.global_id,
          'name' => org.settings['name'],
          'image_url' => org.settings['image_url'],
          'type' => 'manager',
          'extra_colors' => org.settings['extra_colors'],
          'added' => link['state']['added'],
          'full_manager' => !!link['state']['full_manager'],
          'admin' => !!org.admin
        }
        e['lesson_ids'] = (org.settings['lessons'] || []).select{|l| l['types'].include?('manager') }.map{|l| l['id'] }
        e['home_board_keys'] = org.home_board_keys
        e['note_templates'] = org.note_templates
        e['external_auth'] = true if org.settings['saml_metadata_url']
        e['external_auth_connected'] = true if e['external_auth'] && auth_hash[org.global_id]
        e['external_auth_alias'] = alias_hash[org.global_id].join(', ') if e['external_auth'] && alias_hash[org.global_id]
        e['login_timeout'] = org.settings['inactivity_timeout'] if org.settings['inactivity_timeout']
        e['premium'] = true if org.settings['premium']
        e['restricted'] = true if org.settings['org_access'] == false
        e['org'] = org if include_org
        res << e
      elsif link['type'] == 'org_supervisor' && org
        e = {
          'id' => org.global_id,
          'name' => org.settings['name'],
          'image_url' => org.settings['image_url'],
          'type' => 'supervisor',
          'extra_colors' => org.settings['extra_colors'],
          'added' => link['state']['added'],
          'pending' => !!link['state']['pending']
        }
        e['home_board_keys'] = org.home_board_keys if !e['pending']
        e['note_templates'] = org.note_templates
        e['lesson_ids'] = (org.settings['lessons'] || []).select{|l| l['types'].include?('supervisor') }.map{|l| l['id'] }
        e['profile'] = org.settings['supervisor_profile'].slice('profile_id', 'template_id', 'frequency') if org.settings['supervisor_profile']
        e['external_auth'] = true if org.settings['saml_metadata_url']
        e['external_auth_connected'] = true if e['external_auth'] && auth_hash[org.global_id]
        e['external_auth_alias'] = alias_hash[org.global_id].join(', ') if e['external_auth'] && alias_hash[org.global_id]
        e['login_timeout'] = org.settings['inactivity_timeout'] if org.settings['inactivity_timeout']
        e['premium'] = true if org.settings['premium']
        e['org'] = org if include_org
        res << e
      end
    end
    res
  end
  
  def user?(user)
    managed_user?(user)
  end

  def add_extras_to_user(user_key)
    user = User.find_by_path(user_key)
    if defined?(Octopus) && user
      user = User.using(:master).find_by_path(user_key)
    end
    raise "invalid user, #{user_key}" unless user
    # A supervisor's link counts while still pending, as it always has; a student's pending
    # invitation gets its extras on acceptance (apply_seat_options).
    valid = UserLink.where(user_id: user.id, record_code: Webhook.get_record_code(self)).any? do |link|
      %w[org_user org_manager org_supervisor].include?(link.data['type']) &&
        (link.data['type'] == 'org_supervisor' || !link.data.dig('state', 'pending'))
    end
    raise "user not attached to org" unless valid
    total_extras = (self.settings || {})['total_extras'] || 0
    extras_count = self.extras_users.count
    raise "no extras available" if total_extras <= extras_count
    activated = (self.settings || {})['activated_extras'] || 0
    new_activation = !((user.settings['subscription'] || {})['extras'] || {})['enabled']
    if new_activation
      self.settings['activated_extras'] = activated + 1
      self.save
      self.schedule(:extras_users, true)
    end
    User.purchase_extras({'premium_symbols' => true, 'user_id' => user.global_id, 'source' => 'org_added', 'org_id' => self.global_id, 'new_activation' => new_activation})
  end

  def extras_users(force=false)
    if !self.settings['extras_user_ids'] || force
      res = self.attached_users('all').select{|u| u.extras_for_org?(self) }
      self.reload unless self.destroyed?
      self.settings['extras_user_ids'] = res.map(&:global_id)
      self.save unless self.destroyed?
      res
    else
      hash = {}
      self.settings['extras_user_ids'].each{|id| hash[id] = true; }
      self.attached_users('all').select{|u| hash[u.global_id] }
    end
  end
  
  def add_user(user_key, pending, sponsored=true, eval_account=false)
    user = User.find_by_path(user_key)
    raise "invalid user, #{user_key}" unless user
    raise "invalid settings" if eval_account && !sponsored
    
    if sponsored && !eval_account
      if licenses.where(seat_type: 'student').exists?
        # Return the USER, not the License. The two branches of this method used to return
        # different types, and process_params' assignment_action branch calls
        # `new_user.settings['preferences']`. The licenses table has no settings column
        # (db/schema.rb), so on the claim path that raised NoMethodError, which the surrounding
        # rescue turned into "user management action failed" and a false return AFTER the seat
        # was consumed, the subscription routine had run and the assignment mail had been sent.
        # gift_purchase.rb and lib/seed_organization.rb also consume this return value.
        self.claim_user(user, 'student', request_approval: pending, family_approved: !pending)
        return user
      end
    elsif seat_reserved_for?(user)
      raise InvalidInvitation, 'student seat already reserved'
    end

    # Fallback for old system or eval accounts
    if eval_account
      sponsored_eval_count = self.eval_users(false).count
      raise "no eval licenses available" if sponsored && ((self.settings || {})['total_eval_licenses'] || 0) <= sponsored_eval_count
    else
      sponsored_user_count = self.sponsored_users(false).count
      raise "no licenses available" if sponsored && ((self.settings || {})['total_licenses'] || 0) <= sponsored_user_count
    end
    unless pending && invite_legacy_user(user, sponsored, eval_account)
      user.update_subscription_organization(self, pending, sponsored, eval_account)
    end
    user.schedule(:update_available_boards) unless @skip_user_available_boards_check
    UserLink.invalidate_cache_for(self)
    user
  end
  
  # Both a family leaving and a school removing the student end management.
  # Removing only the link would leave can_manage_user? true for a seated student.
  def disconnect_student(user)
    # Follow the claim lock order. Older data can have overlapping seats. Record
    # the break here, never in release_user!, which also runs on routine expiry.
    had_seat = User.transaction do
      account = User.lock.find(user.id)
      seats = licenses.active.where(user_id: account.id, seat_type: 'student').order(:id).lock.to_a
      if account.creation_allows_attachment?(self) && (seats.any? || org_user_link_state(account))
        account.settings['creator_approval_required'] = true
        account.save!
      end
      seats.each(&:release_user!)
      seats.any?
    end
    # The family request saves its own copy again after processing the command.
    user.reload
    user.update_subscription_organization("r#{global_id}") unless had_seat
    # The classrooms gave staff their access, so they end with the connection. Not queued: once
    # the school link is gone the family cannot send the disconnect again. Each room backs its
    # own supervision cleanup (OrganizationUnit#record_member_removal).
    ActiveRecord.after_all_transactions_commit do
      OrganizationUnit.remove_as_member(user.global_id, 'communicator', global_id)
    end
    had_seat
  end

  def remove_user(user_key, actor: nil, birth_month: nil, birth_year: nil)
    user = User.find_by_path(user_key)
    raise "invalid user, #{user_key}" unless user
    return withdraw_reservation(user) if seat_reserved_for?(user)
    state = org_user_link_state(user)&.fetch('state')
    if state && state['pending'] && UserLink.generate(user, self, 'org_user').data['seat_offer']
      return answer_legacy_invitation(user, "legacy:#{state['added']}", false)
    end

    # Read before the detach below removes the seat and link. Detaching an organization that
    # never sponsored the student is not a hand-back (#1063 D4): no birth date, no offboarding.
    sponsoring = sponsors_student?(user)

    # Match the org-remove UI: birth month/year drives the hand-back + under-16 AI reset.
    # Without this server check, an API caller can reclaim a seat and leave a
    # school-authorized minor on a consumer trial with AI still on.
    if sponsoring && JsonApi::Json.coppa_parental_consent_enabled?
      classified = User.age_under_threshold?(
        birth_month: birth_month, birth_year: birth_year, age: 13
      )
      if classified.nil?
        raise ArgumentError, 'offboarding birth month and year required'
      end
    end

    # The hand-back runs BEFORE the detach. The detach removes the seat and link that
    # sponsors_student? reads, so if the hand-back ran after it and failed, a retry would find no
    # sponsor and skip it for good. In this order a failure leaves the student attached and the
    # retry starts over; a hand-back that succeeded is not repeated, because it removed
    # school_authorization. License.sponsored_elsewhere? never counts this organization here (a
    # manager's removal does not count its own leftover seat; only seat expiry passes
    # departing_had_link).
    recheck_after_detach = false
    if !sponsoring
      # Not a hand-back, but keep an age the manager entered: License.expire_stale_licenses! reads
      # it when a remaining seat elsewhere expires, and without it assumes under 13.
      user.record_offboarding_age_attestation!(birth_month: birth_month, birth_year: birth_year, org: self)
    elsif License.sponsored_elsewhere?(user, self)
      recheck_after_detach = true
      # Another organization still sponsors the student, so this is not a hand-back to the
      # family: no offboarding, and school_authorization is left as it is. The manager's age
      # attestation is still recorded, because License.expire_stale_licenses! reads it when that
      # last seat expires.
      user.record_offboarding_age_attestation!(birth_month: birth_month, birth_year: birth_year, org: self)
    else
      user.begin_family_offboarding_consents!(
        org: self,
        actor: actor,
        birth_month: birth_month,
        birth_year: birth_year,
        skip_if_supported_elsewhere: true
      )
    end

    unless disconnect_student(user)
      # Link-only plans send the original removal notice.
      user.schedule(:update_available_boards)
      notify('org_removed', {
        'user_id' => user.global_id,
        'user_type' => 'user',
        'removed_at' => Time.now.iso8601
      }) unless state && state['pending']
    end
    
    self.remove_extras_from_user(user.user_name)
    if recheck_after_detach
      # The other sponsor seen above may have been removed at the same moment: each removal then
      # saw the other and neither handed back. Check again now that this detach has committed,
      # under the user lock (begin_family_offboarding_consents!'s re-check). Two such removals
      # take that lock in turn, and the second sees both detaches, so one of them hands back.
      # When the other organization is still there, this records the attestation again and
      # nothing else.
      user.reload
      user.begin_family_offboarding_consents!(
        org: self,
        actor: actor,
        birth_month: birth_month,
        birth_year: birth_year,
        skip_if_supported_elsewhere: true
      )
    end
    true
  end

  # Does this organization sponsor the student, read before a removal detaches them (#1063 D4)?
  # An active student seat, a sponsoring org_user link (License.sponsoring_link?), or any org_user
  # link when this organization is the one whose school official authorized the account
  # (settings['school_authorization']['organization_id']): an organization can create an under-13
  # and attach them unsponsored, and its leaving still ends that authorization.
  def sponsors_student?(user)
    return true if self.licenses.where(user_id: user.id, status: 'active', seat_type: 'student').exists?
    links = UserLink.where(user_id: user.id, record_code: Webhook.get_record_code(self)).select { |l| (l.data || {})['type'] == 'org_user' }
    return true if links.any? { |l| License.sponsoring_link?(l) }
    school = (user.settings || {})['school_authorization']
    links.any? && school.is_a?(Hash) && school['organization_id'].present? && school['organization_id'] == self.global_id
  end

  def remove_extras_from_user(user_key)
    user = User.find_by_path(user_key)
    any_link = user && !!UserLink.links_for(user).detect{|l| (l['type'] == 'org_user' || l['type'] == 'org_supervisor') && l['record_code'] == Webhook.get_record_code(self)}
    if any_link
      User.deactivate_extras({'user_id' => user.global_id, 'org_id' => self.global_id, 'ignore_errors' => true})
      self.schedule(:extras_users, true)
      return true
    end
    false
  end

  def additional_listeners(type, args)
    if type == 'org_removed'
      u = User.find_by_global_id(args['user_id'])
      res = []
      res << u.record_code if u
      res
    end
  end
  
  def self.usage_stats(approved_users, admin=false)
    sessions = LogSession.where(['started_at > ?', 4.months.ago]).where({log_type: 'session'})
    res = {
      'weeks' => [],
      'user_counts' => {}
    }

    if !admin
      # TODO: sharding
      sessions = sessions.where(:user_id => approved_users.map(&:id))
    end

    res['user_counts']['goal_set'] = approved_users.select{|u| !!u.settings['primary_goal'] }.length
    two_weeks_ago_iso = 2.weeks.ago.iso8601
    res['user_counts']['goal_recently_logged'] = approved_users.select{|u| u.settings['primary_goal'] && u.settings['primary_goal']['last_tracked'] && u.settings['primary_goal']['last_tracked'] > two_weeks_ago_iso }.length
    
    recent = sessions.where(['started_at > ?', 2.weeks.ago])
    res['user_counts']['recent_session_count'] = recent.count
    res['user_counts']['recent_session_seconds'] = recent.sum('EXTRACT(epoch FROM (ended_at - started_at))')
    res['user_counts']['recent_session_hours'] = (res['user_counts']['recent_session_seconds'] / 3600.0).round(2)
    res['user_counts']['recent_session_user_count'] = recent.distinct.count('user_id')
    res['user_counts']['total_users'] = approved_users.count

    weekyears = []
    weekdate = 8.weeks.ago
    while weekdate <= Time.now
      weekyears << WeeklyStatsSummary.date_to_weekyear(weekdate)
      weekdate += 1.week
    end
    total_user_weeks = 0
    total_words = 0
    total_models = 0
    total_sessions = 0
    total_seconds = 0
    words = {}
    models = {}
    WeeklyStatsSummary.where(user_id: approved_users.map(&:id), weekyear: weekyears).each do |sum|
      total_user_weeks += 1
      next unless sum.data && sum.data['stats']
      total_sessions += sum.data['stats']['total_sessions'] || 0
      total_seconds += sum.data['stats']['total_session_seconds'] || 0
      (sum.data['stats']['all_word_counts'] || {}).each do |word, cnt|
        total_words += cnt
        words[word] ||= {user_ids: {}, cnt: 0}
        words[word][:cnt] += cnt
        words[word][:user_ids][sum.user_id] = true
      end
      (sum.data['stats']['modeled_word_counts'] || {}).each do |word, cnt|
        total_models += cnt
        models[word] ||= {user_ids: {}, cnt: 0}
        models[word][:cnt] += cnt
        models[word][:user_ids][sum.user_id] = true
      end
    end
    res['user_counts']['total_user_weeks'] = total_user_weeks
    res['user_counts']['total_words'] = total_words
    res['user_counts']['total_models'] = total_models
    res['user_counts']['total_sessions'] = total_sessions
    res['user_counts']['total_seconds'] = total_seconds
    res['user_counts']['total_user_weeks'] = total_user_weeks

    user_ids = approved_users.map(&:global_id)
    res['user_counts']['word_counts'] = words.to_a.sort_by{|w, h| [0 - h[:user_ids].length, 0 - h[:cnt], w] }.map{|w, h| {word: w, cnt: h[:cnt] * h[:user_ids].keys.length} }.select{|w| !w[:word].match(/^\+/) && w[:cnt] > user_ids.length }[0, 75]
    res['user_counts']['modeled_word_counts'] = models.to_a.sort_by{|w, h| [0 - h[:user_ids].length, 0 - h[:cnt], w] }.map{|w, h| {word: w, cnt: h[:cnt] * h[:user_ids].keys.length} }.select{|w| !w[:word].match(/^\+/) && w[:cnt] > user_ids.length }[0, 75]
    
    sessions.group("date_trunc('week', started_at)").select("date_trunc('week', started_at)", "SUM(EXTRACT(epoch FROM (ended_at - started_at)))", "COUNT(*)").sort_by{|s| s.date_trunc }.each do |s|
      date = s.date_trunc
      count = s.count
      sum = s.sum
      if date && date < Time.now
        res['weeks'] << {
          'timestamp' => date.to_time.to_i,
          'session_seconds' => sum,
          'sessions' => count
        }
      end
    end
    res
  end

  DOMAIN_LIST_KEY = 'domain_org_ids'
  DOMAIN_LIST_TTL = 72.hours.to_i

  # A saved or destroyed org that has or had custom domains clears the cached list once the
  # transaction commits, so each host's branding, email settings and COPPA override
  # (JsonApi::Json.load_domain) follow the change. Registered on the transaction, not as the
  # record's after_commit, which Rails 7.2 runs on only one in-memory copy per transaction. The
  # list does not decide which hosts links may use: JsonApi::Json.custom_domain_host? confirms
  # each entry against the database.
  def note_domain_list_change
    if self.custom_domain || self.custom_domain_before_last_save
      ActiveRecord.after_all_transactions_commit { Organization.forget_domains }
    end
    true
  end

  # The rebuild it schedules replaces a list that a rebuild already reading the old rows writes
  # back after the delete. A Redis error is logged, not raised: the change has committed, and the
  # list falls back to its TTL.
  def self.forget_domains
    RedisInit.default.del(DOMAIN_LIST_KEY)
    Organization.schedule(:load_domains, true)
  rescue StandardError => e
    Rails.logger.warn("custom domain list not cleared: #{e.class}")
  end

  def self.load_domains(force=false)
    domains = JSON.parse(RedisInit.default.get(DOMAIN_LIST_KEY)) rescue nil
    if !domains || force
      domains = {}
      Organization.where(custom_domain: true).order('id ASC').each do |org|
        (org.settings['hosts'] || []).each do |host|
          if !domains[host]
            domains[host] = (org.settings['host_settings'] || {}).dup
            domains[host]['org_id'] = org.global_id
            if org.settings['email_templates'].is_a?(Hash)
              domains[host]['email_templates'] = org.settings['email_templates']
            end
          end
        end
      end
      Permissions.setex(RedisInit.default, DOMAIN_LIST_KEY, DOMAIN_LIST_TTL, domains.to_json)
    end
    domains
  end

  def matches_profile_id(type, profile_id, profile_template_id)
    id = (self.settings["#{type}_profile"] || {})['profile_id']
    id ||= 'default'
    return nil if id == 'none' || id == 'blank'
    if id == 'default'
      return profile_id == ProfileTemplate.default_profile_id(type)
    elsif profile_template_id && (self.settings["#{type}_profile"] || {})['template_id']
      return profile_template_id == (self.settings["#{type}_profile"] || {})['template_id']
    else
      return id == profile_id
    end
  end

  def profile_frequency(type)
    seconds = (self.settings["#{type}_profile"] || {})["frequency"]
    seconds ||= 12.months.to_i
    seconds
  end

  def assert_profile(profile_type)
    profile_type += "_profile" unless profile_type.match(/_profile/)
    template_id = (self.settings[profile_type] || {})['template_id']
    id = (self.settings[profile_type] || {})['profile_id']
    return if !id || id == 'none'
    template = ProfileTemplate.find_by_code(template_id || id)
    users = []
    if profile_type == 'supervisor_profile'
      users = self.attached_users('supervisor')
    elsif profile_type == 'communicator_profile'
      users = self.attached_users('approved_user')
    end
    users.each do |user|
      ue = UserExtra.find_or_create_by(user: user)
      if id
        ue.process_profile(id, template && template.global_id, self)
      end
    end
  end

  # A destroyed organization keeps its user_links (no dependent: option) while attached_orgs
  # skips it, so its members lose its home boards only when their view access is recomputed.
  # The destroy only records that: one outbox row per member, written in bulk in the destroy's
  # transaction (the durable fallback that hourly remote_remove_batch processes), and ONE job
  # enqueued after commit that does the per-member work (Organization.clean_up_destroyed). Doing
  # it inline loaded every member and enqueued one default-queue job each, inside the destroy.
  def schedule_destroyed_org_cleanup
    user_ids = self.attached_users('all').pluck(:id)
    # moves each member's cache_key, which keys the cached permissions (Permissable), so a
    # permission granted through this organization (manager_for?) is not served from the cache
    User.where(id: user_ids).update_all(updated_at: Time.now)
    User.persist_board_cache_refreshes(user_ids)
    org_id = self.id
    # durable fallback for the room cleanup, released by clean_up_destroyed when it finishes
    # (the job is idempotent); RemoteAction#process_action re-queues it if the job is lost
    # The district's supervisors and managers, with when each joined, for deciding which
    # unknown-origin room links to remove (User.strip_rooms_from_supervision). Captured now, with
    # the cleanup row, so the job does not depend on the membership links still being there.
    RemoteAction.create(path: org_id.to_s, action: 'clean_up_destroyed_org', act_at: Time.now,
      extra: {
        'staff' => Organization.staff_since_for(Webhook.get_record_code(self), staff_user_ids),
        'actor' => Organization.deleting_actor
      }.to_json)
    ActiveRecord.after_all_transactions_commit do
      # default queue: everything it queues removes access (owner decision: revocations do not
      # wait behind the slow queue)
      Organization.schedule(:clean_up_destroyed, org_id, user_ids)
    end
    true
  end

  # Local ids of this organization's supervisors and managers, from the cached links that
  # attached_users also reads, so the destroy decrypts only their membership links.
  def staff_user_ids
    links = UserLink.links_for(self).select{|l| ['org_supervisor', 'org_manager'].include?(l['type']) }
    User.local_ids(links.map{|l| l['user_id'] }.uniq)
  end

  # {user id (string) => earliest org_supervisor/org_manager link created_at (iso8601 µs)}.
  # user_ids limits the read to those users' links (nil reads every link of the organization).
  def self.staff_since_for(record_code, user_ids=nil)
    res = {}
    scope = UserLink.where(record_code: record_code)
    scope = scope.where(user_id: user_ids) if user_ids
    scope.each do |link|
      next unless ['org_supervisor', 'org_manager'].include?(link.data['type'])
      key = link.user_id.to_s
      res[key] = link.created_at if !res[key] || link.created_at < res[key]
    end
    res.transform_values{|at| at.utc.iso8601(6) }
  end

  # Who is deleting the organization, as ids only, from the request's PaperTrail whodunnit
  # ("user:<id>.<controller>.<action>", or "user:<id>:as:<id>" when acting as another user;
  # application_controller.rb). Anything else (a job, a console, an unauthenticated IP) records
  # nothing.
  def self.deleting_actor
    who = PaperTrail.request.whodunnit.to_s
    by = who[/\Auser:(\d+_\d+)/, 1]
    return {} unless by
    as = who[/:as:(\d+_\d+)/, 1]
    {'deleted_by' => by, 'deleted_as' => as}.compact
  end

  # [staff since (user id => Time), actor ids] for a destroyed organization's cleanup, from the
  # copy captured on its cleanup row. Rows written before the actor was recorded hold the staff
  # map alone.
  def self.destroyed_org_cleanup_context(org_id)
    row = RemoteAction.where(path: org_id.to_s, action: 'clean_up_destroyed_org').where.not(extra: nil).first
    data = (JSON.parse(row.extra) rescue nil) if row
    data = {'staff' => data} if data && !data.key?('staff')
    # the row is gone once a run completed; the membership links are not removed by the destroy
    staff = (data && data['staff']) || staff_since_for("Organization:#{Organization.new(id: org_id).global_id}")
    [staff.transform_values{|at| Time.iso8601(at) }, (data && data['actor']) || {}]
  end

  def self.clean_up_destroyed(org_id, user_ids=[])
    # Rooms (organization units) and the supervision links they made outlive the organization,
    # and a supervision link alone gives the supervisor the communicator's private boards
    # (board_caching.rb supervisees). Remove_supervisor/remove_communicator need the
    # organization, so the links are read from each unit and the destroyed org's rooms are taken
    # off them (User.strip_rooms_from_supervision: only room-only links are removed, which
    # schedules the supervisor's refresh).
    units = OrganizationUnit.where(organization_id: org_id).to_a
    unit_ids = units.map(&:global_id)
    staff_since, actor = units.empty? ? [{}, {}] : destroyed_org_cleanup_context(org_id)
    pairs = []
    units.each do |unit|
      links = UserLink.links_for(unit)
      supervisors = User.find_all_by_global_id(links.select{|l| l['type'] == 'org_unit_supervisor' }.map{|l| l['user_id'] }.uniq)
      communicators = User.find_all_by_global_id(links.select{|l| l['type'] == 'org_unit_communicator' }.map{|l| l['user_id'] }.uniq)
      pairs += supervisors.product(communicators)
    end
    User.strip_rooms_from_pairs(pairs, unit_ids, staff_since, org_id, actor)
    # The rooms' own links go last, once every pair read from them is stripped (an error above
    # leaves them for the retry). Removing them ends the rooms' supervisor permissions
    # (OrganizationUnit supervisor?) and their listing (supervised_units), and moves each room's
    # updated_at so permissions cached for it are not served.
    units.each do |unit|
      UserLink.where(record_code: Webhook.get_record_code(unit)).select{|l| ['org_unit_supervisor', 'org_unit_communicator'].include?(l.data['type']) }.each(&:destroy)
    end
    RemoteAction.where(path: org_id.to_s, action: 'clean_up_destroyed_org').delete_all
    User.where(id: user_ids).find_each(batch_size: 100) do |user|
      user.schedule_once(:update_available_boards)
    end
    true
  end

  # The given organization record codes ("Organization:<global id>") whose organization still
  # exists. A destroyed organization keeps its membership links (schedule_destroyed_org_cleanup),
  # so a permission decided from those links reads them through this.
  def self.existing_record_codes(record_codes)
    return [] if record_codes.blank?
    ids = Organization.local_ids(record_codes.map{|c| c.split(/:/)[1].to_s })
    existing = Organization.where(id: ids).pluck(:id).map{|id| "Organization:#{Organization.new(id: id).global_id}" }
    record_codes & existing
  end

  # Global ids of the organizations the user belongs to as an approved (not pending) supervisor or
  # manager: the organizations a supervision consent can be made on behalf of.
  def self.staff_org_ids(user)
    attached_orgs(user).select{|o| ['supervisor', 'manager'].include?(o['type']) && !o['pending'] }.map{|o| o['id'] }.uniq
  end

  def update_user_available_boards
    self.attached_users('all').each do |u| 
      ra_cnt = RemoteAction.where(path: u.global_id, action: 'update_available_boards').count
      RemoteAction.create(path: u.global_id, action: 'update_available_boards', act_at: 5.minutes.from_now) if ra_cnt == 0
    end
  end

  def self.activation_code(org_or_user, opts)
    opts ||= {}
    opts.delete('code')
    type = opts['user_type'] || 'communicator'
    type_code = org_or_user.is_a?(User) ? '9' : (type == 'supporter' ? '2' : '1')

    if !org_or_user.settings['activation_nonce']
      org_or_user.settings['activation_nonce'] = GoSecure.nonce('org activation code')
    end
    rnd = nil
    if opts['proposed_code']
      prop = opts['proposed_code'].gsub(/\s+/, '')
      raise "code is too short" unless prop.length > 6
      raise "code must start with a letter" unless prop.match(/^[8a-zA-Z]/)
      code_id = ActivationCode.generate(prop, org_or_user)
      raise "code is taken" if !code_id
      settings_key = "a#{code_id}"
      opts['code'] = prop
    elsif opts['rnd']
      type_code = opts['rnd'][0]
      rnd = opts['rnd'][1..-1]
      settings_key = opts['rnd']
    else
      tries = 0
      while !rnd || (org_or_user.settings['activation_settings'] || {})["#{type_code}#{rnd}"]
        raise "too hard to find unique" if tries > 500
        tries += 1
        rnd = rand(9999).to_s.rjust(4, '0')
      end
      settings_key = "#{type_code}#{rnd}"
    end
    org_or_user.settings['activation_settings'] ||= {}
    if !org_or_user.settings['activation_settings'][settings_key]
      org_or_user.settings['activation_settings'][settings_key] = {}
      if (opts.keys.map(&:to_s) & ['home_board_key', 'locale', 'symbol_library', 'premium', 'premium_symbols', 'supervisors', 'limit', 'expires', 'code']).length > 0
        opts = opts.slice('home_board_key', 'locale', 'symbol_library', 'premium', 'premium_symbols', 'supervisors', 'limit', 'expires', 'code', 'shallow_clone')
        if org_or_user.is_a?(User)
          opts.delete('premium')
          opts.delete('supervisors')
        end
        if opts['home_board_key']
          if opts['home_board_key'].match(/^https?:\/\/[^\/]+\//)
            opts['home_board_key'] = opts['home_board_key'].sub(/^https?:\/\/[^\/]+\//, '')
          end
          if org_or_user.is_a?(User)
            hb = Board.find_by_path(opts['home_board_key'])
            raise "invalid home board" unless hb && hb.allows?(org_or_user, 'view')
          elsif org_or_user.is_a?(Organization)
            keys = org_or_user.home_board_keys
            raise "invalid home board" unless keys.include?(opts['home_board_key'])
          end
        end
        opts['supervisors'] = opts['supervisors'].split(/\s*,\s*/) if opts['supervisors'] && opts['supervisors'].is_a?(String)
        opts['limit'] = opts['limit'].to_i if opts['limit']
        opts['expires'] = opts['expires'].to_i if opts['expires']
        opts['premium'] = true if opts['premium'] == true || opts['premium'] == 'true'
        opts['premium_symbols'] = true if opts['premium'] && (opts['premium_symbols'] == true || opts['premium_symbols'] == 'true')
        org_or_user.settings['activation_settings'][settings_key] = opts
      end
      org_or_user.settings['activation_settings'][settings_key]['user_type'] = 'supporter' if type == 'supporter'
      org_or_user.save
    else
      type ||= org_or_user.settings['activation_settings'][settings_key]['user_type'] || 'communicator'
    end
    if ((org_or_user.settings['activation_settings'] || {})[settings_key] || {})['code']
      return ((org_or_user.settings['activation_settings'] || {})[settings_key] || {})['code']
    else
      res = type_code + org_or_user.global_id.sub(/_/, '0') + ' '
      res += rnd + ' '
      res += GoSecure.sha512("#{org_or_user.global_id}-#{rnd.to_s}-#{type}", org_or_user.settings['activation_nonce'])[0, 5].to_i(16).to_s[0, 6].rjust(6, '0')
      res
    end
  end

  def self.remove_start_code(org_or_user, start_code)
    to_delete = nil
    return false unless org_or_user.settings['activation_settings']
    org_or_user.settings['activation_settings'].each do |rnd, opts|
      code = Organization.activation_code(org_or_user, {'rnd' => rnd})
      to_delete = rnd if code == start_code
    end
    return false unless to_delete
    org_or_user.settings['activation_settings'][to_delete]['disabled'] = true
    org_or_user.save
    true
  end

  # Length of the share-link verifier ('v') embedded in start-code links. New
  # links carry a 16-char verifier (~64 bits) instead of the original 5-char
  # (~20 bits) value, which was brute-forceable on the unauthenticated
  # start_code lookup (LL-4e243f3e16). The 5-char legacy length is still
  # accepted on lookup so links already distributed keep working; the lookup
  # endpoint is also rate-limited (Throttling::PROTECTED_PATHS) so the short
  # legacy prefix cannot be brute-forced during the transition.
  START_CODE_VERIFIER_LENGTH = 16
  START_CODE_VERIFIER_LEGACY_LENGTH = 5

  def self.start_code_verifier(org_or_user, length = START_CODE_VERIFIER_LENGTH)
    GoSecure.sha512(Webhook.get_record_code(org_or_user), 'start_code_verifier')[0, length]
  end

  # True when +provided+ matches the current 16-char verifier OR the legacy
  # 5-char verifier for +org_or_user+ (backward compatibility for already-issued
  # links). Both lengths are explicit so only those two prefixes validate.
  def self.valid_start_code_verifier?(org_or_user, provided)
    return false unless provided.is_a?(String)
    full = GoSecure.sha512(Webhook.get_record_code(org_or_user), 'start_code_verifier')
    provided == full[0, START_CODE_VERIFIER_LENGTH] ||
      provided == full[0, START_CODE_VERIFIER_LEGACY_LENGTH]
  end

  def self.start_codes(org_or_user)
    res = []
    org_or_user.settings['activation_settings'].each do |rnd, opts|
      code = Organization.activation_code(org_or_user, {'rnd' => rnd})
      hash = {
        code: code,
        disabled: !!opts['disabled']
      }
      hash[:home_board_key] = opts['home_board_key'] if opts['home_board_key']
      hash[:locale] = opts['locale'] if opts['locale']
      hash[:symbol_library] = opts['symbol_library'] if opts['symbol_library']
      hash[:premium] = opts['premium'] if opts['premium'] != nil
      hash[:v] = Organization.start_code_verifier(org_or_user)
      hash[:premium_symbols] = opts['premium_symbols'] if opts['premium_symbols'] != nil
      hash[:supervisors] = opts['supervisors'] if opts['supervisors']
      hash[:shallow_clone] = true if opts['shallow_clone']
      hash[:supporter_type] = true if opts['user_type'] == 'supporter'
      res << hash
    end
    res
  end

  # Applies a start code to an account signup has just created (Api::UsersController#create
  # and SessionController#google_signup_complete). Returns the activation result when the
  # code attached the account, else nil, and the account stays a self-signup:
  # - the code stopped working (its limit or expiry), which can happen between the check
  #   at google_start and the account being created after Google;
  # - applying it raised (a premium code with no seats left), after the account exists.
  #   Logged, not passed on, so signup still finishes. If it raised AFTER attaching the account,
  #   the account is the organization's, so the result says so ({target:, partial: true}) and
  #   callers record it as attached rather than as a self-signup. Missing premium symbols (no
  #   extras left) no longer raise here: apply_code_extras logs that and the code applies in full.
  def self.apply_signup_start_code(code, user)
    res = parse_activation_code(code, user)
    return nil unless res.is_a?(Hash) && !res[:disabled]
    res
  rescue StandardError => e
    detail = begin
      PiiScrubber.scrub_log_line(e.message.to_s).truncate(200)
    rescue ScriptError, StandardError => scrub_err
      "[unscrubbable:#{scrub_err.class}]"
    end
    Rails.logger.error("signup start code not fully applied for #{user && user.global_id}: #{e.class} #{detail}")
    signup_start_code_partial(code, user)
  end

  # After apply_signup_start_code raised: the organization the code belongs to, if the account
  # ended up attached to it anyway. The caller's user record is stale (the attach wrote through
  # another instance), so it is reloaded first.
  def self.signup_start_code_partial(code, user)
    return nil unless user
    user.reload
    check = parse_activation_code(code)
    target = check.is_a?(Hash) ? check[:target] : nil
    return nil unless target.is_a?(Organization)
    return nil unless target.user?(user) || target.supervisor?(user)
    {target: target, partial: true, progress: nil}
  rescue StandardError => e
    Rails.logger.error("signup start code attachment not checked for #{user.global_id}: #{e.class}")
    nil
  end

  # A start code's premium symbols, for the account parse_activation_code has just attached (its
  # two branches below). Granting them can fail after the seat is taken: add_extras_to_user raises
  # "no extras available" when the organization has none left, and total_extras defaults to 0.
  # That no longer stops the rest of the code's setup (its usage counter, supervisors, role,
  # locale, home board): it is logged and the account keeps its seat without premium symbols. A
  # failure on an account that is not attached is raised as before.
  # The reload runs either way: add_user and add_supervisor wrote this account's settings through
  # their own copy of it (add_user's update_subscription_organization; add_supervisor's
  # 'pending' and 'possibly_premium_supporter'), and parse_activation_code saves this copy later.
  def self.apply_code_extras(org, activate_for, overrides)
    subscription = activate_for.settings['subscription']
    return unless subscription && !(subscription['extras'] || {})['enabled']
    begin
      org.add_extras_to_user(activate_for.user_name) if overrides['premium'] && overrides['premium_symbols']
    rescue StandardError => e
      raise unless org.user?(activate_for) || org.supervisor?(activate_for)
      Rails.logger.error("start code premium symbols not granted for #{activate_for.global_id}: #{e.class}")
    end
    activate_for.reload
  end

  def self.parse_activation_code(orig_code, activate_for=nil)
    code = orig_code.gsub(/\s+|-/, '')
    org_or_user = nil
    if code.match(/^[8a-zA-Z]/)
      ac = ActivationCode.lookup(code)
      if ac
        org_or_user = ac.find_record
        settings_key = "a#{ac.id}"
      end
    else
      code = code.gsub(/o/i, '0')

      klass = code[0] == '9' ? User : Organization
      type = code[0] == '2' ? 'supporter' : 'communicator'
      rest = code[1..-1] || ''
      id_part = rest[0..-11]
      verifier = rest[-10..-1]
      return false unless verifier
      shard, id = id_part.split(/0/, 2)
      global_id = "#{shard}_#{id}"
      rnd = verifier[0, 4]
      settings_key = "#{code[0]}#{rnd}"
      sha = verifier[4..-1]
      org_or_user = klass.find_by_global_id(global_id)
      org_or_user = nil unless org_or_user && sha == GoSecure.sha512("#{global_id}-#{rnd}-#{type}", org_or_user.settings['activation_nonce'] || 'bad_nonce')[0, 5].to_i(16).to_s[0, 6].rjust(6, '0')
    end

    if org_or_user 
      overrides = (org_or_user.settings['activation_settings'] || {})[settings_key]
      return false unless overrides
      if overrides['limit'] && (overrides['user_ids'] || []).length >= overrides['limit']
        overrides['disabled'] = true
      elsif overrides['expires'] && overrides['expires'] < Time.now.to_i
        overrides['disabled'] = true
      end
      type ||= overrides['user_type'] || 'communicator'
      ovr = overrides.slice('home_board_key', 'locale', 'symbol_library', 'premium', 'premium_symbols', 'supervisors')
      copier = nil
      progress = nil
      if activate_for && !overrides['disabled']
        overrides['user_ids'] ||= []
        overrides['user_ids'] << activate_for.global_id
        overrides['user_ids'].uniq!
        home_board = overrides['home_board_key']
        copy_board = nil
        locale = overrides['locale']
        symbol_library = overrides['symbol_library']
        if org_or_user.is_a?(Organization)
          home_board ||= org_or_user.home_board_keys[0]
          org_or_user.instance_variable_set('@skip_user_available_boards_check', true) if home_board
          locale ||= org_or_user.settings['default_locale']
          symbol_library ||= org_or_user.settings['preferred_symbols']
          if type == 'communicator'
            org_or_user.add_user(activate_for.user_name, false, !!overrides['premium'], false)
            org_or_user.reload
            apply_code_extras(org_or_user, activate_for, overrides)
          elsif type == 'supporter'
            org_or_user.add_supervisor(activate_for.user_name, false, !!overrides['premium'])
            org_or_user.reload
            apply_code_extras(org_or_user, activate_for, overrides)
          end
          org_or_user.instance_variable_set('@skip_user_available_boards_check', nil)
          (overrides['supervisors'] || []).each do |sup_name|
            u = User.find_by_path(sup_name)
            User.link_supervisor_to_user(u, activate_for, nil, 'edit') if u
          end
          board = Board.find_by_path(home_board) if home_board
          if board && org_or_user.home_board_keys.include?(home_board) #&& type == 'communicator'
            copier = board.user 
            copy_board = {'id' => board.global_id}
          end
        elsif org_or_user.is_a?(User)
          User.link_supervisor_to_user(org_or_user, activate_for, nil, 'edit')
          copier = org_or_user
          board = Board.find_by_path(home_board) if home_board
          if board && board.allows?(copier, 'view')
            copier = board.user 
            copy_board = {'id' => board.global_id}
          end
        end
        org_or_user.settings['activation_settings'][settings_key] = overrides
        org_or_user.save
        if type == 'supporter'
          activate_for.settings['preferences']['role'] = 'supporter'
        elsif type == 'communicator'
          activate_for.settings['preferences']['role'] = 'communicator'
        end
        activate_for.settings['preferences']['locale'] = locale if locale
        activate_for.settings['preferences']['preferred_symbols'] = symbol_library if symbol_library
        if org_or_user.is_a?(Organization)
          activate_for.settings['preferences']['beta_program_access'] = org_or_user.default_beta_program_access?
        end
        do_copy = false
        if !activate_for.settings['preferences']['home_board'] && copy_board
          # if overrides['shallow_clone']
            copy_board['shallow'] = true
          # end
          do_copy = true
        end
        activate_for.settings['activations'] ||= []
        activate_for.settings['activations'] << {'ts' => Time.now.to_i, 'code' => orig_code}
        activate_for.save
        home_board_progress = nil
        if do_copy
          # A library the new account may keep (User#home_copy_library) means a FULL copy
          # (docs/task-management/2026-12-07_org-home-board-library.md, decisions 2 and H3). A user-owned
          # code needs only VIEW access to its board (activation_code above), so it gets a full copy only
          # of a board its owner may hand out; otherwise today's shallow clone, with no library.
          full_library = activate_for.home_copy_library(symbol_library)
          if full_library && org_or_user.is_a?(User) && !(board.public || board.allows?(org_or_user, 'share'))
            full_library = nil
            symbol_library = nil
          end
          if full_library
            # Signup does not wait for it: no :progress (routes/index.js and routes/register.js track
            # start_progress before they finish signing up). It is listed as a pending signup copy, so
            # the board picker waits for it (utils/board-copy.js wait_for_signup_copy), and it leaves a
            # home board set meanwhile alone. No for_user: the progress stays readable to a poller that
            # is not signed in yet (progress.rb view permission).
            copy_board['background'] = true
            copy_board['only_if_unset'] = true
            home_board_progress = Progress.schedule(activate_for, :copy_to_home_board, copy_board, (copier || activate_for).global_id, full_library)
            SignupCopies.record(activate_for, {board.key => home_board_progress})
          else
            progress = Progress.schedule(activate_for, :copy_to_home_board, copy_board, (copier || activate_for).global_id, symbol_library)
          end
        end
      end
      return {user_type: type, target: org_or_user, key: settings_key, disabled: !!overrides['disabled'], overrides: ovr, user_ids: overrides['user_ids'], progress: progress, home_board_progress: home_board_progress}
    else
      return false
    end
  end
  
  def default_beta_program_access?
    self.settings['default_beta_program_access'] != false
  end

  # The districts whose AI authorization governs this account's AI data-sharing
  # consent: every organization that sponsors the account as a user, with the
  # attachment accepted. Sponsored covers seated accounts and evaluation accounts
  # (add_user refuses an unsponsored eval). Not counted, so the account's own record
  # or its parent decides instead:
  # - a pending invitation (the account has not joined);
  # - an unsponsored attachment (add_unsponsored_user, add_external_user, gift
  #   codes): the organization did not take the account on, so its switch is not the
  #   authorization (Scot, 2026-11-19);
  # - a manager or supervisor attachment (those adults consent for themselves).
  def self.ai_consent_orgs_for(user)
    return [] unless user && user.id
    attached_orgs(user, true).select { |e| e['type'] == 'user' && !e['pending'] && e['sponsored'] }.map { |e| e['org'] }.compact.uniq
  end

  # True only when a manager has authorized AI for this organization's managed
  # accounts at the queried disclosure version and has not withdrawn it. Absent
  # means not authorized: the setting is off until someone turns it on.
  def ai_authorized?(disclosures_version: LingoLinq::AiConsentDisclosures::CURRENT_VERSION)
    a = self.settings && self.settings['ai_authorization']
    return false unless a.is_a?(Hash)
    return false if a['authorized_at'].blank?
    return false if a['revoked_at'].present?
    return false unless a['disclosures_version'] == disclosures_version
    true
  end

  # Records that +authorized_by+ (a User) authorized AI for the accounts this
  # organization manages, at the current disclosure version. The settings write and
  # the AuditEvent share one locked transaction, so a failed audit insert rolls the
  # authorization back. Returns false when a current authorization already stands.
  def authorize_ai!(authorized_by:, ip: nil)
    raise ArgumentError, 'invalid_authorized_by' unless authorized_by.respond_to?(:global_id) && authorized_by.global_id.present?
    res = false
    self.with_lock(requires_new: true) do
      self.settings ||= {}
      next if ai_authorized?
      a = self.settings['ai_authorization']
      a = {} unless a.is_a?(Hash)
      a['record_id'] = SecureRandom.uuid if a['record_id'].blank?
      a['authorized_at'] = Time.now.utc.iso8601
      a['authorized_by'] = authorized_by.global_id
      a['disclosures_version'] = LingoLinq::AiConsentDisclosures::CURRENT_VERSION
      a['ip'] = ip
      a.delete('revoked_at')
      a.delete('revoked_by')
      self.settings['ai_authorization'] = a
      self.save!
      AuditEvent.create!(
        user_key: authorized_by.global_id,
        data: {
          'type' => 'org_ai_authorization_grant',
          'organization_id' => self.global_id,
          'disclosures_version' => a['disclosures_version'],
          'record_id' => a['record_id']
        },
        event_type: 'org_ai_authorization_grant',
        record_id: a['record_id']
      )
      res = true
    end
    res
  end

  # Withdraws the organization's AI authorization. Returns false when none stands.
  def revoke_ai_authorization!(revoked_by:)
    raise ArgumentError, 'invalid_revoked_by' unless revoked_by.respond_to?(:global_id) && revoked_by.global_id.present?
    res = false
    self.with_lock(requires_new: true) do
      self.settings ||= {}
      a = self.settings['ai_authorization']
      next unless a.is_a?(Hash) && a['authorized_at'].present? && a['revoked_at'].blank?
      a['revoked_at'] = Time.now.utc.iso8601
      a['revoked_by'] = revoked_by.global_id
      self.settings['ai_authorization'] = a
      self.save!
      AuditEvent.create!(
        user_key: revoked_by.global_id,
        data: {
          'type' => 'org_ai_authorization_revoke',
          'organization_id' => self.global_id,
          'disclosures_version' => a['disclosures_version'],
          'record_id' => a['record_id']
        },
        event_type: 'org_ai_authorization_revoke',
        record_id: a['record_id']
      )
      res = true
    end
    res
  end

  # Opt-out off-switch for Google Speech-to-Text (voice transcription) egress.
  # Board translation is not gated here; the Translate Boards modal shows a
  # Google Cloud Translation disclaimer instead.
  # Unset => allowed (preserve existing orgs). Explicit false => denied.
  def external_ai_processing_allowed?
    self.settings ||= {}
    self.settings['external_ai_processing'] != false
  end

  # True when the user may send content to Google Speech-to-Text (transcription).
  # Unmanaged users are allowed (account-level COPPA gate covers minors).
  # If the user is attached to any org that has disabled processing, deny
  # (fail closed across multi-org attachments). Board translation is not gated.
  def self.external_ai_processing_allowed_for_user?(user)
    return true unless user
    orgs = attached_orgs(user, true).map { |e| e['org'] }.compact
    return true if orgs.empty?
    orgs.all?(&:external_ai_processing_allowed?)
  end

  # PII-free audit of a gate-skip. Never raises into the feature path.
  def self.log_external_ai_processing_skip(user, flow)
    org_ids = user ? attached_orgs(user).map { |e| e['id'] }.compact.uniq : []
    AuditEvent.log_command(user&.global_id || 'unknown', {
      'type' => 'external_ai_processing_skipped',
      'flow' => flow.to_s,
      'organization_ids' => org_ids
    })
  end

  # The data_policy parameter as a Hash with string keys, or nil when it is absent or not a Hash.
  def data_policy_param(params)
    raw = params[:data_policy]
    raw = raw.to_unsafe_h if raw.respond_to?(:to_unsafe_h)
    raw.is_a?(Hash) ? raw.stringify_keys : nil
  end

  def process_params(params, non_user_params)
    # Check the data policy before anything else runs. It is applied last, below, and the
    # management action above that point writes users and links immediately, so a policy
    # refused there used to leave the rest of the request applied.
    policy_hash = data_policy_param(params)
    if policy_hash
      errors = Organization.data_policy_errors(policy_hash)
      if errors.any?
        errors.each { |error| add_processing_error(error) }
        return false
      end
    end

    self.settings ||= {}
    self.settings['name'] = process_string(params['name']) if params['name']
    self.settings['premium'] = process_boolean(params['premium']) if params['premium'] != nil
    self.settings['org_access'] = process_boolean(params['org_access']) if params['org_access'] != nil
    if params.key?('default_beta_program_access') || params.key?(:default_beta_program_access)
      self.settings['default_beta_program_access'] = process_boolean(params['default_beta_program_access'])
    end
    if params.key?('external_ai_processing') || params.key?(:external_ai_processing)
      self.settings['external_ai_processing'] = process_boolean(params['external_ai_processing'])
    end
    self.settings['inactivity_timeout'] = params['inactivity_timeout'].to_i if params['inactivity_timeout']
    self.settings.delete('inactivity_timeout') if (self.settings['inactivity_timeout'] || 0) < 10
    self.settings['image_url'] = process_string(params['image_url']) if params['image_url']
    self.settings['default_locale'] = process_string(params['default_locale']) if params['default_locale']
    self.settings['preferred_symbols'] = process_string(params['preferred_symbols']) if params['preferred_symbols']
    self.settings['status_overrides'] = params['status_overrides'] if params['status_overrides'] != nil
    self.settings['extra_colors'] = params['extra_colors'] if params['extra_colors'] != nil
    self.settings['note_templates'] = params['note_templates'] if params['note_templates'] != nil
    self.settings['support_target'] = params['support_target'] if params['support_target'] != nil
    # USA/EU location for offboarding age laws. Accept jurisdiction or country synonym.
    if params.key?('jurisdiction') || params.key?(:jurisdiction) || params.key?('country') || params.key?(:country)
      raw = params['jurisdiction'] || params[:jurisdiction] || params['country'] || params[:country]
      normalized = self.class.normalize_jurisdiction(raw)
      if raw.present? && normalized.nil?
        add_processing_error('jurisdiction must be US or EU')
        return false
      end
      if normalized
        self.settings['jurisdiction'] = normalized
      elsif !self.id
        # Blank on create is handled by the require-on-create check below.
        self.settings.delete('jurisdiction')
      end
    end
    if !self.id && self.jurisdiction.blank?
      add_processing_error('jurisdiction required (US or EU)')
      return false
    end
    raise "updater required" unless non_user_params['updater']
    if self.admin
      if params[:sale_cutoff_date]
        date = Date.parse(params[:sale_cutoff_date]) rescue nil
        if date
          Setting.set('sale_cutoff_date', date.to_s)
        end
      end
    end
    if params[:allotted_licenses]
      total = params[:allotted_licenses].to_i
      used = self.sponsored_users(false).count + licenses.reservations.unexpired.count
      if total < used
        add_processing_error("too few licenses, remove some users first")
        return false
      end
      if self.settings['total_licenses'] != total
        self.settings['total_licenses'] = total
        self.log_purchase_event({
          'type' => 'update_license_count',
          'count' => total,
          'updater_id' => non_user_params['updater'].global_id,
          'updater_user_name' => non_user_params['updater'].user_name
        }, false)
      end
    end
    # Only change parent when id is present (set or move) or explicitly cleared (id key present but blank).
    # Partial payloads without an id key (e.g. Ember display-only {name, pending}) must not clear parent.
    if params[:parent_org]
      parent_org = params[:parent_org]
      parent_org = parent_org.to_unsafe_h if parent_org.respond_to?(:to_unsafe_h)
      parent_org = parent_org.with_indifferent_access if parent_org.is_a?(Hash)
      if parent_org.is_a?(Hash)
        if parent_org['id'].present?
          if parent_org['id'] != self.parent_org_id
            org = Organization.find_by_path(parent_org['id'])
            self.parent_organization_id = org.id if org
          end
        elsif parent_org.key?('id') && !parent_org['id'].present?
          self.parent_organization_id = nil
        end
      end
    end
    if params[:external_auth_shortcut]
      if params[:external_auth_shortcut].length < 5
        add_processing_error("auth shortcut too short")
        return false
      end
      key = GoSecure.sha512(params[:external_auth_shortcut], 'external_auth_shortcut')
      current = Organization.find_by(external_auth_shortcut: key)
      if !current || current.id == self.id
        self.settings['external_auth_shortcut'] = params[:external_auth_shortcut]
        self.external_auth_shortcut = key
      else
        add_processing_error("auth shortcut #{params[:external_auth_shortcut]} is already taken")
        return false
      end
    end
    if params[:allotted_supervisor_licenses]
      total = params[:allotted_supervisor_licenses].to_i
      used = self.premium_supervisors.count
      if total < used
        add_processing_error("too few licenses, remove some users first")
        return false
      end
      if self.settings['total_supervisor_licenses'] != total
        self.settings['total_supervisor_licenses'] = total
        self.log_purchase_event({
          'type' => 'update_supervisor_license_count',
          'count' => total,
          'updater_id' => non_user_params['updater'].global_id,
          'updater_user_name' => non_user_params['updater'].user_name
        }, false)
      end
    end
    if params[:allotted_eval_licenses]
      total = params[:allotted_eval_licenses].to_i
      used = self.eval_users(false).count
      if total < used
        add_processing_error("too few eval licenses, remove some users first")
        return false
      end
      if self.settings['total_eval_licenses'] != total
        self.settings['total_eval_licenses'] = total
        self.log_purchase_event({
          'type' => 'update_eval_license_count',
          'count' => total,
          'updater_id' => non_user_params['updater'].global_id,
          'updater_user_name' => non_user_params['updater'].user_name
        }, false)
      end
    end
    if params[:allotted_extras]
      total = params[:allotted_extras].to_i
      used = self.extras_users.count
      if total < used
        add_processing_error("too few extras (premium symbols), remove some users first")
        return false
      end
      if self.settings['total_extras'] != total
        self.settings['total_extras'] = total
        self.log_purchase_event({
          'type' => 'update_extras_count',
          'count' => total,
          'updater_id' => non_user_params['updater'].global_id,
          'updater_user_name' => non_user_params['updater'].user_name
        }, false)
      end
    end
    if !params[:licenses_expire].blank?
      time = Time.parse(params[:licenses_expire]) rescue nil
      if time
        self.settings['licenses_expire'] = time.iso8601
      else
        add_processing_error("invalid licenses_expire date format")
        return false
      end
    end
    self.settings['saml_metadata_url'] = params['saml_metadata_url'] if params['saml_metadata_url'] != nil
    self.settings['saml_sso_url'] = params['saml_sso_url'] if params['saml_sso_url'] != nil
    self.settings['saml_enforced'] = params['saml_enforced'] if params['saml_enforced'] != nil

    if params[:host_settings]
      self.settings['host_settings'] ||= {}
      self.settings['host_settings']['css'] = params[:host_settings]['css_url']
      self.settings['host_settings']['app_name'] = params[:host_settings]['app_name'].blank?  ? "LingoLinq" : params[:host_settings]['app_name']
      self.settings['host_settings']['company_name'] = params[:host_settings]['company_name'].blank? ? "LingoLinq" : params[:host_settings]['company_name']
      ['ios_store_url', 'play_store_url', 'kindle_store_url', 'windows_32_bit_url', 'windows_64_bit_url',
                'blog_url', 'twitter_url', 'twitter_handle', 'facebook_url', 'youtube_url',
                'support_url', 'logo_url', 'css_url', 'admin_email', 'board_user_name', 'email_signature'].each do |str|
                
        if params[:host_settings][str] != nil
          val = process_string(params[:host_settings][str])
          self.settings['host_settings'][str] = val
          self.settings['host_settings'].delete(str) if val.blank?
        end
      end
      if self.settings['host_settings']['twitter_handle']
        self.settings['host_settings']['twitter_handle'] = self.settings['host_settings']['twitter_handle'].sub(/^\@/, '')
      end
    end

    ['communicator_profile', 'supervisor_profile'].each do |prof|
      prof_id = prof + "_id"
      prof_type = prof.sub(/_profile$/, '')
      do_assert = false
      incoming = params[prof_id]
      incoming = incoming.to_s.strip if incoming.is_a?(String)
      incoming = nil if incoming.respond_to?(:empty?) && incoming.empty?

      opts = {'profile_id' => params[prof_id]}
      if params[prof + "_frequency"].to_i > 0
        do_assert = (self.settings[prof] || {})['frequency'] != params[prof + "_frequency"].to_i
        opts['frequency'] = params[prof + "_frequency"].to_f 
        opts['frequency'] *= 1.month.to_i if opts['frequency'] < 300
      end
      stored_pid = (self.settings[prof] || {})['profile_id']
      if incoming.present? && !ProfileTemplate.same_profile?(stored_pid, incoming, prof_type)
        valid = false
        if incoming == 'default' || incoming == 'none'
          valid = true
          opts = nil if incoming == 'none'
        else
          pt = ProfileTemplate.find_by_code(incoming)
          if pt
            if pt.settings['public'] == false && pt.organization != self
              add_processing_error("#{prof_id} not authorized for this organization")
              return false
            end
            opts['template_id'] = pt.global_id
            valid = true
          end
        end
        if valid
          do_assert = true
        else
          add_processing_error("#{prof_id} is not valid")
          return false
        end
      end
      if do_assert
        self.settings[prof] = opts
        self.schedule(:assert_profile, prof)
      end
    end
    boards_changed = false
    if params[:home_board_key] || params[:home_board_keys]
      keys = params[:home_board_keys] || [params[:home_board_key]]
      already_allowed = self.settings['default_home_boards'] || []
      self.settings.delete('default_home_board')
      self.settings['default_home_boards'] = []
      keys.each do |key|
        if key.match(/^https?:\/\/[^\/]+\//)
          key = key.sub(/^https?:\/\/[^\/]+\//, '')
        end
        # Modern Ember routes are /:user/board-detail/:boardname (and
        # /:user/board/:boardname). Strip those middle segments so a pasted
        # URL becomes the board key owner/slug (e.g. lingolinq/vocal-flair-84).
        key = key.sub(%r{\A([^/]+)/board-detail/([^/]+)(?:/edit)?/?\z}, '\1/\2')
        key = key.sub(%r{\A([^/]+)/board/([^/]+)/?\z}, '\1/\2')
        board = Board.find_by_path(key)
        if board && board.public
          self.settings['default_home_boards'] << {
            'id' => board.global_id,
            'key' => board.key
          }
        elsif board
          management_ids = self.managers.map(&:global_id) + self.supervisors.map(&:global_id)
          # if any of the managers or supervisors own the board, or did in the past, then it's ok
          if management_ids.include?(board.user.global_id) || already_allowed.detect{|b| b['id'] == board.global_id || b['key'] == board.key }
            self.settings['default_home_boards'] << {
              'id' => board.global_id,
              'key' => board.key
            }
          end
        end
      end
      if already_allowed.to_json != self.settings['default_home_boards'].to_json
        boards_changed = true
      end
      self.settings.delete('default_home_boards') if self.settings['default_home_boards'].empty?
      self.schedule(:update_user_available_boards) if self.id && boards_changed
    end
    
    if params[:management_action]
      if !self.id
        add_processing_error("can't manage users on create") 
        return false
      end

      plus_extras = params[:management_action].match(/-plus_extras/)
      action, key = params[:management_action].sub(/-plus_extras/, '').split(/-/, 2)
      plus_error = nil
      begin
        new_user = nil
        if action == 'add_user'
          @assignment_action = params[:assignment_action]
          @assignment_extras = plus_extras
          new_user = self.add_user(key, true, true, false)
        elsif action == 'add_unsponsored_user' || action == 'add_external_user'
          @assignment_action = params[:assignment_action]
          new_user = self.add_user(key, true, false, false)
        elsif action == 'add_eval'
          new_user = self.add_user(key, true, true, true)
        elsif action == 'add_supervisor'
          self.add_supervisor(key, true)
        elsif action == 'add_premium_supervisor'
          self.add_supervisor(key, true, true)
        elsif action == 'add_assistant' || action == 'add_manager'
          require_manage_for_manager_change(key, non_user_params['updater'], action == 'add_manager')
          self.add_manager(key, action == 'add_manager')
        elsif action == 'add_extras'
          self.add_extras_to_user(key)
        elsif action == 'remove_user_invitation'
          invitee = User.find_by_path(key)
          raise InvalidInvitation unless invitee
          if seat_reserved_for?(invitee)
            withdraw_reservation(invitee)
          else
            added = org_user_link_state(invitee)&.dig('state', 'added')
            answer_legacy_invitation(invitee, "legacy:#{added}", false)
          end
        elsif action == 'remove_user'
          self.remove_user(
            key,
            actor: non_user_params && non_user_params['updater'],
            birth_month: params[:offboarding_birth_month] || params['offboarding_birth_month'],
            birth_year: params[:offboarding_birth_year] || params['offboarding_birth_year']
          )
        elsif action == 'remove_supervisor'
          self.remove_supervisor(key)
        elsif action == 'remove_assistant' || action == 'remove_manager'
          require_manage_for_manager_change(key, non_user_params['updater'], false)
          self.remove_manager(key)
        elsif action == 'remove_extras'
          self.remove_extras_from_user(key)
        end

        reserved = new_user && pending_user?(new_user)
        if plus_extras
          begin
            if reserved
              raise "no extras available" if (settings['total_extras'] || 0) <= extras_users.count
            else
              self.reload.add_extras_to_user(key)
            end
          rescue => e
            plus_error = e
          end
        end

        assign_home_board(new_user, @assignment_action) if @assignment_action && new_user && !reserved

      rescue => e
        add_processing_error("user management action failed: #{e.message}")
        return false
      ensure
        @assignment_action = @assignment_extras = nil
      end
      if plus_error
        add_processing_error("user management extras action failed: #{plus_error.message}")
        return false
      end
    end
    if policy_hash
      return false unless self.update_data_policy(policy_hash, non_user_params['updater'])
    end

    @processed = true
    true
  end

  private

  def invite_legacy_user(user, sponsored, eval_account)
    invited = user.with_lock do
      next false if claim_without_approval?(user)
      raise InvalidInvitation if seat_reserved_for?(user)
      link = UserLink.generate(user, self, 'org_user')

      link.data['state'] = {
        'pending' => true, 'added' => Time.current.iso8601(6), 'sponsored' => sponsored, 'eval' => eval_account
      }
      link.data['seat_offer'] = {'assignment' => @assignment_action, 'extras' => !!@assignment_extras}
      link.save!
      user.touch(:sync_stamp)
    end
    if invited
      schedule(:org_assertions, user.global_id, 'user')
      UserMailer.schedule_delivery(:organization_assigned, user.global_id, global_id)
    end
    invited
  end

  # Runs after the account has accepted, so it can't undo the acceptance. Each option is applied
  # on its own; one that can't be applied now (for example the school has no extras left) is
  # recorded on the account's subscription log instead of failing the family's reply.
  def apply_seat_options(user, offer)
    apply_seat_option(user, 'extras') { add_extras_to_user(user.user_name) } if offer['extras']
    apply_seat_option(user, 'assignment') { assign_home_board(user, offer['assignment']) } if offer['assignment']
  end

  def apply_seat_option(user, option)
    yield
  rescue StandardError => e
    user.log_subscription_event(:log => 'org seat option failed', :args => {org_id: global_id, option: option, error: e.message})
  end

  def restore_reservation(user, claimed, offer, previous_expiry)
    account = User.find(user.id)
    account.with_lock do
      seat = licenses.active.lock.find_by(id: claimed.id, user_id: user.id, granted_at: claimed.granted_at)
      if seat
        seat.update!(status: 'reserved', granted_at: nil, metadata: offer)
        if previous_expiry && account.expires_at.nil? && account.managing_organization_id == previous_expiry.first &&
           account.settings.dig('subscription', 'expiration_source') == 'org_license'
          account.update_columns(expires_at: previous_expiry.last)
        end
        account.touch(:sync_stamp)
      end
    end
  end

  def assign_home_board(account, assignment)
    return if account.settings['preferences']['home_board'] || account.settings['external_device']
    type, key, symbols = assignment.split(/:/)
    return unless type == 'copy_board' && (home_board_keys || []).include?(key)
    home_board = Board.find_by_path(key)
    return unless home_board

    account.process_home_board({'id' => home_board.global_id, 'copy' => true, 'symbol_library' => symbols},
                               {'updater' => home_board.user, 'org' => self, 'async' => true})
  end
end
