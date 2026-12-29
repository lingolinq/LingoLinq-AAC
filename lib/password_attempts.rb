# Wrong-password lockout (#1640 part 2; design in docs/task-management/2026-12-29_password-lockout-1640.md).
#
# After MAX_WRONG wrong passwords from one network address, that address cannot sign in to the account until the
# password changes or someone who supervises the account unlocks it. Other addresses are not affected. The
# password checks made without a signed-in session go through check: /token, the renamed-user answer, the OAuth
# form, the Google link, the COPPA endpoints and transfer_eval. (The current-password check when a signed-in
# edit session changes the password, user.rb#process_params, is not counted.)
#
# A try is reserved before the password is tested and settled after, so requests sent at the same moment cannot
# all get past the lock: at most MAX_WRONG tries per address, and RATE_LIMIT per account, are tested at once.
# A right password gives its reservation back, so only wrong passwords use up the account's limit (Traci,
# 2026-12-29: a classroom signs one shared account in on many devices).
#
# Redis (RedisInit.default), per account (keys use the global id; the address is an HMAC, never stored):
# - password_attempts:<user>: "<address>:n" settled wrong tries, "<address>:fp" the key they count against.
#   Expires COUNT_TTL after the last try.
# - password_pending:<user>:<address>: tries being tested now; expires after PENDING_TTL if a request dies.
# - password_rate:<user>:<window>: wrong (and pending) tries in this RATE_PERIOD window, from any address.
# - password_locks:<user>: "<address>" => lock key. No expiry: production Redis evicts only keys with one
#   (volatile-lru). At LOCK_CAP entries, stale ones are dropped; past that, a lock is its own key,
#   password_lock:<user>:<address>, expiring after OVERFLOW_TTL.
# - password_locked:<user>: the lock key of the latest lock, so "is any address locked" is one read.
# - password_unlocks:<user>: how many times the account was unlocked.
# The lock key is a fingerprint of the stored password hash plus the unlock count. A lock counts only while it
# matches, so any password change (by any route: GoSecure gives every new hash a new salt) or an unlock lifts
# every lock at once, with no per-address cleanup.
module PasswordAttempts
  MAX_WRONG = 4
  RATE_LIMIT = 5
  RATE_PERIOD = 3
  COUNT_TTL = 24.hours.to_i
  PENDING_TTL = 30
  LOCK_CAP = 100
  OVERFLOW_TTL = 30.days.to_i

  class Result
    attr_reader :status, :attempts_left
    def initialize(status, attempts_left = nil)
      @status = status
      @attempts_left = attempts_left
    end
    def ok?; status == :ok; end
    def wrong?; status == :wrong; end
    def locked?; status == :locked; end
    def rate_limited?; status == :rate_limited; end
  end

  # A reserved try: the keys it was counted under, so settling uses the same rate window.
  Ticket = Struct.new(:user, :field, :lock_key, :keys)

  # KEYS: counts, locks, overflow lock, pending, rate. ARGV: field, lock key, MAX_WRONG, RATE_LIMIT, COUNT_TTL,
  # PENDING_TTL, rate expiry. Returns 'ok' (reserved), 'locked', 'busy' (the address has MAX_WRONG tries settled
  # or in progress) or 'rate' (the account has RATE_LIMIT in this window).
  RESERVE = <<~LUA.freeze
    local field, lock = ARGV[1], ARGV[2]
    local held = redis.call('HGET', KEYS[2], field)
    if held == lock then return 'locked' end
    if held then redis.call('HDEL', KEYS[2], field) end
    if redis.call('GET', KEYS[3]) == lock then return 'locked' end
    if redis.call('HGET', KEYS[1], field .. ':fp') ~= lock then
      redis.call('HSET', KEYS[1], field .. ':fp', lock, field .. ':n', 0)
    end
    local n = tonumber(redis.call('HGET', KEYS[1], field .. ':n') or '0')
    local pending = tonumber(redis.call('GET', KEYS[4]) or '0')
    if n + pending >= tonumber(ARGV[3]) then return 'busy' end
    if tonumber(redis.call('GET', KEYS[5]) or '0') >= tonumber(ARGV[4]) then return 'rate' end
    redis.call('INCR', KEYS[4])
    redis.call('EXPIRE', KEYS[4], tonumber(ARGV[6]))
    redis.call('INCR', KEYS[5])
    redis.call('EXPIRE', KEYS[5], tonumber(ARGV[7]))
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[5]))
    return 'ok'
  LUA

  # KEYS: counts, locks, overflow lock, pending, rate, latest lock. ARGV: field, lock key, outcome ('ok', 'wrong'
  # or 'release'), MAX_WRONG, COUNT_TTL, LOCK_CAP, OVERFLOW_TTL. Returns the settled wrong count ('wrong') or 0.
  SETTLE = <<~LUA.freeze
    local field, lock, outcome = ARGV[1], ARGV[2], ARGV[3]
    if tonumber(redis.call('GET', KEYS[4]) or '0') > 0 then redis.call('DECR', KEYS[4]) end
    if outcome ~= 'wrong' then
      if tonumber(redis.call('GET', KEYS[5]) or '0') > 0 then redis.call('DECR', KEYS[5]) end
      if outcome == 'ok' then redis.call('HDEL', KEYS[1], field .. ':n', field .. ':fp') end
      return 0
    end
    if redis.call('HGET', KEYS[1], field .. ':fp') ~= lock then
      redis.call('HSET', KEYS[1], field .. ':fp', lock, field .. ':n', 0)
    end
    local n = redis.call('HINCRBY', KEYS[1], field .. ':n', 1)
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[5]))
    if n >= tonumber(ARGV[4]) then
      local cap = tonumber(ARGV[6])
      if redis.call('HEXISTS', KEYS[2], field) == 0 and redis.call('HLEN', KEYS[2]) >= cap then
        local all = redis.call('HGETALL', KEYS[2])
        for i = 1, #all, 2 do
          if all[i + 1] ~= lock then redis.call('HDEL', KEYS[2], all[i]) end
        end
      end
      if redis.call('HEXISTS', KEYS[2], field) == 1 or redis.call('HLEN', KEYS[2]) < cap then
        redis.call('HSET', KEYS[2], field, lock)
      else
        redis.call('SET', KEYS[3], lock, 'EX', tonumber(ARGV[7]))
      end
      redis.call('SET', KEYS[6], lock)
      redis.call('HDEL', KEYS[1], field .. ':fp', field .. ':n')
    end
    return n
  LUA

  def self.redis
    RedisInit.default
  end

  # Tests the password for this account from this address, counting a wrong one.
  def self.check(user, password, client_key)
    password = password.to_s
    # Valet (modeling) passwords are not counted here (follow-up in the task log).
    return Result.new(user.valid_password?(password) ? :ok : :wrong) if user.valet_mode?
    ticket = nil
    begin
      ticket = reserve(user, client_key)
    rescue Redis::BaseError => e
      return unchecked(user, password, e)
    end
    return ticket if ticket.is_a?(Result)
    ok = user.valid_password?(password)
    settle(ticket, ok ? 'ok' : 'wrong')
  end

  # The accounts sharing one email, with the password the person typed. Returns the list find_for_login keeps:
  # - the one account the password opens (nothing is counted; the caller's check then signs it in);
  # - nothing when it opens 2+ (nothing is counted: a parent with siblings on one email and one password);
  # - when it opens none, a wrong try on each account tested, then the first account that is locked or busy for
  #   this address, so the caller says so (a locked account's own right password cannot be tested, and must not
  #   read as "wrong"), or nothing.
  def self.pick_shared_email_account(users, password, client_key)
    password = password.to_s
    results = users.map do |u|
      next [u, nil, u.valid_password?(password)] if u.valet_mode?
      ticket = begin
        reserve(u, client_key)
      rescue Redis::BaseError => e
        Rails.logger.warn("PasswordAttempts: Redis unavailable, shared-email choice uncounted: #{e.class}")
        nil
      end
      next [u, ticket, nil] if ticket.is_a?(Result)
      [u, ticket, u.valid_password?(password)]
    end
    opened = results.select {|u, t, ok| ok }
    tested = results.select {|u, t, ok| t.is_a?(Ticket) }
    if opened.any?
      tested.each {|u, t, ok| settle(t, 'release') }
      return opened.length == 1 ? [opened[0][0]] : []
    end
    tested.each {|u, t, ok| settle(t, 'wrong') }
    blocked = results.find {|u, t, ok| t.is_a?(Result) }
    blocked ? [blocked[0]] : []
  end

  # Lifts every lock on the account and clears its wrong-try counts.
  def self.unlock(user)
    redis.incr(unlocks_key(user.global_id))
    redis.del(counts_key(user.global_id), locks_key(user.global_id))
  end

  # Whether any address is locked out of this account now (shown to people who supervise it).
  def self.locked?(user)
    redis.get(latest_key(user.global_id)) == lock_key(user)
  rescue Redis::BaseError
    false
  end

  # The account is gone (Flusher.flush_user_completely): drop what is kept without an expiry. Overflow locks,
  # pending tries and counts expire on their own.
  def self.forget(user_id)
    redis.del(counts_key(user_id), locks_key(user_id), latest_key(user_id), unlocks_key(user_id))
  end

  def self.reserve(user, client_key)
    gid = user.global_id
    field = address_field(client_key)
    lock = lock_key(user)
    keys = [counts_key(gid), locks_key(gid), "password_lock:#{gid}:#{field}", "password_pending:#{gid}:#{field}",
            "password_rate:#{gid}:#{Time.now.to_i / RATE_PERIOD}"]
    res = redis.eval(RESERVE, keys: keys, argv: [field, lock, MAX_WRONG, RATE_LIMIT, COUNT_TTL, PENDING_TTL, RATE_PERIOD * 2])
    case res
    when 'ok' then Ticket.new(user, field, lock, keys)
    when 'locked' then Result.new(:locked)
    else Result.new(:rate_limited)
    end
  end

  def self.settle(ticket, outcome)
    gid = ticket.user.global_id
    n = redis.eval(SETTLE, keys: ticket.keys + [latest_key(gid)],
                   argv: [ticket.field, ticket.lock_key, outcome, MAX_WRONG, COUNT_TTL, LOCK_CAP, OVERFLOW_TTL]).to_i
    return Result.new(:ok) if outcome == 'ok'
    return Result.new(:wrong) if outcome == 'release'
    n >= MAX_WRONG ? Result.new(:locked) : Result.new(:wrong, MAX_WRONG - n)
  rescue Redis::BaseError => e
    Rails.logger.warn("PasswordAttempts: try not settled for #{gid}: #{e.class}")
    Result.new(outcome == 'ok' ? :ok : :wrong)
  end

  # Redis is down: check the password as before, uncounted, like Rack::Attack (redis_proxy.rb rescues and lets
  # the request through).
  def self.unchecked(user, password, error)
    Rails.logger.warn("PasswordAttempts: Redis unavailable, password checked without counting: #{error.class}")
    Result.new(user.valid_password?(password) ? :ok : :wrong)
  end

  # The stored password hash (a new salt on every change) plus the unlock count.
  def self.lock_key(user)
    stored = (user.settings || {})['password'] || {}
    unlocks = redis.get(unlocks_key(user.global_id)).to_i
    Digest::SHA256.hexdigest(stored.slice('hash_type', 'salt', 'hashed_password').to_json)[0, 16] + ":#{unlocks}"
  end

  def self.address_field(client_key)
    OpenSSL::HMAC.hexdigest('SHA256', Rails.application.secret_key_base, "password_attempts:#{client_key}")[0, 32]
  end

  def self.counts_key(gid); "password_attempts:#{gid}"; end
  def self.locks_key(gid); "password_locks:#{gid}"; end
  def self.latest_key(gid); "password_locked:#{gid}"; end
  def self.unlocks_key(gid); "password_unlocks:#{gid}"; end
end
