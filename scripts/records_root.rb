#!/usr/bin/env ruby
# frozen_string_literal: true

# records_root.rb - find and check the compliance records checkout named by LL_RECORDS_DIR.
#
# The audit and compliance records (the findings and document registers, the legal docs, the run log
# and the private run records) live in the private repository lingolinq/compliance-records, not in
# this public one. Every tool here that reads or writes them (the /audit-run skill and its finders,
# the run logger, the fan-out gate, the compliance-officer write scope and the other compliance
# skills) finds that checkout through this file, so the rules live in one place.
#
# There is no default and no fallback. A value that fails any check below is refused with a reason,
# and the caller stops: it never reads or writes the frozen copies under audit-reports/, docs/legal/
# or COMPLIANCE.md in this repository.
#
# Checks, in order:
#   1. set and not blank
#   2. an absolute path
#   3. no `..` component
#   4. a directory
#   5. after resolving symlinks, neither inside nor containing this checkout (or another root the
#      caller forbids, such as the gate's --root or the hook's CLAUDE_PROJECT_DIR)
#   6. the top of a git work tree (a linked worktree counts)
#   7. its `origin` remote is github.com/lingolinq/compliance-records
# With --write (the start of a run that writes records) also:
#   8. no uncommitted changes, and on a branch other than main
# With --branch (a later command in that run, once its own work is uncommitted there) also:
#   8. on a branch other than main; uncommitted changes allowed
# A value it cannot handle (for example a non-ASCII path in a C locale) is a refusal, never an
# exception.
#
# Limit: check 7 reads the configured origin URL. It catches a wrong or stale checkout, not someone
# who sets a false origin on purpose; the tests rely on that to build offline stand-ins.
#
# CLI:
#   ruby scripts/records_root.rb [--write | --branch] [--forbid DIR]...
#   Prints the resolved path and exits 0, or prints the reason on stderr and exits 1.

require 'open3'
require 'optparse'

module RecordsRoot
  ENV_VAR = 'LL_RECORDS_DIR'
  CODE_ROOT = File.expand_path('..', __dir__)
  ORIGIN = %r{\A(?:https://github\.com/|ssh://git@github\.com/|git@github\.com:)lingolinq/compliance-records(?:\.git)?/?\z}i
  # Git reads these from the environment ahead of `-C`; cleared so they cannot point a check at
  # another repository.
  GIT_ENV = %w[GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_CEILING_DIRECTORIES].to_h { |k| [k, nil] }.freeze

  module_function

  # Returns [path, nil] when the value names a records checkout, or [nil, reason]. Never raises:
  # a value this process cannot handle (for example a non-ASCII path in a C locale) is a refusal,
  # because a caller that crashed instead might let a write through.
  # write: also a clean checkout on a branch other than main (the start of a run).
  # branch: on a branch other than main, uncommitted work allowed (a run already under way).
  def resolve(value = ENV.fetch(ENV_VAR, nil), forbid: [], write: false, branch: false)
    check(value, forbid, write, branch)
  rescue StandardError => e
    [nil, "could not check #{ENV_VAR} (#{e.class}). #{hint}"]
  end

  # <records>/<parts...>, or nil when any part below the records checkout is a symlink (resolving
  # or not): a symlink there could send a read or a write into another directory. The records
  # checkout itself is already resolved by resolve.
  def contained_path(records, *parts)
    parts.reduce(records) do |cur, part|
      nxt = File.join(cur, part)
      return nil if File.symlink?(nxt)

      nxt
    end
  end

  def check(value, forbid, write, branch)
    raw = value.to_s
    return [nil, "#{ENV_VAR} is not set. #{hint}"] if raw.strip.empty?
    return [nil, "#{ENV_VAR} must be an absolute path, got #{raw.inspect}. #{hint}"] unless raw.start_with?('/')
    return [nil, "#{ENV_VAR} must not contain a '..' component, got #{raw.inspect}."] if raw.split('/').include?('..')
    return [nil, "#{ENV_VAR} #{raw.inspect} is not a directory. #{hint}"] unless File.directory?(raw)

    real = File.realpath(raw)
    ([CODE_ROOT] + Array(forbid)).each do |root|
      next if root.to_s.empty? || !File.exist?(root)

      root_real = File.realpath(root)
      if within?(real, root_real) || within?(root_real, real)
        return [nil, "#{ENV_VAR} #{raw.inspect} resolves to #{real}, which is inside the LingoLinq-AAC checkout " \
                     "#{root_real} or contains it. The records must come from the compliance-records checkout."]
      end
    end

    top, ok = git(real, 'rev-parse', '--show-toplevel')
    unless ok && !top.empty? && File.realpath(top) == real
      return [nil, "#{ENV_VAR} #{raw.inspect} is not the top of a git checkout. #{hint}"]
    end

    origin, ok = git(real, 'remote', 'get-url', 'origin')
    unless ok && origin.match?(ORIGIN)
      return [nil, "#{ENV_VAR} #{raw.inspect}: its origin is not lingolinq/compliance-records " \
                   "(#{ok ? origin.inspect : 'no origin remote'}). #{hint}"]
    end

    return [real, nil] unless write || branch

    problem = write_problem(real, clean: write)
    problem ? [nil, problem] : [real, nil]
  end

  def write_problem(real, clean: true)
    if clean
      status, ok = git(real, 'status', '--porcelain')
      return "the records checkout #{real} has uncommitted changes. #{worktree_hint(real)}" unless ok && status.empty?
    end

    branch, ok = git(real, 'symbolic-ref', '--short', '-q', 'HEAD')
    return "the records checkout #{real} is not on a branch. #{worktree_hint(real)}" unless ok && !branch.empty?
    return "the records checkout #{real} is on main; a run never commits to main. #{worktree_hint(real)}" if branch == 'main'

    nil
  end

  def within?(path, root)
    path == root || path.start_with?("#{root}/")
  end

  def git(dir, *args)
    out, _err, status = Open3.capture3(GIT_ENV, 'git', '-C', dir, *args)
    [out.strip, status.success?]
  rescue SystemCallError
    ['', false]
  end

  def hint
    "Set #{ENV_VAR} to a lingolinq/compliance-records checkout before starting the session " \
      '(for example: export LL_RECORDS_DIR="$HOME/compliance-records").'
  end

  def worktree_hint(real)
    "Make a records worktree on its own branch and start the session with #{ENV_VAR} pointing at it " \
      '(hooks read the value the session started with):' \
      "\n  git -C #{real} fetch origin" \
      "\n  git -C #{real} worktree add -b compliance/<slug> <new path> origin/main" \
      "\n  export #{ENV_VAR}=<new path>   # then start the session from that shell"
  end
end

if $PROGRAM_NAME == __FILE__
  write = false
  branch = false
  forbid = []
  begin
    OptionParser.new do |o|
      o.banner = 'Usage: ruby scripts/records_root.rb [--write | --branch] [--forbid DIR]...'
      o.on('--write', 'Also require a clean checkout on a branch other than main (start of a run)') { write = true }
      o.on('--branch', 'Also require a branch other than main; uncommitted work allowed (run under way)') { branch = true }
      o.on('--forbid DIR', 'Another LingoLinq-AAC root the records must not overlap; repeatable') { |v| forbid << v }
    end.parse!(ARGV)
  rescue OptionParser::ParseError => e
    warn "records_root: #{e.message}"
    exit 1
  end
  path, reason = RecordsRoot.resolve(forbid: forbid, write: write, branch: branch)
  if path
    puts path
  else
    warn "records_root: refused: #{reason}"
    exit 1
  end
end
