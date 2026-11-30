# frozen_string_literal: true

# Tests for scripts/rspec-shard.rb. Run: bundle exec ruby scripts/rspec-shard.test.rb
require 'minitest/autorun'
require 'json'
require 'open3'
require 'tmpdir'
require 'fileutils'
require_relative 'rspec-shard'

class RspecShardTest < Minitest::Test
  FILES = %w[spec/a_spec.rb spec/b_spec.rb spec/c_spec.rb spec/d_spec.rb spec/e_spec.rb spec/f_spec.rb].freeze

  def test_split_is_contiguous_in_order_and_complete
    shards = RspecShard.split(FILES, 3, {})
    assert_equal FILES, shards.flatten
    assert_equal [2, 2, 2], shards.map(&:length)
  end

  def test_split_follows_the_timings
    timings = { 'spec/a_spec.rb' => 60, 'spec/b_spec.rb' => 1, 'spec/c_spec.rb' => 1,
                'spec/d_spec.rb' => 1, 'spec/e_spec.rb' => 1, 'spec/f_spec.rb' => 60 }
    shards = RspecShard.split(FILES, 3, timings)
    assert_equal FILES, shards.flatten
    assert_equal ['spec/a_spec.rb'], shards[0]
    assert_equal ['spec/f_spec.rb'], shards[2]
  end

  def test_split_gives_an_unknown_file_the_median_weight
    timings = { 'spec/a_spec.rb' => 10, 'spec/b_spec.rb' => 10, 'spec/c_spec.rb' => 10 }
    shards = RspecShard.split(FILES, 2, timings)
    assert_equal FILES.first(3), shards[0]
    assert_equal FILES.last(3), shards[1]
  end

  def test_split_with_one_shard_is_the_whole_list
    assert_equal [FILES], RspecShard.split(FILES, 1, {})
  end

  def test_split_never_leaves_a_shard_empty_when_one_file_dominates
    timings = { 'spec/a_spec.rb' => 1000, 'spec/b_spec.rb' => 1, 'spec/c_spec.rb' => 1 }
    shards = RspecShard.split(FILES.first(3), 3, timings)
    assert_equal FILES.first(3), shards.flatten
    assert(shards.none?(&:empty?), shards.inspect)
  end

  def test_split_by_count_spreads_the_remainder_from_the_front
    files = %w[spec/a_spec.rb] + (1..6).map { |i| "spec/z#{i}_spec.rb" }
    timings = files.to_h { |f| [f, 1] }.merge('spec/a_spec.rb' => 1000)
    assert_equal [3, 2, 2], RspecShard.split(files, 3, timings).map(&:length)
  end

  def test_every_no_examples_file_really_defines_none
    RspecShard::NO_EXAMPLES.each do |file|
      path = File.join(RspecShard::ROOT, file)
      assert File.exist?(path), "#{file} is listed in NO_EXAMPLES but does not exist"
      code = File.readlines(path, chomp: true).reject { |l| l.strip.empty? || l.strip.start_with?('#') }
      assert_empty code, "#{file} is listed in NO_EXAMPLES but has code (only blank and comment lines are allowed)"
    end
  end

  def test_split_rejects_zero_shards
    assert_raises(ArgumentError) { RspecShard.split(FILES, 0, {}) }
  end

  def test_spec_files_match_the_rspec_pattern_in_rspec_order
    Dir.mktmpdir do |root|
      %w[spec/models/user_spec.rb spec/lib/a_spec.rb spec/support/helper.rb spec/z_spec.rb
         spec/lib/deep/b_spec.rb].each do |f|
        FileUtils.mkdir_p(File.join(root, File.dirname(f)))
        File.write(File.join(root, f), '')
      end
      assert_equal %w[spec/lib/a_spec.rb spec/lib/deep/b_spec.rb spec/models/user_spec.rb spec/z_spec.rb],
                   RspecShard.spec_files(root)
    end
  end

  def test_spec_files_honour_a_pattern_in_dot_rspec
    Dir.mktmpdir do |root|
      %w[spec/a_spec.rb spec/b_check.rb].each do |f|
        FileUtils.mkdir_p(File.join(root, File.dirname(f)))
        File.write(File.join(root, f), '')
      end
      File.write(File.join(root, '.rspec'), "--pattern spec/**/*_check.rb\n")
      assert_equal %w[spec/b_check.rb], RspecShard.spec_files(root)
    end
  end

  def test_example_file_reads_the_top_level_file_from_the_id
    assert_equal 'spec/models/user_spec.rb',
                 RspecShard.example_file('id' => './spec/models/user_spec.rb[1:2:3]', 'file_path' => './spec/support/shared.rb')
  end

  def test_check_passes_when_the_shards_add_up
    with_shards([FILES.first(3), FILES.last(3)]) do |dir|
      assert_equal [], quietly { RspecShard.check(FILES, 2, dir) }
    end
  end

  def test_check_fails_on_a_missing_file
    with_shards([FILES.first(2), FILES.last(3)]) do |dir|
      assert_match(/not run by any shard: spec\/c_spec.rb/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_check_fails_on_a_file_run_twice
    with_shards([FILES.first(4), FILES.drop(3)]) do |dir|
      assert_match(/more than one shard: spec\/d_spec.rb/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_check_fails_on_files_out_of_order
    with_shards([FILES.last(3), FILES.first(3)]) do |dir|
      assert_match(/out of order/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_check_fails_on_a_missing_shard_output
    with_shards([FILES]) do |dir|
      assert_match(/shard 2: missing/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_check_fails_on_an_empty_shard
    with_shards([FILES, []]) do |dir|
      problems = RspecShard.check(FILES, 2, dir).join("\n")
      assert_match(/shard 2: selected no files/, problems)
      assert_match(/shard 2: ran no examples/, problems)
    end
  end

  def test_check_fails_on_a_failure_or_a_load_error
    with_shards([FILES.first(3), FILES.last(3)], failures: 1, outside: 2) do |dir|
      problems = RspecShard.check(FILES, 2, dir).join("\n")
      assert_match(/1 failure/, problems)
      assert_match(/2 error\(s\) outside examples/, problems)
    end
  end

  def test_check_fails_on_examples_from_a_file_the_shard_was_not_given
    with_shards([FILES.first(3), FILES.last(3)], ran: [FILES.first(3) + ['spec/e_spec.rb'], FILES.last(3)]) do |dir|
      assert_match(/shard 1: ran examples from files it was not given: spec\/e_spec.rb/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_check_fails_on_a_given_file_that_reported_no_examples
    with_shards([FILES.first(3), FILES.last(3)], ran: [FILES.first(2), FILES.last(3)]) do |dir|
      assert_match(/shard 1: no examples ran from 1 file\(s\) it was given: spec\/c_spec.rb/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_check_allows_a_listed_empty_file_to_report_nothing
    files = FILES + RspecShard::NO_EXAMPLES
    with_shards([files], ran: [FILES]) do |dir|
      assert_equal [], quietly { RspecShard.check(files, 1, dir) }
    end
  end

  def test_slim_keeps_only_what_check_reads
    result = { 'version' => '3.13', 'messages' => ['secret'], 'summary_line' => 'x',
               'summary' => { 'example_count' => 1, 'failure_count' => 1, 'pending_count' => 0,
                              'errors_outside_of_examples_count' => 0, 'duration' => 2.0 },
               'examples' => [{ 'id' => './spec/a_spec.rb[1:1]', 'status' => 'failed', 'run_time' => 0.1,
                                'full_description' => 'd', 'exception' => { 'message' => 'secret' } }] }
    slim = RspecShard.slim(result)
    assert_equal %w[examples summary], slim.keys.sort
    assert_equal [{ 'id' => './spec/a_spec.rb[1:1]', 'status' => 'failed', 'run_time' => 0.1 }], slim['examples']
    refute_includes JSON.generate(slim), 'secret'
    assert_equal({ 'example_count' => 1, 'failure_count' => 1, 'pending_count' => 0,
                   'errors_outside_of_examples_count' => 0 }, slim['summary'])
  end

  # The command line, as CI calls it, against this repository's real spec files.
  def test_cli_selected_shards_add_up_to_the_list
    list = cli('list').lines(chomp: true)
    assert_operator list.length, :>, 100
    selected = (1..3).flat_map { |i| cli('select', '--shard', i.to_s, '--of', '3').lines(chomp: true) }
    assert_equal list, selected
  end

  def test_cli_select_rejects_a_shard_out_of_range
    _out, _err, status = Open3.capture3(RbConfig.ruby, SCRIPT, 'select', '--shard', '4', '--of', '3')
    refute status.success?
  end

  def test_cli_check_exits_0_for_a_complete_run_and_1_for_a_missing_file
    lists = (1..3).map { |i| cli('select', '--shard', i.to_s, '--of', '3').lines(chomp: true) }
    with_shards(lists) do |dir|
      out, status = Open3.capture2(RbConfig.ruby, SCRIPT, 'check', '--of', '3', dir)
      assert status.success?, out
    end
    with_shards([lists[0].drop(1), lists[1], lists[2]]) do |dir|
      out, status = Open3.capture2(RbConfig.ruby, SCRIPT, 'check', '--of', '3', dir)
      refute status.success?
      assert_match(/::error::rspec shards: not run by any shard/, out)
    end
  end

  def test_check_fails_on_an_example_the_run_stopped_inside
    with_shards([FILES.first(3), FILES.last(3)]) do |dir|
      path = File.join(dir, 'shard-2.json')
      result = JSON.parse(File.read(path))
      result['examples'][-2]['status'] = '' # the shard's last own example; the sentinel is after it
      File.write(path, JSON.dump(result))
      assert_match(/shard 2: 1 example\(s\) did not finish: \.\/spec\/f_spec.rb\[1:1\]/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_check_fails_when_the_sentinel_did_not_run
    with_shards([FILES.first(3), FILES.last(3)], sentinel: nil) do |dir|
      assert_match(/shard 1: the run did not reach its end/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_check_fails_when_the_sentinel_failed
    with_shards([FILES.first(3), FILES.last(3)], sentinel: 'failed') do |dir|
      assert_match(/shard 2: the run did not reach its end/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_check_fails_when_the_sentinel_is_not_the_last_example
    with_shards([FILES.first(3), FILES.last(3)]) do |dir|
      path = File.join(dir, 'shard-1.json')
      result = JSON.parse(File.read(path))
      result['examples'].rotate!(-1) # sentinel first, the shard's own examples after it
      File.write(path, JSON.dump(result))
      assert_match(/shard 1: the run did not reach its end/, RspecShard.check(FILES, 2, dir).join("\n"))
    end
  end

  def test_the_sentinel_is_not_a_suite_file
    refute_includes RspecShard.spec_files, RspecShard::SENTINEL
    assert File.exist?(File.join(RspecShard::ROOT, RspecShard::SENTINEL))
  end

  def test_timings_sum_run_time_per_top_level_file
    Dir.mktmpdir do |dir|
      path = File.join(dir, 'r.json')
      File.write(path, JSON.dump('examples' => [
        { 'id' => './spec/a_spec.rb[1:1]', 'run_time' => 1.5 },
        { 'id' => './spec/a_spec.rb[1:2]', 'run_time' => 2.0 },
        { 'id' => './spec/b_spec.rb[1:1]', 'run_time' => 0.25 }
      ]))
      assert_equal({ 'spec/a_spec.rb' => 3.5, 'spec/b_spec.rb' => 0.25 }, RspecShard.timings_from([path])['files'])
    end
  end

  private

  SCRIPT = File.expand_path('rspec-shard.rb', __dir__)

  def cli(*args)
    out, status = Open3.capture2(RbConfig.ruby, SCRIPT, *args)
    assert status.success?, "rspec-shard.rb #{args.join(' ')} failed"
    out
  end

  # Writes shard-<i>.files (what each shard was given) and shard-<i>.json (what it ran: one example per
  # file unless `ran` says otherwise).
  def with_shards(lists, failures: 0, outside: 0, ran: lists, sentinel: 'passed')
    Dir.mktmpdir do |dir|
      lists.each_with_index do |files, i|
        File.write(File.join(dir, "shard-#{i + 1}.files"), files.map { |f| "#{f}\n" }.join)
        examples = ran[i].map { |f| { 'id' => "./#{f}[1:1]", 'status' => 'passed', 'run_time' => 0.1 } }
        examples << { 'id' => "./#{RspecShard::SENTINEL}[1:1]", 'status' => sentinel, 'run_time' => 0.0 } if sentinel
        File.write(File.join(dir, "shard-#{i + 1}.json"), JSON.dump(
          'examples' => examples,
          'summary' => { 'example_count' => examples.length, 'failure_count' => failures,
                         'errors_outside_of_examples_count' => outside }
        ))
      end
      yield dir
    end
  end

  def quietly
    out = $stdout
    $stdout = StringIO.new
    yield
  ensure
    $stdout = out
  end
end
