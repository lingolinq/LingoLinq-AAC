require 'spec_helper'

# Audit LL-fc1fe3578e. The app opens the eval PDF with a form POST that carries the session token
# in the body (app/frontend/app/utils/post_in_new_window.js), so the token never sits in a request
# URL, which Cloud Run request logs record before Rails filters parameters (#1033). The GET route
# stays for header-authenticated callers and for an older cached frontend.
describe "eval PDF download", type: :request do
  let(:user) { User.create }
  let(:device) { Device.create(user: user, device_key: 'test browser') }
  let(:token) { device.generate_token!; device.tokens[0] }
  let(:log) do
    LogSession.create(user: user, author: user, device: device, log_type: 'eval',
      data: {'eval_mode' => 'comprehensive', 'duration_s' => 42, 'events' => []})
  end

  def expect_pdf
    expect(response.status).to eq(200)
    expect(response.headers['Content-Type']).to eq('application/pdf')
    expect(response.body[0, 5]).to eq('%PDF-')
  end

  it "serves the PDF to a POST that carries the token in the body" do
    post "/api/v1/logs/#{log.global_id}/eval_pdf", params: {access_token: token}
    expect_pdf
  end

  # config/environments/test.rb turns forgery protection off. In production a form POST arrives
  # with the site's own Origin and no authenticity token, which null_session lets through
  # (application_controller.rb:3).
  it "serves it with forgery protection on, a same-origin Origin and no authenticity token" do
    allow_any_instance_of(Api::LogsController).to receive(:protect_against_forgery?).and_return(true)
    post "/api/v1/logs/#{log.global_id}/eval_pdf", params: {access_token: token},
      headers: {'Origin' => 'http://www.example.com'}
    expect_pdf
  end

  it "refuses a POST with no token" do
    post "/api/v1/logs/#{log.global_id}/eval_pdf"
    expect(response.status).to eq(400)
    expect(JSON.parse(response.body)['error']).to match(/Access token required/)
  end

  it "still serves the GET to a caller that sends the token as a header" do
    get "/api/v1/logs/#{log.global_id}/eval_pdf", headers: {'Authorization' => "Bearer #{token}"}
    expect_pdf
  end
end
