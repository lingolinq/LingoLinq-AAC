#!/usr/bin/env ruby
# frozen_string_literal: true

# Splits the RSpec suite into parallel CI shards and checks that the shards ran all of it.
# Used by the rspec-shard and rspec-coverage jobs in .github/workflows/ci.yml, on PRs to develop only;
# every other event runs the full suite in one process.
#
#   ruby scripts/rspec-shard.rb list
#     Every spec file, in the order a plain `bundle exec rspec` loads them.
#   ruby scripts/rspec-shard.rb select --shard I --of N
#     The files shard I of N runs, one per line, in that same order.
#   ruby scripts/rspec-shard.rb check --of N DIR
#     Exit 0 only if DIR/shard-<i>.files and DIR/shard-<i>.json (the shard's RSpec JSON output) for
#     i in 1..N show the shards ran every spec file exactly once, in order, with no failure and no
#     error outside an example.
#   ruby scripts/rspec-shard.rb timings JSON [JSON ...]
#     Prints a new scripts/rspec-timings.json from RSpec JSON output (seconds per spec file).
#
# A shard is a CONTIGUOUS slice of the full run's file order, so each shard loads its files in
# exactly the order the full run does, only without the files before its slice. The slices are cut
# by measured time (scripts/rspec-timings.json); a file with no recorded time counts as the median.
# Timings only move the cut points: a stale or missing timings file makes the shards uneven, never
# incomplete, because every file is assigned whatever its weight.
require 'json'

module RspecShard
  ROOT = File.expand_path('..', __dir__)
  # RSpec's default --pattern, applied under spec/ (rspec-core Configuration#get_matching_files).
  PATTERN = 'spec/**{,/*/**}/*_spec.rb'
  TIMINGS = File.join(ROOT, 'scripts', 'rspec-timings.json')

  module_function

  # rspec-core sorts the files it finds by expanded path (get_matching_files); relative paths under
  # one root sort the same way.
  def spec_files(root = ROOT)
    Dir.chdir(root) { Dir[PATTERN].uniq.sort_by { |f| File.expand_path(f) } }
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
      problems << "shard #{shard}: ran no examples" if summary.fetch('example_count').zero?
      problems << "shard #{shard}: #{summary['failure_count']} failure(s)" unless summary.fetch('failure_count').zero?
      outside = summary.fetch('errors_outside_of_examples_count')
      problems << "shard #{shard}: #{outside} error(s) outside examples (a file failed to load)" unless outside.zero?
      foreign = result.fetch('examples').map { |e| example_file(e) }.uniq - assigned
      problems << "shard #{shard}: ran examples from files it was not given: #{foreign.first(5).join(', ')}" unless foreign.empty?
      examples += summary.fetch('example_count')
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
      abort 'usage: rspec-shard.rb list | select --shard I --of N | check --of N DIR | timings JSON...'
    end
  end
end

RspecShard.main(ARGV) if $PROGRAM_NAME == __FILE__
