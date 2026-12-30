# What search engines may list. ApplicationController marks every response noindex, and only what this
# module names is let back in, so a page added later stays out of search until it is added here.
module SearchListing
  # The site's public pages, matched on the exact request path.
  PAGES = %w[/ /about /features /pricing /faq /contact /privacy /terms].freeze

  # The account that holds LingoLinq's own free public boards.
  BOARDS_ACCOUNT = 'lingolinq'

  def self.page?(path)
    PAGES.include?(path == '/' ? path : path.to_s.chomp('/'))
  end

  # Checks the owner as well as the address: a board can keep an address that starts with another
  # user's name.
  def self.board?(board)
    !!(board && board.fully_listed? && board.key.to_s.start_with?("#{BOARDS_ACCOUNT}/") &&
      board.user && board.user.user_name == BOARDS_ACCOUNT)
  end

  # Every board that passes board?, by key. A fully listed board has BoardLocale rows and an unlisted
  # one has none (Board#generate_stats), which saves loading the account's many unlisted sub-pages.
  def self.boards
    owner = User.find_by(:user_name => BOARDS_ACCOUNT)
    return [] unless owner
    Board.where(:user_id => owner.id, :public => true, :id => BoardLocale.select(:board_id)).
      order(:key).select { |board| board?(board) }
  end
end
