require 'spec_helper'

# The Quick Screen page is the Ember route `eval.quick` at /eval/quick/:user_id
# (app/frontend/app/router.js:120-122). On a reload, bookmark or shared link that URL reaches Rails
# first, so it needs an SPA fallback like the other app pages, or it 404s.
describe "Quick Screen routes" do
  it "hands the Quick Screen page for a user name to the Ember app" do
    expect(get: '/eval/quick/example').to route_to(
      controller: 'boards', action: 'index', user_id: 'example'
    )
  end

  it "hands the Quick Screen page for a user id to the Ember app" do
    expect(get: '/eval/quick/1_53').to route_to(
      controller: 'boards', action: 'index', user_id: '1_53'
    )
  end
end
