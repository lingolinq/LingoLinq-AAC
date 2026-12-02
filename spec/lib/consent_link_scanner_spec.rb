# frozen_string_literal: true

require 'spec_helper'

# The known tokens are the contract. They are written here, not read from
# ConsentLinkScanner::MARKERS, so dropping a token in the module fails this file.
RSpec.describe ConsentLinkScanner do
  KNOWN_SCANNER_TOKENS = %w[
    HeadlessChrome
    PhantomJS
    Puppeteer
    Playwright
    Selenium
    SlimerJS
    HtmlUnit
    Proofpoint
    Mimecast
    Barracuda
    MessageLabs
    IronPort
    FireEye
    BingPreview
  ].freeze

  NORMAL_BROWSER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) LingoLinq Desktop App/1.0 Chrome/120.0.0.0 Electron/28.0.0 Safari/537.36'
  ].freeze

  describe '.scanner_like?' do
    it 'returns true for each known headless-browser or security-vendor token' do
      KNOWN_SCANNER_TOKENS.each do |token|
        agent = "Mozilla/5.0 (compatible; #{token}/1.0) Chrome/120.0.0.0 Safari/537.36"
        expect(described_class.scanner_like?(agent)).to eq(true), agent
      end
    end

    it 'matches a token regardless of case' do
      expect(described_class.scanner_like?('PROOFPOINT Targeted Attack Protection')).to eq(true)
    end

    it 'returns false for normal browsers, including this app Electron shell' do
      NORMAL_BROWSER_AGENTS.each do |agent|
        expect(described_class.scanner_like?(agent)).to eq(false), agent
      end
    end

    it 'returns false for a missing user agent and does not raise' do
      [nil, '', '   '].each do |agent|
        expect(described_class.scanner_like?(agent)).to eq(false)
      end
    end

    it 'returns false for a non-string and for bytes that are not valid text' do
      expect(described_class.scanner_like?(1)).to eq(false)
      expect(described_class.scanner_like?(['HeadlessChrome'])).to eq(false)
      invalid = (+"\xff").force_encoding(Encoding::UTF_8)
      expect(invalid.valid_encoding?).to eq(false)
      expect(described_class.scanner_like?(invalid)).to eq(false)
    end
  end
end
