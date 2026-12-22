require 'spec_helper'
require 'lingo_linq/article50_call_context'

describe LingoLinq::Article50CallContext do
  # Lightweight stand-ins mirroring spec/lib/eu_jurisdiction_spec.rb: the helper only
  # reads what EuJurisdiction + article_50_disclosure_shown? read, so no database needed.
  def org(settings = {})
    Struct.new(:settings).new(settings)
  end

  # `shown:` toggles the B3 read; the object answers article_50_disclosure_shown?
  # (ignoring the disclosures_version kwarg) so we can test the composed shape without
  # a persisted User.
  def user(prefs: nil, org_obj: nil, shown: false)
    u = Object.new
    s = prefs.nil? ? {} : { 'preferences' => prefs }
    u.define_singleton_method(:settings) { s }
    u.define_singleton_method(:managing_organization) { org_obj }
    u.define_singleton_method(:article_50_disclosure_shown?) { |**_kw| shown }
    u
  end

  describe '.for' do
    it 'returns only shown:false for a confirmed :eu user (default state)' do
      u = user(prefs: { 'jurisdiction' => 'FR' })
      expect(LingoLinq::Article50CallContext.for(u)).to eq(article_50_disclosure_shown: false)
    end

    it 'returns only shown:false for an authoritative :non_eu user' do
      u = user(prefs: { 'jurisdiction' => 'US' })
      expect(LingoLinq::Article50CallContext.for(u)).to eq(article_50_disclosure_shown: false)
    end

    it 'returns only shown:false for an :unknown user' do
      u = user(prefs: { 'locale' => 'en' })
      expect(EuJurisdiction.status(u)).to eq(:unknown)
      expect(LingoLinq::Article50CallContext.for(u)).to eq(article_50_disclosure_shown: false)
    end

    it 'returns the disclosure key with a safe default for a nil user' do
      expect(LingoLinq::Article50CallContext.for(nil)).to eq(article_50_disclosure_shown: false)
    end

    it 'reflects a user whose disclosure has been shown at the current version' do
      u = user(prefs: { 'jurisdiction' => 'DE' }, shown: true)
      expect(LingoLinq::Article50CallContext.for(u)).to eq(article_50_disclosure_shown: true)
    end

    it 'ALWAYS returns a Hash carrying exactly the disclosure key' do
      res = LingoLinq::Article50CallContext.for(user(prefs: { 'locale' => 'en' }))
      expect(res).to be_a(Hash)
      expect(res.keys).to contain_exactly(:article_50_disclosure_shown)
    end
  end

  describe 'guarded fallback (Codex M2: degrade, but never silently)' do
    it 'degrades disclosure to false and logs exactly one SCRUBBED warn' do
      u = user(prefs: { 'jurisdiction' => 'FR' })
      u.define_singleton_method(:article_50_disclosure_shown?) do |**_kw|
        raise StandardError, 'leak-me'
      end
      expect(Rails.logger).to receive(:warn).once do |msg|
        expect(msg).to include('StandardError')
        expect(msg).not_to include('leak-me')
      end
      res = LingoLinq::Article50CallContext.for(u)
      expect(res[:article_50_disclosure_shown]).to eq(false)
    end
  end
end
