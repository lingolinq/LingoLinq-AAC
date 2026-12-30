module Flusher
  def self.find_user(user_id, user_name)
    user = User.find_by_global_id(user_id)
    raise "user not found" unless user
    raise "wrong user!" unless user.user_name == user_name
    user
  end
  
  def self.flush_user_logs(user_id, user_name)
    user = find_user(user_id, user_name)
    # remove all logs tied to the user
    # don't remove anonymized user data from aggregate reports
    # make sure to remove from paper_trail as well
    sessions = LogSession.where(:user_id => user.id)
    sessions.each do |session|
      flush_record(session)
    end
    
    locations = ClusterLocation.where(:user_id => user.id)
    locations.each do |location|
      flush_record(location)
    end
    
    summaries = WeeklyStatsSummary.where(user_id: user.id)
    summaries.each do |summary|
      flush_record(summary)
    end

    ai_logs = AiApiLog.where(user_global_id: user.global_id)
    ai_logs.find_each do |log|
      flush_record(log)
    end

    # A focus word set keeps the id of the person who first asked for it (#1282). It is a shared
    # cache, so other people lose nothing but a cache hit; the next request regenerates it.
    AiFocusWordSet.where(seed_user_global_id: user.global_id).find_each do |set|
      flush_record(set)
    end

    flush_profile_summaries(user)
  end
  
  def self.flush_record(record, record_db_id=nil, record_class=nil)
    if record
      record.destroy 
      record_db_id = record.id
      record_class = record.class.to_s
    end
    flush_versions(record_db_id, record_class)
  end
  
  def self.flush_versions(record_db_id, record_class)
    PaperTrail::Version.where(:item_type => record_class, :item_id => record_db_id).delete_all
  end
  
  # NOTE on item 3 ("expired developer keys"): DeveloperKey has no expiration
  # concept anywhere in this codebase (no expires_at column, no settings blob,
  # no expired? method). Session/device tokens expire (Device#settings['keys']),
  # but a DeveloperKey is a permanent OAuth client registration. Implementing
  # this item would mean inventing an unreviewed criterion for destroying live
  # client credentials, so it is deliberately left undone here. Tracked as a
  # follow-up: decide whether developer keys should expire at all before
  # writing deletion logic for them (see LL-991d259b2a).
  def self.flush_leftovers
    # 1. NOT IMPLEMENTED for either button_images or button_sounds. The plan's
    #    wording ("no board connections") assumed the board_button_images/
    #    board_button_sounds join tables reflect live usage. Neither can be trusted
    #    for that on its own:
    #    - board_button_images: Board#map_images stopped calling
    #      BoardButtonImage.connect/disconnect entirely (see the commented-out
    #      calls around board.rb's map_images). Board image usage is now derived
    #      purely from grid_buttons ('image_id' on each button, see
    #      Board#known_button_images), never from the join table. Using it as the
    #      orphan signal would treat every actively-used image as orphaned.
    #    - board_button_sounds: BoardButtonSound.connect/disconnect are still
    #      called, but map_images can defer that resync to an async background
    #      job (the @map_later flag, set by Board#swap_images and the batch
    #      public/privacy toggle), via `self.schedule(:map_images, true)`
    #      (BoyBand::AsyncInstanceMethods, i.e. a real Resque job, not
    #      synchronous). During that window a sound already referenced by a
    #      board's grid_buttons can have zero board_button_sounds rows, so a
    #      join-table-only orphan check has a live-data-deletion race. Board#
    #      known_button_sounds itself documents not relying on this join table
    #      being in sync, for the same reason.
    #    Both would need a grid_buttons-based reverse-usage check (the same
    #    signal known_button_images/known_button_sounds use per-board) to be
    #    implemented safely; that is real additional work, not a query tweak, so
    #    it is left undone here rather than shipping either join-table check.
    #    See LL-991d259b2a.

    # 2. board_button_images/board_button_sounds with no linked board, button_image,
    #    or button_sound. Neither join model is paper-trailed, so a batched
    #    delete_all (no flush_record needed) matches how flush_board_by_db_id
    #    already cleans these same tables.
    board_button_image_scope = BoardButtonImage.left_joins(:board, :button_image)
      .where(boards: { id: nil }).or(
        BoardButtonImage.left_joins(:board, :button_image).where(button_images: { id: nil })
      )
    board_button_sound_scope = BoardButtonSound.left_joins(:board, :button_sound)
      .where(boards: { id: nil }).or(
        BoardButtonSound.left_joins(:board, :button_sound).where(button_sounds: { id: nil })
      )

    # 4. log_session_boards with no linked log_session or board. Not paper-trailed.
    log_session_board_scope = LogSessionBoard.left_joins(:log_session, :board)
      .where(log_sessions: { id: nil }).or(
        LogSessionBoard.left_joins(:log_session, :board).where(boards: { id: nil })
      )

    # 5. progress records more than a month old. Progress.clear_old_progresses
    #    already prunes finished progresses after 7 days, but only opportunistically
    #    (called from Progress.schedule) and only when finished_at is set, so a
    #    crashed/never-finished progress record sits forever. This closes that gap
    #    with an unconditional age check on created_at. Not paper-trailed.
    progress_scope = Progress.where('progresses.created_at < ?', 1.month.ago)

    # 6. user_board_connections with no linked board or user. Not paper-trailed.
    user_board_connection_scope = UserBoardConnection.left_joins(:board, :user)
      .where(boards: { id: nil }).or(
        UserBoardConnection.left_joins(:board, :user).where(users: { id: nil })
      )

    # Per-user AAC vocabulary rows left behind when a user was hard-deleted
    # before LL-e8614c103f added them to flush_user_content. Not paper-trailed.
    prediction_entry_scope = PredictionEntry.left_joins(:user).where(users: { id: nil })
    sms_consent_scope = SmsConsent.left_joins(:user).where(users: { id: nil })
    sms_consent_invite_scope = SmsConsentInvite.left_joins(:user).where(users: { id: nil })

    # The same, for the rows account deletion started removing on 2026-12-30. Not paper-trailed.
    user_extra_scope = UserExtra.left_joins(:user).where(users: { id: nil })
    remote_target_scope = RemoteTarget.left_joins(:user).where(users: { id: nil })
    supervisor_relationship_scope = SupervisorRelationship.where.not(supervisor_user_id: User.select(:id)).or(
      SupervisorRelationship.where.not(communicator_user_id: User.select(:id))
    )

    # 7. paper trail versions whose item_type no longer maps to any model class
    #    (e.g. a renamed/removed legacy model). REPORT-ONLY, not deleted: per
    #    docs/legal/DATA_RETENTION.md:30, authentication/audit-trail paper_trail
    #    versions (User/Board/LogSession) require 6-year retention with cold-storage
    #    archival, not deletion. safe_constantize returning nil proves the CODE was
    #    renamed/removed, not that the audit evidence those rows carry is disposable
    #    -- a stale item_type could just as easily be a pre-rename class name (this
    #    app is a rename of CoughDrop/SweetSuite) whose versions still matter. Log
    #    and count for visibility; actual disposition needs a real archival decision,
    #    not a mechanical delete. Tracked as a follow-up finding (see
    #    audit-reports/FINDINGS.json) rather than implemented here.
    known_types = PaperTrail::Version.distinct.pluck(:item_type).compact
    stale_types = known_types.reject do |t|
      klass = t.safe_constantize
      # safe_constantize succeeds for ANY resolvable Ruby constant (e.g. a stale
      # item_type of 'File' would resolve to the built-in File class), not just
      # live model classes, so a truthy check alone would wrongly treat those as
      # "still a real model" and skip them.
      klass.is_a?(Class) && klass < ActiveRecord::Base
    end
    stale_version_count = stale_types.any? ? PaperTrail::Version.where(item_type: stale_types).count : 0

    # Candidate ids are snapshotted before the "planned" AuditEvent is written, so
    # a failed audit write aborts the whole job instead of leaving deletions with
    # no record of them at all. A second "completed" AuditEvent below records the
    # ACTUAL per-category delete_all counts once deletion finishes, so a partial
    # failure part-way through (one category succeeds, a later one raises) is
    # reflected accurately rather than the permanent audit trail claiming the
    # full planned set was removed.
    #
    # NOTE: pluck(:id) materializes each category's full candidate set in memory
    # before any deletion starts (only the DELETE itself is chunked, by
    # delete_by_id_in_slices). Accepted tradeoff, not fixed here: this app's real
    # scale (a single AAC vendor's data, not a hyperscale table) makes an orphan
    # backlog large enough to threaten worker memory (tens of millions of rows in
    # one category) implausible even after this job has never run before. A
    # cursor/find_in_batches rewrite would remove the assumption entirely if that
    # ever stops being true.
    board_button_image_ids = board_button_image_scope.pluck(:id)
    board_button_sound_ids = board_button_sound_scope.pluck(:id)
    log_session_board_ids = log_session_board_scope.pluck(:id)
    progress_ids = progress_scope.pluck(:id)
    user_board_connection_ids = user_board_connection_scope.pluck(:id)
    prediction_entry_ids = prediction_entry_scope.pluck(:id)
    sms_consent_ids = sms_consent_scope.pluck(:id)
    sms_consent_invite_ids = sms_consent_invite_scope.pluck(:id)
    user_extra_ids = user_extra_scope.pluck(:id)
    remote_target_ids = remote_target_scope.pluck(:id)
    supervisor_relationship_ids = supervisor_relationship_scope.pluck(:id)

    planned_counts = {
      'board_button_images' => board_button_image_ids.length,
      'board_button_sounds' => board_button_sound_ids.length,
      'log_session_boards' => log_session_board_ids.length,
      'progresses' => progress_ids.length,
      'user_board_connections' => user_board_connection_ids.length,
      'prediction_entries' => prediction_entry_ids.length,
      'sms_consents' => sms_consent_ids.length,
      'sms_consent_invites' => sms_consent_invite_ids.length,
      'user_extras' => user_extra_ids.length,
      'remote_targets' => remote_target_ids.length,
      'supervisor_relationships' => supervisor_relationship_ids.length,
      'versions_stale_type_detected_not_deleted' => stale_version_count
    }

    Rails.logger.info("[Flusher.flush_leftovers] planned #{planned_counts.to_a.map { |k, v| "#{k}=#{v}" }.join(' ')}")
    AuditEvent.create!(
      user_key: 'system',
      event_type: 'retention_flush',
      summary: "retention_flush planned " + planned_counts.to_a.map { |k, v| "#{k}=#{v}" }.join(' '),
      data: planned_counts.merge('status' => 'planned')
    )

    # Each category is deleted AND recorded immediately, one at a time, rather
    # than accumulated into a single hash and written in one final AuditEvent.
    # That way, if a later category (or the very next one) raises, every
    # category that already finished still has its own durable audit record of
    # what actually got deleted -- a partial failure can never leave deletions
    # with zero audit trail, only the not-yet-reached categories are unrecorded
    # (and undeleted, since they never ran).
    actual_counts = {
      'board_button_images' => delete_and_record_category('board_button_images', BoardButtonImage, board_button_image_ids),
      'board_button_sounds' => delete_and_record_category('board_button_sounds', BoardButtonSound, board_button_sound_ids),
      'log_session_boards' => delete_and_record_category('log_session_boards', LogSessionBoard, log_session_board_ids),
      'progresses' => delete_and_record_category('progresses', Progress, progress_ids),
      'user_board_connections' => delete_and_record_category('user_board_connections', UserBoardConnection, user_board_connection_ids),
      'prediction_entries' => delete_and_record_category('prediction_entries', PredictionEntry, prediction_entry_ids),
      'sms_consents' => delete_and_record_category('sms_consents', SmsConsent, sms_consent_ids),
      'sms_consent_invites' => delete_and_record_category('sms_consent_invites', SmsConsentInvite, sms_consent_invite_ids),
      'user_extras' => delete_and_record_category('user_extras', UserExtra, user_extra_ids),
      'remote_targets' => delete_and_record_category('remote_targets', RemoteTarget, remote_target_ids),
      'supervisor_relationships' => delete_and_record_category('supervisor_relationships', SupervisorRelationship, supervisor_relationship_ids),
      # not deleted, see note above -- carried through for visibility only.
      'versions_stale_type_detected_not_deleted' => stale_version_count
    }

    Rails.logger.info("[Flusher.flush_leftovers] completed #{actual_counts.to_a.map { |k, v| "#{k}=#{v}" }.join(' ')}")
    AuditEvent.create!(
      user_key: 'system',
      event_type: 'retention_flush',
      summary: "retention_flush completed " + actual_counts.to_a.map { |k, v| "#{k}=#{v}" }.join(' '),
      data: actual_counts.merge('status' => 'completed')
    )

    actual_counts
  end

  # Deletes exactly the given ids, in bounded slices so a large candidate set
  # (this table has never been cleaned up before, so one could exist) never
  # builds a single WHERE id IN (...) predicate past Postgres's ~65535
  # bind-parameter limit. Returns the actual number of rows deleted.
  def self.delete_by_id_in_slices(klass, ids, slice_size: 1000)
    ids.each_slice(slice_size).sum { |slice| klass.where(id: slice).delete_all }
  end

  # Deletes one flush_leftovers category and records its own AuditEvent, both
  # inside a single transaction. delete_by_id_in_slices still issues one
  # DELETE per 1000-id slice (so this never locks more than one category's
  # worth of rows at a time, unlike wrapping the whole job in one transaction),
  # but all of THIS category's slices plus its audit insert either all commit
  # together or all roll back -- a slice or the audit write raising can never
  # leave partially-deleted rows with no audit record, and can never leave an
  # audit record claiming a deletion that got rolled back.
  def self.delete_and_record_category(category, klass, ids)
    deleted = nil
    ActiveRecord::Base.transaction do
      deleted = delete_by_id_in_slices(klass, ids)
      AuditEvent.create!(
        user_key: 'system',
        event_type: 'retention_flush',
        summary: "retention_flush category completed #{category}=#{deleted}",
        data: { 'status' => 'category_completed', 'category' => category, 'count' => deleted }
      )
    end
    deleted
  end
  
  def self.flush_board(board_id, key, aggressive_flush=false)
    board = Board.find_by_global_id(board_id)
    raise "wrong board!" if !board || board.key != key
    flush_board_by_db_id(board.id, key, aggressive_flush)
  end
  
  def self.flush_board_by_db_id(board_db_id, key, aggressive_flush=false)
    # NOTE: the aggressive version of this method rips out anything used by the board, 
    # regardless of whether it is also used other places. For example, if I create a 
    # board and clone it and then aggressive-flush the cloned board, any images 
    # created on the original board will disappear.
    board = Board.find_by(:id => board_db_id)
    raise "wrong board!" if board && board.key != key
    # remove any button_image records
    # remove any board_button_images
    BoardButtonImage.where(:board_id => board_db_id).each do |bbi|
      bi = bbi.button_image
      full_flush = aggressive_flush && bi && bi.user_id == board.user_id
      full_flush ||= bi && bi.user_id == board.user_id && bi.board_button_images.count <= 1
      
      if bi && full_flush
        # TODO: reach into affected boards and remove the dead links
        BoardButtonImage.where(:button_image_id => bi.id).delete_all
        flush_record(bi)
      else
        BoardButtonImage.where(:id => bbi.id).delete_all
      end
    end
    # remove any button_sound records
    # remove any board_button_sounds
    BoardButtonSound.where(:board_id => board_db_id).each do |bbs|
      bs = bbs.button_sound
      full_flush = aggressive_flush && bs && bs.user_id == board.user_id
      full_flush ||= bs && bs.user_id == board.user_id && bs.board_button_sounds.count <= 1
      
      if bs && full_flush
        # TODO: reach into affected boards and remove the dead links
        BoardButtonSound.where(:button_sound_id => bs.id).delete_all
        flush_record(bs)
      else
        BoardButtonSound.where(:id => bbs.id).delete_all
      end
    end
    BoardDownstreamButtonSet.where(:board_id => board_db_id).each do |bs|
      flush_record(bs)
    end
    # remove any user_board_connections
    # remove as the home_board setting for any users
    # NOTE: this is aggressive, but probably necessary
    # TODO: build a notification for users who just lost their home board this way
    UserBoardConnection.where(:board_id => board_db_id).each do |bc|
      if bc.home && bc.user
        user = bc.user
        user.settings['preferences']['home_board'] = nil
        user.save_with_sync('flushed_home_board')
      end
      flush_record(bc)
    end
    LogSessionBoard.where(:board_id => board_db_id).each do |sb|
      flush_record(sb)
    end
    flush_record(board, board_db_id, 'Board')
    # make sure to remove from paper_trail as well
  end
  
  def self.flush_user_boards(user_id, user_name)
    user = find_user(user_id, user_name)
    # remove all boards created by the user
    # make sure to remove from paper_trail as well
    boards = Board.where(:user_id => user.id)
    boards.each do |board|
      # if the board has no parent board, it is an original and can be aggressively
      # flushed (i.e. any clones of the board that still use images from this board
      # will lose those images). This is an extreme measure, obviously.
      aggressive_flush = !board.parent_board_id
      flush_board(board.global_id, board.key, aggressive_flush)
    end
  end

  def self.flush_resque_errors
    RedisInit.flush_resque_errors
  end
  
  def self.flush_deleted_users
    users = User.where(['schedule_deletion_at < ?', Time.now]).limit(500).select('id, user_name')
    users.each do |user|
      Worker.schedule(Flusher, :flush_user_completely, user.global_id, user.user_name) if User.scheduled_deletion_proceeds?(user.id)
    end
    users.count
  end

  def self.transfer_user_content(source_user_id, source_user_name, target_user_id, target_user_name)
    source = find_user(source_user_id, source_user_name)
    target = find_user(target_user_id, target_user_name)
    return false unless source && target && source != target
    
    # we exclude logs because those are done elsewhere, to timebox the content that gets transferred

    # transfer boards
    boards = Board.where(:user_id => source.id)
    boards.each do |board|
      board.user_id = target.id
      board.save
      postfix = board.key.split(/\//)[1]
      # TODO: would it be easier to copy all the boards instead of transferring them?
      board.rename_to("#{target.user_name}/#{postfix}")
    end

    # transfer the rest

    # possible collision on uniqueness constraint
    NfcTag.where(:user_id => source.id).update_all(user_id: target.id) rescue nil
    UserIntegration.where(user_id: source.id).update_all(user_id: target.id)
    UserGoal.where(user_id: source.id).update_all(user_id: target.id)
    UserBadge.where(user_id: source.id).update_all(user_id: target.id)
    Webhook.where(user_id: source.id).update_all(user_id: target.id)
    UserBoardConnection.where(user_id: source.id).update_all(user_id: target.id)
    UserLink.where(user_id: source.id).update_all(user_id: target.id)
    ButtonSound.where(user_id: source.id).update_all(user_id: target.id)
    ButtonImage.where(user_id: source.id).update_all(user_id: target.id)
    UserVideo.where(user_id: source.id).update_all(user_id: target.id)
    # Move org seats with the user so the seat is not orphaned on merge.
    License.where(user_id: source.id).update_all(user_id: target.id)
    # Unique on (user_id, locale, prefix, next_word). Merge colliding
    # scores into the target row, then move the rest. A blanket
    # update_all + rescue nil used to abort the whole transfer on one
    # collision; reset_eval then flushed the leftover source rows.
    transfer_prediction_entries(source, target)
    transfer_sms_consents(source, target)
    SmsConsentInvite.where(user_id: source.id).update_all(user_id: target.id)

    #invalidate any caches
    source.touch
    target.touch
  end

  def self.transfer_prediction_entries(source, target)
    PredictionEntry.where(user_id: source.id).find_each do |entry|
      existing = PredictionEntry.find_by(
        user_id: target.id,
        locale: entry.locale,
        prefix: entry.prefix,
        next_word: entry.next_word
      )
      if existing
        existing.update_columns(score: existing.score + entry.score, updated_at: Time.current)
        entry.delete
      end
    end
    PredictionEntry.where(user_id: source.id).update_all(user_id: target.id)
  end

  def self.transfer_sms_consents(source, target)
    SmsConsent.where(user_id: source.id).find_each do |row|
      existing = SmsConsent.find_by(user_id: target.id, target_hash: row.target_hash)
      if existing
        if row.state == 'revoked' && existing.state != 'revoked'
          existing.update_columns(
            state: 'revoked',
            disclosure_version: row.disclosure_version,
            request_ip: row.request_ip,
            updated_at: Time.current
          )
        end
        row.delete
      end
    end
    SmsConsent.where(user_id: source.id).update_all(user_id: target.id)
  end

  def self.flush_user_content(user_id, user_name, except_device=nil, except_org_links=false)
    user = find_user(user_id, user_name)
    flush_user_logs(user_id, user_name)
    flush_user_boards(user_id, user_name)
    # remove the user's devices and utterances
    Device.where(:user_id => user.id).each do |device|
      flush_record(device) unless device == except_device
    end
    Utterance.where(:user_id => user.id).each do |utterance|
      flush_record(utterance)
    end
    NfcTag.where(:user_id => user.id).each do |tag|
      flush_record(tag)
    end
    UserIntegration.where(user_id: user.id).each do |int|
      flush_record(int)
    end
    UserGoal.where(user_id: user.id).each do |goal|
      flush_record(goal)
    end
    UserBadge.where(user_id: user.id).each do |badge|
      flush_record(badge)
    end
    Webhook.where(user_id: user.id).each do |hook|
      flush_record(hook)
    end
    UserBoardConnection.where(user_id: user.id).each do |conn|
      flush_record(conn)
    end
    UserLink.where(user_id: user.id).each do |link|
      flush_record(link) unless except_org_links && link.record_code && link.record_code.match(/^Organization/)
    end
    # Message-bank / off-board voice recordings and user videos are keyed by
    # user_id and are not cascaded from User. Board-attached ButtonSounds may
    # already be gone after flush_user_boards; remaining owned rows (including
    # standalone recordings) must still be destroyed so Uploadable can schedule
    # S3 remote_remove (GDPR Art. 17 / LL-854b1d3853).
    ButtonSound.where(user_id: user.id).each do |sound|
      flush_record(sound)
    end
    UserVideo.where(user_id: user.id).each do |video|
      flush_record(video)
    end
    # Saved report windows (label, date range, device_id, location_id) are keyed
    # by user_id with no User dependent: :destroy and no DB FK cascade
    # (LL-1e2ab28aab). No S3 objects; flush_record is enough.
    LogSnapshot.where(user_id: user.id).each do |snapshot|
      flush_record(snapshot)
    end
    # Per-user AAC prefix/next_word rows; no User association and no FK cascade
    # (LL-e8614c103f). No S3 objects; flush_record is enough.
    PredictionEntry.where(user_id: user.id).each do |entry|
      flush_record(entry)
    end
    SmsConsent.where(user_id: user.id).each do |row|
      flush_record(row)
    end
    SmsConsentInvite.where(user_id: user.id).each do |invite|
      flush_record(invite)
    end
    # Focus words, board folders and assessment summaries; saved phone contacts; usage events.
    UserExtra.where(user_id: user.id).each do |extra|
      flush_record(extra)
    end
    RemoteTarget.where(user_id: user.id).each do |target|
      flush_record(target)
    end
    TelemetryEvent.where(user_id: user.id).delete_all
    License.where(user_id: user.id).each do |lic|
      lic.detach_for_erasure!
      flush_versions(lic.id, 'License')
    end
  end
  
  def self.flush_user_completely(user_id, user_name)
    user = find_user(user_id, user_name)
    # an inactivity-sweep deletion cancelled by use of the account since the flush was enqueued
    return false unless User.scheduled_deletion_proceeds?(user.id)
    # Read now, while the settings are still in memory; used after the row is gone.
    hubspot_emails = ExternalTracker.sent_emails(user)
    flush_user_content(user_id, user_name)
    # TODO: remove any public comments by the user
    LogSession.where(:author_id => user.id).each do |note|
      note.update_columns(author_id: nil)
    end
    # Beta feedback and Contact Us messages carry the sender's name and email and are not
    # removed by anything above (LL-23cb5d8e11). Here, not in flush_user_content, because
    # eval-account reset calls that and keeps the account.
    flush_user_contact_messages(user)
    # Also only here, because eval-account reset keeps the account's name and relationships.
    flush_user_relationships(user)
    flush_user_deleted_boards(user)
    flush_user_images(user.id)
    gid = user.global_id
    flush_record(user, user.id, 'User')
    # Sign-in lock state is kept without an expiry (lib/password_attempts.rb); it goes with the account (#1640).
    begin
      PasswordAttempts.forget(gid)
    rescue Redis::BaseError => e
      Rails.logger.error("Flusher: could not clear sign-in locks for #{gid}: #{e.class}")
    end
    # #384: remove the HubSpot contact, only for addresses this app actually sent, and
    # only now that the account is gone. Scheduled after the destroy so a deletion
    # that fails part way leaves the contact of a surviving account alone. A failure
    # to schedule must not undo or block the deletion.
    begin
      Worker.schedule(ExternalTracker, :remove_contact, hubspot_emails) if hubspot_emails.any?
    rescue => e
      Rails.logger.error("Flusher: could not schedule HubSpot contact removal for #{gid}: #{e.class}")
    end
    # Accounting-of-disclosure: timestamp the permanent destruction of a user's
    # education/health records at the async finalization step. No human actor is
    # in scope here (scheduled flush), so the actor key is 'system'.
    AuditEvent.log_command('system', {
      'type' => 'user_permanently_destroyed',
      'user_id' => gid
    })
  end

  # Each row is decrypted to read its sender, and a row can carry a screenshot of up to 2.2M base64
  # characters, so the default 1000-row batch could exhaust the worker's memory and stall every
  # pending deletion. A small batch bounds what is held at once; every row is still read.
  CONTACT_MESSAGE_SWEEP_BATCH = 20
  IMAGE_SWEEP_BATCH = 100

  # A message names its sender only inside its encrypted settings: 'user_id' for the signed-in
  # sender, 'supervisor_id' (whose name and email replace the user's) when a supervisor wrote it
  # for them (ContactMessage#process_params). Neither can be queried in SQL, so every row is read.
  def self.flush_user_contact_messages(user)
    gid = user.global_id
    ContactMessage.find_each(batch_size: CONTACT_MESSAGE_SWEEP_BATCH) do |message|
      settings = message.settings || {}
      next unless settings['user_id'] == gid || settings['supervisor_id'] == gid
      flush_beta_feedback_recording(message.beta_feedback_recording)
      flush_record(message)
    end
  end

  # Detach the screen recording and mark it expired, then try to remove its file now. If that
  # fails, the daily flush_expired_beta_feedback_recordings task retries it (expired, not
  # deleted), so a storage outage cannot stop or loop the account deletion.
  def self.flush_beta_feedback_recording(recording)
    return unless recording
    expires_at = [recording.expires_at, Time.now].compact.min
    recording.update_columns(contact_message_id: nil, expires_at: expires_at, updated_at: Time.now)
    return if recording.deleted?
    begin
      recording.delete_remote!
    rescue => e
      Rails.logger.error("Flusher: beta feedback recording #{recording.global_id} left for the expiry sweep: #{e.class}")
    end
  end

  # Profile assessments are logs, but their summaries are copied into the user's extras and into the
  # user's organization links (UserExtra#process_profile), where deleting the logs does not reach them.
  def self.flush_profile_summaries(user)
    UserExtra.where(user_id: user.id).each do |extra|
      extra.save if extra.settings && extra.settings.delete('recent_profiles')
    end
    UserLink.order(:id).where(user_id: user.id).each do |link|
      state = link.data && link.data['state']
      next unless state && state.delete('profile_history')
      link.touch_after_save = true
      link.touch_connections if link.save
    end
  end

  # The search text and old addresses kept for a board. Both contain its owner's user name.
  def self.flush_board_names(board_db_id)
    BoardLocale.where(board_id: board_db_id).delete_all
    OldKey.where(type: 'board', record_id: Board.new(id: board_db_id).global_id).delete_all
  end

  # Consent records on both sides of a supervision, and links held by other people that name this
  # user. Called after the user's boards are gone.
  def self.flush_user_relationships(user)
    SupervisorRelationship.where(supervisor_user_id: user.id).or(
      SupervisorRelationship.where(communicator_user_id: user.id)
    ).each do |relationship|
      flush_record(relationship)
    end
    UserLink.where(record_code: Webhook.get_record_code(user)).each do |link|
      flush_record(link)
    end
    # Shares of this user's boards. A merge moves the boards but leaves this column on the old
    # account (transfer_user_content), so a share whose board still exists is kept.
    UserLink.where(secondary_user_id: user.id).each do |link|
      flush_record(link) unless link.record
    end
    OldKey.where(type: 'user', record_id: user.global_id).delete_all
  end

  # Board#flush_related_records keeps a row for every deleted board so it can be restored, and the
  # restore reads the board's versions. Called after flush_user_boards, which adds rows of its own.
  def self.flush_user_deleted_boards(user)
    DeletedBoard.where(user_id: user.id).each do |deleted_board|
      board_ids = [deleted_board.board_id] + ((deleted_board.settings || {})['board_ids'] || [])
      # a restored board has a live row again, and may have moved to another account since
      board_ids = board_ids.compact.uniq
      (board_ids - Board.where(id: board_ids).pluck(:id)).each do |board_id|
        flush_versions(board_id, 'Board')
        flush_board_names(board_id)
      end
      flush_record(deleted_board)
    end
  end

  # Pictures the user uploaded. flush_board_by_db_id finds pictures through board_button_images,
  # which Board#map_images no longer fills, so they are looked up by owner here. A picture that
  # someone else's board, goal, organization or profile still shows is kept: a supervisor's
  # uploads sit on the communicator's boards, and deleting them would blank those buttons.
  # created_before (epoch seconds) is for an account that stays in use, see Subscription#reset_eval.
  def self.flush_user_images(user_db_id, created_before=nil)
    images = ButtonImage.where(user_id: user_db_id)
    images = images.where('created_at < ?', Time.at(created_before)) if created_before
    urls = images.pluck(:id, :url).to_h
    return 0 if urls.empty?
    unused_ids = urls.keys - image_ids_in_use(urls, user_db_id)
    unused_ids.each_slice(100) do |ids|
      ButtonImage.where(id: ids).each { |image| flush_record(image) }
    end
    unused_ids.length
  end

  # Which of these pictures ({db id => url}) are still shown. Buttons name a picture by id and
  # everything else by address, all inside encrypted settings, so every row has to be read.
  def self.image_ids_in_use(urls, except_user_db_id)
    ids_by_url = {}
    urls.each do |id, url|
      [url, Uploader.fronted_url(url)].compact.uniq.each { |u| (ids_by_url[u] ||= []) << id }
    end
    used = {}
    note_urls = lambda do |value|
      case value
      when Hash then value.each_value(&note_urls)
      when Array then value.each(&note_urls)
      when String then (ids_by_url[value] || []).each { |id| used[id] = true }
      end
    end
    Board.includes(:board_content).find_in_batches(batch_size: IMAGE_SWEEP_BATCH) do |boards|
      boards.each do |board|
        (board.buttons || []).each do |button|
          id = button['image_id'] && ButtonImage.id_pieces(button['image_id'])[:id].to_i
          used[id] = true if id && urls.key?(id)
        end
        note_urls.call([board.settings, BoardContent.load_content(board, 'background'), BoardContent.load_content(board, 'intro')])
      end
      Thread.current[:board_content_cache] = nil
    end
    [Organization, UserGoal].each do |klass|
      klass.find_each(batch_size: IMAGE_SWEEP_BATCH) { |record| note_urls.call(record.settings) }
    end
    UserBadge.find_each(batch_size: IMAGE_SWEEP_BATCH) { |badge| note_urls.call(badge.data) }
    # sentences other people shared: each button in one carries its picture's address
    Utterance.where('user_id IS NULL OR user_id != ?', except_user_db_id).find_each(batch_size: IMAGE_SWEEP_BATCH) { |utterance| note_urls.call(utterance.data) }
    User.where.not(id: except_user_db_id).find_each(batch_size: IMAGE_SWEEP_BATCH) { |user| note_urls.call(user.settings) }
    used.keys
  end
end
