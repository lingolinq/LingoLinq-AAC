#!/usr/bin/env ruby
# frozen_string_literal: true

# Splits the RSpec suite into parallel CI shards and checks that the shards ran all of it.
# Used by the rspec-shard and rspec-coverage jobs in .github/workflows/ci.yml, on PRs to develop only;
# every other event runs the full suite in one process.
#
# Run through the bundle (`bundle exec ruby scripts/rspec-shard.rb ...`): the file list comes from
# rspec-core itself.
#
#   list
#     Every spec file, in the order a plain `bundle exec rspec` loads them.
#   select --shard I --of N
#     The files shard I of N runs, one per line, in that same order.
#   slim JSON OUT
#     Writes OUT: the RSpec JSON output in JSON with only the summary counts and each example's id,
#     status and run time (what `check` and `timings` read), so no failure message or backtrace is
#     uploaded.
#   check --of N DIR
#     Exit 0 only if DIR/shard-<i>.files and DIR/shard-<i>.json for i in 1..N show the shards were
#     given every spec file exactly once, in order, that every file a shard was given produced
#     examples (except NO_EXAMPLES), that every example finished (passed, failed or pending), that
#     the run reached its end (SENTINEL, run last, passed as the last example), and that no shard had
#     a failure or an error outside an example. The sentinel is what catches a process exit in a
#     before/after(:context) hook of the shard's last file, which leaves no unfinished example.
#   timings JSON [JSON ...]
#     Prints a new scripts/rspec-timings.json from RSpec JSON output (seconds per spec file).
#
# A shard is a CONTIGUOUS slice of the full run's file order, so each shard loads its files in
# exactly the order the full run does, only without the files before its slice. The slices are cut
# by measured time (scripts/rspec-timings.json); a file with no recorded time counts as the median.
# Timings only move the cut points: a stale or missing timings file makes the shards uneven, never
# incomplete, because every file is assigned whatever its weight.
require 'json'
require 'rspec/core'

module RspecShard
  ROOT = File.expand_path('..', __dir__)
  TIMINGS = File.join(ROOT, 'scripts', 'rspec-timings.json')
  # Spec files that define no examples, so `check` does not expect results from them. Keep this to
  # files that are deliberately empty: a file listed here can stop running unnoticed, so adding one is
  # a CLAUDE.md Rule 14 change. scripts/rspec-shard.test.rb fails if a listed file has any line that
  # is not blank or a comment.
  NO_EXAMPLES = ['spec/features/jasmine_spec.rb'].freeze
  # Run last in every shard; `check` requires its example last and passed (scripts/rspec-shard-sentinel.rb).
  SENTINEL = 'scripts/rspec-shard-sentinel.rb'
  # The statuses RSpec's JSON formatter gives an example that ran to the end.
  FINISHED = %w[passed failed pending].freeze

  module_function

  # The files a plain `bundle exec rspec` in `root` loads, in its load order, asked of rspec-core
  # itself: it reads .rspec and SPEC_OPTS (so a --pattern or --exclude-pattern there is honoured) and
  # sorts what it finds by expanded path (Configuration#get_matching_files). Loads no spec file.
  # The default path is set explicitly: rspec-core only adds it itself when the program is `rspec`
  # (Configuration#files_or_directories_to_run=).
  def spec_files(root = ROOT)
    Dir.chdir(root) do
      config = RSpec::Core::Configuration.new
      RSpec::Core::ConfigurationOptions.new([]).configure(config)
      config.files_or_directories_to_run = [config.default_path]
      prefix = "#{File.expand_path(Dir.pwd)}/"
      config.files_to_run.map { |f| f.delete_prefix(prefix) }
    end
  end

  def load_timings(path = TIMINGS)
    return {} unless File.exist?(path)
    JSON.parse(File.read(path)).fetch('files', {})
  end

  # Contiguous slices of `files`, cut by cumulative weight. A file goes to the shard that holds the
  # midpoint of its weight, so the slices are in order and every file lands in exactly one.
  def split(files, count, timings)
    raise ArgumentError, "shard count must be at least 1 (got #{count})" if count < 1
    known = files.map { |f| timings[f] }.compact.sort
    fallback = known.empty? ? 1.0 : known[known.length / 2]
    weights = files.map { |f| [timings.fetch(f, fallback).to_f, 0.001].max }
    total = weights.sum
    shards = Array.new(count) { [] }
    done = 0.0
    files.each_with_index do |file, i|
      index = (((done + weights[i] / 2) * count) / total).floor
      shards[[index, count - 1].min] << file
      done += weights[i]
    end
    # One file holding most of the weight can leave a slice empty: then cut by file count instead,
    # still contiguous, so every shard has work whenever there are enough files.
    if shards.any?(&:empty?) && files.length >= count
      size, extra = files.length.divmod(count)
      start = 0
      shards = Array.new(count) do |n|
        length = size + (n < extra ? 1 : 0)
        files[start, length].tap { start += length }
      end
    end
    shards
  end

  # The spec file an RSpec JSON example belongs to. `id` is the top-level file even for an example
  # defined in a shared group elsewhere (`./spec/models/user_spec.rb[1:2:3]`), unlike `file_path`.
  def example_file(example)
    example.fetch('id').sub(/\[[\d:]+\]\z/, '').sub(%r{\A\./}, '')
  end

  # Returns a list of problems (empty when the shards add up to the full suite).
  def check(files, count, dir)
    problems = []
    ran = []
    examples = 0
    count.times do |n|
      shard = n + 1
      list_path = File.join(dir, "shard-#{shard}.files")
      json_path = File.join(dir, "shard-#{shard}.json")
      unless File.exist?(list_path) && File.exist?(json_path)
        problems << "shard #{shard}: missing #{File.basename(list_path)} or #{File.basename(json_path)}"
        next
      end
      assigned = File.readlines(list_path, chomp: true).reject(&:empty?)
      problems << "shard #{shard}: selected no files" if assigned.empty?
      ran.concat(assigned)
      result = JSON.parse(File.read(json_path))
      summary = result.fetch('summary')
      own = result.fetch('examples').reject { |e| example_file(e) == SENTINEL }
      problems << "shard #{shard}: ran no examples" if own.empty?
      problems << "shard #{shard}: #{summary['failure_count']} failure(s)" unless summary.fetch('failure_count').zero?
      outside = summary.fetch('errors_outside_of_examples_count')
      problems << "shard #{shard}: #{outside} error(s) outside examples (a file failed to load)" unless outside.zero?
      reported = result.fetch('examples').map { |e| example_file(e) }.uniq
      last = result.fetch('examples').last
      unless last && example_file(last) == SENTINEL && last['status'] == 'passed'
        problems << "shard #{shard}: the run did not reach its end (#{SENTINEL} is not its last passed example)"
      end
      reported -= [SENTINEL]
      foreign = reported - assigned
      problems << "shard #{shard}: ran examples from files it was not given: #{foreign.first(5).join(', ')}" unless foreign.empty?
      # A run that stops early (code under test calling `exit 0`) still exits 0 with a clean summary,
      # so check every given file actually reported examples.
      silent = assigned - reported - NO_EXAMPLES
      problems << "shard #{shard}: no examples ran from #{silent.length} file(s) it was given: #{silent.first(5).join(', ')}" unless silent.empty?
      # An example the run stopped inside (an `exit` in the shard's last file) is listed with an empty
      # status, and nothing after it ran.
      unfinished = result.fetch('examples').reject { |e| FINISHED.include?(e['status']) }.map { |e| e['id'] }
      problems << "shard #{shard}: #{unfinished.length} example(s) did not finish: #{unfinished.first(5).join(', ')}" unless unfinished.empty?
      examples += own.length
    end
    if ran != files
      missing = files - ran
      extra = ran - files
      twice = ran.tally.select { |_, c| c > 1 }.keys
      problems << "not run by any shard: #{missing.first(10).join(', ')}" unless missing.empty?
      problems << "not a spec file of this suite: #{extra.first(10).join(', ')}" unless extra.empty?
      problems << "run by more than one shard: #{twice.first(10).join(', ')}" unless twice.empty?
      problems << 'the shards ran the files out of order' if missing.empty? && extra.empty? && twice.empty?
    end
    puts "#{count} shards ran #{ran.length} of #{files.length} spec files, #{examples} examples" if problems.empty?
    problems
  end

  def slim(result)
    {
      'summary' => result.fetch('summary').slice('example_count', 'failure_count', 'pending_count',
                                                 'errors_outside_of_examples_count'),
      'examples' => result.fetch('examples').map { |e| e.slice('id', 'status', 'run_time') }
    }
  end

  def timings_from(json_paths)
    seconds = Hash.new(0.0)
    json_paths.each do |path|
      JSON.parse(File.read(path)).fetch('examples').each do |e|
        seconds[example_file(e)] += e.fetch('run_time', 0).to_f
      end
    end
    {
      'about' => 'Seconds per spec file, from RSpec JSON output (ruby scripts/rspec-shard.rb timings). Only moves the shard cut points; see scripts/rspec-shard.rb.',
      'files' => seconds.sort.to_h { |f, s| [f, s.round(2)] }
    }
  end

  def option(args, name)
    i = args.index(name)
    value = i && args[i + 1]
    abort "#{name} needs a value" unless value
    Integer(value)
  rescue ArgumentError
    abort "#{name} must be a whole number (got #{value})"
  end

  def main(args)
    case args.first
    when 'list'
      puts spec_files
    when 'select'
      shard = option(args, '--shard')
      count = option(args, '--of')
      abort "--shard must be between 1 and #{count}" unless shard.between?(1, count)
      puts split(spec_files, count, load_timings)[shard - 1]
    when 'slim'
      abort 'slim needs the RSpec JSON file and the file to write' unless args.length == 3
      File.write(args[2], JSON.generate(slim(JSON.parse(File.read(args[1])))))
    when 'check'
      count = option(args, '--of')
      dir = args.last
      problems = check(spec_files, count, dir)
      problems.each { |p| puts "::error::rspec shards: #{p}" }
      exit(problems.empty? ? 0 : 1)
    when 'timings'
      abort 'timings needs at least one RSpec JSON file' if args.length < 2
      puts JSON.pretty_generate(timings_from(args.drop(1)))
    else
      abort 'usage: rspec-shard.rb list | select --shard I --of N | slim JSON OUT | check --of N DIR | timings JSON...'
    end
  end
end

RspecShard.main(ARGV) if $PROGRAM_NAME == __FILE__
