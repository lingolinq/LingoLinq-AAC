require 'spec_helper'

describe ClientIpHeaderFilter do
  let(:seen) { {} }
  let(:app) { lambda { |env| seen.replace(env); [200, {}, ['ok']] } }

  it "should drop a client-supplied Client-IP" do
    ClientIpHeaderFilter.new(app).call('HTTP_X_FORWARDED_FOR' => '203.0.113.10', 'HTTP_CLIENT_IP' => '198.51.100.9')
    expect(seen.key?('HTTP_CLIENT_IP')).to eq(false)
    expect(seen['HTTP_X_FORWARDED_FOR']).to eq('203.0.113.10')
  end

  it "should leave a request without the header untouched" do
    ClientIpHeaderFilter.new(app).call('HTTP_X_FORWARDED_FOR' => '203.0.113.10')
    expect(seen).to eq('HTTP_X_FORWARDED_FOR' => '203.0.113.10')
  end

  it "should run before Rails reads the client address" do
    stack = Rails.application.middleware.map(&:klass)
    expect(stack.index(ClientIpHeaderFilter)).to be < stack.index(ActionDispatch::RemoteIp)
  end
end
