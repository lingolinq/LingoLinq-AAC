require 'spec_helper'

# ApiCall.log (app/models/api_call.rb) keeps a record of each signed-in /api/v1 request. Paths
# and query strings can carry secrets (a gift code in /api/v1/gifts/<code>, a reply code in
# /api/v1/utterances/<id>x<code>, tmp_token in a query string), so the record keeps the route
# pattern the router matched, never the path or the URL. This goes through the real router,
# which is what sets request.route_uri_pattern.
describe "API call logging", type: :request do
  let(:user) { User.create }
  let(:device) { Device.create(user: user, device_key: 'test browser') }
  let(:token) { device.generate_token!; device.tokens[0] }
  let(:auth) { { 'Authorization' => "Bearer #{token}" } }

  it "records the route pattern, not the secret in the path or the query string" do
    get "/api/v1/gifts/giftsecretcode123::verifiersecret456?tmp_token=querysecret789", headers: auth
    call = ApiCall.last
    expect(call).not_to eq(nil)
    expect(call.user_id).to eq(user.id)
    expect(call.data['route']).to eq('/api/v1/gifts/:id(.:format)')
    stored = call.data.to_json
    ['giftsecretcode123', 'verifiersecret456', 'querysecret789'].each do |secret|
      expect(stored).not_to include(secret)
    end
  end

  it "records a utterance reply code request by its pattern" do
    get "/api/v1/utterances/1_1xreplysecret321", headers: auth
    call = ApiCall.last
    expect(call.data['route']).to eq('/api/v1/utterances/:id(.:format)')
    expect(call.data.to_json).not_to include('replysecret321')
  end
end
