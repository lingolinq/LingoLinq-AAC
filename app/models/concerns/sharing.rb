module Sharing
  extend ActiveSupport::Concern
  
  def process_share(sharing_key, updater_id=nil)
    updater = User.find_by_path(updater_id)
    action, user_name = sharing_key.split(/-/, 2)
    user = User.find_by_path(user_name)
    if !user
      add_processing_error("user #{user_name} not found while trying to share")
      return false
    elsif self.unshareable? && !self.copyable_if_authorized?(updater)
      add_processing_error("user #{user_name} does not have access to the protected material on this board")
      return false
      sources = self.settings['protected']['media_sources'] || ['lessonpix']
      user_sources = (user && user.enabled_protected_sources) || []
      if (user_sources & sources) != sources
        add_processing_error("user #{user_name} does not have access to the protected material on this board")
        return false
      end
    end
    if action == 'add_deep'
      return self.share_with(user, true)
    elsif action == 'add_shallow'
      return self.share_with(user, false)
    elsif action == 'add_edit_deep'
      return self.share_with(user, true, true)
    elsif action == 'add_edit_shallow'
      return self.share_with(user, false, true)
    elsif action == 'remove'
      return self.unshare_with(user)
    end
    true
  end
  
  def author?(user)
    self.author_ids.include?(user.global_id)
  end
  
  def share_ids
    links = UserLink.links_for(self).select{|l| l['type'] == 'board_share' }
    res = []
    res << self.related_global_id(self.user_id) if self.user_id
    links.each do |link|
      res << link['user_id']
    end
    res
  end
  
  def downstream_share_ids
    links = UserLink.links_for(self).select{|l| l['type'] == 'board_share' }
    res = []
    res << self.related_global_id(self.user_id) if self.user_id
    links.each do |link|
      res << link['user_id'] if link['state'] && link['state']['include_downstream'] && !link['state']['pending']
    end
    res
  end
  
  # A deep share's cached shared-board list includes this board's downstream_board_ids
  # (all_shared_board_ids_for), and is served while its stamp is >= the user's boards_updated_at.
  # When tracking changes downstream_board_ids, move that column for every user whose list reads
  # them: the author (the sharer_id branch) and each include_downstream sharee, pending ones too,
  # as the viewing list includes them (downstream_share_ids leaves pending shares out). Only the
  # column moves (update_all), not settings, so no settings version or sync. It is still an UPDATE,
  # which locks each user row until the transaction ends, so never run it inside a long one:
  # save_tracked_downstream (the one caller, upstream_downstream.rb) runs it only after its
  # transaction commits, and a board save builds a missing button set after commit too
  # (board.rb build_missing_buttonset).
  def expire_deep_shared_lists!
    links = UserLink.links_for(self).select{|l| l['type'] == 'board_share' && l['state'] && l['state']['include_downstream'] }
    user_ids = links.map{|l| l['user_id'] }
    user_ids << self.related_global_id(self.user_id) if self.user_id
    local_ids = User.local_ids(user_ids.uniq)
    User.where(id: local_ids).update_all(boards_updated_at: Time.now) if local_ids.length > 0
  end

  def author_ids(plus_downstream_editing=false, skip_cache=false)
    if !skip_cache && self.settings['author_ids']
      return self.settings['author_ids'][plus_downstream_editing ? 'editing' : 'viewing']
    end
    links = UserLink.links_for(self).select{|l| l['type'] == 'board_share' }
    res = []
    res << self.related_global_id(self.user_id) if self.user_id
    links.each do |link|
      if plus_downstream_editing
        res << link['user_id'] if link['state'] && link['state']['allow_editing'] && link['state']['include_downstream'] && !link['state']['pending']
      else
        res << link['user_id'] if link['state'] && link['state']['allow_editing']
      end
    end
    if !self.settings['author_ids'] && !skip_cache
      # This list doesn't change very often, and can easily be cached
      self.settings['author_ids'] = {}
      viewing = plus_downstream_editing ? self.author_ids(false, true) : res
      editing = plus_downstream_editing ? res : self.author_ids(true, true)
      self.settings['author_ids']['viewing'] = viewing
      self.settings['author_ids']['editing'] = editing
      self.save
    end
    res
  end
  
  def share_with(user, include_downstream=false, allow_editing=false)
    share_or_unshare(user, true, :include_downstream => include_downstream, :allow_editing => allow_editing)
  end
  
  def shared_by?(user)
    links = UserLink.links_for(self).select{|l| l['type'] == 'board_share' }
    links.any?{|link| link['state'] && link['state']['sharer_id'] == user.global_id }
#    !!(user.settings['boards_i_shared'] && user.settings['boards_i_shared'][self.global_id] && user.settings['boards_i_shared'][self.global_id].length > 0)
  end
  
  def share_or_unshare(user, do_share, args={})
    include_downstream = !!args[:include_downstream]
    allow_editing = !!args[:allow_editing]
    pending = false
    if allow_editing && include_downstream
      pending = args[:pending_allow_editing] == nil ? true : !!args[:pending_allow_editing]
    end
    author = self.user
    raise "user required" unless user
    user = author if author.id == user.id
    if do_share
      self.save unless self.id
      link = UserLink.generate(user, self, 'board_share')
      link.data['state']['sharer_id'] = author.global_id
      link.data['state']['sharer_user_name'] = author.user_name
      link.data['state']['include_downstream'] = true if include_downstream
      link.data['state']['allow_editing'] = true if allow_editing
      link.data['state']['pending'] = pending
      link.data['state']['board_key'] = self.key
      link.data['state']['user_name'] = user.user_name
      link.secondary_user_id = author.id
      link.save
    elsif self.id
      UserLink.remove(user, self, 'board_share')
      author.settings ||= {}
      if author.settings['boards_i_shared']
        author.settings['boards_i_shared'] ||= {}
        list = [] + (author.settings['boards_i_shared'][self.global_id] || []).select{|share| share['user_id'] != user.global_id }
        author.settings = (author.settings || {}).merge('boards_i_shared' => (author.settings['boards_i_shared'] || {}).merge(self.global_id => list))
        author.save
      end
      
      if user.settings['boards_shared_with_me']
        user.settings ||= {}
        list = [] + (user.settings['boards_shared_with_me'] || []).select{|share| share['board_id'] != self.global_id }
        user.settings = (user.settings || {}).merge('boards_shared_with_me' => list)
        user.save_with_sync('share')
      end
    end
    self.reload
    self.settings['author_ids'] = nil
    self.author_ids(nil)
    Worker.schedule_for(:priority, User, :perform_action, {'id' => user.id, 'method' => 'update_available_boards', 'arguments' => []})
    self.schedule_update_available_boards('all')
    schedule(:touch_downstreams)
    true
  end
  
  def update_shares_for(user, approve)
    user_ids = self.shared_user_ids
    if user && user_ids.include?(user.global_id)
      share_or_unshare(user, approve, :include_downstream => true, :allow_editing => true, :pending_allow_editing => false)
    else
      false
    end
  end
  
  def unshare_with(user)
    share_or_unshare(user, false)
  end
  
  def shared_user_ids
    links = UserLink.links_for(self).select{|l| l['type'] == 'board_share' }
    links.map{|l| l['user_id'] }.uniq
#     author = self.user
#     list = ((author.settings || {})['boards_i_shared'] || {})[self.global_id] || []
#     user_ids = list.map{|s| s['user_id'] }
  end
  
  def shared_users
    # TODO: will this get crazy overloaded if a board is shared with too many people?
    obj = self
    links = UserLink.links_for(obj).select{|l| l['type'] == 'board_share' }
    user_ids = links.map{|l| l['user_id'] }.uniq
    users = User.find_all_by_global_id(user_ids)
    result = []
    links.each do |share|
      user = users.detect{|u| u.global_id == share['user_id'] }
      if user
        user_hash = JsonApi::User.as_json(user, :limited_identity => true)
        user_hash['include_downstream'] = !!share['state']['include_downstream']
        user_hash['allow_editing'] = !!share['state']['allow_editing']
        user_hash['pending'] = !!share['state']['pending']
        result << user_hash
      end
    end
    result
  end
  
  def shared_with?(user, plus_editing=false)
    return false unless self.id
    links = UserLink.links_for(self).select{|l| l['type'] == 'board_share' }
    return false unless links.length
    shares = links.select{|l| l['user_id'] == user.global_id}
    shared = false
    if plus_editing
      shared = shares.any?{|s| s['state']['allow_editing'] }
    else
      shared = shares.length > 0
    end
    if !shared
      all_board_ids = self.class.all_shared_board_ids_for(user, plus_editing)
      shared = all_board_ids.include?(self.global_id)
    end
    shared
  end
  
  module ClassMethods
    def regenerate_shared_board_ids(user_ids)
      User.find_all_by_global_id(user_ids).each do |user|
        Board.all_shared_board_ids_for(user)
      end
    end
      
    # The user's boards_updated_at as integer microseconds, the precision Postgres stores (Rails
    # truncates to microseconds on write). The cached shared-board list is stamped with it under
    # 'stamp_us' and stays valid while that stamp is >= the current value; comparing at hundredths
    # of a second let a sharing change within ~10 ms of the list being built look no newer, so the
    # stale list was served. An entry without 'stamp_us' (cached by older code) is rebuilt.
    def boards_updated_stamp(user)
      updated = user.boards_updated_at
      updated ? updated.to_i * 1_000_000 + updated.usec : 0
    end

    # force: rebuild even when the cached list looks current. The stamp only moves with
    # boards_updated_at, and some inputs change without moving it (an organization's home boards,
    # organization.rb home_board_keys), so update_available_boards, which turns this list into
    # view access (board_caching.rb), always rebuilds.
    # store: false leaves a rebuilt list unsaved, for read-only callers (a sync GET,
    # BoardRevisionsAccess) that must not take the user's row lock or write a settings version.
    def all_shared_board_ids_for(user, plus_editing=false, force=false, store: true)
      return [] unless user
      ts = Time.now.to_i
      sub_key = plus_editing ? 'editing' : 'viewing'
      # read only: the caller's copy of the user is never changed (see store_shared_board_ids_entry)
      cached = (user.settings || {}).dig('all_shared_board_ids', sub_key)
      if !force && cached && cached['stamp_us'] && cached['stamp_us'] >= boards_updated_stamp(user)
        return cached['list']
      end
      all_links = UserLink.links_for(user)
      links = all_links.select{|l| l['type'] == 'board_share' }
      org_links = all_links.select{|l| ['org_user', 'org_manager', 'org_supervisor'].include?(l['type']) }
      return [] if links.length == 0 && org_links.length == 0
      
      # all explicitly-shared boards, including home boards (but not sub-boards) in org settings
      shallow_board_ids = links.select{|l| plus_editing ? (l['state'] && l['state']['allow_editing']) : true }.map{|l| l['record_code'].split(/:/)[1] }
      if !plus_editing
        keys = []
        Organization.attached_orgs(user).each do |org|
          keys += org['home_board_keys'] || []
        end
        shallow_board_ids += Board.where(key: keys).map(&:global_id) if keys.length > 0
      end

      # all explicitly-shared boards that are set to include downstream
      deep_board_shares = links.select{|l| plus_editing ? (l['state'] && l['state']['allow_editing'] && !l['state']['pending']) : true }.select{|l| l['state'] && l['state']['include_downstream'] }
      # sharing right now assumes that the board author will be the source of all shares
      deep_board_shares += links.select{|l| l['state'] && l['state']['sharer_id'] == user.global_id &&  l['state']['include_downstream'] && l['state']['allow_editing'] && !l['state']['pending'] }
      deep_board_ids = deep_board_shares.map{|l| l['record_code'].split(/:/)[1] }.uniq

      # get all those boards
      valid_deep_board_authors = {}
      all_deep_board_ids = []
      Board.find_batches_by_global_id(deep_board_ids, {batch_size: 50}) do |board|
        # get the list of all possible downstream boards
        # NOTE: shallow clones cannot be shared
        down_ids = board.settings['downstream_board_ids'] || []
        # downstream board ids may not include ALL downstream boards, because if there are
        # too many then we stopped tracking for performance purposes. Those may need to be
        # re-added here.
        if down_ids.include?(board.global_id(true).sub(/_/, '_trunc')) && down_ids.length < 100
          if board.settings['home_board']
            more_down_ids = []
            Board.find_batches_by_global_id(down_ids, {batch_size: 50}) do |down_board|
              more_down_ids += down_board.settings['downstream_board_ids'] || []
            end
            down_ids += more_down_ids
          end
        end
        all_deep_board_ids += down_ids.uniq

        # for each explicitly-shared including-downstream board, mark all downstream boards
        # as possibly-shared if they were authored by any of the root board's authors
        board.author_ids(plus_editing).each do |author_id|
          valid_deep_board_authors[board.global_id] ||= []; valid_deep_board_authors[board.global_id] << author_id
          down_ids.each do |id|
            valid_deep_board_authors[id] ||= []; valid_deep_board_authors[id] << author_id
          end
        end
      end
      all_deep_board_ids = all_deep_board_ids.flatten.compact.uniq
      # Protection against performance-sucking overloads
      all_deep_board_ids = [] if all_deep_board_ids.length > 10000
      
      valid_deep_board_ids = []
      # for every downstream board, mark it as shared if one of the current board's authors
      # matches one of the root-board authors, which would implicitly grant access
      Board.find_batches_by_global_id(all_deep_board_ids, {batch_size: 50}) do |b|
        b.author_ids.each do |author_id|
          valid_deep_board_ids << b.global_id if valid_deep_board_authors[b.global_id].include?(author_id)
        end
      end
      
      all_board_ids = (shallow_board_ids + valid_deep_board_ids).uniq

      # Stamped with the boards_updated_at loaded with `user`, the same row snapshot whose updated_at
      # keyed the links read above (user_link.rb:97). A sharing change that commits during the walk
      # has a newer boards_updated_at (user_link.rb:21), so the next read rebuilds. (Stamping with
      # the time of this save instead hid such a change and served the stale list as fresh.)
      store_shared_board_ids_entry(user.id, sub_key, {
        'stamp_us' => boards_updated_stamp(user),
        # older code (a rollback; staging shares a database with dev) still reads this one, at
        # hundredths of a second: keep writing it in that format so it never looks newer to them
        'timestamp' => user.boards_updated_at.to_f.round(2),
        'list' => all_board_ids
      }) if store

      all_board_ids
    end

    # Saves only the cache entry, onto a freshly read and locked copy of the user. settings is one
    # serialized column written whole on save (go_secure persist_secure_object), so saving the
    # caller's copy, loaded before the walk, reverted every settings change made since: an unshare's
    # update_available_boards (restoring access to the unshared board), preferences, consent.
    # touch: false keeps updated_at, which assert_current_record! (processable.rb:95) and the
    # links_for cache key (user_link.rb:97) compare.
    def store_shared_board_ids_entry(user_id, sub_key, entry)
      User.update_settings_locked(user_id, touch: false) do |fresh|
        fresh.settings['all_shared_board_ids'] ||= {}
        fresh.settings['all_shared_board_ids'][sub_key] = entry
        true
      end
    end
  end
end