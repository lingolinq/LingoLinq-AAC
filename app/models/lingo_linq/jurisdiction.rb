module LingoLinq
  # Small, dependency-free jurisdiction primitive.
  #
  # Determines whether a registration/account context is in the EU (for GDPR
  # purposes, e.g. the Art. 8 digital-consent age) from locale/region/country
  # signals that ALREADY exist on a user or request. It deliberately does NOT
  # perform IP geolocation and pulls in no external gem: it normalizes an
  # explicit country code or a locale's region subtag to an ISO 3166-1 alpha-2
  # country and checks membership in the EU set.
  #
  # Accepted signals (see .country_code): a String (locale like 'pl-PL' /
  # 'pl_PL', a country code like 'PL', or an Accept-Language header value like
  # 'pl-PL,pl;q=0.9'), a User-like object (reads settings country/region/
  # locale), a Hash of { country:/region:/locale: }, or nil.
  #
  # Ambiguity policy: an EXPLICIT country/region field (a Hash 'country'/
  # 'region' key, or the same on a user's settings) is trusted case-insensitive
  # as a country. A LOCALE-derived value only yields a country when it carries a
  # region subtag ('pl-PL' -> PL) or is an uppercase 2-letter country token
  # ('PL'); a bare lowercase language subtag ('pl', 'es', 'fr') is treated as
  # UNKNOWN (nil), because language alone is ambiguous across EU and non-EU
  # countries ('es' -> ES/MX, 'pt' -> PT/BR, 'fr' -> FR/CA). Returning nil there
  # makes .eu? false, which preserves today's (non-EU, age-13) behavior. That is
  # the safe default: over-classifying non-EU users as EU would change their
  # flow, which must stay exactly as today.
  module Jurisdiction
    # EU-27 member states (ISO 3166-1 alpha-2). GDPR Art. 8 lets each member
    # state set its digital-consent age between 13 and 16; the consumer of this
    # primitive applies the EU maximum (16). EEA-but-not-EU states (IS, LI, NO)
    # and the UK are intentionally excluded here; add them when their own
    # consent regimes are in scope.
    EU_COUNTRY_CODES = %w[
      AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK
      SI ES SE
    ].to_set.freeze

    # Normalize a signal to an ISO 3166-1 alpha-2 country code (upcased String)
    # when one can be determined, otherwise nil. Returns non-EU codes too (e.g.
    # 'US') so callers can reason about non-EU countries.
    def self.country_code(signal)
      return nil if signal.nil?

      if signal.respond_to?(:settings)
        return country_from_user(signal)
      end

      if signal.is_a?(Hash)
        h = signal.transform_keys { |k| k.to_s }
        explicit = trusted_country(h['country']) || trusted_country(h['region'])
        return explicit if explicit
        return country_from_locale(h['locale'] || h['default_locale'])
      end

      country_from_locale(signal.to_s)
    end

    # True when the signal resolves to an EU-27 country.
    def self.eu?(signal)
      code = country_code(signal)
      !code.nil? && EU_COUNTRY_CODES.include?(code)
    end

    # An explicit country/region field: trusted as a country case-insensitively.
    # By contract the token is an ISO 3166-1 alpha-2 COUNTRY code. Note the token
    # is not validated against the full ISO country list, so a value that is a
    # US state code colliding with an ISO country (e.g. 'DE' = Delaware vs
    # Germany) is read as the ISO country. Callers wiring this to a user field
    # must pass ISO country codes, not subnational region codes.
    # Public so registration / User#process_params can persist ISO alpha-2
    # country codes with the same validation as jurisdiction lookups.
    def self.trusted_country(val)
      return nil if val.nil?
      token = val.to_s.strip
      return nil unless token.match?(/\A[A-Za-z]{2}\z/)
      token.upcase
    end

    # Header the production load balancer adds from its {client_region}
    # variable (backend service customRequestHeaders). The load balancer works
    # the country out itself, so no IP address leaves GCP for it. Cloud Run
    # domain mappings (dev, staging) do not add it.
    CLIENT_REGION_HEADER = 'X-Client-Region'.freeze

    # The visitor's country for signup, now that the form no longer asks:
    # the load balancer's client-region header, else the Accept-Language
    # region subtag, else nil (read as non-EU, as before). A client can set
    # either header itself; that is the same trust the old country picker had.
    def self.country_from_request(request)
      return nil unless request
      headers = request.headers
      trusted_country(headers[CLIENT_REGION_HEADER]) ||
        country_from_locale(headers['Accept-Language'])
    rescue StandardError
      nil
    end

    # A locale/Accept-Language string: only yields a country from a region
    # subtag or an uppercase 2-letter country token (see ambiguity policy).
    def self.country_from_locale(str)
      s = str.to_s.strip
      return nil if s.empty?
      # Accept-Language / multi-tag: take the first tag only.
      s = s.split(/[,;\s]/).first.to_s.strip
      return nil if s.empty?
      # Uppercase 2-letter country token ('PL', 'US').
      return s.upcase if s.match?(/\A[A-Z]{2}\z/)
      # Locale region subtag, read ONLY at its RFC 5646 grammatical position:
      # immediately after the language and an optional 4-letter script, and
      # before any singleton (extension '-t-' or private-use '-x-') or variant.
      # Scanning all subtags for any 2-letter token would misread private-use /
      # extension data as a country ('en-x-DE' -> 'DE', 'en-t-fr-FR' -> 'fr').
      # A region is exactly two letters ('pl-PL' -> PL, 'sr-Latn-RS' -> RS).
      subtags = s.split(/[-_]/)
      idx = 1
      idx += 1 if subtags[idx] && subtags[idx].match?(/\A[A-Za-z]{4}\z/) # skip script
      region = subtags[idx]
      return region.upcase if region && region.match?(/\A[A-Za-z]{2}\z/)
      # Bare lowercase language subtag ('pl', 'es'): ambiguous -> unknown.
      nil
    end
    private_class_method :country_from_locale

    # Best country signal from a User-like object, using only fields that
    # already exist on the settings blob. No new columns.
    def self.country_from_user(user)
      s = user.settings || {}
      prefs = s['preferences'] || {}
      explicit = trusted_country(s['country']) || trusted_country(prefs['country']) ||
                 trusted_country(s['region']) || trusted_country(prefs['region'])
      return explicit if explicit
      country_from_locale(prefs['locale'] || s['locale'])
    rescue StandardError
      nil
    end
    private_class_method :country_from_user
  end
end
