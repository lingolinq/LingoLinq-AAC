# The board copies a new account's signup is still making (#1143).
#
# UserBoardProvisioner queues one copy job per library board at signup. A person, or their supervisor, who makes one of
# those boards a home board while its job is still running used to get a second copy: each side checked, found
# nothing, and copied. The app now waits for the signup copy of that board and reuses it
# (app/frontend/app/utils/board-copy.js#wait_for_signup_copy), so it has to know which are still running.
#
# Kept in Redis, not on the user: the copy job loads and can save the user while the signup request is still saving
# it (User#like_library_copy! documents that hazard). Expires after TTL; when it is gone the app copies as before.
module SignupCopies
  TTL = 6.hours

  def self.redis_key(user)
    "signup_copies/#{user.global_id}"
  end

  # `copies`: source board key => Progress (nil when nothing was scheduled). Never raises: the user row is already
  # saved when this runs, and a failed signup here would leave an account the person cannot finish creating.
  def self.record(user, copies)
    ids = (copies || {}).each_with_object({}) { |(key, progress), h| h[key] = progress.global_id if progress }
    return if !user || ids.empty?
    key = redis_key(user)
    RedisInit.default.multi do |r|
      r.hset(key, ids)
      r.expire(key, TTL.to_i)
    end
  rescue StandardError => e
    Rails.logger.warn("[SignupCopies] could not record signup copies for #{user && user.global_id}: #{e.class}")
  end

  # Source board key => status_url, for each copy that has not finished (an errored job sets finished_at too). One
  # query, and none at all for the accounts with no record, which is everyone past TTL.
  def self.pending(user)
    unfinished(user).each_with_object({}) do |(board_key, progress), h|
      h[board_key] = "#{JsonApi::Json.current_host}/api/v1/progress/#{progress.global_id}"
    end
  end

  # Source board keys of the pending copies that are a start code's FULL home-board copy
  # (Organization.parse_activation_code schedules User#copy_to_home_board). They can take minutes, so the app
  # waits for them longer than for a library copy (utils/board-copy.js signup_copy_timeout).
  def self.pending_home_copies(user)
    unfinished(user).select { |_key, progress| progress.settings['method'].to_s == 'copy_to_home_board' }.map(&:first)
  end

  # [[source board key, Progress]] for each recorded copy that has not finished. Never raises.
  def self.unfinished(user)
    ids = user ? RedisInit.default.hgetall(redis_key(user)) : {}
    return [] if ids.blank?
    by_global_id = ids.invert
    db_ids = ids.values.map { |gid| gid.split('_')[1] }.compact
    Progress.where(id: db_ids, finished_at: nil).map { |progress| [by_global_id[progress.global_id], progress] }.select(&:first)
  rescue StandardError => e
    Rails.logger.warn("[SignupCopies] could not read signup copies for #{user && user.global_id}: #{e.class}")
    []
  end
  private_class_method :unfinished
end
