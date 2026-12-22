class Device < ApplicationRecord
  include GlobalId
  include SecureSerialize
  secure_serialize :settings
  belongs_to :user
  belongs_to :developer_key, optional: true   # developer_key_id 0 used for system/browser devices
  belongs_to :user_integration, optional: true
  before_save :generate_defaults
  after_save :update_user_device_name
  after_destroy :invalidate_cached_keys

  VALID_API_SCOPES = {
    'read_profile' => "access basic profile information",
    'basic_supervision' => "supervise communicators"
  }

  def generate_defaults
    self.settings ||= {}
    self.settings['name'] ||= 'Web browser for Desktop' if self.default_device?
    self.settings['name'] ||= (self.device_key || 'default').to_s.split(/\s/, 2)[1] if self.system_generated?
    true
  end

  def token_timeout
    long_token = self.settings['long_token'] == nil ? true : self.settings['long_token']
    # force a logout for tokens that have been used for an extended period of time
    if self.settings['temporary_device'] || self.settings['auth_device']
      30.minutes.to_i
    elsif self.settings['valet'] && !self.settings['valet_long_term']
      24.hours.to_i
    elsif self.token_type == :integration || self.token_type == :app || self.token_type == :unknown
      if long_token
        5.years.to_i
      else
        28.days.to_i
      end
    else
      # browser tokens can last 6 months max before needing a re-login
      if long_token
        6.months.to_i
      else
        28.days.to_i
      end
    end
  end

  def token_type
    if self.user_integration_id
      :integration
    elsif !self.developer_key_id || self.developer_key_id == 0
      if self.settings && self.settings['browser']
        :browser
      elsif self.settings && self.settings['app']
        :app
      else
        :unknown
      end
    else
      :integration
    end
  end
  
  def system_generated?
    self.developer_key_id == 0
  end
  
  def default_device?
    self.device_key == 'default' && self.system_generated?
  end
  
  # Removed from the user's device list. One that holds a sign-in is not hidden, so
  # signing in again on a removed device brings it back where it can be removed again.
  def hidden?
    !!self.settings['hidden'] && (self.settings['keys'] || []).empty?
  end
  
  def disabled?
    !!(self.settings && self.settings['disabled'])
  end
  
  def anonymized_identifier
    self.settings ||= {}
    if !self.settings['anonymized_identifier']
      self.settings['anonymized_identifier'] = GoSecure.nonce('device_pseudonymization')
      self.save
    end
    GoSecure.lite_hmac("#{self.global_id}:#{self.created_at.iso8601}", self.settings['anonymized_identifier'], 1)
  end

  def missing_2fa?
    if self.settings && self.settings['2fa'] && self.settings['2fa']['pending']
      # Double-check that the user still requires 2FA. If mandatory
      # enforcement was disabled (pre-MVP), clear the stale pending
      # flag so the device is not stuck with ['none'] scopes.
      if self.user && !self.user.state_2fa[:required]
        self.settings.delete('2fa')
        self.invalidate_cached_keys
        self.save if self.persisted?
        return false
      end
      return true
    end
    false
  end

  # A sign-in made before its account started requiring 2FA: the account requires a code, but this
  # device is neither waiting for one (generate_token! sets 'pending') nor has entered one
  # (confirm_2fa! sets 'last_otp'). A failed attempt leaves only 'fails', which does not count.
  # Device.check_token signs these out so the next sign-in asks for a code. Modeling (valet)
  # sign-ins are never asked for one.
  def predates_2fa?
    settings = self.settings || {}
    two_factor = settings['2fa'] || {}
    return false if settings['valet'] || two_factor['pending'] || two_factor['last_otp']
    !!(self.user && self.user.state_2fa[:required])
  end

  # Revokes every token this device holds (revoke_token!), so none of them can be used again.
  def revoke_all_tokens!
    (self.settings['keys'] || []).map { |key| key['value'] }.compact.each { |token| revoke_token!(token) }
  end

  def confirm_2fa!(code, manually_approve=false)
    ts = Time.now.to_i if code == :approve && manually_approve
    ts ||= self.user && self.user.valid_2fa?(code)
    recent_fails = ((self.settings['2fa'] || {})['fails'] || []).select{|s| s > 10.minutes.ago.to_i }
    if recent_fails.length > 10
      self.settings['2fa'] ||= {}
      self.settings['2fa']['cooldown'] = 10.minutes.from_now.to_i
      self.save
    elsif ts
      self.settings['2fa'] ||= {}
      self.settings['2fa']['last_otp'] = ts

      self.invalidate_cached_keys
      self.settings['2fa'].delete('pending')
      self.settings['2fa'].delete('cooldown')
      self.settings['2fa'].delete('fails')
      self.save
      # Confirming a temporary secret can be what turns the account's 2FA on.
      self.user.refresh_device_sign_ins!(keep: self) if self.user
      return true
    else
      self.settings['2fa'] ||= {}
      self.settings['2fa']['fails'] ||= []
      self.settings['2fa']['fails'] << Time.now.to_i
      self.save
    end    
    false
  end

  def permission_scopes
    if disabled? || missing_2fa?
      ['none']
    elsif self.user_integration_id
      (self.settings && self.settings['permission_scopes']) || []
    elsif self.developer_key_id && self.developer_key_id != 0
      (self.settings && self.settings['permission_scopes']) || []
    elsif self.settings && self.settings['valet']
      ['full', 'modeling']
    else
      ['full']
    end
  end
  
  def last_used_at
    uses = (self.settings['keys'] || []).map{|k| k['last_timestamp'] }.sort
    time = uses.length > 0 && Time.at(uses.last) rescue nil
    time ||= self.created_at
  end
  
  def update_user_device_name
    # if the device_name changed the it'll need to be updated on the user record
  end

  def new_access_token
    key = "#{self.global_id}~#{Digest::SHA512.hexdigest(Time.now.to_i.to_s + rand(99999).to_s + self.global_id)}"  
  end
  
  def generate_token!(long_token=nil)
    raise "device must already be saved" unless self.id
    clean_old_keys
    if self.token_type == :app
      # app installations can only have one access token at a time, there will be
      # no risk of concurrency from different sources
      # also, app tokens need long_token to be manually set
      self.settings['keys'] = []
    elsif self.token_type == :integration
      # integrations always use long tokens
      long_token = true
    elsif self.token_type == :browser
      # browser sessions have the same confirmation step now
      long_token = true if self.settings['long_token']
#      long_token = !!long_token
#      self.settings['long_token_set'] = true
    end
    # If the user requires 2fa then check if this device needs re-approval
    if self.user && self.user.state_2fa[:required]
      if self.settings['long_token'] && self.settings['2fa'] && (self.settings['2fa']['last_otp'] || 0) > 30.days.ago.to_i
        # 2fa token is acceptable for 30 days
      elsif self.settings['valet']
        # valet logins don't require 2fa
      else
        self.settings['2fa'] ||= {}
        self.settings['2fa']['pending'] = true
      end
    else
      self.settings.delete('2fa')
    end

    self.settings['long_token'] = long_token if long_token != nil
    key = new_access_token
    touch_user_activity
  
    # Keep track of which devices were used most recently/frequently to help
    # display most-relevant ones in the UI under "user devices".
    self.settings['token_history'] ||= []
    self.settings['token_history'] << Time.now.to_i
    self.settings['token_history'] = self.settings['token_history'].last(10)
    key = {
      'value' => key,
      'timestamp' => Time.now.to_i,
      'last_timestamp' => Time.now.to_i,
      'refresh' => GoSecure.nonce('device_refresh_token')
    }
    manual_token = nil
    if self.token_type == :browser && !long_token && self.user
      # lookup the managing org(s) and if it has a manual timeout
      # set then use the shortest one
      manual_timeout = Organization.attached_orgs(self.user).map{|o| o['login_timeout'] }.compact.max
      key['timeout'] = manual_timeout.minutes.to_i if manual_timeout
    end
    # Append new key. Rails 7 + SecureSerialize: in-place mutation and setter assignment
    # can fail to persist. Bypass by writing encrypted settings directly.
    self.settings['keys'] ||= []
    self.settings['keys'] << key
    encrypted = GoSecure::SecureJson.dump(self.settings)
    self.update_column(:settings, encrypted)
  end
  
  def logout!
    old_keys = self.settings['keys'] || []
    self.settings['keys'] = []
    self.save
    old_keys.each { |key| RedisInit.permissions.del("user_token/#{key['value']}") }
  end

  # Ends one session. A row can hold several (SSO logins share one), so the others are left alone.
  # The marker comes first and check_token reads it first, so a request already in flight cannot
  # bring the token back by caching it again or saving the row's old keys.
  def revoke_token!(token)
    marked = Permissions.setex(RedisInit.permissions, "revoked_token/#{token}", [self.token_timeout, 13.hours.to_i].max, 'true')
    Rails.logger.warn("revoke_token!: no marker written for device #{self.global_id}") unless marked
    self.with_lock do
      self.settings['keys'] = (self.settings['keys'] || []).reject { |key| key['value'] == token }
      self.save
    end
    RedisInit.permissions.del("user_token/#{token}")
  end
  
  def unique_device_key
    raise "must be saved first" unless self.global_id
    # Treat nil as 0 for legacy devices (e.g. from seeds) that were created without developer_key_id
    return (device_key || 'default') if self.developer_key_id.nil? || self.system_generated?
    "#{self.device_key}_#{self.developer_key_id}"
  end
  
  def inactivity_timeout
    if self.token_type == :integration
      # integration tokens must be refreshed every 24 hours
      24.hours.to_i
    elsif self.settings['valet'] && !self.settings['valet_long_term']
      20.hours.to_i
    elsif self.settings && self.settings['long_token']
      if self.token_type == :app
        # app tokens can go a long time between uses if on a trusted device
        14.months.to_i
      elsif self.token_type == :browser
        # browser tokens can go for a little while between uses if on a trusted device
        28.days.to_i
      else
        14.days.to_i
      end
    else
      # if not on a trusted device, inactivity timeout is very short
      12.hours.to_i
    end
  end

  def invalidate_cached_keys
    self.settings ||= {}
    (self.settings['keys'] || []).each do |key|
      token = key['value']
      RedisInit.permissions.del("user_token/#{token}")
    end
    true
  end
  
  def invalidate_keys!
    self.invalidate_cached_keys
    self.settings['keys'] = []
    self.save
  end
  
  def clean_old_keys
    self.settings ||= {}
    self.settings['app'] = true if self.token_type == :unknown && self.settings['name'] && self.settings['name'].match(/App/)
    # apps should set the long token setting not long after being created
    self.settings['long_token'] = (self.created_at < FeatureFlags::FEATURE_DATES['token_refresh'] ? true : false) if self.token_type == :app && self.settings['long_token'] == nil && self.created_at < 12.hours.ago
    keys = self.settings['keys'] || []
    @expired_keys ||= {}
    @refreshable_keys ||= {}
    new_keys = []
    # A key issued before the person answered "Trust this Device" carries the organization's idle timeout
    # (generate_token!). Once the person trusts the device themselves, its own idle limit applies to those keys too,
    # as it does to every key issued afterwards; a shared or valet device keeps the organization's timeout on these
    # keys, and so does a device trusted without the person's own counted answer (User#process_params; since
    # 2026-11-13 a supervisor's or an operator's save cannot change long_token at all). New keys on a row with
    # long_token set get no organization timeout (generate_token!).
    # Why: an AAC device is the person's voice, and the standard is working AAC "at all times" (NJC Communication Bill
    # of Rights; ASHA). Reasoning and sources: PR #1268 and docs/task-management/2026-11-10_offline-followup-proposals.md section 26.
    trusted_browser = self.token_type == :browser && self.settings['long_token'] == true && self.settings['long_token_owner_choice'] == true && !self.settings['valet']
    keys.each do |k|
      # tokens that haven't been inactive for too long, 
      # AND tokens that were created too long ago (or were
      # scheduled for expiry due to refresh request)
      idle_limit = (trusted_browser ? nil : k['timeout']) || self.inactivity_timeout
      inactive_too_long = self.token_type != :integration && k['last_timestamp'] <= Time.now.to_i - idle_limit
      needs_refresh = self.token_type == :integration && (Time.now.to_i - (k['timestamp'] || k['last_timestamp']) > (k['timeout'] || self.inactivity_timeout))
      created_too_long_ago = (Time.now.to_i - (k['timestamp'] || k['last_timestamp']) > self.token_timeout) || (k['expire_at'] && k['expire_at'] < Time.now.to_i)
      if created_too_long_ago
        # force token removal after a certain duration
        @expired_keys[k['value']] = true
        RedisInit.permissions.del("user_token/#{k['value']}")
      elsif !inactive_too_long && !needs_refresh
        new_keys << k
      elsif k['refresh']
        # mark unused tokens as needing a refresh
        @refreshable_keys[k['value']] = true
        RedisInit.permissions.del("user_token/#{k['value']}") unless k['needs_refresh']
        k['needs_refresh'] = true
        new_keys << k
      else
        @expired_keys[k['value']] = true
        RedisInit.permissions.del("user_token/#{k['value']}")
      end
    end
    self.settings['keys'] = new_keys
  end

  def self.check_token(token, app_version)
    # Skip device lookup if you already have the necessary information cached
    user = nil
    device_id = nil
    scopes = nil
    valet = nil
    valet_mode = false
    if RedisInit.permissions.exists?("revoked_token/#{token}")
      return {error: "Invalid token", skip_on_token_check: true, invalid_token: true}
    end
    cached = RedisInit.permissions.get("user_token/#{token}")
    res = {}
    if cached
      user_id, device_id, scopes_string, valet_mode = cached.split(/::/)
      valet_mode = (valet_mode == 'true')
      scopes = PermissionScopesNormalize.for_api((scopes_string || '').split(','))
      res[:cached] = true
    else
      id = token.split(/~/)[0]
      device = Device.find_by_global_id(id)
      user_id = device && device.related_global_id(device.user_id)
      device_id = device && device.global_id
      # Debug: log why token validation fails (helps diagnose post-login "Invalid token")
      # STDERR puts visible in Foreman output even when Rails log level filters other messages
      if !device
        msg = "Device.check_token: device not found for id=#{id.inspect}, token_prefix=#{token[0..20]}..."
        Rails.logger.warn(msg)
        STDERR.puts "[AUTH-DEBUG] #{msg}"
      elsif !device.valid_token?(token, app_version)
        keys_count = (device.settings && device.settings['keys']) ? device.settings['keys'].length : 0
        token_in_keys = !!(device.settings && device.settings['keys'] && device.settings['keys'].any? { |k| k['value'] == token })
        msg = "Device.check_token: valid_token?=false for device #{device.global_id}, keys_count=#{keys_count}, token_in_keys=#{token_in_keys}"
        Rails.logger.warn(msg)
        STDERR.puts "[AUTH-DEBUG] #{msg}"
      end
      if !device || !device.valid_token?(token, app_version)
        expired = device && (device.instance_variable_get('@expired_keys') || {})[token]
        needs_refresh = device && (device.instance_variable_get('@refreshable_keys') || {})[token]
        res[:error] = "Invalid token"
        res[:error] = "Expired token" if expired
        res[:error] = "Token needs refresh" if needs_refresh
        if !expired && !needs_refresh
          device_id = nil
          user_id = nil
        end
        res[:error] = "Disabled token" if device && device.disabled?
        res[:skip_on_token_check] = true
        res[:can_refresh] = true if needs_refresh && device && !device.disabled?
        res[:invalid_token] = true
      elsif device.predates_2fa?
        device.revoke_token!(token)
        res[:error] = "Invalid token"
        res[:skip_on_token_check] = true
        res[:invalid_token] = true
        device_id = nil
        user_id = nil
      end
      valet_mode = true if device && device.settings['valet']
      scopes = PermissionScopesNormalize.for_api(device && device.permission_scopes)
    end
    if user_id
      users_lookup = User
      if defined?(Octopus)
        conn = (Octopus.config[Rails.env] || {}).keys.sample
        users_lookup = users_lookup.using(conn) if conn
      end
      # Check for bad connection as caused by Octopus failing to reconnect
      begin
        user = users_lookup.find_by_global_id(user_id)
      rescue ActiveRecord::StatementInvalid => e
        # if defined?(Octopus) && e.message.include?("PG::ConnectionBad")
          ActiveRecord::Base.connection.verify!
          user = User.find_by_global_id(user_id)
        # end
      end
      if defined?(Octopus)
        user ||= User.using(:master).find_by_global_id(user_id)
      end
      if user && device_id
        user.permission_scopes = scopes

        store = [user_id, device_id, PermissionScopesNormalize.for_api(scopes).join(','), valet_mode].join("::")
        if res[:cached] && !res[:error]
          # EXPIRE, not SETEX: it keeps an active session going but cannot recreate a deleted entry
          RedisInit.permissions.expire("user_token/#{token}", 12.hours.to_i)
        elsif !res[:cached] && !res[:error]
          Permissions.setex(RedisInit.permissions, "user_token/#{token}", 12.hours.to_i, store)
        end
        res[:user] = user
        user.assert_valet_mode! if valet_mode
        res[:device_id] = device_id
      elsif user_id
        res[:error] = "Missing user"
      end
    end
    res
  end
  
  def valid_token?(token, app_version=nil)
    clean_old_keys
    return false if self.disabled?
    keys = (self.settings && self.settings['keys']) || []
    key = keys.detect{|k| k['value'] == token }
    do_save = false
    if key && key['last_timestamp'] < 15.minutes.ago.to_i && !key['needs_refresh']
      self.settings['keys'].each_with_index do |key, idx|
        if key['value'] == token
          key['last_timestamp'] = Time.now.to_i
          self.settings['keys'][idx] = key
          do_save = true
        end
      end
      touch_user_activity
    end
    if app_version && self.settings['app_version'] != app_version
      self.settings['app_version'] = app_version
      self.settings['app_versions'] ||= []
      self.settings['app_versions'] << [app_version, Time.now.to_i]
      self.settings['app_versions'] = self.settings['app_versions'].uniq(&:first)
      do_save = true
    end
    self.save if do_save
    !!(key && !key['needs_refresh'])
  end

  # Marks the device's user active (updated_at), at most once a day, when a token is issued
  # (any sign-in: password, SSO, native long token, integration refresh) or used after 15 idle
  # minutes. updated_at is the inactivity sweep's activity clock: use after the sweep scheduled a
  # deletion cancels it (User.scheduled_deletion_proceeds?).
  def touch_user_activity
    User.where(['id = ? and updated_at < ?', self.user_id, 24.hours.ago]).update_all(updated_at: Time.now)
  end
  
  def tokens
    clean_old_keys
    if self.settings['keys'].empty? && self.id
      self.generate_token!
    end
    [(self.settings['keys'][-1] || {})['value'], (self.settings['keys'][-1] || {})['refresh']]
  end

  def self.with_expired_system_version(system_type, system_version)
    bads = []
    Device.where(['updated_at > ?', 6.months.ago]).find_in_batches(batch_size: 100) do |batch|
      batch.each do |device|
        if (device.settings['system'] || '').downcase == system_type.downcase && devices.settings['system_version']
          system_points = system_version.split(/\./).map{|i| i.to_i }
          device_points = device.settings['system_version'].split(/\./).map{|i| i.to_i }
          too_low = false
          if device_points[0] && system_points[0] && device_points[0] < system_points[0]
            too_low = true
          elsif device_points[0] == system_points[0]
            if device_points[1] && system_points[1] && device_points[1] < system_points[1]
              too_low = true
            end
          end
          bads << device if too_low
        end
      end
    end
    bads
  end

  def generate_from_refresh_token!(access_token, refresh_token)
    return [nil, nil] unless self.token_type == :integration
    # keep the old key around, but mark it as about to expire,
    # generate a new key with the old refresh_token and expiration
    clean_old_keys
    new_key = nil
    new_refresh = nil
    do_save = false
    self.settings['keys'].each_with_index do |key, idx|
      if access_token && key['value'] == access_token && refresh_token && key['refresh'] == refresh_token
        # give a concurrency window before expiring the access/refresh pair
        self.settings['keys'][idx]['expire_at'] = 5.minutes.from_now.to_i
        self.generate_token!
        self.settings['keys'][-1]['refresh'] = refresh_token
        self.settings['keys'][-1]['timestamp'] = key['timestamp']
        do_save = true
        new_key, new_refresh = self.tokens
      end
    end
    self.save if do_save
    [new_key, new_refresh]
  end
end
