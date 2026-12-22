# Drops a client-supplied Client-IP. Neither Cloud Run nor the production load
# balancer sets it (they send X-Forwarded-For), so any value came from the client.
# Rails' remote_ip raises IpSpoofAttackError when Client-IP and X-Forwarded-For
# disagree, and Rack::Attack reads remote_ip on every request, so a client sending
# a mismatched value would get a 500 on each one. (An agreeing value is harmless:
# Rails checks X-Forwarded-For first, and Cloud Run appends the real client last.)
class ClientIpHeaderFilter
  def initialize(app)
    @app = app
  end

  def call(env)
    env.delete('HTTP_CLIENT_IP')
    @app.call(env)
  end
end
