# frozen_string_literal: true

# Pure function of a consent-link User-Agent. The five consent audit writes
# in app/models/user.rb store the boolean in the same AuditEvent.create!,
# because AuditEvent data is attr_readonly (app/models/audit_event.rb:4).
# Grant, decline, and revoke do not read the boolean.
#
# There is no stored time for when the consent email was sent. This does
# not look at the clock or at User#created_at. A false result means none of
# the markers below were present. It does not mean a person clicked:
# Microsoft Safe Links and some vendor scanners send an ordinary browser
# user agent, and those fetches are not detected here.
module ConsentLinkScanner
  module_function

  # Lowercase substrings. Headless-browser tokens, then security-vendor and
  # link-prefetch tokens. Matched with String#include? after downcase.
  MARKERS = %w[
    headlesschrome
    phantomjs
    puppeteer
    playwright
    selenium
    slimerjs
    htmlunit
    proofpoint
    mimecast
    barracuda
    messagelabs
    ironport
    fireeye
    bingpreview
  ].freeze

  def scanner_like?(user_agent)
    return false unless user_agent.is_a?(String)
    return false unless user_agent.valid_encoding?
    candidate = user_agent.strip
    return false if candidate.empty?
    folded = candidate.downcase
    MARKERS.any? { |marker| folded.include?(marker) }
  end
end
