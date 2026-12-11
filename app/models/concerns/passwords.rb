module Passwords
  extend ActiveSupport::Concern

  # NIST SP 800-63B minimum. Enforced on user-supplied writes (process_params,
  # valet enable, eval-reset password). generate_password itself does NOT
  # reject short strings: it is also the login rehash path, and existing
  # accounts may still have 6-character passwords (LL-5617f4e17d).
  MIN_PASSWORD_LENGTH = 8
  HASHED_PASSWORD = /\Ahashed\?:\#/.freeze

  # Environment labels where admin 2FA is optional. Production, dev and staging all run
  # RAILS_ENV=production; SENTRY_ENVIRONMENT tells them apart (.github/workflows/deploy-cloudrun.yml
  # requires it for the web service, worker pool and scheduler). A missing label counts as production.
  ADMIN_2FA_OPTIONAL_ENVIRONMENTS = %w[dev staging].freeze

  # Whether accounts that pass User#admin? must use 2FA (state_2fa).
  def self.mandatory_admin_2fa_environment?
    Rails.env.production? && !ADMIN_2FA_OPTIONAL_ENVIRONMENTS.include?(ENV['SENTRY_ENVIRONMENT'])
  end

  def password_meets_minimum?(password)
    return true if password.blank?
    # Client-supplied prehashes cannot prove the original password met
    # MIN_PASSWORD_LENGTH (SHA-512 hex is always long). Login rehash does
    # not use this method (valid_password? -> generate_password).
    return false if password.to_s.match?(HASHED_PASSWORD)
    password.to_s.length >= MIN_PASSWORD_LENGTH
  end
  
  def generate_password_reset
    clean_password_resets
    if self.settings['password_resets'].length > 5
      Rails.logger.warn("Throttled password reset for user #{self.global_id}, too many attempts")
      return false 
    end
    self.settings['password_resets'] << {
      'timestamp' => Time.now.to_i,
      'code' => GoSecure.nonce('password_reset_code')
    }
    self.save
  end
  
  def password_reset_code
    clean_password_resets
    reset = self.settings['password_resets'][-1]
    reset && reset['code']
  end
  
  def reset_token_for_code(code)
    clean_password_resets
    reset = self.settings['password_resets'].detect{|r| r['code'] == code }
    return nil unless reset
    
    reset['token'] = GoSecure.nonce('password_reset_token')
    self.save
    reset['token']
  end
  
  def valid_reset_token?(token)
    clean_password_resets
    !!self.settings['password_resets'].detect{|r| r['token'] == token }
  end
  
  def used_reset_token!(token)
    clean_password_resets
    self.settings['password_resets'] = self.settings['password_resets'].select{|r| r['token'] != token }
    self.save
  end
  
  def clean_password_resets
    self.settings ||= {}
    now = Time.now.to_i
    self.settings['password_resets'] ||= []
    self.settings['password_resets'].select!{|r| r['timestamp'] > now - (60 * 60 * 3) }
  end
  
  def assert_2fa!(temp=false)
    if temp
      self.settings['tmp_2fa'] = {
        'secret' => self.random_2fa,
        'expires' => 6.hours.from_now.to_i
      }
    else
      self.settings['2fa'] = {
        'secret' => self.random_2fa
      }
      self.settings.delete('tmp_2fa')
    end
    self.save!
    refresh_device_sign_ins! unless temp
    true
  end

  # Called when the account starts requiring 2FA. Revokes the tokens of every device that has never
  # entered a code (Device#predates_2fa?), and drops the cached token checks of the others so each is
  # checked again on its next request. `keep` is the device the code was just entered on.
  def refresh_device_sign_ins!(keep: nil)
    return unless self.id
    Device.where(user_id: self.id).find_each do |device|
      next if keep && device.id == keep.id
      if device.predates_2fa?
        device.revoke_all_tokens!
      else
        device.invalidate_cached_keys
      end
    end
  end

  def random_2fa
    ROTP::Base32.random
  end

  def state_2fa
    state = {}
    state[:required] = !!self.settings['2fa']
    if ((self.settings['tmp_2fa'] || {})['expires'] || 0) < Time.now.to_i
      if self.settings['tmp_2fa']
        self.settings.delete('tmp_2fa')
        self.save
      end
    end
    if Passwords.mandatory_admin_2fa_environment? && self.admin?
      state[:required] = true
      state[:mandatory] = true
      self.assert_2fa! if !self.settings['2fa'] && !self.settings['tmp_2fa']
    end
    if state[:required]
      state[:verified] = !!(self.settings['2fa'] || {})['last_otp']
    end
    state
  end

  def uri_2fa
    secret = ((self.settings || {})['tmp_2fa'] || {})['secret']
    secret ||= ((self.settings || {})['2fa'] || {})['secret']
    return nil unless secret
    totp = ROTP::TOTP.new(secret, issuer: "LingoLinq")  
    totp.provisioning_uri(self.user_name).sub(/\?/, ':?')
  end

  def valid_2fa?(code)
    valid_type = nil
    secret = ((self.settings || {})['2fa'] || {})['secret']
    tmp_secret = ((self.settings || {})['tmp_2fa'] || {})['secret']
    return false unless secret || tmp_secret
    ts = nil
    if secret
      totp = ROTP::TOTP.new(secret, issuer: "LingoLinq")  
      now = Time.now.to_i
      totp.at(now)
      ts = totp.verify(code, drift_behind: 15)
      valid_type = :default if ts
    end
    if tmp_secret && !ts
      totp = ROTP::TOTP.new(tmp_secret, issuer: "LingoLinq")  
      now = Time.now.to_i
      totp.at(now)
      ts = totp.verify(code, drift_behind: 15)
      valid_type = :temp if ts
    end
    last_otp = ((self.settings || {})['2fa'] || {})['last_otp'] || 0
    if ts && valid_type == :temp
      self.settings.delete('tmp_2fa')
      self.settings['2fa'] = {
        'secret' => tmp_secret,
        'last_otp' => ts
      }
      self.save ? ts : false
    elsif ts && ts > last_otp
      self.settings.delete('tmp_2fa')
      self.settings['2fa']['last_otp'] = ts
      self.save
      ts
    else
      false
    end
  end

  def valet_mode?
    !!@valet_mode
  end

  def valet_allowed?
    # If the valet password has been triggered and not re-activated
    # more than 24 hours ago, then its use is not allowed. When
    # the valet password has been triggered and the regular password
    # is subsequently used, the valet password should be de-activated.
    return false if !self.settings || self.settings['valet_password_disabled']
    return false if (self.settings['valet_password_at'] && self.settings['valet_password_at'] < 24.hours.ago.to_i) && !self.settings['valet_prevent_disable']
    return false unless self.settings['valet_password']
    return true
  end

  def valet_temp_password(nonce)
    return nil unless self.settings && self.settings['valet_password']
    sig = self.settings['valet_password']['hashed_password']
    "#{nonce}?:##{GoSecure.sha512(sig, nonce)[0, 30]}"
  end

  def set_valet_password(password)
    hashed_password = password
    if self.settings && self.settings['valet_password'] && self.settings['valet_password']['pre_hash_algorithm']
      hashed_password = pre_hashed_password(password)
    end
    password_enabled = false
    no_prior_password = self.settings['valet_password'] == nil
    if self.valet_allowed? && self.settings['valet_password'] && GoSecure.matches_password?(hashed_password, self.settings['valet_password'])
      # Setting to the same password as already in-place, don't need to re-generate
      password_enabled = true
    elsif password == false
      self.settings.delete('valet_password')
    elsif password.blank? && self.settings['valet_password']
      # Blank password with one ALREADY in place is a no-op re-save, not a new
      # enable. The client never echoes the valet secret back, so every ordinary
      # profile save (including the PUT /users/self the app issues on login)
      # arrives here with valet_login=true and valet_password=null. Falling
      # through to the branch below silently ROTATED the user's valet password
      # on every save — anyone holding the old one was locked out with no notice.
      password_enabled = true
    else
      password = GoSecure.nonce('valet_temporary_password')[0, 10] if password.blank?
      password_enabled = true
      if password
        generate_valet_password(password)
      end
    end
    if password_enabled
      # NOTE: deliberately does NOT call assert_valet_mode!. Configuring a valet
      # password is not the same as authenticating AS the valet — that is set by
      # the token/device path (device.rb) and by `model@…` logins
      # (user.rb#find_for_login). Asserting it here put the CURRENT request into
      # valet mode, and every supervisor permission rule is guarded by
      # `&& !user.valet_mode?`, so the rest of the request computed the caller as
      # having no `model`/`supervise` rights over their own supervisees. Worse,
      # `permissions_for` then cached that under a key built only from
      # user.cache_key (id + updated_at) with no valet marker, so the wrong answer
      # was served to ordinary, non-valet requests for the next 30 minutes —
      # the supervisor was locked out of their own communicators' logs and boards.
      # The specs for this method assert valet mode themselves when they need it.
      # Notify the user that the valet login has been enabled or re-enabled
      self.settings['valet_password_disabled_since'] = [self.settings['valet_password_disabled'], self.settings['valet_password_at'], 0].compact.max
      UserMailer.schedule_delivery(:valet_password_enabled, self.global_id) if self.settings['valet_password_disabled'] || self.settings['valet_password_at'] || no_prior_password
    end
    self.settings.delete('valet_password_at')
    self.settings.delete('valet_password_disabled')
  end
  
  def valet_password_used!
    # Record the valet password as having been triggered.
    do_notify = !self.settings['valet_password_at'] || self.settings['valet_password_at'] < 30.minutes.ago.to_i
    self.settings['valet_password_at'] = nil if (self.settings['valet_prevent_disable'] && self.settings['valet_password_at']  && self.settings['valet_password_at'] < 30.minutes.ago.to_i)
    self.settings['valet_password_at'] ||= Time.now.to_i
    self.save!
    # Notify user that the valet password was used
    UserMailer.schedule_delivery(:valet_password_used, self.global_id) if do_notify
  end

  def password_used!
    # If the valet password has been triggered, mark it as
    # disabled until the user re-activates it. Also clear
    # the record of the valet password being triggered.
    if self.settings['valet_password_at'] && !self.valet_mode? && !self.settings['valet_prevent_disable']
      self.settings.delete('valet_password_at')
      self.settings['valet_password_disabled'] = Time.now.to_i
      self.save!
    else
      true
    end
  end

  def assert_valet_mode!(mode=true)
    @valet_mode = mode
  end

  def valid_password?(guess)
    self.settings ||= {}
    guess ||= ''
    res = false
    if self.valet_mode?
      # Covers accounts that turned valet on before becoming an admin or manager.
      return false if self.valet_blocked_for_role?
      hashed_guess = guess
      if self.settings['valet_password'] && self.settings['valet_password']['pre_hash_algorithm'] && !guess.match(/^hashed\?:\#/)
        hashed_guess = pre_hashed_password(hashed_guess)
      end
      res = self.valet_allowed? && GoSecure.matches_password?(hashed_guess, self.settings['valet_password'])
      if res && !hashed_guess.match(/^hashed\?:\#/)
        hashed = pre_hashed_password(hashed_guess)
        self.generate_valet_password(hashed)
        self.save
      elsif res && GoSecure.outdated_password?(self.settings['valet_password'])
        self.generate_valet_password(hashed_guess)
        self.save
      elsif guess.match(/\?:\#/)
        nonce, hash = guess.split(/\?:\#/, 2)
        res = true if guess == self.valet_temp_password(nonce)
      end
      self.valet_password_used! if res
    else
      if self.settings['password'] && self.settings['password']['pre_hash_algorithm'] && !guess.match(/^hashed\?:\#/)
        guess = pre_hashed_password(guess)
      end
        res = GoSecure.matches_password?(guess, self.settings['password'])
      if res && self.schedule_deletion_at
        # prevent auto-deletion whenever a user logs in
        self.schedule_deletion_at = nil
        self.save
      end
      if res && !guess.match(/^hashed\?:\#/)
        hashed = pre_hashed_password(guess)
        self.generate_password(hashed)
        self.save
      elsif res && GoSecure.outdated_password?(self.settings['password'])
        self.generate_password(guess)
        self.save
      end
    end
    res
  end

  def pre_hashed_password(str)
    ['hashed', 'sha512', Digest::SHA512.hexdigest("cdpassword:#{str}:digested")].join("?:#")
  end

  def generate_valet_password(password)
    password = pre_hashed_password(password) if !password.match(/^hashed\?:\#/)
    self.settings ||= {}
    self.settings['valet_password'] = GoSecure.generate_password(password)
    self.settings['valet_password']['pre_hash_algorithm'] = 'sha512'
  end

  def generate_password(password)
    password = pre_hashed_password(password) if !password.match(/^hashed\?:\#/)
    self.settings ||= {}
    self.settings['password'] = GoSecure.generate_password(password)
    self.settings['password']['pre_hash_algorithm'] = 'sha512'
  end

  # Ends every sign-in on this account except `token` on `device`. A device row can hold several
  # sign-ins (SSO logins share one), so the others on `device` end too. Integrations are left alone;
  # they are removed where they are managed. One failure does not stop the rest.
  def sign_out_other_devices!(device, token)
    res = {signed_out: 0, failed: 0}
    Device.where(user_id: self.id, user_integration_id: nil).where.not(id: device.id).find_each do |other|
      next if (other.settings['keys'] || []).empty?
      begin
        other.revoke_all_tokens!
        res[:signed_out] += 1
      rescue => e
        res[:failed] += 1
        Rails.logger.error("sign_out_other_devices!: device #{other.global_id} failed: #{e.class}")
      end
    end
    tokens = (device.settings['keys'] || []).map{|key| key['value'] }.compact
    begin
      (tokens - [token]).each{|other| device.revoke_token!(other) } if tokens.include?(token)
    rescue => e
      res[:failed] += 1
      Rails.logger.error("sign_out_other_devices!: device #{device.global_id} failed: #{e.class}")
    end
    # Signing out a device saves its row; this keeps the one in use the most recent
    device.touch
    res
  end
end
