require 'spec_helper'

# What search engines may list (lib/search_listing.rb). Every response carries X-Robots-Tag: noindex
# unless it is a public page of the site or one of the lingolinq account's fully public boards.
describe "What search engines may list", type: :request do
  def robots
    response.headers['X-Robots-Tag']
  end

  # Board keys must start with the owner's user name.
  def make_board(user, slug, visibility = 'public')
    board = Board.create!(:user => user, :key => "#{user.user_name}/#{slug}", :public => visibility != 'private', :settings => {'name' => slug})
    if visibility == 'unlisted'
      board.settings['unlisted'] = true
      board.save!
    end
    board
  end

  let(:library) { User.create!(:user_name => 'lingolinq') }

  before do
    host! 'app.lingolinq.com'
    https!
  end

  describe "site pages" do
    ['/', '/about', '/features', '/pricing', '/faq', '/contact', '/privacy', '/terms', '/pricing/', '/pricing?ref=x'].each do |path|
      it "leaves #{path} open to search" do
        get path
        expect(response.status).to eq(200)
        expect(robots).to eq(nil)
      end
    end

    ['/login', '/register', '/forgot_password', '/start_codes/abc', '/search/en/hello', '/organizations/1_1',
     '/example/password_reset/abc', '/example/confirm_registration/abc', '/parental_consent/complete',
     '/a-page-added-later', '/pricing/extra'].each do |path|
      it "keeps #{path} out of search" do
        get path
        expect(response.status).to be < 500
        expect(robots).to eq('noindex')
      end
    end

    it "keeps API responses out of search" do
      get '/api/v1/token_check'
      expect(robots).to eq('noindex')
    end
  end

  ['dev.lingolinq.com', 'staging.lingolinq.com'].each do |name|
    it "keeps everything on #{name} out of search" do
      board = make_board(library, 'jokes')
      host! name
      ['/', '/about', '/pricing', "/#{board.key}"].each do |path|
        get path
        expect(response.status).to eq(200)
        expect(robots).to eq('noindex'), "#{path} is open to search on #{name}"
      end
      get '/sitemap.xml'
      expect(response.status).to eq(404)
    end
  end

  describe "people's pages" do
    it "keeps a public profile out of search, the lingolinq account's included" do
      person = User.create!(:user_name => 'example', :settings => {'public' => true})
      library.settings['public'] = true
      library.save!
      [person, library].each do |user|
        get "/#{user.user_name}"
        expect(response.status).to eq(200)
        expect(robots).to eq('noindex')
      end
    end

    it "keeps a shared message out of search" do
      utterance = Utterance.create!(:user => library, :data => {'button_list' => [{'label' => 'hello'}], 'sentence' => 'hello'})
      get "/utterances/#{utterance.global_id}"
      expect(response.status).to eq(200)
      expect(robots).to eq('noindex')
    end
  end

  describe "boards" do
    it "leaves a fully public lingolinq board open to search" do
      get "/#{make_board(library, 'jokes').key}"
      expect(response.status).to eq(200)
      expect(robots).to eq(nil)
    end

    it "keeps the lingolinq account's unlisted and private boards out of search" do
      ['unlisted', 'private'].each do |visibility|
        get "/#{make_board(library, visibility, visibility).key}"
        expect(response.status).to eq(200)
        expect(robots).to eq('noindex'), "the #{visibility} board is open to search"
      end
    end

    it "keeps another account's public board out of search" do
      get "/#{make_board(User.create!(:user_name => 'example'), 'jokes').key}"
      expect(response.status).to eq(200)
      expect(robots).to eq('noindex')
    end

    # The live account owns public boards whose addresses start with another name (scotw/..., 2026-12-29).
    it "keeps a board out of search when its address starts with another name" do
      board = make_board(library, 'jokes')
      board.update_column(:key, 'example/jokes')
      get '/example/jokes'
      expect(response.status).to eq(200)
      expect(robots).to eq('noindex')
    end

    it "keeps a board out of search when only its address starts with lingolinq" do
      board = make_board(User.create!(:user_name => 'example'), 'jokes')
      board.update_column(:key, 'lingolinq/jokes')
      get '/lingolinq/jokes'
      expect(response.status).to eq(200)
      expect(robots).to eq('noindex')
    end

    it "opens only the board's own address, not its other ones" do
      board = make_board(library, 'jokes')
      ["/#{board.key}/history", "/#{board.global_id}", '/lingolinq/board-detail/jokes', '/lingolinq/no-such-board'].each do |path|
        get path
        expect(response.status).to eq(200)
        expect(robots).to eq('noindex'), "#{path} is open to search"
      end
    end
  end

  describe "sitemap" do
    it "lists the lingolinq account's fully public boards and nothing else" do
      make_board(library, 'jokes')
      make_board(library, 'core-24')
      make_board(library, 'sub-page', 'unlisted')
      make_board(library, 'draft', 'private')
      make_board(library, 'moved').update_column(:key, 'example/moved')
      make_board(User.create!(:user_name => 'example'), 'jokes')
      get '/sitemap.xml'
      expect(response.status).to eq(200)
      expect(response.media_type).to eq('application/xml')
      locations = Nokogiri::XML(response.body).remove_namespaces!.xpath('/urlset/url/loc').map(&:text)
      expect(locations).to eq(['https://app.lingolinq.com/lingolinq/core-24', 'https://app.lingolinq.com/lingolinq/jokes'])
      locations.each do |location|
        get URI(location).path
        expect(robots).to eq(nil)
      end
    end

    it "is valid and empty when there is no lingolinq account" do
      get '/sitemap.xml'
      expect(response.status).to eq(200)
      expect(Nokogiri::XML(response.body).root.name).to eq('urlset')
    end
  end
end
