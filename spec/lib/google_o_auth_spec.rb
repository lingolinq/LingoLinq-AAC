require 'spec_helper'

RSpec.describe GoogleOAuth do
  describe '.valid_return_origin?' do
    it 'accepts scheme://host origins' do
      expect(described_class.valid_return_origin?('http://localhost:8184')).to eq(true)
    end

    it 'rejects origins with paths, queries, or fragments' do
      expect(described_class.valid_return_origin?('http://localhost:8184/login')).to eq(false)
      expect(described_class.valid_return_origin?('http://localhost:8184?x=1')).to eq(false)
      expect(described_class.valid_return_origin?('http://localhost:8184#frag')).to eq(false)
    end
  end

  describe '.enabled?' do
    env_wrap('GOOGLE_OAUTH_CLIENT_ID' => 'spec-client-id', 'GOOGLE_OAUTH_CLIENT_SECRET' => 'spec-client-secret') do
      it 'is true when both the client id and secret are set' do
        expect(described_class.enabled?).to eq(true)
      end
    end

    env_wrap('GOOGLE_OAUTH_CLIENT_ID' => 'spec-client-id', 'GOOGLE_OAUTH_CLIENT_SECRET' => ' ') do
      it 'is false when the secret is blank' do
        expect(described_class.enabled?).to eq(false)
      end
    end
  end

  describe '.verify_id_token' do
    # Google's real key set is fetched over HTTP; specs use a key made here instead.
    let(:signing_key) { OpenSSL::PKey::RSA.new(2048) }
    let(:other_key) { OpenSSL::PKey::RSA.new(2048) }
    let(:now) { Time.now.to_i }
    let(:claims) do
      {
        'iss' => 'https://accounts.google.com',
        'aud' => 'spec-client-id',
        'sub' => 'spec-google-sub',
        'email' => 'test@example.com',
        'iat' => now,
        'exp' => now + 3600
      }
    end

    before do
      key_info = Google::Auth::IDTokens::KeyInfo.new(id: 'spec-kid', key: signing_key.public_key, algorithm: 'RS256')
      allow(Google::Auth::IDTokens).to receive(:oidc_key_source).and_return(Google::Auth::IDTokens::StaticKeySource.new([key_info]))
    end

    def signed_token(payload, key)
      JWT.encode(payload, key, 'RS256', {kid: 'spec-kid'})
    end

    # Signs the raw segments, because JWT.encode refuses a non-numeric nbf.
    def raw_signed_token(payload, key)
      encode = lambda { |hash| Base64.urlsafe_encode64(hash.to_json, padding: false) }
      signing_input = "#{encode.call({'alg' => 'RS256', 'typ' => 'JWT', 'kid' => 'spec-kid'})}.#{encode.call(payload)}"
      "#{signing_input}.#{Base64.urlsafe_encode64(key.sign('SHA256', signing_input), padding: false)}"
    end

    env_wrap('GOOGLE_OAUTH_CLIENT_ID' => 'spec-client-id') do
      it 'returns the payload of a token Google signed for this client' do
        payload = described_class.verify_id_token(signed_token(claims, signing_key))
        expect(payload['sub']).to eq('spec-google-sub')
        expect(payload['email']).to eq('test@example.com')
      end

      it 'rejects a token issued for another client' do
        token = signed_token(claims.merge('aud' => 'another-client-id'), signing_key)
        expect { described_class.verify_id_token(token) }.to raise_error(GoogleOAuth::Error) { |error|
          expect(error.cause).to be_a(Google::Auth::IDTokens::AudienceMismatchError)
        }
      end

      it 'rejects a token signed by a key that is not in the key set' do
        token = signed_token(claims, other_key)
        expect { described_class.verify_id_token(token) }.to raise_error(GoogleOAuth::Error) { |error|
          expect(error.cause).to be_a(Google::Auth::IDTokens::SignatureError)
        }
      end

      it 'accepts a token built by the raw signing helper with a numeric nbf' do
        # Control for the next example: the helper's signature is valid, so a rejection there is the nbf.
        payload = described_class.verify_id_token(raw_signed_token(claims.merge('nbf' => now - 60), signing_key))
        expect(payload['sub']).to eq('spec-google-sub')
      end

      it 'rejects a token whose nbf is not a number (GHSA-gp6v-qjfx-hrxc)' do
        token = raw_signed_token(claims.merge('nbf' => 'never'), signing_key)
        expect { described_class.verify_id_token(token) }.to raise_error(GoogleOAuth::Error) { |error|
          expect(error.cause).to be_a(Google::Auth::IDTokens::SignatureError)
        }
      end

      it 'rejects an expired token as a sign-in failure' do
        token = signed_token(claims.merge('iat' => now - 7200, 'exp' => now - 3600), signing_key)
        expect { described_class.verify_id_token(token) }.to raise_error(GoogleOAuth::Error) { |error|
          expect(error.cause).to be_a(Google::Auth::IDTokens::ExpiredTokenError)
        }
      end

      it 'rejects a token from another issuer as a sign-in failure' do
        token = signed_token(claims.merge('iss' => 'https://issuer.example.com'), signing_key)
        expect { described_class.verify_id_token(token) }.to raise_error(GoogleOAuth::Error) { |error|
          expect(error.cause).to be_a(Google::Auth::IDTokens::IssuerMismatchError)
        }
      end

      context "when Google's keys cannot be fetched" do
        # A fresh HTTP key source per example: the memoized one would keep a failed fetch.
        before do
          key_source = Google::Auth::IDTokens::JwkHttpKeySource.new(Google::Auth::IDTokens::OAUTH2_V3_CERTS_URL)
          allow(Google::Auth::IDTokens).to receive(:oidc_key_source).and_return(key_source)
        end

        it 'reports a sign-in failure and tells Sentry when the key endpoint errors' do
          stub_request(:get, Google::Auth::IDTokens::OAUTH2_V3_CERTS_URL).to_return(status: 500, body: '')
          expect(Sentry).to receive(:capture_exception).with(instance_of(Google::Auth::IDTokens::KeySourceError), level: :warning)
          expect { described_class.verify_id_token(signed_token(claims, signing_key)) }.to raise_error(GoogleOAuth::Error) { |error|
            expect(error.cause).to be_a(Google::Auth::IDTokens::KeySourceError)
          }
        end

        it 'reports a sign-in failure and tells Sentry when the key endpoint times out' do
          stub_request(:get, Google::Auth::IDTokens::OAUTH2_V3_CERTS_URL).to_timeout
          expect(Sentry).to receive(:capture_exception).with(kind_of(Timeout::Error), level: :warning)
          expect { described_class.verify_id_token(signed_token(claims, signing_key)) }.to raise_error(GoogleOAuth::Error) { |error|
            expect(error.cause).to be_a(Timeout::Error)
          }
        end
      end
    end
  end

  describe '.exchange_code' do
    let(:token_url) { 'https://oauth2.googleapis.com/token' }
    let(:request) { ActionDispatch::TestRequest.create }
    let(:state_config) { {'return_origin' => 'http://localhost:8184'} }

    env_wrap('GOOGLE_OAUTH_CLIENT_ID' => 'spec-client-id', 'GOOGLE_OAUTH_CLIENT_SECRET' => 'spec-client-secret') do
      it 'gives the token request timeouts shorter than the 16 second request limit' do
        stub_request(:post, token_url).to_return(status: 400, body: {error: 'invalid_grant'}.to_json)
        expect(Net::HTTP).to receive(:start).with('oauth2.googleapis.com', 443, hash_including(open_timeout: 5, read_timeout: 5, write_timeout: 5)).and_call_original
        expect { described_class.exchange_code(request, 'spec-code', state_config) }.to raise_error(GoogleOAuth::Error, 'invalid_grant')
      end

      it 'reports a sign-in failure and tells Sentry when the token request times out' do
        stub_request(:post, token_url).to_timeout
        expect(Sentry).to receive(:capture_exception).with(kind_of(Timeout::Error), level: :warning)
        expect { described_class.exchange_code(request, 'spec-code', state_config) }.to raise_error(GoogleOAuth::Error) { |error|
          expect(error.cause).to be_a(Timeout::Error)
        }
      end

      # One example per kind of network failure, so narrowing NETWORK_ERRORS turns one red.
      [Net::ReadTimeout, Net::WriteTimeout, EOFError, Errno::ECONNREFUSED, Errno::ECONNRESET, SocketError,
       OpenSSL::SSL::SSLError, Net::HTTPBadResponse].each do |error_class|
        it "reports a sign-in failure when the token request raises #{error_class}" do
          stub_request(:post, token_url).to_raise(error_class)
          expect(Sentry).to receive(:capture_exception).with(instance_of(error_class), level: :warning)
          expect { described_class.exchange_code(request, 'spec-code', state_config) }.to raise_error(GoogleOAuth::Error) { |error|
            expect(error.cause).to be_a(error_class)
          }
        end
      end
    end
  end

  describe '.fetch_link' do
    it 'returns nil for a nonce that was never stored or has expired' do
      expect(described_class.fetch_link('spec-unknown-nonce')).to eq(nil)
    end

    it 'returns the stored link config' do
      described_class.store_link('spec-nonce', {'mode' => 'manual_link'})
      expect(described_class.fetch_link('spec-nonce')).to eq({'mode' => 'manual_link'})
    end
  end
end
