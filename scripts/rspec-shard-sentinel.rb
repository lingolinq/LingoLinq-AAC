# frozen_string_literal: true

# Run as the LAST file of every RSpec CI shard (.github/workflows/ci.yml, rspec-shard). It lives outside
# spec/ so it is never one of the suite's own files. scripts/rspec-shard.rb `check` requires its one
# example to be the shard's last example and to have passed: a run that stopped early (a process exit
# anywhere, including a before/after(:context) hook) never reaches it.
RSpec.describe 'rspec shard sentinel' do
  it 'ran to the end of the shard' do
    expect(true).to be(true)
  end
end
