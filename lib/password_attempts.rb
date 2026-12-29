# Wrong-password lockout (#1640 part 2; design in docs/task-management/2026-12-29_password-lockout-1640.md).
#
# After MAX_WRONG wrong passwords from one network address, that address cannot sign in to the account until the
# password changes or someone who supervises the account unlocks it. Other addresses are not affected. Every
# password check that has no signed-in session for the account goes through check.
#
# Redis (RedisInit.default), per account:
# - password_attempts:<user>: "<address>:n" wrong tries and "<address>:fp" the password they were made against.
#   Expires COUNT_TTL after the last wrong try.
# - password_locks:<user>: "<address>" => password fingerprint. No expiry: production Redis evicts only keys with
#   one (volatile-lru), and a lock lasts until the password changes.
# - password_locks_overflow:<user>: locks past LOCK_CAP, expiring after OVERFLOW_TTL, so one account cannot
#   grow the non-evicting hash without bound.
# - password_rate:<user>:<window>: wrong passwords in this RATE_PERIOD window, from any address. Right passwords
#   do not count, so a classroom can sign one shared account in on many devices at once (Traci, 2026-12-29).
#   It is read before the password test and written after, so requests sent at the same moment can pass it
#   together; the per-address lock still bounds them.
# The address is an HMAC, so no network address is stored. A lock counts only while its fingerprint matches the
# current password, so any password change, by any route, unlocks every address.
module PasswordAttempts
  MAX_WRONG = 4
  RATE_LIMIT = 5
  RATE_PERIOD = 3
  COUNT_TTL = 24.hours.to_i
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

  # Counts the wrong try (per address and in the account's rate window), moves the lock past the cap into the
  # overflow hash, and resets the count when it was made against an older password, in one step (a second
  # request cannot read between them).
  RECORD_WRONG = <<~LUA.freeze
    local field, fp = ARGV[1], ARGV[2]
    if redis.call('HGET', KEYS[1], field .. ':fp') ~= fp then
      redis.call('HSET', KEYS[1], field .. ':fp', fp, field .. ':n', 0)
    end
    redis.call('INCR', KEYS[4])
    redis.call('EXPIRE', KEYS[4], tonumber(ARGV[7]))
    local n = redis.call('HINCRBY', KEYS[1], field .. ':n', 1)
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[4]))
    if n >= tonumber(ARGV[3]) then
      if redis.call('HEXISTS', KEYS[2], field) == 1 or redis.call('HLEN', KEYS[2]) < tonumber(ARGV[5]) then
        redis.call('HSET', KEYS[2], field, fp)
      else
        redis.call('HSET', KEYS[3], field, fp)
        redis.call('EXPIRE', KEYS[3], tonumber(ARGV[6]))
      end
      redis.call('HDEL', KEYS[1], field .. ':fp', field .. ':n')
    end
    return n
  LUA

  def self.redis
    RedisInit.default
  end

  # record: false tests without counting a wrong try or clearing the count (find_for_login uses it to pick among
  # accounts that share an email, then counts the outcome itself).
  def self.check(user, password, client_key, record: true)
    password = password.to_s
    # Valet (modeling) passwords are not counted here (follow-up in the task log).
    return Result.new(user.valid_password?(password) ? :ok : :wrong) if user.valet_mode?
    begin
      return Result.new(:rate_limited) if over_rate?(user)
      field = address_field(client_key)
      return Result.new(:locked) if locked_for?(user, field)
    rescue Redis::BaseError => e
      return unchecked(user, password, e)
    end
    return Result.new(:ok).tap { clear_count(user, field) if record } if user.valid_password?(password)
    return Result.new(:wrong) unless record
    begin
      record_wrong(user, field)
    rescue Redis::BaseError => e
      Rails.logger.warn("PasswordAttempts: wrong try not counted for #{user.global_id}: #{e.class}")
      Result.new(:wrong)
    end
  end

  # The accounts sharing one email, with the password the person typed. Returns the list find_for_login keeps:
  # the one account the password opens; nothing when it opens 2+ (nothing is counted: a parent with siblings on
  # one email and one password); nothing when it opens none (a wrong try on each account tested); or, when every
  # account is locked or rate-limited for this address, the first, so the caller says so.
  def self.pick_shared_email_account(users, password, client_key)
    results = users.map {|u| [u, check(u, password, client_key, record: false)] }
    opened = results.select {|u, r| r.ok? }
    return [opened[0][0]] if opened.length == 1
    return [] if opened.length > 1
    tested = results.select {|u, r| r.wrong? }
    return [results[0][0]] if tested.empty?
    tested.each do |u, r|
      next if u.valet_mode?
      begin
        record_wrong(u, address_field(client_key))
      rescue Redis::BaseError => e
        Rails.logger.warn("PasswordAttempts: wrong try not counted for #{u.global_id}: #{e.class}")
      end
    end
    []
  end

  def self.unlock(user)
    redis.del(counts_key(user), locks_key(user), overflow_key(user))
  end

  # Whether any address is locked out of this account now (shown to people who supervise it).
  def self.locked?(user)
    fp = fingerprint(user)
    redis.hvals(locks_key(user)).include?(fp) || redis.hvals(overflow_key(user)).include?(fp)
  rescue Redis::BaseError
    false
  end

  def self.over_rate?(user)
    redis.get(rate_key(user)).to_i >= RATE_LIMIT
  end

  def self.locked_for?(user, field)
    fp = fingerprint(user)
    [locks_key(user), overflow_key(user)].any? do |key|
      held = redis.hget(key, field)
      # A lock made against an older password no longer counts; drop it.
      redis.hdel(key, field) if held && held != fp
      held == fp
    end
  end

  def self.record_wrong(user, field)
    n = redis.eval(RECORD_WRONG, keys: [counts_key(user), locks_key(user), overflow_key(user), rate_key(user)],
                   argv: [field, fingerprint(user), MAX_WRONG, COUNT_TTL, LOCK_CAP, OVERFLOW_TTL, RATE_PERIOD * 2]).to_i
    n >= MAX_WRONG ? Result.new(:locked) : Result.new(:wrong, MAX_WRONG - n)
  end

  def self.clear_count(user, field)
    redis.hdel(counts_key(user), "#{field}:fp", "#{field}:n")
  rescue Redis::BaseError => e
    Rails.logger.warn("PasswordAttempts: count not cleared for #{user.global_id}: #{e.class}")
  end

  # Redis is down: check the password as before, uncounted, like Rack::Attack (redis_proxy.rb rescues and lets
  # the request through).
  def self.unchecked(user, password, error)
    Rails.logger.warn("PasswordAttempts: Redis unavailable, password checked without counting: #{error.class}")
    Result.new(user.valid_password?(password) ? :ok : :wrong)
  end

  def self.fingerprint(user)
    stored = (user.settings || {})['password'] || {}
    Digest::SHA256.hexdigest(stored.slice('hash_type', 'salt', 'hashed_password').to_json)[0, 16]
  end

  def self.address_field(client_key)
    OpenSSL::HMAC.hexdigest('SHA256', Rails.application.secret_key_base, "password_attempts:#{client_key}")[0, 32]
  end

  def self.counts_key(user); "password_attempts:#{user.global_id}"; end
  def self.locks_key(user); "password_locks:#{user.global_id}"; end
  def self.overflow_key(user); "password_locks_overflow:#{user.global_id}"; end
  def self.rate_key(user); "password_rate:#{user.global_id}:#{Time.now.to_i / RATE_PERIOD}"; end
end
