xml.instruct!
xml.urlset(:xmlns => 'http://www.sitemaps.org/schemas/sitemap/0.9') do
  @boards.each do |board|
    xml.url { xml.loc("#{JsonApi::Json.current_host}/#{board.key}") }
  end
end
