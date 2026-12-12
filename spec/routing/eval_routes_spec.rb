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

# Board search puts the typed word in the path (app/frontend/app/controllers/search.js). The default segment pattern stops at a
# dot, so a reload of a search for a word like "Dr." or "a.m." matched no route and 404ed.
describe "Board search routes" do
  it "hands a search for a word with a dot to the Ember app" do
    expect(get: '/search/Dr.').to route_to(controller: 'boards', action: 'index', query: 'Dr.')
    expect(get: '/search/en/a.m.').to route_to(controller: 'boards', action: 'index', locale: 'en', query: 'a.m.')
  end

  it "still hands a plain search to the Ember app" do
    expect(get: '/search/hello').to route_to(controller: 'boards', action: 'index', query: 'hello')
    expect(get: '/search/en/hello').to route_to(controller: 'boards', action: 'index', locale: 'en', query: 'hello')
  end
end
