# Compress the app's own text responses with gzip for clients that ask for it (Accept-Encoding). A board set's
# first /tree page is about 1.1 MB of JSON and about 160 KB gzipped, and entering a set waits for that data
# (app/frontend/app/utils/board_set_entry.js). Precompiled assets are already served gzipped by
# ActionDispatch::Static, and Rack::Deflater leaves any response that has a content-encoding alone.
#
# Placed before Rack::ConditionalGet (so also before Rack::ETag): gzip stamps the current time into its output when
# there is no Last-Modified header (rack/deflater.rb), so an ETag computed below Deflater would change on every
# request and clients would never get a 304. Here the ETag is computed on the uncompressed body and a 304 is decided
# before anything is compressed.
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

  # Responses that carry credentials (config/routes.rb: token, oauth2, auth, saml) are not compressed: a compressed
  # body that mixes a secret with attacker-chosen text can give the secret away by its length (BREACH). They are small.
  CREDENTIAL_PATH = %r{\A/(token\b|oauth2/|auth/|saml/|api/v1/(token|auth)(/|\z|_))}

  def self.compress?(env)
    !CREDENTIAL_PATH.match?(env['PATH_INFO'].to_s)
  end
end

Rails.application.config.middleware.insert_before Rack::ConditionalGet, Rack::Deflater,
  include: ResponseCompression::COMPRESSIBLE_TYPES,
  if: ->(env, _status, _headers, _body) { ResponseCompression.compress?(env) }
