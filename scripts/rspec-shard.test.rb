# frozen_string_literal: true

# Tests for scripts/rspec-shard.rb. Run: ruby scripts/rspec-shard.test.rb (stdlib only, no bundle).
require 'minitest/autorun'
require 'json'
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

  # Writes shard-<i>.files (what each shard was given) and shard-<i>.json (what it ran: one example per
  # file unless `ran` says otherwise).
  def with_shards(lists, failures: 0, outside: 0, ran: lists)
    Dir.mktmpdir do |dir|
      lists.each_with_index do |files, i|
        File.write(File.join(dir, "shard-#{i + 1}.files"), files.map { |f| "#{f}\n" }.join)
        examples = ran[i].map { |f| { 'id' => "./#{f}[1:1]", 'run_time' => 0.1 } }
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
