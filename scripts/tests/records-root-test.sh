#!/usr/bin/env bash
#
# records-root-test.sh - proves scripts/records_root.rb accepts only a real compliance records
# checkout in LL_RECORDS_DIR, and refuses every other shape (step A5).
#
# The audit and compliance tools read and write the records through this one resolver, so a shape
# it accepts by mistake would send a register write somewhere else, or back into this public repo.
# Each case feeds one LL_RECORDS_DIR value to the CLI and checks the exit code and the reason. The
# "records" repos here are throwaway git repos whose origin URL names the records repo; nothing is
# fetched. Run from agent-hook-guards-test.sh, which is how it reaches CI.
#
# Usage: scripts/tests/records-root-test.sh
# Exit codes: 0 = every case behaved; 1 = a case mismatched.

set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RESOLVER="$REPO_ROOT/scripts/records_root.rb"
ORIGIN='https://github.com/lingolinq/compliance-records.git'

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
fails=0
total=0

# fake_records <dir> [origin] -- an empty git repo standing in for a records checkout.
fake_records() {
  mkdir -p "$1"
  git -C "$1" init -q
  git -C "$1" remote add origin "${2:-$ORIGIN}"
}

# resolve <value|__UNSET__> [args] -- run the CLI with LL_RECORDS_DIR set to <value>.
resolve() {
  local value="$1"
  shift
  if [ "$value" = '__UNSET__' ]; then
    env -u LL_RECORDS_DIR ruby "$RESOLVER" "$@" 2>&1
  else
    LL_RECORDS_DIR="$value" ruby "$RESOLVER" "$@" 2>&1
  fi
}

# expect <name> <exit code> <text the output must contain>; reads $out/$rc.
expect() {
  total=$((total + 1))
  if [ "$rc" = "$2" ] && grep -qF -- "$3" <<<"$out"; then
    printf '  ok   %s\n' "$1"
  else
    printf '  FAIL %s (expected exit %s with "%s", got exit %s)\n%s\n' "$1" "$2" "$3" "$rc" "$out"
    fails=$((fails + 1))
  fi
}

GOOD="$WORK/records"
fake_records "$GOOD"
GOOD_REAL="$(cd "$GOOD" && pwd -P)"

echo "== refused shapes =="
out=$(resolve __UNSET__); rc=$?
expect 'unset is refused' 1 'LL_RECORDS_DIR is not set'

out=$(resolve ''); rc=$?
expect 'empty is refused' 1 'LL_RECORDS_DIR is not set'

out=$(resolve '   '); rc=$?
expect 'whitespace only is refused' 1 'LL_RECORDS_DIR is not set'

out=$(cd "$WORK" && resolve records); rc=$?
expect 'a relative path is refused' 1 'must be an absolute path'

out=$(resolve "$WORK/elsewhere/../records"); rc=$?
expect "a path with a '..' component is refused" 1 "must not contain a '..' component"

out=$(resolve "$WORK/missing"); rc=$?
expect 'a missing directory is refused' 1 'is not a directory'

printf 'x' > "$WORK/a-file"
out=$(resolve "$WORK/a-file"); rc=$?
expect 'a file is refused' 1 'is not a directory'

ln -s "$REPO_ROOT" "$WORK/link-to-aac"
out=$(resolve "$WORK/link-to-aac"); rc=$?
expect 'a symlink to this LingoLinq-AAC checkout is refused' 1 'inside the LingoLinq-AAC checkout'

out=$(resolve "$REPO_ROOT/audit-reports"); rc=$?
expect 'a directory inside this LingoLinq-AAC checkout is refused' 1 'inside the LingoLinq-AAC checkout'

# A records repo placed inside another forbidden root (the way the gate passes --root).
mkdir -p "$WORK/aac-root"
fake_records "$WORK/aac-root/records-inside"
ln -s "$WORK/aac-root/records-inside" "$WORK/link-into-root"
out=$(resolve "$WORK/link-into-root" --forbid "$WORK/aac-root"); rc=$?
expect 'a symlink to a records repo inside a forbidden root is refused' 1 'inside the LingoLinq-AAC checkout'

out=$(resolve "$WORK" --forbid "$WORK/aac-root"); rc=$?
expect 'a directory that contains a forbidden root is refused' 1 'inside the LingoLinq-AAC checkout'

fake_records "$WORK/other" 'https://github.com/lingolinq/LingoLinq-AAC.git'
out=$(resolve "$WORK/other"); rc=$?
expect 'a git repo with another origin is refused' 1 'origin is not lingolinq/compliance-records'

fake_records "$WORK/lookalike" 'https://github.com/lingolinq/compliance-records-old.git'
out=$(resolve "$WORK/lookalike"); rc=$?
expect 'a repo whose origin only starts with the records name is refused' 1 'origin is not lingolinq/compliance-records'

mkdir -p "$WORK/no-origin" && git -C "$WORK/no-origin" init -q
out=$(resolve "$WORK/no-origin"); rc=$?
expect 'a git repo with no origin is refused' 1 'origin is not lingolinq/compliance-records'

mkdir -p "$WORK/plain"
out=$(resolve "$WORK/plain"); rc=$?
expect 'a directory that is not a git checkout is refused' 1 'not the top of a git checkout'

mkdir -p "$GOOD/audit-reports"
out=$(resolve "$GOOD/audit-reports"); rc=$?
expect 'a subdirectory of a records checkout is refused' 1 'not the top of a git checkout'

# Without clearing git's environment, GIT_DIR would lend the plain directory the records repo's origin.
out=$(GIT_DIR="$GOOD/.git" resolve "$WORK/plain"); rc=$?
expect 'a GIT_DIR in the environment cannot make another directory pass' 1 'not the top of a git checkout'

echo "== accepted shapes =="
out=$(resolve "$GOOD"); rc=$?
expect 'a records checkout is accepted and printed' 0 "$GOOD_REAL"

out=$(resolve "$GOOD/"); rc=$?
expect 'a trailing slash is accepted' 0 "$GOOD_REAL"

fake_records "$WORK/with space/records"
out=$(resolve "$WORK/with space/records"); rc=$?
expect 'a path with spaces is accepted' 0 'with space/records'

fake_records "$WORK/ssh-origin" 'git@github.com:lingolinq/compliance-records.git'
out=$(resolve "$WORK/ssh-origin"); rc=$?
expect 'an ssh origin URL is accepted' 0 'ssh-origin'

ln -s "$GOOD" "$WORK/link-to-records"
out=$(resolve "$WORK/link-to-records"); rc=$?
expect 'a symlink to a records checkout resolves to the checkout' 0 "$GOOD_REAL"

git -C "$GOOD" -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m seed
git -C "$GOOD" worktree add -q -b compliance/test-run "$WORK/records-wt" 2>/dev/null
out=$(resolve "$WORK/records-wt"); rc=$?
expect 'a linked worktree of a records checkout is accepted' 0 'records-wt'

echo "== --write (a checkout a run may write into) =="
git -C "$GOOD" symbolic-ref HEAD refs/heads/main
out=$(resolve "$GOOD" --write); rc=$?
expect 'a checkout on main is refused for writing' 1 'is on main'
expect 'the refusal prints the worktree command' 1 'worktree add -b'

out=$(resolve "$WORK/records-wt" --write); rc=$?
expect 'a clean worktree on a branch is accepted for writing' 0 'records-wt'

printf 'x' > "$WORK/records-wt/untracked.md"
out=$(resolve "$WORK/records-wt" --write); rc=$?
expect 'a checkout with uncommitted changes is refused for writing' 1 'has uncommitted changes'
rm "$WORK/records-wt/untracked.md"

git -C "$WORK/records-wt" checkout -q --detach
out=$(resolve "$WORK/records-wt" --write); rc=$?
expect 'a detached HEAD is refused for writing' 1 'is not on a branch'

out=$(resolve "$GOOD"); rc=$?
expect 'reading accepts a checkout on main' 0 "$GOOD_REAL"

out=$(resolve __UNSET__ --write); rc=$?
expect '--write still refuses an unset variable' 1 'LL_RECORDS_DIR is not set'

echo "== --branch (a run already under way: its own uncommitted work, never main) =="
git -C "$WORK/records-wt" checkout -q compliance/test-run
printf 'x' > "$WORK/records-wt/run-output.md"
out=$(resolve "$WORK/records-wt" --branch); rc=$?
expect '--branch accepts a branch with uncommitted work' 0 'records-wt'
out=$(resolve "$WORK/records-wt" --write); rc=$?
expect '--write still refuses that uncommitted work' 1 'has uncommitted changes'
git -C "$WORK/records-wt" checkout -q --detach
out=$(resolve "$WORK/records-wt" --branch); rc=$?
expect '--branch refuses a detached HEAD' 1 'is not on a branch'
rm "$WORK/records-wt/run-output.md"
out=$(resolve "$GOOD" --branch); rc=$?
expect '--branch refuses a checkout on main' 1 'is on main'
out=$(resolve __UNSET__ --branch); rc=$?
expect '--branch still refuses an unset variable' 1 'LL_RECORDS_DIR is not set'

echo "== values the resolver cannot read =="
# A value Ruby cannot handle in the current locale must come back as a refusal, never as an
# exception: the compliance-officer hook treats an exception as a crash, and a crashed hook lets
# the write through.
fake_records "$WORK/café/records"
out=$(LC_ALL=C LANG=C resolve "$WORK/café/records"); rc=$?
expect 'a non-ASCII path in a C locale is refused, not raised' 1 'records_root: refused: could not check LL_RECORDS_DIR'
mkdir -p "$WORK/$(printf 'bad\xff')/records"
fake_records "$WORK/$(printf 'bad\xff')/records"
out=$(resolve "$WORK/$(printf 'bad\xff')/records"); rc=$?
expect 'a path that is not valid UTF-8 is refused, not raised' 1 'records_root: refused:'
total=$((total + 1))
if grep -q 'records_root\.rb:[0-9]' <<<"$out"; then
  printf '  FAIL the invalid-UTF-8 refusal printed a stack trace\n%s\n' "$out"; fails=$((fails + 1))
else
  printf '  ok   the invalid-UTF-8 refusal prints no stack trace\n'
fi

echo
if [ "$fails" -eq 0 ]; then
  echo "records-root-test: OK ($total cases)"
  exit 0
else
  echo "records-root-test: FAILED ($fails of $total cases)"
  exit 1
fi
