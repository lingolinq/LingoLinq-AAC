require 'spec_helper'

# App pages are Ember routes. A reload, bookmark or shared link reaches Rails first, which must hand the
# URL to the app (boards#index) or the person gets a 404 while in-app navigation works. Rendering the app
# page needs the asset placeholders `rails extras:assert_js` writes (CI runs it before RSpec).
describe "Loading an app page directly", type: :request do
  # The Quick Screen page (Ember route eval.quick, app/frontend/app/router.js:120-122; #1360).
  it "loads the Quick Screen page for a user" do
    get '/eval/quick/example'
    expect(response.status).to eq(200)
    expect(response.media_type).to eq('text/html')
  end

  # A board search puts the typed word in the path (app/frontend/app/controllers/search.js); a word that
  # ends in a dot segment ("Dr.", "a.m.") matched no route and returned 404.
  it "loads a board search for a word with a dot" do
    get '/search/Dr.'
    expect(response.status).to eq(200)
    get '/search/en/a.m.'
    expect(response.status).to eq(200)
    expect(response.media_type).to eq('text/html')
  end

  it "still loads a plain board search" do
    get '/search/en/hello'
    expect(response.status).to eq(200)
  end
end
