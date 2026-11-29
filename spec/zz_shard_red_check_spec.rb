# TEMPORARY (PR #1406 red-run check, reverted in the next commit): a failing example in the last
# shard must turn the required `rspec` check red.
require 'spec_helper'

describe 'rspec shard red-run check' do
  it 'fails on purpose' do
    expect(1).to eq(2)
  end
end
