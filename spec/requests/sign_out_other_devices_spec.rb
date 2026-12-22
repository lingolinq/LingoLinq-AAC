require 'spec_helper'

describe "POST /api/v1/users/:id/sign_out_other_devices", type: :request do
  let(:user) { User.create }
  let(:device) { Device.create(user: user, device_key: 'my browser', developer_key_id: 0) }
  let(:token) { device.generate_token!(true); device.settings['keys'][-1]['value'] }
  let(:headers) { { 'Authorization' => "Bearer #{token}" } }

  def new_token(device)
    device.generate_token!(true)
    device.settings['keys'][-1]['value']
  end

  # Asks the server, so the answer is in the token cache afterwards
  def works?(token)
    get '/api/v1/users/self', headers: { 'Authorization' => "Bearer #{token}" }
    response.successful?
  end

  def sign_out_others(headers_to_send = headers, path_user = user)
    post "/api/v1/users/#{path_user.user_name}/sign_out_other_devices", headers: headers_to_send
  end

  it "signs out the other devices and leaves this one signed in" do
    tablet = new_token(Device.create(user: user, device_key: 'tablet', developer_key_id: 0))
    app = new_token(Device.create(user: user, device_key: 'partner app', developer_key_id: 5))
    expect([works?(tablet), works?(app), works?(token)]).to eq([true, true, true])

    sign_out_others
    expect(response).to be_successful
    expect(JSON.parse(response.body)).to eq('signed_out' => 2, 'failed' => 0)
    expect([works?(tablet), works?(app), works?(token)]).to eq([false, false, true])
  end

  it "ends the other sessions on this device's own record" do
    other = new_token(device)
    mine = new_token(device)
    sign_out_others('Authorization' => "Bearer #{mine}")
    expect(response).to be_successful
    expect([works?(other), works?(mine)]).to eq([false, true])
  end

  it "refuses a signed-out token even if a request in flight caches it again" do
    tablet = new_token(Device.create(user: user, device_key: 'tablet', developer_key_id: 0))
    works?(tablet)
    cached = RedisInit.permissions.get("user_token/#{tablet}")
    expect(cached).not_to eq(nil)
    sign_out_others
    RedisInit.permissions.setex("user_token/#{tablet}", 60, cached)
    expect(works?(tablet)).to eq(false)
  end

  it "leaves integrations and other people's devices alone" do
    integration = UserIntegration.create(user: user)
    connected = new_token(Device.create(user: user, device_key: 'connected', developer_key_id: 0, user_integration_id: integration.id))
    theirs = new_token(Device.create(user: User.create, device_key: 'tablet', developer_key_id: 0))
    sign_out_others
    expect(response).to be_successful
    expect(works?(theirs)).to eq(true)
    expect(RedisInit.permissions.get("revoked_token/#{connected}")).to eq(nil)
  end

  it "keeps going when one device fails, and says so" do
    bad = Device.create(user: user, device_key: 'bad', developer_key_id: 0)
    bad_token = new_token(bad)
    good = new_token(Device.create(user: user, device_key: 'good', developer_key_id: 0))
    allow_any_instance_of(Device).to receive(:revoke_all_tokens!).and_wrap_original do |original, *args|
      raise 'redis is down' if original.receiver.id == bad.id
      original.call(*args)
    end
    sign_out_others
    expect(response).to be_successful
    expect(JSON.parse(response.body)).to eq('signed_out' => 1, 'failed' => 1)
    expect([works?(good), works?(bad_token)]).to eq([false, true])
  end

  it "is only for your own account" do
    supporter = User.create
    User.link_supervisor_to_user(supporter, user, nil, true)
    tablet = new_token(device)
    theirs = new_token(Device.create(user: supporter, device_key: 'theirs', developer_key_id: 0))
    sign_out_others('Authorization' => "Bearer #{theirs}")
    expect(response).not_to be_successful
    expect(works?(tablet)).to eq(true)
  end

  it "is refused while masquerading" do
    o = Organization.create(admin: true)
    admin = User.create
    o.add_manager(admin.user_name, true)
    tablet = new_token(device)
    theirs = new_token(Device.create(user: admin.reload, device_key: 'theirs', developer_key_id: 0))
    get '/api/v1/users/self', headers: { 'Authorization' => "Bearer #{theirs}", 'X-As-User-Id' => user.global_id }
    expect(JSON.parse(response.body)['user']['id']).to eq(user.global_id), 'precondition: masquerading works'
    sign_out_others('Authorization' => "Bearer #{theirs}", 'X-As-User-Id' => user.global_id)
    expect(response).not_to be_successful
    expect(works?(tablet)).to eq(true)
  end

  it "is refused in a modeling-only sign-in" do
    tablet = new_token(Device.create(user: user, device_key: 'tablet', developer_key_id: 0))
    modeling = Device.create(user: user, device_key: 'valet', developer_key_id: 0)
    modeling.settings['valet'] = true
    modeling.save
    sign_out_others('Authorization' => "Bearer #{new_token(modeling)}")
    expect(response).not_to be_successful
    expect(works?(tablet)).to eq(true)
  end

  it "is refused from a connected app" do
    tablet = new_token(Device.create(user: user, device_key: 'tablet', developer_key_id: 0))
    app = Device.create(user: user, device_key: 'partner app', developer_key_id: 5)
    app.settings['permission_scopes'] = ['full']
    app.save
    sign_out_others('Authorization' => "Bearer #{new_token(app)}")
    expect(response).not_to be_successful
    expect(works?(tablet)).to eq(true)
  end

  it "needs a sign-in" do
    sign_out_others({})
    expect(response).not_to be_successful
  end
end
