module Supervising
  extend ActiveSupport::Concern
  
  def generate_link_code
    return nil unless self.any_premium_or_grace_period?
    code = GoSecure.nonce('link_code')[0, 5]
    self.settings['link_codes'] ||= []
    self.settings['link_codes'].select!{|c| id, nonce, ts = c.split(/-/, 3); Time.at(ts.to_i) > 6.hours.ago }
    code = "#{self.global_id}-#{code}-#{Time.now.to_i}"
    self.settings['link_codes'] << code
    self.save
    code
  end
  
  def link_to_supervisee_by_code(code)
    return false unless code
    id, nonce, ts = code.split(/-/, 3)
    user = User.find_by_global_id(id)
    user = nil unless user && user.any_premium_or_grace_period? &&
        (user.settings['link_codes'] || []).include?(code) && 
        Time.at(ts.to_i) > 6.hours.ago
    return false unless user && user != self
    supervisors = User.find_all_by_global_id(user.supervisor_user_ids)
    non_premium_supervisors = supervisors.select{|u| !u.any_premium_or_grace_period? }
    return false if non_premium_supervisors.length >= 5
    self.save unless self.id
    self.class.link_supervisor_to_user(self, user, code)
    true
  end
  
  def supervisor_user_ids
    sups = UserLink.links_for(self).select{|l| l['type'] == 'supervisor' && l['user_id'] == self.global_id}
    sups.map{|l| l['record_code'].split(/:/)[1] }.uniq
  end
  
  def supervisor_links
    return [] unless self.id
    UserLink.links_for(self).select{|l| l['type'] == 'supervisor' && l['user_id'] == self.global_id }
  end
  
  def supervisor_for?(user, include_admin_managers=true)
    user.supervisor_user_ids.include?(self.global_id) ||
      Organization.manager_for?(self, user, include_admin_managers) ||
      supervisor_relationship_active_as_supervisor?(user)
  end

  # Approved consent-flow relationship (may exist alongside or without a fully-synced UserLink).
  def supervisor_relationship_active_as_supervisor?(communicator)
    return false unless self.id && communicator&.id

    SupervisorRelationship.active.exists?(
      supervisor_user_id: self.id,
      communicator_user_id: communicator.id
    )
  end

  def approved_supervisor_relationship_to(communicator)
    return nil unless self.id && communicator&.id

    SupervisorRelationship.active.find_by(
      supervisor_user_id: self.id,
      communicator_user_id: communicator.id
    )
  end
  
  def supervisors
    if !self.supervisor_user_ids.blank?
      User.find_all_by_global_id(self.supervisor_user_ids)
    else
      []
    end
  end
  
  def managing_organization(pending=false)
    orgs = Organization.attached_orgs(self)
    org = orgs.detect{|o| o['type'] == 'user' && (pending ? o['pending'] : !o['pending']) && o['sponsored'] }
    org ||= orgs.detect{|o| o['type'] == 'user' && (pending ? o['pending'] : !o['pending']) }
    org ||= orgs.detect{|o| o['type'] == 'user' }
    if org
      Organization.find_by_global_id(org['id'])
    else
      nil
    end
  end
  
  def organization_hash
    res = []
    res += Organization.attached_orgs(self)
    res.reverse.uniq{|e| [e['id'], e['type']] }.sort_by{|e| e['id'] }
  end

  def supervisee_links
    return [] unless self.id
    code = Webhook.get_record_code(self)
    UserLink.links_for(self).select{|l| l['type'] == 'supervisor' && l['record_code'] == code }
  end
  
  def supervised_user_ids
    supervisee_links.map{|l| l['user_id'] }.compact.uniq
  end
  
  def supervisees
    if !self.supervised_user_ids.blank?
      User.find_all_by_global_id(self.supervised_user_ids).sort_by(&:user_name)
    else
      []
    end
  end
  
  def edit_permission_for?(supervisee, include_admin_managers=true)
    return false if self.valet_mode?
    sup = !self.modeling_only? && supervisee.supervisor_links.any?{|l| l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == supervisee.global_id && l['state']['edit_permission'] }
    return true if sup
    rel = approved_supervisor_relationship_to(supervisee)
    if rel && %w[edit_boards manage_devices full].include?(rel.permission_level)
      return true unless self.modeling_only?
    end
    Organization.manager_for?(self, supervisee, include_admin_managers)
  end

  def modeling_only_for?(supervisee, include_admin_managers=true)
    return true if self.modeling_only?
    link_modeling_only_for?(supervisee)
  end

  # Modeling-only by this relationship or link, whatever the supporter's billing state.
  def link_modeling_only_for?(supervisee)
    rel = approved_supervisor_relationship_to(supervisee)
    return true if rel&.permission_level == 'modeling_only'
    supervisee.supervisor_links.any?{|l| l['record_code'] == Webhook.get_record_code(self) && l['user_id'] == supervisee.global_id && l['state']['modeling_only'] }
  end

  # Affirmative authorization for a communicator reached through someone
  # else's supervisee list. "No relationship" must mean DENIED.
  #
  # Exclusion filters (`!modeling_only_for?`, `!private_logging?`) admit
  # strangers: supervising.rb finds no link, returns false, and the
  # negation lets them through. That was the badges / logs /
  # users#supervisees leak class.
  #
  # `permission` is per-disclosure: 'set_goals' for progress, 'supervise'
  # for usage data and roster identity. Both resolve through self,
  # non-modeling supervisor, and org manager (user.rb:71,87).
  #
  # ApplicationController#supervisee_readable? wraps this for HTTP
  # fan-out; JsonApi::User calls it directly for nested supervisees.
  # No modeling_only conjunct here. Each permission rule already encodes its own
  # modeling-only policy, at the granularity that rule needs:
  #
  #   'supervise'  (user.rb:72) excludes modeling-only outright -- usage data.
  #   'set_goals'  (user.rb:77) excludes a PER-LINK modeling-only supporter but
  #                deliberately KEEPS a globally billing-lapsed one, because
  #                lapsing is about money and says nothing about the caller's
  #                standing with that child.
  #
  # Adding `&& !caller.modeling_only_for?(self)` on top applied the coarse test to
  # both, and modeling_only_for? opens `return true if self.modeling_only?`
  # (:122) -- the GLOBAL billing flag. That silently defeated the set_goals
  # carve-out and dropped a lapsed supporter's whole caseload from badges#index.
  # Two granularities of "modeling only" exist; only the rules know which one
  # applies, so let them decide.
  def readable_as_supervisee_by?(caller, permission, scopes=['full'])
    return false unless caller
    return true if id == caller.id
    allows?(caller, permission, scopes)
  end

  # ROSTER IDENTITY, as distinct from the DATA check above.
  #
  # readable_as_supervisee_by? is right for a disclosure ABOUT a communicator
  # (progress, usage logs). It is wrong for the question "is this communicator
  # on the caller's own roster at all", because both of its conjuncts fail for
  # a supporter whose billing has lapsed:
  #
  #   modeling_only_for? opens with `return true if self.modeling_only?`
  #   (:122) -- a property of the CALLER, not of the relationship -- and
  #   billing_state returns :modeling_only as the final fall-through for any
  #   supporter who is not premium, trialing, org-sponsored, an org supporter,
  #   or a manager (subscription.rb:832). The 'supervise' rule at user.rb:71
  #   carries the same conjunct, so `allows?` fails too.
  #
  # The result was that a lapsed free supporter got an EMPTY supervisee list on
  # their own /users/self -- which also closes their websocket, because
  # sync.js:196 only connects when `!supporter_role || supervisees.length`.
  # Remote modeling is the one thing that tier exists to do.
  #
  # 'model' is the permission that survives a lapse: user.rb:69 grants it to any
  # supervisor_for? without the modeling_only conjunct, user.rb:87 grants it to
  # an org manager, and the self rules grant it to the caller themselves. No
  # rule grants 'model' to a stranger -- the public-account rule
  # (:58) deliberately stops at view_existence/view_detailed -- so the fan-out leak
  # this whole class of fix exists to close stays closed.
  #
  # Going through allows? rather than a bare supervisor_for? keeps restricted
  # OAuth tokens held to their scopes, and picks up the permissable Redis cache
  # (permissions.rb:29) that supervisor_for? does not have.
  def listable_as_supervisee_by?(caller, scopes=['full'])
    return false unless caller
    return true if id == caller.id
    allows?(caller, 'model', scopes)
  end

  def org_units_for_supervising(supervisee)
    unit_ids = supervisee_links.map{|l| l['state']['organization_unit_ids'] }.compact.flatten.uniq
    OrganizationUnit.find_all_by_global_id(unit_ids)
  end
  
  def process_supervisor_key(key)
    SupervisorKeyProcessor.new(self, key).call
  end
  
  def remove_supervisors!
    user = self
    self.supervisors.each do |sup|
      User.unlink_supervisor_from_user(sup, user)
    end
  end
  
  module ClassMethods  
    def unlink_supervisor_from_user(supervisor, user, organization_unit_id=nil)
      supervisor = user if supervisor.global_id == user.global_id
      # the supervisee's lock, as link_supervisor_to_user and the room strip take it (supervisee,
      # then supervisor): the read-decide-write of the link below is not interleaved with theirs
      with_supervision_lock(user) do
        sup = (user.settings['supervisors'] || []).detect{|s| s['user_id'] == supervisor.global_id }
        org_unit_ids = (sup || {})['organization_unit_ids'] || []
        org_unit_ids += UserLink.links_for(user, true).select{|l| l['type'] == 'supervisor' && l['user_id'] == user.global_id && l['record_code'] == Webhook.get_record_code(supervisor) }.map{|l| l['state'] && l['state']['organization_unit_ids'] }.compact.flatten
        org_unit_ids.uniq!
      
        user.settings['supervisors'] = (user.settings['supervisors'] || []).select{|s| s['user_id'] != supervisor.global_id }
        do_unlink = true
        # a room taking itself off a link that was made directly only drops its id: the direct
        # supervision stays (supervision_link_origin)
        direct = organization_unit_id && UserLink.generate(user, supervisor, 'supervisor').data['origin'] == 'direct'
        if organization_unit_id && ((org_unit_ids - [organization_unit_id]).length > 0 || direct)
          org_unit_ids -= [organization_unit_id]
          link = UserLink.generate(user, supervisor, 'supervisor')
          link.data['state']['organization_unit_ids'] = org_unit_ids
          drop_room_edit(link, supervisor)
          link.save!
          do_unlink = false
        else
          UserLink.remove(user, supervisor, 'supervisor')
        end
        user.update_setting({
          'supervisors' => user.settings['supervisors']
        })
        ApplicationRecord.using(:master) do
          user.reload
        end
        if do_unlink
          ApplicationRecord.using(:master) do
            supervisor.reload
          end
          supervisor.settings['supervisees'] = (supervisor.settings['supervisees'] || []).select{|s| s['user_id'] != user.global_id }
          # If a user was auto-subscribed for being added as a supervisor, un-subscribe them when removed:
          # only once no supervisee is left, read from the links (the legacy list is no longer filled)
          code = Webhook.get_record_code(supervisor)
          supervisees_left = UserLink.links_for(supervisor, true).any?{|l| l['type'] == 'supervisor' && l['record_code'] == code && l['user_id'] != supervisor.global_id }
          if supervisor.settings['supervisees'].empty? && !supervisees_left && supervisor.settings['supporter_role_auto_set']
            supervisor.settings.delete('supporter_role_auto_set')
            supervisor.settings['preferences']['role'] = 'communicator'
            supervisor.save_with_sync('un-supervisor')
          end
          schedule_board_cache_refresh(supervisor, true)
          supervisor.update_setting({
            'supervisees' => supervisor.settings['supervisees']
          })
        end
      end
    end
    

    # update_available_boards recomputes settings['available_private_board_ids'],
    # which board.rb:76 reads to grant view/edit/delete/share -- it writes
    # AUTHORIZATION state, not display state, and its result sits behind a
    # 30-minute permission cache. The persisted list has no TTL of its own, so a
    # missed refresh stays stale until some other event retriggers it.
    #
    # Ordering: schedule_once pushes to Redis the moment it is called, and Redis
    # is not enrolled in the Postgres transaction. SupervisorConsentService runs
    # both link_supervisor_to_user and unlink_supervisor_from_user inside
    # `with_lock`, so a worker could dequeue and recompute from the PRE-COMMIT
    # snapshot: a revoke undone by its own job, re-granting a removed supervisor
    # real access to a child's private boards. The consent service's post-commit
    # re-enqueue only made that race CONVERGE -- it cannot order the two workers'
    # writes, and schedule_once dedupes against a job still sitting in the queue,
    # so the corrective enqueue could itself be a silent no-op. Deferring at the
    # source is the ordering fix.
    #
    # after_all_transactions_commit, not a bare call: with no open transaction it
    # runs the block IMMEDIATELY, so the many non-transactional callers of these
    # two methods are unchanged. Only callers already inside a transaction see
    # the deferral -- which is exactly the set that was broken.
    #
    # Durability: the post-commit callback cannot roll the relationship change
    # back. If the process exits or Redis is down between commit and enqueue, the
    # supervisor link is gone and no refresh job exists. RemoteAction is this
    # app's outbox for the same job (board_caching.rb, organization.rb);
    # writing it in the same transaction as the link change means
    # Uploader.remote_remove_batch (hourly) will still schedule the refresh.
    # The outbox row is a FALLBACK for the post-commit enqueue, and it is released
    # by the WORKER on completion (board_caching.rb#update_available_boards), not
    # here on enqueue. Resque.enqueue returning means Redis accepted an LPUSH, not
    # that the refresh happened; available_private_board_ids is authorization state
    # (board.rb:76) with no TTL, so clearing on acceptance would let a job lost to
    # eviction, failover, or a SIGKILL past the shutdown grace leave a REVOKED
    # supervisor holding real access to a child's private boards indefinitely.
    # Releasing on completion still collapses the doubled recompute -- the row is
    # gone before hourly remote_remove_batch ever sees it -- without trading a
    # durability guarantee for it, and it needs no ownership tracking, so a
    # concurrent operation cannot adopt or destroy another's row.
    #
    # `revoked` distinguishes the two callers. On a revoke a delayed row must be
    # pulled forward: board_caching.rb:22-25 parks a deliberate 30-minutes-out row
    # for accounts with >500 view ids, and a revoked supervisor must not keep real
    # access for that long. On a LINK there is no such urgency, and dragging that
    # row forward defeated the debounce it exists to provide -- the batch would
    # fire it immediately, update_available_boards would see a <60-minute generated
    # stamp, and park a fresh row 30 minutes out again.
    def schedule_board_cache_refresh(supervisor, revoked=false)
      return unless supervisor
      persist_board_cache_refresh(supervisor, revoked)
      ActiveRecord.after_all_transactions_commit do
        supervisor.schedule_once(:update_available_boards)
      rescue StandardError => e
        Rails.logger.warn("supervising: board-cache enqueue failed for #{supervisor.global_id}: #{e.class}: #{e.message}")
      end
    end

    # persist_board_cache_refresh(user, true) for many users in two statements: rows already
    # queued are pulled forward, the rest are inserted.
    def persist_board_cache_refreshes(user_ids, now=Time.now)
      paths = User.where(id: user_ids).select(:id).map(&:global_id)
      return if paths.empty?
      scope = RemoteAction.where(path: paths, action: 'update_available_boards')
      # extra is the batch's dispatch stamp (RemoteAction#process_action): cleared, so the next
      # batch dispatches the row even if the copy it stamped is lost
      scope.update_all(act_at: now, extra: nil)
      existing = scope.pluck(:path)
      rows = (paths - existing).uniq.map{|path| {path: path, action: 'update_available_boards', act_at: now, created_at: now, updated_at: now} }
      RemoteAction.insert_all(rows) if rows.length > 0
    end

    def persist_board_cache_refresh(supervisor, revoked=false)
      path = supervisor.global_id
      return unless path
      scope = RemoteAction.where(path: path, action: 'update_available_boards')
      if revoked
        # extra cleared as in persist_board_cache_refreshes
        return if scope.update_all(act_at: Time.now, extra: nil) > 0
      elsif scope.exists?
        return
      end
      RemoteAction.create(path: path, action: 'update_available_boards', act_at: Time.now)
    end

    # Why a supervision link exists, kept in the link's data (outside 'state', which links_for
    # returns): 'direct' once it was ever made directly, 'room' when only rooms (organization
    # units) made it. nil means unknown: links made before this was recorded that already listed
    # rooms, since a room added to a direct link only appended its id (organization_unit_ids).
    def supervision_link_origin(link, prior_unit_ids, organization_unit_id)
      return 'direct' unless organization_unit_id
      return 'room' unless link.id
      return link.data['origin'] if link.data['origin']
      # an existing unrecorded link that no room had added: it was made directly
      prior_unit_ids.compact.empty? ? 'direct' : nil
    end

    # Whether edit permission was ever given directly, kept in the link's data beside 'origin':
    # true once it was, false while only rooms gave it. Absent means unknown: a link that already
    # had edit before this was recorded, unless rooms alone made it (origin 'room'). nil means
    # unknown for good (strip_rooms_from_supervision_locked). 'Directly'
    # is anything but a room: the family, an approved consent, or a start code.
    def record_direct_edit(link, type, organization_unit_id)
      if type == 'edit' && !organization_unit_id
        link.data['direct_edit'] = true
      elsif !link.data.key?('direct_edit') && (!link.data['state']['edit_permission'] || link.data['origin'] == 'room')
        link.data['direct_edit'] = false
      end
    end

    # Takes edit permission off a link that stays after a room came off it, when only rooms gave
    # it and none of the rooms still listed does. Unknown keeps it (owner decision: keep rather
    # than remove what a family may have given). A listed room that no longer exists still counts:
    # its own cleanup takes it off the link and decides then (a room deleted before that cleanup
    # existed stays listed, and keeps the edit). The caller saves the link.
    def drop_room_edit(link, supervisor)
      state = link.data['state']
      return unless state['edit_permission']
      return unless link.data['direct_edit'] == false || (!link.data.key?('direct_edit') && link.data['origin'] == 'room')
      room_ids = state['organization_unit_ids'].uniq
      rooms = OrganizationUnit.find_all_by_global_id(room_ids)
      return if rooms.length < room_ids.length || rooms.any?{|room| room.supervisor?(supervisor, true) }
      state.delete('edit_permission')
      schedule_board_cache_refresh(supervisor, true)
    end

    # Takes the rooms of a destroyed organization off a supervision link (Organization.clean_up_destroyed).
    # The link is removed only when it is known to exist because of rooms alone (origin 'room')
    # and no other room still lists it; a direct link, or one of unknown origin, is kept without
    # those rooms. Owner decision: keep ambiguous links rather than risk removing a family's
    # direct supervision.
    #
    # staff_since: when the supervisor joined the destroyed district as supervisor or manager
    # (earliest such membership link, captured at the destroy), or nil if they never did. Owner
    # decision for a link of unknown origin (nil) listing only the district's rooms: it was made
    # by those rooms when its supervisor was district staff (room supervisors must be org
    # supervisors, organization_unit.rb add_supervisor) and it is not older than that membership
    # (ROOM_LINK_EPSILON allows both being made in the same request or job); it is removed then,
    # and kept otherwise. Residual: district staff who also made a direct link to the student
    # after joining lose it.
    ROOM_LINK_EPSILON = 5.seconds

    #
    # A legacy link is never treated as room-made while an approved SupervisorRelationship for the
    # pair exists outside the deleted district (organization_id nil or another org): that access
    # was consented to by the family (SupervisorConsentService), not granted by the district. When
    # only a room is deleted (reason 'organization_unit_deleted'), the district still exists and
    # every approved consent for the pair counts, its own included.
    #
    # reason: what is recorded as the removal's reason, 'organization_deleted' or, for a single
    # deleted room (OrganizationUnit.clean_up_destroyed), 'organization_unit_deleted'.
    def strip_rooms_from_supervision(supervisor, user, unit_ids, staff_since=nil, org_id=nil, actor={}, reason: 'organization_deleted')
      with_supervision_lock(user) do
        strip_rooms_from_supervision_locked(supervisor, user, unit_ids, staff_since, org_id, actor, reason)
      end
    end

    # strip_rooms_from_supervision for each [supervisor, supervisee] pair. A pair that fails is
    # logged (ids only) and the others still run; the first error is raised once all have run, so
    # the caller keeps its retry row (and anything it removes only after a complete pass).
    # staff_since maps a supervisor's local id (string) to when they joined the organization.
    def strip_rooms_from_pairs(pairs, unit_ids, staff_since, org_id, actor, reason: 'organization_deleted')
      error = nil
      pairs.uniq{|sup, comm| [sup.id, comm.id] }.each do |sup, comm|
        begin
          strip_rooms_from_supervision(sup, comm, unit_ids, staff_since[sup.id.to_s], org_id, actor, reason: reason)
        rescue StandardError => e
          error ||= e
          Rails.logger.error("supervising: room strip failed for supervisor #{sup.global_id}, supervisee #{comm.global_id}: #{e.class}")
        end
      end
      raise error if error
      true
    end

    # The supervisee's row lock, taken by every read-decide-write of its supervision links
    # (strip_rooms_from_supervision, link_supervisor_to_user): unlocked, two district cleanups each
    # wrote back the other's room, and a cleanup could remove a direct grant made while it ran.
    # Locks the row without reloading the caller's copy (with_lock refuses a copy with unsaved
    # changes). Joins a caller's transaction; lock order is supervisee, then supervisor (the
    # unlink and link saves that follow).
    def with_supervision_lock(user)
      User.transaction do
        User.lock.where(id: user.id).pluck(:id)
        yield
      end
    end

    def strip_rooms_from_supervision_locked(supervisor, user, unit_ids, staff_since, org_id, actor, reason='organization_deleted')
      link = UserLink.where(user_id: user.id, record_code: Webhook.get_record_code(supervisor)).detect{|l| l.data['type'] == 'supervisor' }
      return false unless link
      listed = (link.data['state'] || {})['organization_unit_ids'] || []
      remaining = listed - unit_ids
      # A consent scoped to the district is set aside only when the district itself is deleted;
      # while it exists (a single room deleted) every approved consent for the pair stands. The
      # origin recorded below follows this same judgement.
      consent_scope = reason == 'organization_deleted' ? org_id : nil
      room_made = link.data['origin'] == 'room' ||
        (link.data['origin'].nil? && staff_since && link.created_at >= staff_since - ROOM_LINK_EPSILON &&
          !consented_outside_org?(supervisor, user, consent_scope))
      # only a link that lists one of the deleted district's rooms is the district's to remove
      if remaining.empty? && (listed & unit_ids).any? && room_made
        state = link.data['state'] || {}
        unlink_supervisor_from_user(supervisor, user)
        # Recorded after the unlink, in its transaction (with_supervision_lock), and fail-closed:
        # a failed insert rolls the unlink back and raises, so Organization.clean_up_destroyed
        # keeps its row and retries rather than committing a removal with no record. Ids and
        # permission flags only, no names or emails, so a wrongful removal can be found and
        # restored; deleted_by/deleted_as are who deleted the organization, when known. The
        # unlink's work outside the database before commit is idempotent (Redis cache
        # invalidation, Board.regenerate_shared_board_ids from UserLink#touch_connections); the
        # board-cache refresh is enqueued after commit (schedule_board_cache_refresh). Note the
        # unlink can also switch an auto-set supporter with no supervisees left back to the
        # communicator role (unlink_supervisor_from_user).
        AuditEvent.create!(user_key: 'system', data: {
          'type' => 'supervision_link_removed',
          'reason' => reason,
          'organization_id' => (org_id && Organization.new(id: org_id).global_id),
          'supervisor_id' => supervisor.global_id,
          'supervisee_id' => user.global_id,
          'user_link_id' => link.id,
          'origin' => link.data['origin'] || 'legacy',
          'edit_permission' => !!state['edit_permission'],
          'modeling_only' => !!state['modeling_only'],
          'organization_unit_ids' => listed
        }.merge((actor || {}).slice('deleted_by', 'deleted_as')))
      elsif remaining != listed
        link.data['state']['organization_unit_ids'] = remaining
        # judged room-made here but kept for other rooms: recorded, so that a later district's
        # deletion (whose membership may postdate the link) still removes it
        if room_made && link.data['origin'].nil?
          link.data['origin'] = 'room'
          # judged from dates, which does not show who gave edit: edit it already has is recorded as
          # unknown (nil), so it is kept. With no edit there is nothing to protect.
          link.data['direct_edit'] = nil if link.data['state']['edit_permission'] && !link.data.key?('direct_edit')
        end
        drop_room_edit(link, supervisor)
        link.save!
      end
      true
    end

    # A relationship counts as scoped to the deleted district when its organization_id is the
    # district's database id, or the district's global id as Rails cast it into that integer
    # column ("1_123" -> 1123): SupervisorConsentService#request_access wrote global ids until it
    # was fixed, and those rows were not migrated (owner decision). Ambiguity left by that cast:
    # another organization's old row whose cast id happens to equal this district's real id, or
    # this district's old row whose cast id equals another organization's id, is misread.
    def consented_outside_org?(supervisor, user, org_id)
      scope = SupervisorRelationship.approved.where(supervisor_user_id: supervisor.id, communicator_user_id: user.id)
      if org_id
        district_ids = [org_id, ActiveModel::Type::Integer.new.cast(Organization.new(id: org_id).global_id)].compact.uniq
        scope = scope.where('organization_id IS NULL OR organization_id NOT IN (?)', district_ids)
      end
      scope.exists?
    end

    def link_supervisor_to_user(supervisor, user, code=nil, type=true, organization_unit_id=nil)
      type = 'edit' if type == true
      type ||= 'read_only'
      supervisor = user if supervisor.global_id == user.global_id
      
      grant_premium = false
      if organization_unit_id == 'granted'
        grant_premium = true
        organization_unit_id = nil
      end
      with_supervision_lock(user) do
        org_unit_ids = ((user.settings['supervisors'] || []).detect{|s| s['user_id'] == supervisor.global_id } || {})['organization_unit_ids'] || []
        # read fresh under the lock: links_for caches per copy of the user (keyed on its updated_at)
        org_unit_ids += UserLink.links_for(user, true).select{|l| l['type'] == 'supervisor' && l['record_code'] == Webhook.get_record_code(supervisor) }.map{|l| l['state'] && l['state']['organization_unit_ids'] }.compact.flatten

        link = UserLink.generate(user, supervisor, 'supervisor')
        # reads the link as it was, so before the origin and the edit flag are set
        record_direct_edit(link, type, organization_unit_id)
        link.data['origin'] = supervision_link_origin(link, org_unit_ids, organization_unit_id)
        link.data['state']['edit_permission'] = true if type == 'edit'
        link.data['state']['modeling_only'] = true if type == 'modeling_only'
        link.data['state']['supervisee_user_name'] = user.user_name
        link.data['state']['supervisor_user_name'] = supervisor.user_name
        link.data['state']['organization_unit_ids'] = ((org_unit_ids || []) + ([organization_unit_id].compact)).uniq
        link.secondary_user_id = supervisor.id
        link.save!
      end

      ApplicationRecord.using(:master) do
        supervisor.reload
      end
      # first-time supervisors should automatically be set to the supporter role
      if !supervisor.settings['supporter_role_auto_set'] && supervisor.settings['preferences']['role'] != 'supporter'
        supervisor.settings['supporter_role_auto_set'] = true
        supervisor.settings['preferences']['role'] = 'supporter'
      end
      if grant_premium && user.premium_supporter_grants > 0 && supervisor.supporter_role? && supervisor.billing_state != :premium_supporter
        user.grant_premium_supporter(supervisor)
      end
      # If a user is on a free trial and they're added as a supervisor, set them to a free supporter subscription
      if supervisor.grace_period?
        # Deferred for the same reason as the board-cache refresh above: Resque is
        # not enrolled in the Postgres transaction. This job is the destructive one
        # -- remove_supervisors! (:157) unlinks EVERY one of this user's
        # supervisors. Enqueued bare inside the transaction, a rollback meant the
        # link that triggered it never happened while the unlink-everything job
        # still ran. No outbox row here on purpose: losing this job is the safe
        # failure, re-running it is not.
        ActiveRecord.after_all_transactions_commit do
          supervisor.schedule(:remove_supervisors!)
        rescue StandardError => e
          # Identified, because this one has no outbox: the role change is already
          # committed and nothing retries, so this line is the only trace that a
          # grace-period account was left marked supporter while still holding
          # supervisors. Silent is not an acceptable form of the safe failure.
          Rails.logger.warn("supervising: remove_supervisors! enqueue failed for #{supervisor.global_id}: #{e.class}: #{e.message}")
        end
        supervisor.settings['preferences']['role'] = 'supporter'
      end
      schedule_board_cache_refresh(supervisor)
      user.save_with_sync('supervisee')
      supervisor.save_with_sync('supervisor')
    end
  end
end