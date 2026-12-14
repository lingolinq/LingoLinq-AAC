# Drops a client-supplied Client-IP. Neither Cloud Run nor the production load
# balancer sets it (they send X-Forwarded-For), so any value came from the client.
# Rails' remote_ip raises IpSpoofAttackError when Client-IP and X-Forwarded-For
# disagree, which would let any client turn its own request into a 500, and an
# agreeing value would be one more address the client chose.
class ClientIpHeaderFilter
  def initialize(app)
    @app = app
  end

  def call(env)
    env.delete('HTTP_CLIENT_IP')
    @app.call(env)
  end
end
