require 'rack/attack'

module Throttling
  NORMAL_CUTOFF = 150
  # Relax limits in development to avoid 429 during login testing; test env keeps strict limits for specs.
  # Every request also counts toward NORMAL_CUTOFF, so in development sign-ins are capped at 150 per window.
  # TOKEN_CUTOFF is 50 so a school behind one address can sign in together (Traci, 2026-12-28, #1640).
  TOKEN_CUTOFF = Rails.env.development? ? 200 : 50
  PROTECTED_CUTOFF = Rails.env.development? ? 100 : 10

  # Paths that get the stricter PROTECTED_CUTOFF rate limit. Each entry is an
  # unanchored regex fragment matched against req.path, so 'api/v1/messages'
  # also covers '/api/v1/messages/...'. Exposed as a module constant (instead of
  # a local in the Application body) so the path classification is unit-testable
  # without booting Rack::Attack; the Application body builds the same regex from
  # this list, so runtime behavior is unchanged.
  PROTECTED_PATHS = [
    'oauth2/token', '^/token', 'api/v1/forgot_password', 'api/v1/gifts/code_check',
    'api/v1/boards/imports', 'api/v1/boards/.+/download', 'api/v1/boards/.+/rename',
    'api/v1/users/[^/]+/replace_board', 'api/v1/users/[^/]+/rename', 'auth/lookup', 'saml/tmp_token',
    'api/v1/purchase_gift', 'api/v1/messages', 'api/v1/beta_feedback_recordings', 'api/v1/logs/code_check',
    # Supervisor/parent consent decisions: brute-forceable consent-token and
    # approval endpoints (LL-ca38d4d99e). Covers the collection consent_response,
    # the per-relationship consent_response, and the approve/deny actions.
    'api/v1/supervisor_relationships/consent_response',
    'api/v1/supervisor_relationships/.+/consent_response',
    'api/v1/supervisor_relationships/.+/approve',
    'api/v1/supervisor_relationships/.+/deny',
    # Recipient SMS opt-in: brute-forceable invite token on GET/POST.
    '^/sms_consent/',
    # Org bulk user-claim: abusable account-claim/enumeration surface (LL-e65d34f109).
    'api/v1/organizations/.+/claim_user',
    # Registration, 2FA enrollment, and SAML assertion consumption: account
    # creation/auth surfaces that were unthrottled (LL-56f0f19fca). The
    # 'api/v1/users' entry is anchored to the collection (create/index) ONLY so
    # the many per-user member endpoints keep their normal NORMAL_CUTOFF limit.
    # It allows any format ending, because Rails routes them all to sign-up.
    'api/v1/users(\.[^/]+)?$',
    'api/v1/users/.+/confirm_registration',
    'api/v1/users/.+/2fa',
    'saml/consume',
    # Password-reset code verification: exchanges a reset code for a reset token
    # (users#password_reset), so an unthrottled endpoint invites reset-code
    # brute-forcing. Follow-up to the audit rate-limit pass; sibling of the
    # already-protected forgot_password.
    'api/v1/users/.+/password_reset',
    # Unauthenticated start-code lookup (organizations#start_code_lookup, routed
    # at api/v1/start_code). Verifier lengthened to 16 chars, but legacy 5-char
    # links are still accepted; throttling keeps that short prefix from being
    # brute-forced during the transition (LL-4e243f3e16).
    'api/v1/start_code'
  ].freeze
  PROTECTED_RE = /#{PROTECTED_PATHS.join('|')}/

  # The client a request is counted against. req.ip is Cloud Run's link-local address for every request, so
  # it is remote_ip (config/application.rb sets the trusted proxies). An IPv6 client is counted by its /64,
  # which one subscriber holds, so rotating addresses inside it gives no new bucket; an IPv4 address written
  # as IPv6 is turned back into IPv4 first, or every such client would share one /64.
  def self.client_key(req)
    ip = ActionDispatch::Request.new(req.env).remote_ip
    addr = IPAddr.new(ip).native rescue nil
    return ip unless addr
    addr.ipv6? ? addr.mask(64).to_s : addr.to_s
  end

  class LingoLinq::Application < Rails::Application
    uri = RedisInit.redis_uri
    unless ENV['SKIP_VALIDATIONS']
      raise "redis URI needed for throttling" unless uri
      redis = Redis.new(RedisInit.redis_options(uri))
      redis = Redis::Namespace.new("throttling", :redis => redis)
      Rack::Attack.cache.store = Rack::Attack::StoreProxy::RedisProxy.new(redis)
    end

    # Always register throttle rules (specs override cache store to test throttling)
    re = Throttling::PROTECTED_RE

    # Every request counts toward the general limit, the flood guard for one client.
    Rack::Attack.throttle('general', :limit => NORMAL_CUTOFF, :period => 3.seconds) do |req|
      Throttling.client_key(req)
    end

    # The strict paths (sign-in, sign-up, reset and code checks) also have their own counter, shared by all of
    # them, so a client's other requests do not use up their allowance (#1640). A nil key leaves a request
    # uncounted (rack-attack 6.8 throttle.rb, discriminator_for).
    protected_limit = proc {|req| req.path.match(/^\/token/) ? TOKEN_CUTOFF : PROTECTED_CUTOFF }
    Rack::Attack.throttle('protected', :limit => protected_limit, :period => 3.seconds) do |req|
      Throttling.client_key(req) if req.path.match(re)
    end

    config.middleware.use Rack::Attack
  end
end