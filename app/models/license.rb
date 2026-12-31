class License < ApplicationRecord
  include GlobalId
  include SecureSerialize
  belongs_to :organization
  belongs_to :user, optional: true

  # LL-740bcb10fa: metadata is an untyped catch-all that may hold sensitive
  # district/billing data, so it is encrypted at rest via secure_serialize.
  # go_secure permits only one secure_serialize column per model, so the
  # second sensitive field (external_reference) is encrypted manually below.
  secure_serialize :metadata

  # LL-740bcb10fa (follow-up): external_reference is a PO Number / Stripe id.
  # secure_serialize is already taken by :metadata, so this column is encrypted
  # manually with the same GoSecure::SecureJson primitive used for device and
  # user_integration secrets. The reader tolerates legacy plaintext (rescue ->
  # raw) so existing rows keep reading correctly before the backfill runs; the
  # writer encrypts at assignment.
  def external_reference
    raw = read_attribute(:external_reference)
    return raw if raw.blank?
    GoSecure::SecureJson.load(raw)
  rescue StandardError
    raw
  end

  def external_reference=(value)
    if value.blank?
      write_attribute(:external_reference, value)
    else
      write_attribute(:external_reference, GoSecure::SecureJson.dump(value))
    end
  end

  validates :organization_id, presence: true
  validates :seat_type, inclusion: { in: %w[student supervisor] }
  validates :status, inclusion: { in: %w[active reserved suspended expired] }

  scope :active, -> { where(status: 'active') }
  scope :available, -> { where(user_id: nil, status: 'active') }
  scope :expired, -> { where('expires_at < ? AND status = ?', Time.now, 'active') }
  scope :reservations, -> { where(status: 'reserved', seat_type: 'student') }
  scope :unexpired, -> { where('expires_at IS NULL OR expires_at > ?', Time.current) }

  def reservation_id
    metadata['invitation_id'] if status == 'reserved' && metadata.is_a?(Hash)
  end

  def reserve_for!(account, assignment: nil, extras: false)
    raise ArgumentError unless status == 'active' && user_id.nil? && seat_type == 'student'

    update!(status: 'reserved', user: account, granted_at: nil, metadata: {
      'invitation_id' => SecureRandom.uuid, 'previous' => metadata,
      'assignment' => assignment, 'extras' => extras
    })
    account.touch(:sync_stamp)
  end

  def relinquish_reservation!
    raise ArgumentError unless status == 'reserved'

    new_status = expires_at && expires_at <= Time.current ? 'expired' : 'active'
    update!(status: new_status, user_id: nil, granted_at: nil, metadata: metadata&.[]('previous'))
  end

  # Account erasure must not trigger the billing or offboarding work in release_user!.
  def detach_for_erasure!
    return relinquish_reservation! if status == 'reserved'

    update!(user_id: nil, granted_at: nil)
  end

  def self.invitations_for(account)
    reservations.unexpired.where(user_id: account.id).includes(:organization).order(:id).filter_map do |seat|
      org = seat.organization
      next unless org && seat.reservation_id.present?

      {'id' => org.global_id, 'name' => org.settings['name'], 'sponsored' => true,
       'pending' => true, 'invitation_id' => seat.reservation_id}
    end
  end

  def self.expire_stale_licenses!
    count = 0
    reservations.where('expires_at <= ?', Time.current).find_each do |seat|
      account = seat.user
      transaction do
        account&.lock!
        seat.lock!
        next unless seat.status == 'reserved' && seat.expires_at && seat.expires_at <= Time.current

        seat.relinquish_reservation!
        account&.touch(:sync_stamp)
        count += 1
      end
    end
    self.expired.find_each do |license|
      old_user = license.user
      old_org = license.organization
      # Read before release_user! removes it: License.sponsored_elsewhere? counts this
      # organization's own remaining seat only when it held a sponsoring link (#1063 D3).
      departing_had_link = !!(old_user && old_org && License.sponsoring_link_to?(old_user, old_org))
      license.update!(status: 'expired')
      if license.user_id
        # a revocation: its refresh stays on the default queue (release_user!), even in bulk
        license.release_user!
        # Not a hand-back to the family while an organization still sponsors this student: skip
        # it entirely and leave school_authorization as it is. The last sponsor to go runs it. See
        # License.sponsored_elsewhere?, which is repeated under the user lock inside
        # begin_family_offboarding_consents!.
        #
        # Automated seat expiry has no manager age attestation. Treat a school-authorized
        # student with no birth date on file as under 13.
        if old_user && !License.sponsored_elsewhere?(old_user, old_org, departing_had_link: departing_had_link)
          old_user.reload
          reg = (old_user.settings || {})['registration'] || {}
          compliance = (old_user.settings || {})['compliance'] || {}
          birth_month = reg['offboarding_birth_month'] || compliance['birth_month']
          birth_year = reg['offboarding_birth_year'] || compliance['birth_year']
          school = (old_user.settings || {})['school_authorization']
          force_under_13 = school.is_a?(Hash) && school.present? && birth_month.blank?
          old_user.begin_family_offboarding_consents!(
            org: old_org,
            actor: 'system',
            birth_month: birth_month,
            birth_year: birth_year,
            force_under_13: force_under_13,
            skip_if_supported_elsewhere: true,
            departing_had_link: departing_had_link
          )
        end
      end
      count += 1
    end
    count
  end

  # Does an organization still sponsor this student once `org` lets go (#1063 D3)? Offboarding to
  # family care is skipped while one does (License.expire_stale_licenses!, Organization#remove_user,
  # and the re-check inside User#begin_family_offboarding_consents!).
  #
  # Another organization counts when the student has a sponsoring link to it (see
  # sponsoring_link?) and either an active student seat there or, for the legacy add_user path,
  # no License row there naming the student. So these do not count: a seat with no link (the family
  # removed that organization; supervisor_key_processor.rb detaches the link and leaves the seat), a
  # supervisor seat, and a link whose seat expired without being released (expire_stale_licenses!
  # commits status 'expired' before release_user! runs).
  #
  # The organization that authorized the account (settings['school_authorization']
  # ['organization_id']) also counts while it has an accepted org_user link, sponsored or not: it
  # counts as a sponsor when it leaves itself (Organization#sponsors_student?), so its
  # authorization must not end while it is still attached.
  #
  # `org` itself counts only when `departing_had_link` (its sponsoring link, read before the detach)
  # and it still holds another active student seat: perform_release! removes the link even then.
  def self.sponsored_elsewhere?(user, org, departing_had_link: false)
    return false unless user && user.id
    if org && departing_had_link
      return true if License.where(user_id: user.id, organization_id: org.id, status: 'active', seat_type: 'student').exists?
    end
    school = (user.settings || {})['school_authorization']
    authorizing_code = school.is_a?(Hash) && school['organization_id'].present? ? "Organization:#{school['organization_id']}" : nil
    UserLink.where(user_id: user.id).each do |link|
      authorizing = authorizing_code && link.record_code == authorizing_code && accepted_org_user_link?(link)
      next unless authorizing || sponsoring_link?(link)
      other = Organization.find_by_global_id(link.record_code.split(/:/, 2)[1])
      next if !other || (org && other.id == org.id)
      return true if authorizing
      seats = License.where(user_id: user.id, organization_id: other.id)
      return true if !seats.exists? || seats.where(status: 'active', seat_type: 'student').exists?
    end
    false
  end

  # An accepted (not pending), sponsored, non-eval org_user link: what claim_user and the legacy
  # sponsored add_user write. Read from the table, not the UserLink.links_for cache, because the
  # callers run under the user lock.
  def self.sponsoring_link?(link)
    state = (link.data || {})['state'] || {}
    accepted_org_user_link?(link) && !!state['sponsored'] && !state['eval']
  end

  def self.accepted_org_user_link?(link)
    data = link.data || {}
    state = data['state'] || {}
    data['type'] == 'org_user' && link.record_code.to_s.start_with?('Organization:') && !state['pending']
  end

  def self.sponsoring_link_to?(user, org)
    return false unless user && user.id && org && org.id
    UserLink.where(user_id: user.id, record_code: Webhook.get_record_code(org)).any? { |l| sponsoring_link?(l) }
  end

  def release_user!
    return unless user_id
    if status == 'reserved'
      organization.withdraw_reservation(user, invitation_id: reservation_id)
      return reload
    end

    # Read these BEFORE opening the transaction so the user row can be locked first.
    #
    # The lock order matters and is not arbitrary. Organization#claim_user locks the user row and
    # then writes the license. Doing the reverse here, writing the license inside a transaction
    # and then updating the user, is the inverted acquisition order and risks a deadlock between
    # the two methods, so the user lock is taken first in both.
    #
    # The lock is also what makes the survivor decision below correct. Without it two concurrent
    # releases each read the survivor set before the other commits: releasing A repoints the
    # column to B, while releasing B still sees A as a survivor and therefore writes nothing,
    # leaving managing_organization_id naming an organization that holds no seat and the family
    # without their handback. That state is not exotic to reach: a manager calling
    # Organization#remove_user while the nightly expire_stale_licenses! processes another
    # organization's expired seat is enough. Its consequences are cross-tenant, because
    # TelemetryEvent.organization_id_for and AiWordPredictor#cache_scope both read that column and
    # would attribute the student's telemetry and put their predictions in the shared bucket of an
    # organization with no relationship to them.
    locked_user = self.user

    if locked_user
      locked_user.with_lock { perform_release!(locked_user, self.organization) }
      # perform_release! removes the org_user link that gave the student this district's home
      # boards (organization.rb attached_orgs), so view access must be recomputed. Enqueued after
      # commit with a RemoteAction fallback (supervising.rb schedule_board_cache_refresh).
      User.schedule_board_cache_refresh(locked_user, true)
    else
      License.transaction { perform_release!(nil, self.organization) }
    end
    true
  end

  private

  def perform_release!(old_user, old_org)
    # 1. Free up the seat for the district to use on a new student
    AuditEvent.log_command('system', {
      'type' => 'license_release',
      'organization_id' => old_org&.global_id,
      'user_id' => old_user&.global_id,
      'license_id' => self.global_id,
      'reason' => self.status
    })

    self.update!(user_id: nil, granted_at: nil)

    if old_user
      # 2. Hand the account back to the family ONLY if no other organization still holds an
      # active seat for them.
      #
      # A communicator may be supported by more than one organization at the same time, so a
      # second active license is a normal steady state, not an anomaly. This write used to be
      # unconditional, and because License.expire_stale_licenses! releases each expired
      # license independently, one organization's seat expiring would wipe ANOTHER
      # organization's sponsorship and overwrite expires_at with a flat two-month trial while
      # that organization still held and paid for its seat. The student showed as in_trial?,
      # and the column consumers (telemetry_event.rb, the word predictor) lost their
      # attribution, even though a district was still responsible throughout.
      #
      # When another seat remains, the column is REPOINTED at it rather than left alone.
      # Leaving it would point managing_organization_id at the organization whose seat was
      # just released, which is the exact state Organization#claim_user checks for before it
      # writes that column.
      # Read the survivor with an explicit `where.not(id: self.id)` rather than relying on the
      # release above having already nilled our own user_id, so the result does not depend on
      # statement order inside this transaction.
      # Student seats only: a supervisor seat does not sponsor the student as a communicator,
      # so the column must not move to it and it must not hold off the hand-back.
      survivor = License.where(user_id: old_user.id, status: 'active', seat_type: 'student')
                        .where.not(id: self.id)
                        .order(:expires_at)
                        .last
      if survivor
        # Only move the column when it names the organization whose seat is being released.
        # An earlier revision repointed it whenever any survivor existed, which with three
        # organizations took sponsorship away from an uninvolved one: column names C, B's seat
        # is released, and the column was moved to whichever survivor sorted first.
        if old_user.managing_organization_id == old_org&.id
          old_user.update!(
            managing_organization_id: survivor.organization_id,
            expires_at: survivor.expires_at
          )
        end
      else
        # Trigger the User's "Free Trial": puts them back in "their own care", or ready for a
        # new sponsor.
        handback = 2.months.from_now
        old_user.managing_organization_id = nil
        old_user.expires_at = handback

        # Give back the family's own time that the claim banked. Organization#claim_user's attach
        # runs clear_existing_subscription(:track_seconds_left => true), which moves the
        # remaining expiry into seconds_left and records its source in seconds_left_source
        # (concerns/subscription.rb). Restored only when all of these hold, otherwise the bank
        # and the expiry source are left exactly as they are:
        # - the source is recorded and is not 'org_license'. That stamp marks seat-granted
        #   time (Organization#claim_user, step 6), which is the district's, not the family's.
        #   A bank with no source was taken while expiration_source was unset, so its origin
        #   is unknown.
        # - it outlasts the hand-back. restore_banked_seconds_left copies the source onto
        #   whichever expiry wins, so a shorter bank would label the free two months as the
        #   family's own time, and the next claim would bank all of it as theirs.
        sub = (old_user.settings || {})['subscription'] || {}
        banked = sub['seconds_left']
        source = sub['seconds_left_source']
        if banked.is_a?(Numeric) && source.present? && source != 'org_license' && Time.now + banked > handback
          old_user.restore_banked_seconds_left
        end
        old_user.save!
      end

      # 3. Cleanup existing UserLink (Management Rights)
      UserLink.remove(old_user, old_org, 'org_user')
    end
    true
  end
end
