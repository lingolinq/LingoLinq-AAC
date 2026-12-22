# frozen_string_literal: true

# Source visibility and ownership are not proof that a board may be migrated.
module Converters::ImportProtection
  def self.restricted?(board)
    return false unless board.is_a?(Hash)

    return true if vocabulary?(board)

    # The original fork used SweetSuite extension names. Inspect both
    # independently so that a conflicting, unflagged field cannot win.
    %w[ext_sweetsuite ext_coughdrop].any? do |prefix|
      extensions = board["#{prefix}_settings"] || {}
      board["#{prefix}_protected"] || vocabulary?(extensions)
    end
  end

  def self.vocabulary?(board)
    flags = board['protected_settings'] || {}
    flags['vocabulary'] || flags['vocabulary_owner_id'] || board['protected_user_id'] ||
      (board['protected'] && flags['media'] != true) ||
      Array(board['categories']).include?('protected_vocabulary')
  end

  def self.media_settings(board)
    [board, board['ext_sweetsuite_settings'], board['ext_coughdrop_settings'], board['ext_lingolinq_settings']].compact
      .map { |entry| entry['protected_settings'] }.find { |flags| flags && flags['media'] == true }
  end

  # The first page is the root. Filter before creating even a placeholder.
  # Do not promote a descendant to replace a restricted root.
  def self.permitted(boards)
    blocked = boards.select { |board| restricted?(board) }
    return boards if blocked.empty?
    raise Progress::ProgressError, "cannot import protected boards as the home board" if restricted?(boards.first)

    by_id = {}
    by_key = {}
    boards.each do |board|
      id = board['id'].to_s
      key = board['key'].presence || Converters::LingoLinq.ext_attr(board, 'settings')&.dig('key') ||
            board.dig('ext_sweetsuite_settings', 'key')
      if id.blank? || by_id.key?(id) || (key.present? && by_key.key?(key))
        raise Progress::ProgressError, "ambiguous board in set containing protected boards"
      end
      by_id[id] = board
      by_key[key] = board if key.present?
    end

    # A bundle may contain independent pages. Exclude descendants of a
    # protected branch unless an eligible entry also leads to them.
    children = {}
    boards.each do |board|
      children[board['id'].to_s] = Array(board['buttons']).filter_map do |button|
        next unless button.is_a?(Hash) && button['load_board']

        link = button['load_board']
        target = link.is_a?(Hash) && by_id[link['id'].to_s]
        keyed = link.is_a?(Hash) && by_key[link['key']]
        child = target || keyed
        if !child || (target && keyed && !target.equal?(keyed))
          button.delete('load_board')
          next
        end
        button.delete('load_board') if restricted?(child)
        child['id'].to_s
      end
    end

    blocked_ids = blocked.map { |b| b['id'].to_s }.to_set
    descendants = reachable(children, blocked_ids.to_a, Set.new)
    entries = [boards.first['id'].to_s] + (children.keys - descendants.to_a)
    seen = reachable(children, entries, blocked_ids)
    yield blocked.length if block_given?
    boards.select { |board| seen.include?(board['id'].to_s) }
  end

  def self.reachable(children, queue, excluded)
    seen = Set.new
    queue.each do |id|
      next if excluded.include?(id) || !seen.add?(id)

      queue.concat(children.fetch(id))
    end
    seen
  end
end
