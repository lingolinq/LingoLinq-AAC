# Compress the app's own text responses with gzip for clients that ask for it (Accept-Encoding). A board set's
# first /tree page is about 1.1 MB of JSON and about 160 KB gzipped, and entering a set waits for that data
# (app/frontend/app/utils/board_set_entry.js). Precompiled assets are already served gzipped by
# ActionDispatch::Static, and Rack::Deflater leaves any response that has a content-encoding alone.
#
# Placed before Rack::ConditionalGet (so also before Rack::ETag): Rack::ETag only tags a body it can read whole
# (rack/etag.rb, `to_ary`), and Deflater's gzip body is a stream, so if Deflater sat below Rack::ETag responses would
# carry no ETag at all and clients would never get a 304. Here the ETag is computed on the uncompressed body and a 304
# is decided before anything is compressed.
module ResponseCompression
  # Text types only: images, PDFs, OBF zips and recordings are already compressed.
  COMPRESSIBLE_TYPES = %w[
    application/json
    text/html
    text/plain
    text/css
    text/javascript
    application/javascript
    image/svg+xml
  ].freeze

  # Not compressed, as defence in depth against BREACH (a compressed body that mixes a secret with attacker-chosen
  # text can give the secret away by its length): the sign-in endpoints (token, wait/token, oauth2, auth, saml,
  # api/v1/token*, api/v1/auth), a user's valet_credentials, and the Resque admin pages under /jobby, the one surface
  # authenticated by a cookie (lib/admin_constraint.rb). Other API responses are compressed even when they carry a
  # token: BREACH needs a credential the browser sends on its own, and the API takes only bearer or parameter tokens.
  CREDENTIAL_PATH = %r{\A/(token\b|wait/token\b|oauth2/|auth/|saml/|jobby(/|\z)|api/v1/(token|auth)(/|\z|_)|api/v1/users/[^/]+/valet_credentials\b)}

  # The full path: a mounted app (Resque at /jobby) runs with the mount point moved to SCRIPT_NAME, and Deflater checks
  # this after the app has answered, so PATH_INFO alone would read /overview for /jobby/overview.
  def self.compress?(env)
    !CREDENTIAL_PATH.match?(env['SCRIPT_NAME'].to_s + env['PATH_INFO'].to_s)
  end
end

Rails.application.config.middleware.insert_before Rack::ConditionalGet, Rack::Deflater,
  include: ResponseCompression::COMPRESSIBLE_TYPES,
  if: ->(env, _status, _headers, _body) { ResponseCompression.compress?(env) }
